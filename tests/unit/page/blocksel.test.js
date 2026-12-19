import { jest } from "@jest/globals";
import { state as pmState, history } from "../../../src/vendor/prosemirror.vendor.js";
import * as B from "../../../src/page/blocks.js";
import * as S from "../../../src/page/blocksel.js";
import { REMOTE, blockMap } from "../../../src/page/model.js";
import { schema } from "../../../src/page/schema.js";
import { make, caret, run, short } from "./blocks-helpers.js";
import { editor, key, posOf, select, shape, typeText } from "./view-helpers.js";

const { TextSelection, NodeSelection } = pmState;
const { BlockSelection } = B;

/**
 * The block selection commands and plugin: what Esc, the arrows, Delete, Mod+D,
 * typing and Mod+A do with whole blocks selected.
 */

afterEach(() => { document.body.innerHTML = ""; });

const FLAT = [["a", "paragraph", "A"], ["b", "paragraph", "B"], ["c", "paragraph", "C"], ["d", "paragraph", "D"]];
const TOGGLE = [["p", "paragraph", "P"], ["t", "toggle", "T", { open: false }], ["b1", "paragraph", "b1", { parent: "t" }], ["b2", "paragraph", "b2", { parent: "t" }], ["z", "paragraph", "Z"]];
const LIST = [["l1", "list_item", "one"], ["l2", "list_item", "two", { indent: 1 }], ["l3", "list_item", "three", { indent: 1 }], ["l4", "list_item", "four"]];

const withSel = (s, a, b = a) => s.apply(s.tr.setSelection(S.selectBlocks(s.doc, a, b)));
const spanIds = (s) => { const ents = B.outline(s.doc); const { lo, hi } = s.selection.span(s.doc); return ents.slice(lo, hi + 1).map((e) => e.node.attrs.id); };
const stepKeys = (s, ...cmds) => cmds.reduce((st, c) => run(st, c), s);

describe("selecting", () => {
  test("Esc on a closed toggle selects it with its hidden body", () => {
    const s = run(caret(make(TOGGLE), "t"), S.selectCurrentBlock);
    expect(s.selection instanceof BlockSelection).toBe(true);
    expect(spanIds(s)).toEqual(["t", "b1", "b2"]);
  });

  test("selecting a parent item takes its children", () => {
    const s = withSel(make(LIST), 0 + 0);
    const parent = run(caret(make(LIST), "l1"), S.selectCurrentBlock);
    expect(spanIds(parent)).toEqual(["l1", "l2", "l3"]);
    expect(spanIds(s)).toEqual(["l1", "l2", "l3"]);
  });

  test("a range from a child to a root block lifts to whole sibling subtrees", () => {
    const s = withSel(make(LIST), 2, 3);
    expect(spanIds(s)).toEqual(["l1", "l2", "l3", "l4"]);
  });

  test("Esc again leaves block mode with the caret at the end of the first selected text block", () => {
    const s = withSel(make(FLAT), 1, 2);
    const out = run(s, S.exitToText);
    expect(out.selection instanceof TextSelection).toBe(true);
    expect(out.selection.head).toBe(out.doc.resolve(out.selection.head).end());
    expect(out.selection.$head.parent.attrs.id).toBe("b");
  });

  test("Esc on a first selected block that is not text selects it as a node", () => {
    const s = withSel(make([["a", "paragraph", "A"], ["d", "divider", ""]]), 1);
    const out = run(s, S.exitToText);
    expect(out.selection instanceof NodeSelection).toBe(true);
  });

  test("Mod+A selects the block's text first, then every block", () => {
    const s = caret(make(FLAT), "b", 1);
    const one = run(s, S.selectAllBlocks);
    expect(one.selection instanceof TextSelection).toBe(true);
    expect([one.selection.from, one.selection.to]).toEqual([one.selection.$from.start(), one.selection.$from.end()]);
    const all = run(one, S.selectAllBlocks);
    expect(all.selection instanceof BlockSelection).toBe(true);
    expect(spanIds(all)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("moving the selection", () => {
  test("Down selects the next visible block and skips a closed body", () => {
    const s = withSel(make(TOGGLE), 0);
    const down = run(s, S.stepBlock(1));
    expect(spanIds(down)).toEqual(["t", "b1", "b2"]);
    const next = run(down, S.stepBlock(1));
    expect(spanIds(next)).toEqual(["z"]);
  });

  test("Up from the first block stays where it is", () => {
    const s = withSel(make(FLAT), 0);
    expect(spanIds(run(s, S.stepBlock(-1)))).toEqual(["a"]);
  });

  test("Shift+Down twice, then Shift+Up, shrinks by one root", () => {
    const s0 = withSel(make(FLAT), 0);
    const s2 = stepKeys(s0, S.extendBlock(1), S.extendBlock(1));
    expect(spanIds(s2)).toEqual(["a", "b", "c"]);
    expect(spanIds(run(s2, S.extendBlock(-1)))).toEqual(["a", "b"]);
  });

  test("Shift+Up past the anchor extends upward and Shift+Down shrinks from the top", () => {
    const s0 = withSel(make(FLAT), 2);
    const up = run(s0, S.extendBlock(-1));
    expect(spanIds(up)).toEqual(["b", "c"]);
    expect(up.selection.anchor > up.selection.head).toBe(true);
    const up2 = run(up, S.extendBlock(-1));
    expect(spanIds(up2)).toEqual(["a", "b", "c"]);
    expect(spanIds(run(up2, S.extendBlock(1)))).toEqual(["b", "c"]);
    expect(spanIds(stepKeys(up2, S.extendBlock(1), S.extendBlock(1)))).toEqual(["c"]);
  });

  test("Shift+Up on the first block stays on the first block", () => {
    const s = withSel(make(FLAT), 0);
    expect(spanIds(run(s, S.extendBlock(-1)))).toEqual(["a"]);
  });

  test("extending over a closed toggle takes its body", () => {
    const s = withSel(make(TOGGLE), 0);
    expect(spanIds(run(s, S.extendBlock(1)))).toEqual(["p", "t", "b1", "b2"]);
  });
});

describe("deleting and duplicating", () => {
  test("Delete removes a closed toggle and its body, caret at the end of the block before", () => {
    const s = withSel(make(TOGGLE), 1);
    const out = run(s, S.deleteBlocks);
    expect(short(out)).toBe("P | Z");
    expect(out.selection.$head.parent.attrs.id).toBe("p");
    expect(out.selection.head).toBe(out.doc.resolve(out.selection.head).end());
  });

  test("deleting every block leaves one empty paragraph", () => {
    const s = withSel(make(FLAT), 0, 3);
    const out = run(s, S.deleteBlocks);
    expect(out.doc.childCount).toBe(1);
    expect(out.doc.child(0).type.name).toBe("paragraph");
    expect(out.doc.textContent).toBe("");
  });

  test("one undo restores the blocks, their ids and keys, and the block selection", () => {
    const s0 = make(TOGGLE, [history.history()]);
    const s = withSel(s0, 1);
    const before = JSON.stringify(blockMap(s.doc));
    const deleted = run(s, S.deleteBlocks);
    let undone = deleted;
    history.undo(deleted, (tr) => { undone = deleted.apply(tr); });
    expect(JSON.stringify(blockMap(undone.doc))).toBe(before);
    expect(undone.selection instanceof BlockSelection).toBe(true);
  });

  test("copy takes whole blocks: openStart 0 and the hidden body included", () => {
    const s = withSel(make(TOGGLE), 1);
    const slice = s.selection.content();
    expect([slice.openStart, slice.openEnd, slice.content.childCount]).toEqual([0, 0, 3]);
  });

  test("Mod+D duplicates the span: fresh ids, the copied body names the copied toggle, no existing key changes, the copy is selected", () => {
    const s = withSel(make(TOGGLE), 1);
    const before = blockMap(s.doc);
    const out = run(s, S.duplicateBlocks);
    expect(short(out)).toBe("P | T | b1<t | b2<t | T | b1<" + out.doc.child(4).attrs.id + " | b2<" + out.doc.child(4).attrs.id + " | Z");
    const after = blockMap(out.doc);
    for (const id of Object.keys(before)) expect(after[id].pos).toBe(before[id].pos);
    const copy = out.doc.child(4);
    expect(copy.attrs.id).not.toBe("t");
    expect(new Set([out.doc.child(5).attrs.parent, out.doc.child(6).attrs.parent])).toEqual(new Set([copy.attrs.id]));
    expect(out.selection instanceof BlockSelection).toBe(true);
    expect(spanIds(out)).toEqual([copy.attrs.id, out.doc.child(5).attrs.id, out.doc.child(6).attrs.id]);
  });

  test("Mod+D in text duplicates the caret block with its children", () => {
    const s = caret(make(LIST), "l1", 1);
    const out = run(s, S.duplicateBlocks);
    expect(short(out)).toBe("one@0 | two@1 | three@1 | one@0 | two@1 | three@1 | four@0");
    expect(out.selection instanceof TextSelection).toBe(true);
  });
});

describe("the plugin in a real view", () => {
  const view = (spec = FLAT) => editor(spec);

  test("Esc selects the caret's block and draws .blockeditor-block-selected", () => {
    const v = view();
    select(v, posOf(v, "b"));
    expect(key(v, "Escape")).toBe(true);
    expect(v.state.selection instanceof BlockSelection).toBe(true);
    expect(v.dom.querySelectorAll(".blockeditor-block-selected").length).toBe(1);
    expect(v.dom.querySelector(".blockeditor-block-selected").textContent).toBe("B");
  });

  test("a focused editor hides the browser's own selection while blocks are selected and shows it again after", () => {
    const v = view();
    v.focus();
    select(v, posOf(v, "b"));
    key(v, "Escape");
    expect(v.dom.classList.contains("ProseMirror-hideselection")).toBe(true);
    key(v, "Escape");
    expect(v.dom.classList.contains("ProseMirror-hideselection")).toBe(false);
  });

  test("the live region announces the selection and its clearing", () => {
    const v = view();
    select(v, posOf(v, "b"));
    key(v, "Escape");
    const live = v.dom.parentElement.querySelector(".blockeditor-live");
    expect(live.textContent).toBe("1 block selected");
    key(v, "ArrowDown", { shiftKey: true });
    expect(live.textContent).toBe("2 blocks selected");
    key(v, "Escape");
    expect(live.textContent).toBe("Selection cleared");
  });

  test("typing leaves block mode, puts the caret at the end of the first selected text block and inserts the character", () => {
    const v = view();
    select(v, posOf(v, "b"));
    key(v, "Escape");
    key(v, "ArrowDown", { shiftKey: true });
    expect(typeText(v, "x")).toBe(true);
    expect(v.state.selection instanceof TextSelection).toBe(true);
    expect(v.state.doc.child(1).textContent).toBe("Bx");
    expect(v.state.doc.child(2).textContent).toBe("C");
    expect(v.state.selection.$head.parent.attrs.id).toBe("b");
  });

  test("F12 typing over atom blocks inserts a paragraph after the span", () => {
    const v = editor([["a", "paragraph", "A"], ["d", "divider", ""]]);
    v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 1)));
    expect(typeText(v, "x")).toBe(true);
    expect(v.state.doc.textContent).toBe("Ax");
    expect(v.state.doc.child(1).type.name).toBe("divider");
    expect(v.state.doc.child(2).type.name).toBe("paragraph");
    expect(v.state.selection.$head.index(0)).toBe(2);
  });

  test("Backspace deletes the blocks and Mod+Z restores them with the block selection", () => {
    const v = view();
    select(v, posOf(v, "b"));
    key(v, "Escape");
    key(v, "Backspace");
    expect(v.state.doc.childCount).toBe(3);
    key(v, "z", { ctrlKey: true });
    expect(v.state.doc.childCount).toBe(4);
    expect(v.state.selection instanceof BlockSelection).toBe(true);
  });

  test("Enter returns to text at the end of the first selected block", () => {
    const v = view();
    select(v, posOf(v, "c"));
    key(v, "Escape");
    key(v, "Enter");
    expect(v.state.selection instanceof TextSelection).toBe(true);
    expect(v.state.selection.$head.parent.attrs.id).toBe("c");
  });

  test("Mod+A twice selects every block", () => {
    const v = view();
    select(v, posOf(v, "b", false) + 1);
    key(v, "a", { ctrlKey: true });
    key(v, "a", { ctrlKey: true });
    expect(v.state.selection instanceof BlockSelection).toBe(true);
    expect(v.dom.querySelectorAll(".blockeditor-block-selected").length).toBe(4);
  });

  test("the chrome survives a block selection of the last block", () => {
    const v = view();
    select(v, posOf(v, "d"));
    expect(() => key(v, "Escape")).not.toThrow();
    expect(v.state.selection instanceof BlockSelection).toBe(true);
  });

  test("a remote block landing inside the selection clears it and says so; one at the edge does not", () => {
    const v = view();
    select(v, posOf(v, "a"));
    key(v, "Escape");
    key(v, "ArrowDown", { shiftKey: true });
    const live = v.dom.parentElement.querySelector(".blockeditor-live");
    const para = schema.nodes.paragraph.create({ id: "r1", pos: "Zz" }, schema.text("R"));
    const edge = v.state.selection.to;
    v.dispatch(v.state.tr.insert(edge, para).setMeta(REMOTE, true).setMeta("addToHistory", false));
    expect(v.state.selection instanceof BlockSelection).toBe(true);
    expect(live.textContent).not.toMatch(/document changed/);
    const middle = v.state.doc.child(0).nodeSize;
    v.dispatch(v.state.tr.insert(middle, schema.nodes.paragraph.create({ id: "r2", pos: "Zy" }, schema.text("R2"))).setMeta(REMOTE, true).setMeta("addToHistory", false));
    expect(v.state.selection instanceof TextSelection).toBe(true);
    expect(v.state.selection.$head.parent.attrs.id).toBe("a");
    expect(live.textContent).toBe("Block selection cleared because the document changed");
  });
});

describe("Shift+Down from a closed toggle's summary", () => {
  const view = { endOfTextblock: () => true };
  const inSummary = (id = "t") => caret(make(TOGGLE), id, 1);

  test("switches to a block selection of the toggle, its body and the next block", () => {
    let out = null;
    const handled = S.blockSelKeys["Shift-ArrowDown"](inSummary(), (tr) => { out = inSummary().apply(tr); }, view);
    expect(handled).toBe(true);
    expect(out.selection instanceof BlockSelection).toBe(true);
    expect(spanIds(out)).toEqual(["t", "b1", "b2", "z"]);
  });

  test("Backspace then deletes the toggle, its body and the next block, and one undo brings them back", () => {
    const s0 = caret(make(TOGGLE, [history.history()]), "t", 1);
    let sel = s0;
    S.blockSelKeys["Shift-ArrowDown"](s0, (tr) => { sel = s0.apply(tr); }, view);
    const gone = run(sel, S.deleteBlocks);
    expect(short(gone)).toBe("P");
    let back = gone;
    history.undo(gone, (tr) => { back = gone.apply(tr); });
    expect(Object.keys(blockMap(back.doc)).sort()).toEqual(["b1", "b2", "p", "t", "z"]);
    expect(back.doc.childCount).toBe(5);
  });

  test("does nothing when the caret is not at the last line, the toggle is open, or is the last block", () => {
    const cmd = S.blockSelKeys["Shift-ArrowDown"];
    expect(cmd(inSummary(), null, { endOfTextblock: () => false })).toBe(false);
    const open = caret(make([["t", "toggle", "T", { open: true }], ["b1", "paragraph", "b1", { parent: "t" }], ["z", "paragraph", "Z"]]), "t", 1);
    expect(cmd(open, null, view)).toBe(false);
    const empty = caret(make([["t", "toggle", "T", { open: false }], ["z", "paragraph", "Z"]]), "t", 1);
    let out = empty;
    expect(cmd(empty, (tr) => { out = empty.apply(tr); }, view)).toBe(true);
    expect(spanIds(out)).toEqual(["t", "z"]);
    const last = caret(make([["p", "paragraph", "P"], ["t", "toggle", "T", { open: false }], ["b1", "paragraph", "b1", { parent: "t" }]]), "t", 1);
    expect(cmd(last, null, view)).toBe(false);
  });

  test("is reached through the editor's key handling when the caret is on the last line", () => {
    const v = editor(TOGGLE);
    v.endOfTextblock = () => true;
    select(v, posOf(v, "t", true));
    expect(key(v, "ArrowDown", { shiftKey: true })).toBe(true);
    expect(v.state.selection instanceof BlockSelection).toBe(true);
    expect(spanIds(v.state)).toEqual(["t", "b1", "b2", "z"]);
  });

  test("a text selection that started above the toggle is left to the collapse plugin", () => {
    const s = make(TOGGLE);
    const across = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2, B.outline(s.doc)[1].at + 2)));
    expect(S.blockSelKeys["Shift-ArrowDown"](across, null, view)).toBe(false);
  });
});

describe("Shift+arrows beside a block with no text", () => {
  const BELOW = [["p", "paragraph", "Para"], ["img", "image", "", { src: "/a.png" }], ["h", "heading", "Next", { level: 2 }]];
  const ABOVE = [["h", "heading", "Top", { level: 2 }], ["img", "image", "", { src: "/a.png" }], ["p", "paragraph", "Para"]];
  const shift = (v, k) => key(v, k, { shiftKey: true });
  const onEdgeLine = (spec) => { const v = editor(spec); v.endOfTextblock = () => true; return v; };

  test("Shift+Down goes to the end of the block, then selects it with the image instead of jumping past it", () => {
    const v = onEdgeLine(BELOW);
    select(v, posOf(v, "p"));
    expect(shift(v, "ArrowDown")).toBe(true);
    expect(v.state.selection).toBeInstanceOf(TextSelection);
    expect([v.state.selection.anchor, v.state.selection.head]).toEqual([posOf(v, "p"), posOf(v, "p", true)]);
    expect(shift(v, "ArrowDown")).toBe(true);
    expect(v.state.selection).toBeInstanceOf(BlockSelection);
    expect(spanIds(v.state)).toEqual(["p", "img"]);
  });

  test("Shift+Up goes to the start of the block, then selects it with the image above", () => {
    const v = onEdgeLine(ABOVE);
    select(v, posOf(v, "p", true));
    expect(shift(v, "ArrowUp")).toBe(true);
    expect([v.state.selection.anchor, v.state.selection.head]).toEqual([posOf(v, "p", true), posOf(v, "p")]);
    expect(shift(v, "ArrowUp")).toBe(true);
    expect(v.state.selection).toBeInstanceOf(BlockSelection);
    expect(spanIds(v.state)).toEqual(["img", "p"]);
    expect(v.state.selection.head).toBeLessThan(v.state.selection.anchor);
  });

  test("a text block next, or a caret above the last line, is left to the browser", () => {
    const text = onEdgeLine(FLAT);
    select(text, posOf(text, "a"));
    expect(shift(text, "ArrowDown")).toBe(false);
    const midBlock = editor(BELOW);
    midBlock.endOfTextblock = () => false;
    select(midBlock, posOf(midBlock, "p"));
    expect(shift(midBlock, "ArrowDown")).toBe(false);
  });

  test("a selection shrinking back across an image keeps the image, judged by the head's own line", () => {
    const down = editor(BELOW);
    down.endOfTextblock = () => false;
    const lines = (lastLine) => { down.coordsAtPos = (pos) => (pos < posOf(down, "p", true) && !lastLine ? { top: 0, bottom: 20 } : { top: 20, bottom: 40 }); };
    select(down, posOf(down, "h", true), posOf(down, "p"));
    lines(false);
    expect(shift(down, "ArrowDown")).toBe(false);
    lines(true);
    expect(shift(down, "ArrowDown")).toBe(true);
    expect([down.state.selection.anchor, down.state.selection.head]).toEqual([posOf(down, "h", true), posOf(down, "p", true)]);
    expect(shift(down, "ArrowDown")).toBe(true);
    expect(down.state.selection).toBeInstanceOf(BlockSelection);
    expect(spanIds(down.state)).toEqual(["img", "h"]);
    const up = editor(ABOVE);
    up.endOfTextblock = () => false;
    up.coordsAtPos = () => ({ top: 0, bottom: 20 });
    select(up, posOf(up, "h"), posOf(up, "p", true));
    expect(shift(up, "ArrowUp")).toBe(true);
    expect(shift(up, "ArrowUp")).toBe(true);
    expect(spanIds(up.state)).toEqual(["h", "img"]);
  });

  test("Shift+Right at the end of a block and Shift+Left at its start select it with the image beside it", () => {
    const right = editor(BELOW);
    select(right, posOf(right, "p"), posOf(right, "p", true));
    expect(shift(right, "ArrowRight")).toBe(true);
    expect(right.state.selection).toBeInstanceOf(BlockSelection);
    expect(spanIds(right.state)).toEqual(["p", "img"]);
    const left = editor(ABOVE);
    select(left, posOf(left, "p", true), posOf(left, "p"));
    expect(shift(left, "ArrowLeft")).toBe(true);
    expect(spanIds(left.state)).toEqual(["img", "p"]);
  });

  test("Shift+Right inside a block, or in right-to-left text, is left to the browser", () => {
    const mid = editor(BELOW);
    select(mid, posOf(mid, "p"), posOf(mid, "p") + 2);
    expect(shift(mid, "ArrowRight")).toBe(false);
    const rtl = editor(BELOW);
    rtl.nodeDOM(0).style.direction = "rtl";
    select(rtl, posOf(rtl, "p"), posOf(rtl, "p", true));
    expect(shift(rtl, "ArrowRight")).toBe(false);
  });
});

describe("Backspace and Delete beside a block with no text", () => {
  const DOC = [["p", "paragraph", "Para"], ["img", "image", "", { src: "/a.png" }], ["q", "paragraph", "Below"]];
  const idsOf = (s) => { const r = []; s.doc.forEach((n) => r.push(n.attrs.id)); return r; };
  const { Backspace, Delete } = B.blockKeys;

  test("Backspace at the start of the line below selects the image, and a second press deletes it with the caret back on that line", () => {
    const s0 = caret(make(DOC), "q");
    const s1 = run(s0, Backspace);
    expect(s1.doc.eq(s0.doc)).toBe(true);
    expect(s1.selection).toBeInstanceOf(BlockSelection);
    expect(spanIds(s1)).toEqual(["img"]);
    const s2 = run(s1, S.deleteBlocks);
    expect(idsOf(s2)).toEqual(["p", "q"]);
    expect([s2.selection.$head.parent.attrs.id, s2.selection.$head.parentOffset]).toEqual(["q", 0]);
  });

  test("Delete at the end of the line above does the same from above", () => {
    const s0 = caret(make(DOC), "p", 4);
    const s1 = run(s0, Delete);
    expect(s1.doc.eq(s0.doc)).toBe(true);
    expect(spanIds(s1)).toEqual(["img"]);
    const s2 = run(s1, S.deleteBlocks);
    expect(idsOf(s2)).toEqual(["p", "q"]);
    expect([s2.selection.$head.parent.attrs.id, s2.selection.$head.parentOffset]).toEqual(["p", 4]);
  });

  test("an empty line goes and the image ends selected as a block, so typing next keeps the image", () => {
    const v = editor([["p", "paragraph", "Para"], ["img", "image", "", { src: "/a.png" }], ["e", "paragraph", ""], ["q", "paragraph", "Below"]]);
    v.coordsAtPos = () => ({ left: 40, right: 48, top: 100, bottom: 120 });
    select(v, posOf(v, "e"));
    expect(key(v, "Backspace")).toBe(true);
    expect(v.state.selection).toBeInstanceOf(BlockSelection);
    expect(spanIds(v.state)).toEqual(["img"]);
    typeText(v, "x");
    expect(shape(v)).toBe("Para | image | x | Below");
  });

  test("a divider and a file are selected the same way; mid-line, or a closed toggle's body above, keep the old Backspace", () => {
    for (const atom of [["d", "divider", ""], ["f", "file", "", { src: "/a.pdf", name: "a.pdf" }]]) {
      const s = run(caret(make([["p", "paragraph", "P"], atom, ["q", "paragraph", "Q"]]), "q"), Backspace);
      expect(spanIds(s)).toEqual([atom[0]]);
    }
    const mid = caret(make(DOC), "q", 2);
    expect(run(mid, Backspace)).toBe(mid);
    const closed = run(caret(make([["t", "toggle", "T", { open: false }], ["img", "image", "", { src: "/a.png", parent: "t" }], ["z", "paragraph", "Z"]]), "z"), Backspace);
    expect(closed.selection).toBeInstanceOf(TextSelection);
    expect(short(closed)).toBe("TZ | <t");
  });
});

describe("scrolling to a selection of whole blocks", () => {
  const TALL = [["p", "paragraph", "Para"], ["img", "image", "", { src: "/a.png" }], ["z", "paragraph", "Z"]];
  let scrolls;
  beforeEach(() => {
    scrolls = [];
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 1000 });
    jest.spyOn(window, "scrollBy").mockImplementation((x, y) => { scrolls.push(y); });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete document.documentElement.clientHeight;
  });
  // The image's box in a 1000px window; ProseMirror scrolls 96px clear of the bottom and 16px of the top.
  const withImage = (top, height, selection) => {
    const v = editor(TALL);
    const imageAt = posOf(v, "img") - 1;
    v.nodeDOM(imageAt).getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 600, width: 600 });
    v.dispatch(v.state.tr.setSelection(selection(v.state, imageAt)));
    return v;
  };
  const scroll = (v) => v.someProp("handleScrollToSelection", (f) => f(v));

  test("a tall image selected below the caret scrolls only until its top shows, not its whole height", () => {
    const node = withImage(808, 700, (s, at) => NodeSelection.create(s.doc, at));
    expect(scroll(node)).toBe(true);
    const blocks = withImage(808, 700, (s) => S.selectBlocks(s.doc, 0, 1));
    expect(scroll(blocks)).toBe(true);
    expect(scrolls).toEqual([64, 64]);
  });

  test("a block selection extended up into a tall image above the window scrolls only until its bottom shows", () => {
    const v = withImage(-1200, 1180, (s) => S.selectBlocks(s.doc, 2, 1));
    expect(scroll(v)).toBe(true);
    expect(scrolls).toEqual([-196]);
  });

  test("a block selection ending in a folded toggle's hidden body scrolls to the toggle's line", () => {
    const v = editor([["p", "paragraph", "Para"], ["t", "toggle", "T", { open: false }], ["b", "paragraph", "body", { parent: "t" }], ["z", "paragraph", "Z"]]);
    v.nodeDOM(posOf(v, "t") - 1).getBoundingClientRect = () => ({ top: 900, bottom: 930, height: 30, left: 0, right: 600, width: 600 });
    v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 0, 1)));
    expect(v.state.selection.span(v.state.doc)).toEqual({ lo: 0, hi: 2 });
    expect(scroll(v)).toBe(true);
    expect(scrolls).toEqual([26]);
  });

  test("an image that already fills the window does not scroll, and a caret keeps ProseMirror's own scroll", () => {
    const v = withImage(-100, 1200, (s, at) => NodeSelection.create(s.doc, at));
    expect(scroll(v)).toBe(true);
    expect(scrolls).toEqual([]);
    select(v, posOf(v, "z"));
    expect(scroll(v)).toBeFalsy();
  });
});

describe("review regressions", () => {
  test("F1 appended remote children clear whole-subtree selection and its bookmark", () => {
    const v = editor([["t", "toggle", "T", { open: true }], ["b", "paragraph", "B", { parent: "t" }], ["z", "paragraph", "Z"]]);
    try {
      v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 0)));
      const bookmark = v.state.selection.getBookmark();
      const at = B.outline(v.state.doc)[1].end;
      const tr = v.state.tr.insert(at, schema.nodes.paragraph.create({ id: "new", pos: "CZ", parent: "t" }, schema.text("New"))).setMeta(REMOTE, true);
      v.dispatch(tr);
      expect(v.state.selection).toBeInstanceOf(TextSelection);
      expect(bookmark.map(tr.mapping).resolve(tr.doc)).toBeInstanceOf(TextSelection);
      expect(v.dom.parentElement.querySelector(".blockeditor-live").textContent).toBe("Block selection cleared because the document changed");
      expect(S.deleteBlocks(v.state, v.dispatch)).toBe(false);
      expect(v.state.doc.child(2).attrs.parent).toBe("t");
    } finally { v.destroy(); }
  });

  test("F1 a remote move cannot silently drop a selected root", () => {
    const v = editor(FLAT);
    try {
      v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 0, 1)));
      const a = v.state.doc.child(0);
      const tr = v.state.tr.delete(0, a.nodeSize);
      tr.insert(tr.doc.content.size, a).setMeta(REMOTE, true);
      v.dispatch(tr);
      expect(v.state.selection).toBeInstanceOf(TextSelection);
      expect(v.state.selection.$head.parent.attrs.id).toBe("a");
      expect(v.dom.parentElement.querySelector(".blockeditor-live").textContent).toMatch(/document changed/);
    } finally { v.destroy(); }
  });

  test("F1 remote collapse announces the reason for clearing a hidden root", () => {
    const v = editor([["t", "toggle", "T", { open: true }], ["b", "paragraph", "B", { parent: "t" }], ["z", "paragraph", "Z"]]);
    try {
      v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 1)));
      v.dispatch(v.state.tr.setNodeMarkup(0, null, { ...v.state.doc.child(0).attrs, open: false }).setMeta(REMOTE, true));
      expect(v.state.selection).toBeInstanceOf(TextSelection);
      expect(v.dom.parentElement.querySelector(".blockeditor-live").textContent).toBe("Block selection cleared because the document changed");
    } finally { v.destroy(); }
  });

  test("F4 Mod+A stays in block mode and typing preserves the document", () => {
    const v = editor(FLAT);
    try {
      select(v, posOf(v, "b"));
      key(v, "Escape");
      expect(key(v, "a", { ctrlKey: true })).toBe(true);
      expect(v.state.selection).toBeInstanceOf(BlockSelection);
      expect(spanIds(v.state)).toEqual(["a", "b", "c", "d"]);
      typeText(v, "x");
      expect(v.state.doc.textContent).toBe("AxBCD");
    } finally { v.destroy(); }
  });

  test.each([["Backspace", { altKey: true }], ["h", { ctrlKey: true }]])("F4 delete shortcut %s consumes and deletes selected blocks", (k, options) => {
    const v = editor(FLAT);
    try {
      v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 1)));
      expect(key(v, k, options)).toBe(true);
      expect(v.state.doc.textContent).toBe("ACD");
    } finally { v.destroy(); }
  });

  test("F12 a closed summary with no body selects through the next block", () => {
    const v = editor([["t", "toggle", "T", { open: false }], ["z", "paragraph", "Z"]]);
    try {
      v.endOfTextblock = () => true;
      select(v, posOf(v, "t", true));
      expect(key(v, "ArrowDown", { shiftKey: true })).toBe(true);
      expect(spanIds(v.state)).toEqual(["t", "z"]);
    } finally { v.destroy(); }
  });

  test("F13 reverse Shift+click anchors on the selected root", () => {
    const v = editor([["a", "paragraph", "A"], ["t", "toggle", "T", { open: true }], ["b1", "paragraph", "B1", { parent: "t" }], ["b2", "paragraph", "B2", { parent: "t" }]]);
    try {
      v.dispatch(v.state.tr.setSelection(S.selectBlocks(v.state.doc, 1, 0)));
      const at = B.outline(v.state.doc)[2].at;
      v.posAtCoords = () => ({ pos: at + 1, inside: at });
      const event = new MouseEvent("mousedown", { button: 0, shiftKey: true, cancelable: true });
      expect(S.blockSelKey.get(v.state).props.handleDOMEvents.mousedown(v, event)).toBe(true);
      expect(spanIds(v.state)).toEqual(["t", "b1", "b2"]);
    } finally { v.destroy(); }
  });
});
