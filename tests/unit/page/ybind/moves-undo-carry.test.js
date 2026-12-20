globalThis.ClipboardEvent ??= class ClipboardEvent extends Event {};

import * as Y from "../../../../src/vendor/yjs.vendor.js";
import { identityPlugin } from "../../../../src/page/model.js";
import { schema } from "../../../../src/page/schema.js";
import { state as pmState, view as pmView } from "../../../../src/vendor/prosemirror.vendor.js";
import { createPageDoc, createBridge, keepViewPos, seedFrom, docOf, walk, blocksFromYValue, authorKey, parseGoneIntents } from "../../../../src/page/ybind/index.js";
import { NET } from "../../../../src/page/ybind/layout.js";
import { createOriginIndex } from "../../../../src/page/ybind/origins.js";
import { createProjectionMap } from "../../../../src/page/ybind/projection-map.js";
import { yValueOf } from "../../../../src/page/ybind/provider.js";

const A = 300, B = 100, C = 200;

const seed = (blocks) => {
  const pd = createPageDoc(new Y.Doc());
  pd.ydoc.clientID = 1;
  seedFrom(pd, blocks);
  return Y.encodeStateAsUpdateV2(pd.ydoc);
};

const opened = [];
afterEach(() => {
  for (const { view, bridge, mount } of opened.splice(0)) {
    view.destroy();
    bridge.dispose();
    bridge.pd.ydoc.destroy();
    mount.remove();
  }
});

function open(update, client) {
  const doc = new Y.Doc();
  doc.clientID = client;
  Y.applyUpdateV2(doc, update);
  const pd = createPageDoc(doc);
  pd.ydoc.transact(() => pd.origins.set(authorKey(client), `T${client}`), NET);
  const stats = { groups: 0, mismatch: 0, renders: 0, first: null, proveWalks: true };
  const bridge = createBridge({ pd, stats, captureTimeout: 0 });
  const mount = document.body.appendChild(document.createElement("div"));
  const view = new pmView.EditorView(mount, {
    state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => bridge.dispatch(tr),
  });
  bridge.attach(view);
  const tab = { pd, bridge, stats, view, mount, client };
  opened.push(tab);
  return tab;
}

// A code swap (plugins/page.js): this copy's view and bridge go, and the next copy of the code
// binds the same document, as a new client (binding.js).
function swapCode(tab, meanwhile = () => {}) {
  tab.view.destroy();
  tab.bridge.dispose();
  tab.mount.remove();
  tab.pd.ydoc.clientID += 1000;
  meanwhile();
  const pd = createPageDoc(tab.pd.ydoc);
  const stats = { groups: 0, mismatch: 0, renders: 0, first: null, proveWalks: true };
  const bridge = createBridge({ pd, stats, captureTimeout: 0 });
  const mount = document.body.appendChild(document.createElement("div"));
  const view = new pmView.EditorView(mount, {
    state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => bridge.dispatch(tr),
  });
  bridge.attach(view);
  return Object.assign(tab, { pd, bridge, stats, view, mount });
}

const send = (from, to) => Y.applyUpdateV2(to.pd.ydoc, Y.encodeStateAsUpdateV2(from.pd.ydoc), NET);
const exchange = (tabs) => { for (const from of tabs) for (const to of tabs) if (to !== from) send(from, to); };
const settle = (tabs) => { exchange(tabs); exchange(tabs); };
const rows = (tab) => { const out = []; tab.view.state.doc.forEach((node) => out.push([node.attrs.id, node.type.name, node.textContent])); return out; };
const nested = (tab) => { const out = []; tab.view.state.doc.forEach((node) => out.push([node.attrs.id, node.attrs.parent ?? null, node.textContent])); return out; };
const spans = (tab, id) => {
  const out = [];
  tab.view.state.doc.forEach((node) => {
    if (node.attrs.id !== id) return;
    node.forEach((child) => out.push([child.text, child.marks.map((mark) => (mark.type.name === "link" ? `link:${mark.attrs.href}` : mark.type.name)).sort().join("+")]));
  });
  return out;
};
const reloaded = (pd) => {
  const doc = new Y.Doc();
  doc.clientID = 401;
  Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(pd.ydoc));
  return Object.entries(blocksFromYValue(yValueOf(doc))).sort((left, right) => (left[1].pos < right[1].pos ? -1 : 1)).map(([id, block]) => [id, block.t, block.c]);
};
const aside = (tab) => tab.bridge.recoverable.map((record) => record.blocks.flatMap((block) => block.runs).filter((run) => run.displaced).map((run) => run.text));
const agreed = (tabs, expected, words = []) => {
  for (const tab of tabs) {
    expect(tab.stats.mismatch).toBe(0);
    expect(tab.stats.walkMismatch ?? 0).toBe(0);
    expect(rows(tab)).toEqual(expected);
    expect(reloaded(tab.pd)).toEqual(expected);
    if (words.length) expect(aside(tab)).toEqual(words);
    else {
      expect(tab.bridge.recoverable).toEqual([]);
      expect(tab.bridge.notices).toEqual([]);
    }
    expect(() => createProjectionMap(walk(tab.pd), tab.pd.flow.length)).not.toThrow();
  }
  const states = tabs.map((tab) => JSON.stringify(tab.pd.flow.toDelta()));
  for (const state of states) expect(state).toBe(states[0]);
  return tabs.map((tab) => tab.bridge.notices.length);
};
const posIn = (tab, id, offset) => { let pos = null; tab.view.state.doc.forEach((node, at) => { if (node.attrs.id === id) pos = at + 1 + offset; }); return pos; };
const type = (tab, id, offset, chars) => tab.view.dispatch(tab.view.state.tr.insertText(chars, posIn(tab, id, offset)));
const erase = (tab, id, from, to) => tab.view.dispatch(tab.view.state.tr.delete(posIn(tab, id, from), posIn(tab, id, to)));
const mark = (tab, id, from, to, value) => tab.view.dispatch(tab.view.state.tr.addMark(posIn(tab, id, from), posIn(tab, id, to), value));

// Who the visible text is attributed to: the author token of the client its origin record resolves to.
const authorsOf = (tab, chars) => {
  const index = createOriginIndex(tab.pd.origins);
  const out = new Set();
  try {
    for (let it = tab.pd.flow._start; it; it = it.right) {
      if (it.deleted || !(it.content instanceof Y.ContentString)) continue;
      for (let offset = 0; offset < it.length; offset++) {
        if (!chars.includes(it.content.str[offset])) continue;
        const source = index.resolve({ client: it.id.client, clock: it.id.clock + offset });
        out.add(tab.pd.origins.get(authorKey(source.client)) ?? null);
      }
    }
  } finally {
    index.dispose();
  }
  return [...out];
};

const knownKeys = (pd) => {
  const kinds = new Set();
  for (const key of pd.origins.keys()) kinds.add(JSON.parse(key)[0]);
  parseGoneIntents(pd.gone, { strict: true });
  return [...kinds].sort();
};

const START = [{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }, { id: "r", text: "OMEGA" }];
const P = ["p", "paragraph", "ALPHA"], R = ["r", "paragraph", "OMEGA"];

for (const order of ["after the peer edit", "crossing the peer edit"]) {
  test(`Undo of a move ${order} carries words typed at the start, the middle and the end of the copy to the same places in the original`, () => {
    const update = seed(START);
    const a = open(update, A), b = open(update, B), c = open(update, C);
    const tabs = [a, b, c];
    expect(a.bridge.moveBlocks({ ids: ["q"], afterId: "r" })).toEqual({ status: "moved", ids: ["q"] });
    exchange(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);

    type(b, "q", 5, "789");
    type(b, "q", 2, "456");
    type(b, "q", 0, "123");
    if (order === "after the peer edit") send(b, a);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "123br456avo789"], R]);
    for (const tab of tabs) {
      expect(authorsOf(tab, "123456789")).toEqual([`T${B}`]);
      expect(knownKeys(tab.pd)).toEqual(["author", "boundary", "span"]);
    }

    expect(a.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "123br456avo789"]]);
    for (const tab of tabs) expect(authorsOf(tab, "123456789")).toEqual([`T${B}`]);

    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "123br456avo789"], R]);
  });
}

test("Undo of a move keeps the marks of words a peer typed inside bold text and inside a link", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  const link = schema.marks.link.create({ href: "https://example.com" });
  mark(a, "q", 1, 3, schema.marks.strong.create());
  mark(a, "q", 3, 5, link);
  a.bridge.um.clear();
  exchange(tabs);
  expect(spans(a, "q")).toEqual([["b", ""], ["ra", "strong"], ["vo", "link:https://example.com"]]);

  expect(a.bridge.moveBlocks({ ids: ["q"], afterId: "r" })).toEqual({ status: "moved", ids: ["q"] });
  exchange(tabs);
  type(b, "q", 2, "Y");
  b.view.dispatch(b.view.state.tr.insert(posIn(b, "q", 5), schema.text("Z", [link])));
  b.view.dispatch(b.view.state.tr.insert(posIn(b, "q", 7), schema.text("W")));
  exchange(tabs);
  const moved = [["b", ""], ["rYa", "strong"], ["vZo", "link:https://example.com"], ["W", ""]];
  for (const tab of tabs) expect(spans(tab, "q")).toEqual(moved);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "brYavZoW"], R]);
  for (const tab of tabs) expect(spans(tab, "q")).toEqual(moved);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "brYavZoW"]]);
  for (const tab of tabs) expect(spans(tab, "q")).toEqual(moved);
});

for (const order of ["after the peer edit", "crossing the peer edit"]) {
  test(`Undo of a move ${order} does not bring back text the peer deleted from the copy`, () => {
    const update = seed(START);
    const a = open(update, A), b = open(update, B), c = open(update, C);
    const tabs = [a, b, c];
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    exchange(tabs);
    erase(b, "q", 2, 4);
    type(b, "q", 1, "Y");
    exchange([b, c]);
    if (order === "after the peer edit") send(b, a);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bYro"], R]);

    expect(a.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "bYro"]]);

    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bYro"], R]);
  });
}

test("Undo of two moves in a row carries the peer words back each time, and a word typed between the two Undos follows the block when Redo moves it again", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B), c = open(update, C);
  const tabs = [a, b, c];
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  a.bridge.moveBlocks({ ids: ["q"], afterId: null });
  exchange(tabs);
  agreed(tabs, [["q", "paragraph", "bravo"], P, R]);

  type(b, "q", 3, "Y");
  type(b, "r", 5, "!");
  type(c, "p", 0, "?");
  exchange(tabs);
  agreed(tabs, [["q", "paragraph", "braYvo"], ["p", "paragraph", "?ALPHA"], ["r", "paragraph", "OMEGA!"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["p", "paragraph", "?ALPHA"], ["r", "paragraph", "OMEGA!"], ["q", "paragraph", "braYvo"]]);

  type(c, "q", 6, "Z");
  exchange(tabs);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["p", "paragraph", "?ALPHA"], ["q", "paragraph", "braYvoZ"], ["r", "paragraph", "OMEGA!"]]);
  for (const tab of tabs) {
    expect(authorsOf(tab, "Y")).toEqual([`T${B}`]);
    expect(authorsOf(tab, "Z")).toEqual([`T${C}`]);
  }

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["p", "paragraph", "?ALPHA"], ["r", "paragraph", "OMEGA!"], ["q", "paragraph", "braYvoZ"]]);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["q", "paragraph", "braYvoZ"], ["p", "paragraph", "?ALPHA"], ["r", "paragraph", "OMEGA!"]]);
  for (const tab of tabs) {
    expect(authorsOf(tab, "Y")).toEqual([`T${B}`]);
    expect(authorsOf(tab, "Z")).toEqual([`T${C}`]);
  }

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["p", "paragraph", "?ALPHA"], ["r", "paragraph", "OMEGA!"], ["q", "paragraph", "braYvoZ"]]);
  for (const tab of tabs) {
    expect(authorsOf(tab, "Y")).toEqual([`T${B}`]);
    expect(authorsOf(tab, "Z")).toEqual([`T${C}`]);
  }
});

test("Undo of a move of several blocks carries the peer words back into each of them", () => {
  const update = seed([{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }, { id: "s", text: "sierra" }, { id: "r", text: "OMEGA" }]);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  expect(a.bridge.moveBlocks({ ids: ["q", "s"], afterId: "r" })).toEqual({ status: "moved", ids: ["q", "s"] });
  exchange(tabs);
  type(b, "q", 5, "Y");
  type(b, "s", 0, "Z");
  exchange(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoY"], ["s", "paragraph", "Zsierra"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoY"], ["s", "paragraph", "Zsierra"], R]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoY"], ["s", "paragraph", "Zsierra"]]);
});

test("Undo of a move of a toggle carries the peer words back into the toggle and its child", () => {
  const update = seed([
    { id: "t", t: "toggle", text: "Summary", attrs: { open: true } },
    { id: "k", text: "child", attrs: { parent: "t" } },
    { id: "r", text: "OMEGA" },
  ]);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  expect(a.bridge.moveBlocks({ ids: ["t"], afterId: "r" })).toEqual({ status: "moved", ids: ["t", "k"] });
  exchange(tabs);
  type(b, "t", 7, "!");
  type(b, "k", 2, "Y");
  exchange(tabs);
  for (const tab of tabs) expect(nested(tab)).toEqual([["r", null, "OMEGA"], ["t", null, "Summary!"], ["k", "t", "chYild"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["t", "toggle", "Summary!"], ["k", "paragraph", "chYild"], R]);
  for (const tab of tabs) expect(nested(tab)).toEqual([["t", null, "Summary!"], ["k", "t", "chYild"], ["r", null, "OMEGA"]]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [R, ["t", "toggle", "Summary!"], ["k", "paragraph", "chYild"]]);
  for (const tab of tabs) expect(nested(tab)).toEqual([["r", null, "OMEGA"], ["t", null, "Summary!"], ["k", "t", "chYild"]]);
});

test("the owner's typing into the copy is its own step, undone before the move, and the peer words survive both", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  exchange(tabs);
  type(a, "q", 5, "X");
  type(b, "q", 0, "Y");
  exchange(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "YbravoX"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "Ybravo"]]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "Ybravo"], R]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "Ybravo"]]);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "YbravoX"]]);
});

test("Redo of the move keeps what the peer deleted from the restored original, a carried word and old text, and a new word follows the moved block", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B), c = open(update, C);
  const tabs = [a, b, c];
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  exchange(tabs);
  type(b, "q", 2, "Y");
  type(b, "q", 6, "K");
  exchange(tabs);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "brYavoK"], R]);

  type(c, "q", 0, "Z");
  erase(b, "q", 2, 3);
  exchange(tabs);
  erase(b, "q", 3, 4);
  exchange(tabs);
  agreed(tabs, [P, ["q", "paragraph", "ZbrvoK"], R]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "ZbrvoK"]]);
  for (const tab of tabs) expect(authorsOf(tab, "K")).toEqual([`T${B}`]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "ZbrvoK"], R]);
  for (const tab of tabs) {
    expect(authorsOf(tab, "Z")).toEqual([`T${C}`]);
    expect(authorsOf(tab, "K")).toEqual([`T${B}`]);
  }
});

test("words from a tab that was away during the Undo are carried once when it comes back, and its own later typing follows them", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B), c = open(update, C);
  const tabs = [a, b, c];
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  exchange(tabs);
  type(c, "q", 5, "123");
  expect(a.bridge.undo()).toBe(true);
  settle([a, b]);
  agreed([a, b], [P, ["q", "paragraph", "bravo"], R]);
  type(b, "q", 0, "B");
  type(c, "q", 8, " 45");
  settle([a, b]);

  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "Bbravo123 45"], R]);
  for (const tab of tabs) expect(authorsOf(tab, "12345")).toEqual([`T${C}`]);

  type(c, "q", 12, "!");
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "Bbravo123 45!"], R]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "Bbravo123 45!"]]);
  for (const tab of tabs) expect(authorsOf(tab, "12345")).toEqual([`T${C}`]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "Bbravo123 45!"], R]);
});

test("words typed into the restored original that reach the owner after its Redo follow the moved block once, and stay through the next Undo", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  exchange(tabs);
  expect(a.bridge.undo()).toBe(true);
  exchange(tabs);
  type(b, "q", 5, "!");
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo!"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravo!"], R]);
  for (const tab of tabs) expect(authorsOf(tab, "!")).toEqual([`T${B}`]);
});

test("Redo returns a carried word to the place it was typed, ahead of the owner's own later typing", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  exchange(tabs);
  type(b, "q", 5, "Y");
  exchange(tabs);
  type(a, "q", 6, "X");
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoYX"]]);

  expect(a.bridge.undo()).toBe(true);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoY"], R]);

  expect(a.bridge.redo()).toBe(true);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoYX"]]);
  for (const tab of tabs) expect(authorsOf(tab, "Y")).toEqual([`T${B}`]);
});

test("a peer's word typed during a move follows the moved block, and Redo of the move brings it along with what reached the original after the Undo", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);

  type(b, "q", 0, "W");
  settle(tabs);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "WbravoX"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "WbravoX"], R]);
});

test("the typing tab's own Undo follows its word to where the move's Undo carried it, and leaves its older edit for the next Undo", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  const marked = ["p", "paragraph", "ALPHA!"], carried = ["q", "paragraph", "bravoY"], bare = ["q", "paragraph", "bravo"];
  type(b, "p", 5, "!");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  type(b, "q", 5, "Y");
  settle(tabs);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [marked, carried, R]);

  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [marked, bare, R]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, bare, R]);
  expect(b.bridge.undo()).toBe(false);
  expect(b.bridge.redo()).toBe(true);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [marked, carried, R]);
  for (const tab of tabs) expect(authorsOf(tab, "Y")).toEqual([`T${B}`]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [marked, R, carried]);
  for (const tab of tabs) expect(authorsOf(tab, "Y")).toEqual([`T${B}`]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [marked, carried, R]);
});

test("after a code swap, the tab whose Undo retired a copy still carries a peer's late words out of it, and its Redo and Undo still move them", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B), c = open(update, C);
  const tabs = [a, b, c];
  expect(a.bridge.moveBlocks({ ids: ["q"], afterId: "r" })).toEqual({ status: "moved", ids: ["q"] });
  exchange(tabs);
  type(b, "q", 5, "789");
  expect(a.bridge.undo()).toBe(true);
  send(b, a);
  swapCode(a);
  // The peer typed this before it heard of the Undo, and it reaches the new copy of the code.
  type(b, "q", 0, "123");
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "123bravo789"], R]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "123bravo789"]]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "123bravo789"], R]);
  for (const tab of tabs) expect(authorsOf(tab, "123789")).toEqual([`T${B}`]);
});

test("a peer's words that reach the document while no copy of the code listens are carried when the next copy attaches", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B), c = open(update, C);
  const tabs = [a, b, c];
  expect(a.bridge.moveBlocks({ ids: ["q"], afterId: "r" })).toEqual({ status: "moved", ids: ["q"] });
  exchange(tabs);
  type(b, "q", 5, "789");
  expect(a.bridge.undo()).toBe(true);
  send(b, a);
  swapCode(a, () => {
    type(b, "q", 0, "123");
    send(b, a);
  });
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "123bravo789"], R]);
  for (const tab of tabs) expect(authorsOf(tab, "123789")).toEqual([`T${B}`]);
});

const reopen = (tab, client) => {
  const update = Y.encodeStateAsUpdateV2(tab.pd.ydoc);
  const at = opened.indexOf(tab);
  opened.splice(at, 1);
  tab.view.destroy();
  tab.bridge.dispose();
  tab.pd.ydoc.destroy();
  tab.mount.remove();
  return open(update, client);
};

test("the mover's Undo after the typist carried its word shows the word once, and the typist's Undo and Redo then take it out and bring it back once", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  for (const tab of tabs) expect(authorsOf(tab, "X")).toEqual([`T${B}`]);

  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravo"], R]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);

  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  for (const tab of tabs) expect(authorsOf(tab, "X")).toEqual([`T${B}`]);
});

test("the typist's Undo of a carried word takes it out on both tabs, and the mover's Undo of the move does not bring it back", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravo"], R]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
});

test("a carried run typed in two steps comes out one step per Undo, newest first, and goes back one step per Redo", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  b.bridge.um.stopCapturing();
  type(b, "q", 6, "Y");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoXY"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoXY"]]);
});

test("a word the typist undid before the move is not copied, and its Redo brings it back in the moved paragraph, where Undo and Redo still work", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  expect(b.bridge.undo()).toBe(true);
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);
});

test("a replacement typed during a move follows the moved block whole, with its marks, and the typist's Undo puts back the letters it replaced", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  mark(a, "q", 1, 3, schema.marks.strong.create());
  a.bridge.um.clear();
  exchange(tabs);
  erase(b, "q", 2, 4);
  type(b, "q", 2, "X");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "brXo"]]);
  for (const tab of tabs) expect(spans(tab, "q")).toEqual([["b", ""], ["rX", "strong"], ["o", ""]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bro"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  for (const tab of tabs) expect(spans(tab, "q")).toEqual([["b", ""], ["ra", "strong"], ["vo", ""]]);
  expect(b.bridge.redo()).toBe(true);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "brXo"]]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "brXo"], R]);
});

test("after a code swap, the typist's Undo and Redo of a word it carried still take out and bring back both of its copies", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  swapCode(b);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravo"], R]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
});

test("a peer's move that reaches the typist while no copy of the code listens carries its word when the next copy attaches, into its own history", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  type(b, "q", 5, "X");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  swapCode(b, () => send(a, b));
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"]]);
});

test("a word whose tab closed before a peer moved its paragraph stays aside for Recover: no open tab carries it", () => {
  const update = seed(START);
  let b = open(update, B);
  const a = open(update, A);
  type(b, "q", 5, "X");
  b = reopen(b, B + 1);
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle([a, b]);
  expect(agreed([a, b], [P, R, ["q", "paragraph", "bravo"]], [["X"]])).toEqual([0, 0]);
});

test("a carried word a third tab's new paragraph cut into goes back into the moved paragraph, and the typist's Undo still takes it out", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B), c = open(update, C);
  const tabs = [a, b, c];
  type(a, "q", 5, "X");
  b.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  send(b, c);
  send(b, a);
  expect(rows(a)).toEqual([P, R, ["q", "paragraph", "bravoX"]]);
  c.view.dispatch(c.view.state.tr.split(posIn(c, "q", 5)));
  const fresh = rows(c)[3][0];
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"], [fresh, "paragraph", ""]]);
  expect(a.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"], [fresh, "paragraph", ""]]);
  expect(a.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoX"], [fresh, "paragraph", ""]]);
});

test("a letter restored by Undo before a move stays inside the carried word, and an undone replacement Redone after a move drops the replaced letters", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  const tabs = [a, b];
  exchange(tabs);
  type(b, "q", 5, "There");
  erase(b, "q", 9, 10);
  expect(b.bridge.undo()).toBe(true);
  type(b, "q", 10, "!");
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoThere!"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravoThere"]]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [P, R, ["q", "paragraph", "bravo"]]);

  b.view.dispatch(b.view.state.tr.insertText("X", posIn(b, "q", 2), posIn(b, "q", 4)));
  expect(b.bridge.undo()).toBe(true);
  a.bridge.moveBlocks({ ids: ["q"], afterId: null });
  settle(tabs);
  agreed(tabs, [["q", "paragraph", "bravo"], P, R]);
  expect(b.bridge.redo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["q", "paragraph", "brXo"], P, R]);
  expect(b.bridge.undo()).toBe(true);
  settle(tabs);
  agreed(tabs, [["q", "paragraph", "bravo"], P, R]);
});

test("a second move before the carry round trip, or a winning concurrent move arriving second, carries the typist's edit once without Recover duplicates", () => {
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    const tabs = [a, b];
    exchange(tabs);
    b.view.dispatch(b.view.state.tr.insertText("X", posIn(b, "q", 2), posIn(b, "q", 4)));
    const sv0 = Y.encodeStateVector(b.pd.ydoc);
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    const move1 = Y.encodeStateAsUpdateV2(a.pd.ydoc, sv0);
    const sv1 = Y.encodeStateVector(a.pd.ydoc);
    a.bridge.moveBlocks({ ids: ["q"], afterId: null });
    const move2 = Y.encodeStateAsUpdateV2(a.pd.ydoc, sv1);
    Y.applyUpdateV2(b.pd.ydoc, move1, NET);
    Y.applyUpdateV2(b.pd.ydoc, move2, NET);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "brXo"], P, R]);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravo"], P, R]);
  }
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B), c = open(update, C);
    const tabs = [a, b, c];
    exchange(tabs);
    type(b, "q", 5, " hello");
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    c.bridge.moveBlocks({ ids: ["q"], afterId: null });
    send(a, b);
    send(c, b);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravo hello"], P, R]);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravo"], P, R]);
  }
});

test("a typist writing in the middle of a paragraph keeps the caret in place when a peer moves the paragraph", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  exchange([a, b]);
  b.view.dispatch(b.view.state.tr.setSelection(pmState.TextSelection.create(b.view.state.doc, posIn(b, "q", 2))));
  b.view.dispatch(b.view.state.tr.insertText("XY"));
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  send(a, b);
  b.view.dispatch(b.view.state.tr.insertText("Z"));
  settle([a, b]);
  agreed([a, b], [P, R, ["q", "paragraph", "brXYZavo"]]);
});

test("undoing a prepended carried step keeps the earlier carried step's bold or unbolded formatting", () => {
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    const tabs = [a, b];
    mark(b, "q", 1, 3, schema.marks.strong.create());
    b.bridge.um.clear();
    type(b, "q", 2, "1");
    type(b, "q", 2, "2");
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    settle(tabs);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "br1avo"]]);
    for (const tab of tabs) expect(spans(tab, "q")).toEqual([["br", ""], ["1", "strong"], ["avo", ""]]);
  }
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    const tabs = [a, b];
    mark(b, "q", 0, 5, schema.marks.strong.create());
    settle(tabs);
    b.bridge.um.clear();
    b.view.dispatch(b.view.state.tr.removeMark(posIn(b, "q", 1), posIn(b, "q", 3), schema.marks.strong));
    type(b, "q", 2, "1");
    type(b, "q", 2, "2");
    a.bridge.moveBlocks({ ids: ["q"], afterId: null });
    settle(tabs);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "br1avo"], P, R]);
    for (const tab of tabs) expect(spans(tab, "q")).toEqual([["br", "strong"], ["1", ""], ["avo", "strong"]]);
  }
});

test("an open tab's word with no Undo step stays aside for Recover instead of carrying without Undo", () => {
  const update = seed(START);
  const a = open(update, A), b = open(update, B);
  type(b, "q", 5, "X");
  b.bridge.um.clear();
  a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
  settle([a, b]);
  expect(agreed([a, b], [P, R, ["q", "paragraph", "bravo"]], [["X"]])).toEqual([0, 1]);
});

test("unseen typing into an empty paragraph follows a peer's move to the start of the empty moved copy, with Undo, while a wiped non-empty paragraph stays in Recover", () => {
  {
    const EMPTY_START = [{ id: "p", text: "ALPHA" }, { id: "e", text: "" }, { id: "r", text: "OMEGA" }];
    const update = seed(EMPTY_START);
    const a = open(update, A), b = open(update, B), c = open(update, C);
    const tabs = [a, b, c];
    exchange(tabs);
    type(b, "e", 0, "first");
    mark(b, "e", 0, 5, schema.marks.strong.create());
    type(c, "e", 0, "second");
    a.bridge.moveBlocks({ ids: ["e"], afterId: "r" });
    send(a, b);
    send(b, c);
    settle(tabs);
    agreed(tabs, [P, R, ["e", "paragraph", "firstsecond"]]);
    for (const tab of tabs) expect(spans(tab, "e")).toEqual([["first", "strong"], ["second", ""]]);
    expect(c.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, R, ["e", "paragraph", "first"]]);
    // Pressing Undo once on B unbolds carried "first" before A undoes the move, and Redo re-bolds it.
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, R, ["e", "paragraph", "first"]]);
    for (const tab of tabs) expect(spans(tab, "e")).toEqual([["first", ""]]);
    expect(b.bridge.redo()).toBe(true);
    settle(tabs);
    for (const tab of tabs) expect(spans(tab, "e")).toEqual([["first", "strong"]]);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["e", "paragraph", "first"], R]);
    for (const tab of tabs) expect(spans(tab, "e")).toEqual([["first", "strong"]]);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    for (const tab of tabs) expect(spans(tab, "e")).toEqual([["first", ""]]);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["e", "paragraph", ""], R]);
    expect(b.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["e", "paragraph", "first"], R]);
    // Backspacing a carried word in a moved copy fires no false recovery notice and leaves Recover empty.
    expect(a.bridge.redo()).toBe(true);
    settle(tabs);
    erase(b, "e", 0, 5);
    settle(tabs);
    agreed(tabs, [P, R, ["e", "paragraph", ""]]);
  }
  {
    // A paragraph that held text earlier, was cleared and settled, and is now blank still carries unseen typing.
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    const tabs = [a, b];
    exchange(tabs);
    erase(a, "q", 0, 5);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", ""], R]);
    type(b, "q", 0, "fresh");
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "fresh"]]);
    erase(b, "q", 0, 5);
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", ""]]);
  }
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    exchange([a, b]);
    a.view.dispatch(a.view.state.tr.delete(posIn(a, "q", 0), posIn(a, "q", 5)));
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    type(b, "q", 2, "X");
    settle([a, b]);
    expect(agreed([a, b], [P, R, ["q", "paragraph", ""]], [["X"]])).toEqual([0, 1]);
  }
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    exchange([a, b]);
    a.view.dispatch(a.view.state.tr.delete(posIn(a, "q", 0), posIn(a, "q", 5)));
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    type(b, "q", 0, "X");
    settle([a, b]);
    expect(agreed([a, b], [P, R, ["q", "paragraph", ""]], [["X"]])).toEqual([0, 1]);
  }
});

test("seen typing followed by a peer's move or concurrent Undo comes out on the typist's Undo, returns on Redo, and survives the mover's Undo", () => {
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    const tabs = [a, b];
    exchange(tabs);
    type(b, "q", 5, "X");
    send(b, a);
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    a.bridge.moveBlocks({ ids: ["q"], afterId: null });
    send(a, b);
    agreed(tabs, [["q", "paragraph", "bravoX"], P, R]);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravo"], P, R]);
    expect(b.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravoX"], P, R]);
    expect(a.bridge.undo()).toBe(true);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bravoX"], R]);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bravo"], R]);
  }
  {
    const update = seed(START);
    const a = open(update, A), b = open(update, B), c = open(update, C);
    const tabs = [a, b, c];
    exchange(tabs);
    type(b, "q", 5, "X");
    send(b, a);
    send(b, c);
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    c.bridge.moveBlocks({ ids: ["q"], afterId: null });
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravo"], P, R]);
    expect(b.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [["q", "paragraph", "bravoX"], P, R]);
  }
  {
    // Single-tab typing followed by moving that same block and pressing Undo once keeps the tab's typing.
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    const tabs = [a, b];
    exchange(tabs);
    type(a, "q", 5, " hello");
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "bravo hello"]]);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bravo hello"], R]);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bravo"], R]);
    expect(a.bridge.redo()).toBe(true);
    expect(a.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, R, ["q", "paragraph", "bravo hello"]]);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [P, ["q", "paragraph", "bravo hello"], R]);
  }
  {
    // Mover Redo never resurrects a word the typist already undid, even if the typist tab is offline or closed.
    const update = seed(START);
    const a = open(update, A), b = open(update, B);
    exchange([a, b]);
    type(b, "q", 5, "X");
    send(b, a);
    a.bridge.moveBlocks({ ids: ["q"], afterId: "r" });
    expect(a.bridge.undo()).toBe(true);
    expect(b.bridge.undo()).toBe(true);
    settle([a, b]);
    agreed([a, b], [P, ["q", "paragraph", "bravo"], R]);
    expect(a.bridge.redo()).toBe(true);
    expect(rows(a)).toEqual([P, R, ["q", "paragraph", "bravo"]]);
    expect(a.bridge.recoverable).toEqual([]);
  }
  {
    // Concurrent two-hop move Undos deduplicate immediately on arrival and across Mover Redo -> Backspace -> Mover Undo.
    const FOUR = [{ id: "p", text: "alpha" }, { id: "q", text: "bravo" }, { id: "r", text: "charlie" }, { id: "s", text: "delta" }];
    const FP = ["p", "paragraph", "alpha"], FQ = ["q", "paragraph", "bravo"], FS = ["s", "paragraph", "delta"];
    const update = seed(FOUR);
    const a = open(update, A), b = open(update, B), c = open(update, C), d = open(update, 400);
    const tabs = [a, b, c, d];
    a.bridge.moveBlocks({ ids: ["r"], afterId: "s" });
    b.bridge.moveBlocks({ ids: ["r"], afterId: null });
    send(b, c);
    send(a, c);
    b.bridge.moveBlocks({ ids: ["r"], afterId: "p" });
    type(c, "r", 7, "{C5}");
    send(b, a);
    send(c, d);
    expect(a.bridge.undo()).toBe(true);
    send(d, b);
    expect(b.bridge.undo()).toBe(true);
    expect(b.bridge.undo()).toBe(true);
    // Arrival of A's carry at B before B returns to A already drops the higher-client duplicate.
    exchange(tabs);
    send(a, b);
    expect(rows(b)).toEqual([FP, FQ, ["r", "paragraph", "charlie{C5}"], FS]);
    settle(tabs);
    agreed(tabs, [FP, FQ, ["r", "paragraph", "charlie{C5}"], FS]);
    expect(a.bridge.redo()).toBe(true);
    settle(tabs);
    agreed(tabs, [FP, FQ, FS, ["r", "paragraph", "charlie{C5}"]]);
    erase(c, "r", 7, 11);
    settle(tabs);
    agreed(tabs, [FP, FQ, FS, ["r", "paragraph", "charlie"]]);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [FP, FQ, ["r", "paragraph", "charlie"], FS]);
  }
  {
    // If A Redoes before receiving B's concurrent carry into orig_r, Backspacing in A's copy still mirrors on A's next Undo.
    const FOUR = [{ id: "p", text: "alpha" }, { id: "q", text: "bravo" }, { id: "r", text: "charlie" }, { id: "s", text: "delta" }];
    const FP = ["p", "paragraph", "alpha"], FQ = ["q", "paragraph", "bravo"], FS = ["s", "paragraph", "delta"];
    const update = seed(FOUR);
    const a = open(update, A), b = open(update, B), c = open(update, C), d = open(update, 400);
    const tabs = [a, b, c, d];
    a.bridge.moveBlocks({ ids: ["r"], afterId: "s" });
    b.bridge.moveBlocks({ ids: ["r"], afterId: null });
    send(b, c);
    send(a, c);
    b.bridge.moveBlocks({ ids: ["r"], afterId: "p" });
    type(c, "r", 7, "{C5}");
    send(b, a);
    send(c, d);
    expect(a.bridge.undo()).toBe(true);
    send(c, a);
    expect(a.bridge.redo()).toBe(true);
    send(d, b);
    expect(b.bridge.undo()).toBe(true);
    expect(b.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [FP, FQ, FS, ["r", "paragraph", "charlie{C5}"]]);
    erase(c, "r", 7, 11);
    settle(tabs);
    agreed(tabs, [FP, FQ, FS, ["r", "paragraph", "charlie"]]);
    expect(a.bridge.undo()).toBe(true);
    settle(tabs);
    agreed(tabs, [FP, FQ, ["r", "paragraph", "charlie"], FS]);
  }
});
