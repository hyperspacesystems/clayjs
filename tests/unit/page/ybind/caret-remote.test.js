import { webcrypto } from "node:crypto";
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import { createStore } from "../../../../src/live/store.js";
import { identityPlugin } from "../../../../src/page/model.js";
import { state, view, commands } from "../../../../src/vendor/prosemirror.vendor.js";
import { createYPageBinding, seedValue, docFromValue, enc, NET } from "../../../../src/page/ybind/index.js";
import { readYValue, writeYValue } from "../../../../src/page/ybind/external.js";
import { yValueOf } from "../../../../src/page/ybind/provider.js";
import seedWindowHelpers from "../../../helpers/seed-window.cjs";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));

globalThis.ClipboardEvent ??= class ClipboardEvent extends Event {};

const open = (initial) => {
  const store = createStore({ name: "blockeditor", value: initial });
  const binding = createYPageBinding({ store, setTimer: () => 1, clearTimer: () => {} });
  const editor = new view.EditorView(document.body.appendChild(document.createElement("div")), {
    state: state.EditorState.create({ doc: binding.doc(), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => binding.dispatch(tr),
  });
  binding.attach(editor);
  return { store, binding, editor };
};
const at = (tab, pos) => tab.editor.dispatch(tab.editor.state.tr.setSelection(state.TextSelection.create(tab.editor.state.doc, pos)));
const desc = (tab) => {
  const s = tab.editor.state.selection;
  return { doc: tab.editor.state.doc.textContent, pos: s.from, block: s.$from.parent.textContent, offset: s.$from.parentOffset };
};

const run = (kind) => {
  const initial = seedValue(kind.startsWith("join") ? [{ id: "p", text: "ABC" }, { id: "q", text: "DEFghiJKL" }] : [{ id: "p", text: "ABCdefGHIjkl" }]);
  const a = open(initial), b = open(initial);
  at(a, 2);
  a.editor.dispatch(a.editor.state.tr.insertText(""));
  at(b, kind.startsWith("join") ? 12 : 7);
  const sv = Y.encodeStateVector(b.binding.ydoc);
  if (kind === "single-insert") a.editor.dispatch(a.editor.state.tr.insertText("X", 3));
  if (kind === "split-before-caret" || kind === "split-at-caret") {
    at(a, kind === "split-at-caret" ? 7 : 4);
    commands.splitBlock(a.editor.state, a.editor.dispatch);
  }
  if (kind === "join-before-caret") {
    at(a, 6);
    commands.joinBackward(a.editor.state, a.editor.dispatch);
  }
  if (kind === "batched-inserts-around-caret") {
    a.editor.dispatch(a.editor.state.tr.insertText("X", 3));
    a.editor.dispatch(a.editor.state.tr.insertText("Y", 11));
  }
  const update = Y.encodeStateAsUpdateV2(a.binding.ydoc, sv);
  const encoded = enc(update);
  b.store.rebase({ ...initial, y: { ...initial.y, remote: encoded } }, kind === "batched-inserts-around-caret" ? { source: "state" } : { source: "remote", frame: { ops: [{ op: "set", path: ["y", "remote"], value: encoded }] } });
  const after = desc(b);
  b.editor.dispatch(b.editor.state.tr.insertText("!"));
  const afterTyping = desc(b);
  for (const t of [a, b]) { t.editor.destroy(); t.binding.dispose(); t.binding.ydoc.destroy(); }
  return { after, afterTyping };
};

test("a single remote insert before the caret leaves the caret and types there", () => {
  const { after, afterTyping } = run("single-insert");
  expect(after.doc).toBe("ABXCdefGHIjkl");
  expect(after.offset).toBe(7);
  expect(afterTyping.doc).toBe("ABXCdef!GHIjkl");
});

test("a remote split before the caret keeps it in the second block", () => {
  const { after, afterTyping } = run("split-before-caret");
  expect(after.block).toBe("defGHIjkl");
  expect(after.offset).toBe(3);
  expect(afterTyping.block).toBe("def!GHIjkl");
});

test("a remote split at the caret keeps it at the block start", () => {
  const { after, afterTyping } = run("split-at-caret");
  expect(after.block).toBe("GHIjkl");
  expect(after.offset).toBe(0);
  expect(afterTyping.block).toBe("!GHIjkl");
});

test("a remote join before the caret keeps it after the joined text", () => {
  const { after, afterTyping } = run("join-before-caret");
  expect(after.doc).toBe("ABCDEFghiJKL");
  expect(after.offset).toBe(9);
  expect(afterTyping.doc).toBe("ABCDEFghi!JKL");
});

test("batched remote inserts around the caret keep it and type there", () => {
  const { after, afterTyping } = run("batched-inserts-around-caret");
  expect(after.doc).toBe("ABXCdefGHIYjkl");
  expect(after.offset).toBe(7);
  expect(afterTyping.doc).toBe("ABXCdef!GHIYjkl");
});

test("merged nonadjacent remote edits keep the caret and type there", () => {
  const initial = seedValue([{ id: "p", text: "abcdefghij" }]);
  const store = createStore({ name: "blockeditor", value: initial });
  const binding = createYPageBinding({ store, setTimer: () => 1, clearTimer: () => {} });
  const editor = new view.EditorView(document.body.appendChild(document.createElement("div")), {
    state: state.EditorState.create({ doc: binding.doc(), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => binding.dispatch(tr),
  });
  binding.attach(editor);
  editor.dispatch(editor.state.tr.setSelection(state.TextSelection.create(editor.state.doc, 5)));
  const peer = docFromValue(initial);
  peer.getText("flow").insert(2, "X");
  peer.getText("flow").insert(9, "Y");
  store.rebase({ v: 1, g: 0, y: { merged: enc(Y.encodeStateAsUpdateV2(peer)) } }, { source: "state" });
  const after = { doc: editor.state.doc.textContent, pos: editor.state.selection.from };
  editor.dispatch(editor.state.tr.insertText("!"));
  const afterTyping = editor.state.doc.textContent;
  editor.destroy();
  binding.dispose();
  binding.ydoc.destroy();
  peer.destroy();
  expect(after.doc).toBe("aXbcdefgYhij");
  expect(after.pos).toBe(6);
  expect(afterTyping).toBe("aXbcd!efgYhij");
});

const select = ({ editor }, from, to = from) => editor.dispatch(editor.state.tr.setSelection(state.TextSelection.create(editor.state.doc, from, to)));
const type = ({ editor }, text) => { for (const ch of text) editor.dispatch(editor.state.tr.insertText(ch)); };
const send = (from, to) => Y.applyUpdateV2(to.binding.ydoc, Y.encodeStateAsUpdateV2(from.binding.ydoc), NET);
const dropBelow = ({ editor }) => { const { doc } = editor.state; editor.dispatch(editor.state.tr.delete(doc.child(0).nodeSize, doc.content.size)); };
const close = (tab) => { tab.editor.destroy(); tab.binding.dispose(); tab.binding.ydoc.destroy(); };
const page = (text) => seedValue([{ id: "p", text }, { id: "z", text: "Old" }]);
const LINE = "Meet at noon.";

test.each([
  ["the sentence before the typed words", "", " Bring the", "The assistant rewrote this paragraph. Bring the red"],
  ["the whole line", " Bring the", "", "The assistant rewrote this paragraph. red"],
])("an app rewrites %s after the block below was deleted: the next word goes at the end", async (_name, known, unknown, expected) => {
  const tab = open(page(LINE));
  dropBelow(tab);
  select(tab, 1 + LINE.length);
  type(tab, known);
  const read = yValueOf(tab.binding.ydoc);
  type(tab, unknown);
  const { revision } = await readYValue(read);
  const written = await writeYValue(read, { expectedRevision: revision, changes: [{ id: "p", content: { c: "The assistant rewrote this paragraph." } }] });
  Y.applyUpdateV2(tab.binding.ydoc, Y.encodeStateAsUpdateV2(docFromValue(written.value)), NET);
  type(tab, " red");
  expect(tab.editor.state.doc.textContent).toBe(expected);
  close(tab);
});

test("two people type at the same place at once: the words of each stay whole", () => {
  const words = [" one two three four", " TOTALLY NEW WORDS"];
  const { seeds, label } = seedWindowHelpers.seedWindow({ name: "two people at one place", full: 60, routine: 12, keep: [1, 2] });
  for (const seed of seeds) {
    let n = seed;
    const pick = () => (n = (Math.imul(n, 1103515245) + 12345) >>> 1) % 7;
    const tabs = [open(page(LINE)), open(page(LINE))];
    const left = [...words];
    for (const tab of tabs) select(tab, 1 + LINE.length);
    while (left[0] || left[1]) {
      const at = pick(), who = at % 2;
      if (at > 4) send(tabs[who], tabs[1 - who]);
      else { type(tabs[who], left[who].slice(0, 1)); left[who] = left[who].slice(1); }
    }
    send(tabs[0], tabs[1]);
    send(tabs[1], tabs[0]);
    const text = tabs[0].editor.state.doc.child(0).textContent;
    const whole = tabs[1].editor.state.doc.child(0).textContent === text && words.every((word) => text.includes(word));
    expect({ seed, label, text, whole }).toMatchObject({ whole: true });
    tabs.forEach(close);
  }
});

test("what another person types at an edge of a selected word is not replaced by the next letter", () => {
  const sam = open(page(LINE)), theo = open(page(LINE));
  select(sam, 6, 8);
  select(theo, 6);
  type(theo, "right ");
  select(theo, 14);
  type(theo, " about");
  send(theo, sam);
  type(sam, "by");
  expect(sam.editor.state.doc.child(0).textContent).toBe("Meet right by about noon.");
  [sam, theo].forEach(close);
});

test("another person presses Enter at the end of the line: the next word stays in this line", () => {
  const sam = open(page(LINE)), theo = open(page(LINE));
  select(sam, 1 + LINE.length);
  select(theo, 1 + LINE.length);
  commands.splitBlock(theo.editor.state, theo.editor.dispatch);
  type(theo, "Bring keys.");
  send(theo, sam);
  type(sam, " Sharp.");
  expect(desc(sam).block).toBe("Meet at noon. Sharp.");
  [sam, theo].forEach(close);
});
