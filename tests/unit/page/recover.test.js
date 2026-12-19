globalThis.ClipboardEvent ??= class ClipboardEvent extends Event {};

import { jest } from "@jest/globals";
import * as Y from "../../../src/vendor/yjs.vendor.js";
import { identityPlugin } from "../../../src/page/model.js";
import { state as pmState, view as pmView } from "../../../src/vendor/prosemirror.vendor.js";
import { createPageDoc, createBridge, keepViewPos, seedFrom, docOf, walk, authorKey } from "../../../src/page/ybind/index.js";
import { NET } from "../../../src/page/ybind/layout.js";
import { createRecoverList, REPLACED_NOTE, REPLACED_META, DOWNLOAD_LABEL, DISMISS_LABEL } from "../../../src/page/recover.js";
import { deepActiveElement } from "../../../src/dom/active-element.js";

const run = (text, displaced, author = null) => ({ kind: "text", text, displaced, baseline: !displaced, author });
const record = (source, runs, type = "paragraph") => ({ source, revision: `rev-${source}`, blockId: "q", type, blocks: [{ id: "q", type, runs }] });

function fakeBinding() {
  let listener = null;
  return {
    restore: jest.fn(() => ({ status: "restored", id: "recovered:1.4" })),
    dismiss: jest.fn(),
    subscribeRecovery(fn) { listener = fn; fn({ recoverable: [], notices: [] }); return () => { listener = null; }; },
    push(snapshot) { listener?.(snapshot); },
    get listening() { return listener !== null; },
  };
}

const mounts = [];
const mountList = (options) => {
  const mount = document.body.appendChild(document.createElement("div"));
  const list = createRecoverList({ mount, ...options });
  mounts.push({ mount, list });
  const root = mount.querySelector('clay-editor-ui[data-clay-ui="blockeditor-recover"]').shadowRoot;
  return { mount, list, button: root.querySelector(".blockeditor-recover"), panel: root.querySelector(".blockeditor-recover-panel") };
};
const buttonIn = (root, label) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);

afterEach(() => {
  for (const { mount, list } of mounts.splice(0)) { list.destroy(); mount.remove(); }
  jest.useRealTimers();
});

test("the button appears only when something is recoverable, and the panel lists each record with its displaced text marked", () => {
  const binding = fakeBinding();
  const { button, panel } = mountList({ binding, ownTokens: ["tok-a"] });
  expect(button.hidden).toBe(true);
  binding.push({ recoverable: [record("1.4", [run("bra", false), run("!Z", true, "tok-a")]), record("2.9", [run("note", true, "tok-b")], "heading")], notices: [] });
  expect(button.hidden).toBe(false);
  expect(button.textContent).toBe("Recover changes (2)");
  button.click();
  expect(panel.hidden).toBe(false);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  const rows = panel.querySelectorAll(".blockeditor-recover-row");
  expect(rows).toHaveLength(2);
  expect(rows[0].querySelector(".blockeditor-recover-meta").textContent).toBe("Paragraph · You");
  expect(rows[0].querySelector(".blockeditor-recover-text").innerHTML).toBe("bra<mark>!Z</mark>");
  expect(rows[1].querySelector(".blockeditor-recover-meta").textContent).toBe("Heading · Another editor");
  expect(deepActiveElement()).toBe(rows[0].querySelector("button"));
});

test("Restore passes the record's source and revision, and reports the restored block", () => {
  const binding = fakeBinding();
  const onRestored = jest.fn();
  const { button, panel } = mountList({ binding, onRestored });
  binding.push({ recoverable: [record("1.4", [run("x", true)])], notices: [] });
  button.click();
  buttonIn(panel, "Restore").click();
  expect(binding.restore).toHaveBeenCalledWith("1.4", "rev-1.4");
  expect(onRestored).toHaveBeenCalledWith("recovered:1.4");
  binding.push({ recoverable: [], notices: [] });
  expect(button.hidden).toBe(true);
  expect(panel.hidden).toBe(true);
});

test("a stale Restore is reported and nothing else happens", () => {
  const binding = fakeBinding();
  binding.restore.mockReturnValueOnce({ status: "stale", notice: null });
  const onRestored = jest.fn(), onStale = jest.fn();
  const { button, panel } = mountList({ binding, onRestored, onStale });
  binding.push({ recoverable: [record("1.4", [run("x", true)])], notices: [] });
  button.click();
  buttonIn(panel, "Restore").click();
  expect(onStale).toHaveBeenCalledWith({ status: "stale", notice: null });
  expect(onRestored).not.toHaveBeenCalled();
});

test("Escape closes the panel and returns focus to the button", () => {
  const binding = fakeBinding();
  const { button, panel } = mountList({ binding });
  binding.push({ recoverable: [record("1.4", [run("x", true)])], notices: [] });
  button.click();
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(panel.hidden).toBe(true);
  expect(deepActiveElement()).toBe(button);
});

test("destroy unsubscribes and removes the button and panel", () => {
  const binding = fakeBinding();
  const { mount, list } = mountList({ binding });
  mounts.pop();
  list.destroy();
  mount.remove();
  expect(binding.listening).toBe(false);
  expect(mount.querySelector('clay-editor-ui[data-clay-ui="blockeditor-recover"]')).toBeNull();
});

test("with a real binding, a peer's text kept aside by a block delete is listed and Restore brings it back", () => {
  const seed = createPageDoc(new Y.Doc());
  seed.ydoc.clientID = 1;
  seedFrom(seed, [{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }, { id: "r", text: "OMEGA" }]);
  const tab = (client, token) => {
    const doc = new Y.Doc();
    doc.clientID = client;
    Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(seed.ydoc));
    const pd = createPageDoc(doc);
    pd.origins.set(authorKey(client), token);
    const bridge = createBridge({ pd, captureTimeout: 0, authorToken: token });
    const mount = document.body.appendChild(document.createElement("div"));
    const view = new pmView.EditorView(mount, {
      state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
      dispatchTransaction: (tr) => bridge.dispatch(tr),
    });
    bridge.attach(view);
    return { pd, bridge, view, mount };
  };
  const a = tab(300, "tok-a"), b = tab(200, "tok-b");
  const caretIn = (t, id, offset) => {
    let at = null;
    t.view.state.doc.forEach((node, pos) => { if (node.attrs.id === id) at = pos + 1 + offset; });
    t.view.dispatch(t.view.state.tr.setSelection(pmState.TextSelection.create(t.view.state.doc, at)));
  };
  let from = null, to = null;
  a.view.state.doc.forEach((node, pos) => { if (node.attrs.id === "q") { from = pos; to = pos + node.nodeSize; } });
  a.view.dispatch(a.view.state.tr.delete(from, to));
  caretIn(b, "q", 2);
  b.view.dispatch(b.view.state.tr.insertText("Z"));
  Y.applyUpdateV2(a.pd.ydoc, Y.encodeStateAsUpdateV2(b.pd.ydoc), NET);
  Y.applyUpdateV2(b.pd.ydoc, Y.encodeStateAsUpdateV2(a.pd.ydoc), NET);

  const restored = [];
  const { button, panel } = mountList({ binding: a.bridge, ownTokens: ["tok-a"], onRestored: (id) => restored.push(id) });
  expect(button.textContent).toBe("Recover changes (1)");
  button.click();
  expect(panel.querySelector(".blockeditor-recover-meta").textContent).toBe("Paragraph · Another editor");
  expect(panel.querySelector("mark").textContent).toBe("Z");
  buttonIn(panel, "Restore").click();
  expect(restored).toHaveLength(1);
  const texts = [];
  a.view.state.doc.forEach((node) => texts.push(node.textContent));
  expect(texts.some((text) => text.includes("Z"))).toBe(true);
  expect(button.hidden).toBe(true);
  for (const t of [a, b]) { t.view.destroy(); t.bridge.dispose(); t.mount.remove(); }
});

// A source of kept copies, as the page wires it: rows come and go, and each action is the source's.
function fakeCopies() {
  let listener = null;
  return {
    rows: [],
    refresh: jest.fn(),
    dismiss: jest.fn(async () => {}),
    download: jest.fn(() => true),
    subscribe(fn) { listener = fn; fn(this.rows); return () => { listener = null; }; },
    push(rows) { this.rows = rows; listener?.(rows); },
    get listening() { return listener !== null; },
  };
}
const copyRow = (id, blocks, html = null) => ({ id, revision: 1, at: Date.UTC(2026, 11, 18, 14, 2), reason: "changed-outside", blocks, html });

test("kept copies count beside moved typing, and a row offers Download only with the earlier file, and Dismiss", async () => {
  const binding = fakeBinding();
  const copies = fakeCopies();
  const { list, button, panel } = mountList({ binding, view: { editable: false, isDestroyed: false } });
  list.attachCopies(copies);
  binding.push({ recoverable: [record("1.4", [run("x", true)])], notices: [] });
  copies.push([copyRow("c1", [{ id: "p", text: "typed before the change", after: null }], "<!DOCTYPE html><html></html>"), copyRow("c2", [{ id: "q", text: "second", after: "p" }])]);
  expect(button.textContent).toBe("Recover changes (3)");
  button.click();
  expect(copies.refresh).toHaveBeenCalled();
  expect([...panel.querySelectorAll(".blockeditor-recover-note")].map((note) => note.textContent)).toContain(REPLACED_NOTE);
  const rows = [...panel.querySelectorAll("[data-copy]")];
  expect(rows).toHaveLength(2);
  expect(rows[0].querySelector(".blockeditor-recover-meta").textContent.startsWith(REPLACED_META)).toBe(true);
  expect(rows[0].querySelector(".blockeditor-recover-text").textContent).toBe("typed before the change");
  expect(buttonIn(rows[0], "Restore")).toBeUndefined();
  expect(buttonIn(rows[1], DOWNLOAD_LABEL)).toBeUndefined();
  buttonIn(rows[0], DOWNLOAD_LABEL).click();
  expect(copies.download).toHaveBeenCalledWith(copies.rows[0]);
  buttonIn(rows[1], DISMISS_LABEL).click();
  expect(copies.dismiss).toHaveBeenCalledWith(copies.rows[1]);
  copies.push([]);
  expect(button.textContent).toBe("Recover changes (1)");
});

test("Restore puts kept words back after their old neighbour, or at the end, as one step Undo takes out", async () => {
  const seed = createPageDoc(new Y.Doc());
  seed.ydoc.clientID = 1;
  seedFrom(seed, [{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }]);
  const doc = new Y.Doc();
  doc.clientID = 300;
  Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(seed.ydoc));
  const pd = createPageDoc(doc);
  pd.origins.set(authorKey(300), "tok-a");
  const bridge = createBridge({ pd, captureTimeout: 0, authorToken: "tok-a" });
  const host = document.body.appendChild(document.createElement("div"));
  const view = new pmView.EditorView(host, {
    state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => bridge.dispatch(tr),
  });
  bridge.attach(view);
  const texts = () => { const out = []; view.state.doc.forEach((node) => out.push(node.textContent)); return out; };
  const copies = fakeCopies();
  const { list, button, panel } = mountList({ binding: fakeBinding(), view });
  list.attachCopies(copies);
  copies.push([copyRow("c1", [
    { id: "gone", text: "lost one\nlost two", after: "p" },
    { id: "x", text: "after the lost block", after: "gone" },
    { id: "y", text: "neighbour deleted", after: "nowhere" },
  ])]);
  button.click();
  const restore = buttonIn(panel.querySelector("[data-copy]"), "Restore");
  restore.click();
  restore.click();
  await Promise.resolve();
  expect(texts()).toEqual(["ALPHA", "lost one", "lost two", "after the lost block", "bravo", "neighbour deleted"]);
  expect(copies.dismiss).toHaveBeenCalledTimes(1);
  bridge.undo();
  expect(texts()).toEqual(["ALPHA", "bravo"]);
  view.destroy();
  bridge.dispose();
  host.remove();
});

// Kept words whose block opened the page go back at the top, not the end.
test("Restore puts kept words whose block opened the page back at the top", async () => {
  const seed = createPageDoc(new Y.Doc());
  seed.ydoc.clientID = 1;
  seedFrom(seed, [{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }]);
  const doc = new Y.Doc();
  doc.clientID = 302;
  Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(seed.ydoc));
  const pd = createPageDoc(doc);
  pd.origins.set(authorKey(302), "tok-a");
  const bridge = createBridge({ pd, captureTimeout: 0, authorToken: "tok-a" });
  const host = document.body.appendChild(document.createElement("div"));
  const view = new pmView.EditorView(host, {
    state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => bridge.dispatch(tr),
  });
  bridge.attach(view);
  const texts = () => { const out = []; view.state.doc.forEach((node) => out.push(node.textContent)); return out; };
  const copies = fakeCopies();
  const { list, button, panel } = mountList({ binding: fakeBinding(), view });
  list.attachCopies(copies);
  copies.push([copyRow("c1", [{ id: "first", text: "opening words", after: null }])]);
  button.click();
  buttonIn(panel.querySelector("[data-copy]"), "Restore").click();
  await Promise.resolve();
  expect(texts()).toEqual(["opening words", "ALPHA", "bravo"]);
  view.destroy();
  bridge.dispose();
  host.remove();
});

// A panel that draws the row again while Restore is still running must not run it twice.
test("Restore that finishes after its row is drawn again cannot run a second time", async () => {
  const seed = createPageDoc(new Y.Doc());
  seed.ydoc.clientID = 1;
  seedFrom(seed, [{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }]);
  const doc = new Y.Doc();
  doc.clientID = 303;
  Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(seed.ydoc));
  const pd = createPageDoc(doc);
  pd.origins.set(authorKey(303), "tok-a");
  const bridge = createBridge({ pd, captureTimeout: 0, authorToken: "tok-a" });
  const host = document.body.appendChild(document.createElement("div"));
  const view = new pmView.EditorView(host, {
    state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => bridge.dispatch(tr),
  });
  bridge.attach(view);
  const texts = () => { const out = []; view.state.doc.forEach((node) => out.push(node.textContent)); return out; };
  const copies = fakeCopies();
  let release = null;
  copies.dismiss = jest.fn(() => new Promise((resolve) => { release = resolve; }));
  const { list, button, panel } = mountList({ binding: fakeBinding(), view });
  list.attachCopies(copies);
  const row = copyRow("c1", [{ id: "kept", text: "kept words", after: "p" }]);
  copies.push([row]);
  button.click();
  buttonIn(panel.querySelector("[data-copy]"), "Restore").click();
  copies.push([row]);
  buttonIn(panel.querySelector("[data-copy]"), "Restore").click();
  release();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(texts()).toEqual(["ALPHA", "kept words", "bravo"]);
  expect(copies.dismiss).toHaveBeenCalledTimes(1);
  view.destroy();
  bridge.dispose();
  host.remove();
});

// A panel left open when the editor stops (the page changed outside it) must not put words
// into a read-only editor and then throw away the only copy of them.
test("Restore does nothing once the editor has stopped, and the copy stays", async () => {
  const seed = createPageDoc(new Y.Doc());
  seed.ydoc.clientID = 1;
  seedFrom(seed, [{ id: "p", text: "ALPHA" }]);
  const doc = new Y.Doc();
  doc.clientID = 301;
  Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(seed.ydoc));
  const pd = createPageDoc(doc);
  pd.origins.set(authorKey(301), "tok-a");
  const bridge = createBridge({ pd, captureTimeout: 0, authorToken: "tok-a" });
  const host = document.body.appendChild(document.createElement("div"));
  const view = new pmView.EditorView(host, {
    state: pmState.EditorState.create({ doc: keepViewPos(docOf(pd, walk(pd))), plugins: [identityPlugin()] }),
    dispatchTransaction: (tr) => bridge.dispatch(tr),
  });
  bridge.attach(view);
  const texts = () => { const out = []; view.state.doc.forEach((node) => out.push(node.textContent)); return out; };
  const copies = fakeCopies();
  const { list, button, panel } = mountList({ binding: fakeBinding(), view });
  list.attachCopies(copies);
  copies.push([copyRow("c1", [{ id: "gone", text: "kept words", after: "p" }])]);
  button.click();
  const restore = buttonIn(panel.querySelector("[data-copy]"), "Restore");
  view.setProps({ editable: () => false });
  view.setProps({ dispatchTransaction: (tr) => view.updateState(view.state.apply(tr)) });
  restore.click();
  await Promise.resolve();
  expect(texts()).toEqual(["ALPHA"]);
  expect(copies.dismiss).not.toHaveBeenCalled();
  view.destroy();
  bridge.dispose();
  host.remove();
});

test("the control and its panel stand above the save chip while it shows", async () => {
  const copies = fakeCopies();
  const { list, mount } = mountList({ binding: fakeBinding() });
  list.attachCopies(copies);
  copies.push([copyRow("c1", [{ id: "p", text: "words", after: null }])]);
  const root = mount.querySelector('clay-editor-ui[data-clay-ui="blockeditor-recover"]').shadowRoot.querySelector(".blockeditor-recover-root");
  const lift = () => root.style.getPropertyValue("--blockeditor-recover-lift");
  expect(lift()).toBe("0px");
  const chip = document.body.appendChild(document.createElement("div"));
  chip.setAttribute("data-clay-indicator", "");
  chip.getBoundingClientRect = () => ({ height: 32 });
  chip.dataset.state = "reload";
  await Promise.resolve();
  expect(lift()).toBe("40px");
  delete chip.dataset.state;
  await Promise.resolve();
  expect(lift()).toBe("0px");
  chip.remove();
});
