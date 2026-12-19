import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { bootBuilt, builds, nextAppChange, serveManifest } from "../../helpers/two-builds.js";

/**
 * A watch build changes the Block editor's code under a tab that edits a page
 * (lib/runtime-swap.js): the tab closes the editor of the copy it booted and opens the
 * new copy's in its place, with the caret where it was, the same clay.blockeditor object,
 * the same page store and undo history, the new copy's saves, and a still picture of the
 * editor on screen in between. A copy whose editor cannot open, or does not open in time,
 * gives the page back and leaves the one before it running. Real builds of a copy of this tree into one folder, as the watch build
 * writes them, the first booted in edit in a real (jsdom) document, with no mode switch
 * handle, so the page reloads to switch mode.
 */

const rendered = renderFromTags([JSON.stringify(seedValue([{ id: "p1", t: "paragraph", text: "Keep me" }, { id: "p2", t: "paragraph", text: "And me" }]))]);
const BODY = `<article data-blockeditor="1" data-rev="${rendered.rev}">${rendered.html}</article>`;
// The fixture comes from this tree's Yjs, and the built copy the tab boots brings its own.
delete globalThis["__ $YJS$ __"];
const PAGE = "plugins/page.js";
const CURRENT = Symbol.for("clay.blockeditor.current");
let built;

beforeAll(async () => {
  const opening = "export function projectInto(clone) {\n";
  // Inside the boot, after the copy took over the page the one before it left open.
  const prepare = "    let ownsStore = true;\n";
  // After the copy took over the page's store, document and undo history.
  const taken = "    if (ydoc) inst.kept.ydoc = null;\n";
  const hang = `    if (inst.context?.reason === "code-changed") await new Promise(() => {});\n`;
  built = await builds("clay-code-swap-", 7, async (rewrite, step) => {
    if (step === 0) return rewrite("src/page/save-projection.js", opening, `${opening}  clone.setAttribute?.("data-copy", (clone.getAttribute?.("data-copy") ?? "") + "a");\n`);
    if (step === 1) {
      await rewrite("src/page/save-projection.js", `"") + "a"`, `"") + "b"`);
      return rewrite("src/page/blocks.js", "class BlockBookmark {", "globalThis.__secondCopy = true;\nclass BlockBookmark {");
    }
    if (step === 2) {
      await rewrite("src/page/save-projection.js", `"") + "b"`, `"") + "c"`);
      return rewrite("src/plugins/page.js", prepare, `${prepare}    if (inst.context?.reason === "code-changed") throw new Error("this copy cannot open its editor");\n`);
    }
    if (step === 3) {
      await rewrite("src/page/save-projection.js", `"") + "c"`, `"") + "d"`);
      return rewrite("src/plugins/page.js", `    if (inst.context?.reason === "code-changed") throw new Error("this copy cannot open its editor");\n`, "");
    }
    if (step === 4) return rewrite("src/page/save-projection.js", `"") + "d"`, `"") + "e"`);
    if (step === 5) {
      await rewrite("src/page/save-projection.js", `"") + "e"`, `"") + "f"`);
      return rewrite("src/plugins/page.js", taken, taken + hang);
    }
    await rewrite("src/page/save-projection.js", `"") + "f"`, `"") + "g"`);
    await rewrite("src/plugins/page.js", taken + hang, taken);
    await rewrite("src/plugins/page.js", "let listening = null;\n", "globalThis.__lastCopy = true;\nlet listening = null;\n");
  });
}, 180000);

afterAll(async () => {
  await built?.cleanup();
});

const copyOfSaves = () => /data-copy="([a-g]+)"/.exec(window.clay.getHTML())?.[1] ?? null;
const CHECK = "could not compare ClayJS's files with the ones this page runs";

// Every kind of change the slot announces while a case runs.
function appChanges() {
  const kinds = [];
  const seen = (event) => kinds.push(event.detail.kind);
  document.addEventListener("clay:app-change", seen);
  return { kinds, stop: () => document.removeEventListener("clay:app-change", seen) };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The position `offset` characters into the block with `id`.
function positionIn(doc, id, offset) {
  let found = null;
  doc.forEach((node, pos) => {
    if (node.attrs.id === id) found = pos + 1 + offset;
  });
  return found;
}

test("an edit tab opens the new copy's editor in place, where the person was", async () => {
  const [first, second] = built.manifests;
  const { url } = built;
  await bootBuilt(built, first, { edit: true, body: BODY });
  const a = await import(url(first.entries[PAGE]));
  await a.page.ready;
  const facade = window.clay.blockeditor;
  expect(facade === a.page).toBe(true);
  const before = facade.view;
  expect(before).toBeTruthy();
  expect(copyOfSaves()).toBe("a");
  const { storeOf } = await import(url(first.entries["plugins/live.js"]));
  const store = storeOf("blockeditor");
  before.dispatch(before.state.tr.insertText("?", positionIn(before.state.doc, "p1", 7)));
  const Text = before.state.selection.constructor;
  const caret = positionIn(before.state.doc, "p2", 3);
  before.dispatch(before.state.tr.setSelection(Text.create(before.state.doc, caret)));
  // Everything the article shows while the swap runs.
  const article = document.querySelector("article[data-blockeditor]");
  const shown = [];
  const watch = new MutationObserver((records) => { for (const record of records) shown.push(...record.addedNodes); });
  watch.observe(article, { childList: true });

  const stale = [];
  const swap = await built.chunkWith(first, "could not compare ClayJS's files with the ones this page runs");
  serveManifest(second);
  const swapped = nextAppChange("clay:blockeditor");
  swap.noticed("m/changed.js", (detail) => stale.push(detail));
  expect(await swapped).toMatchObject({ kind: "swapped", reason: "code-changed" });
  for (const record of watch.takeRecords()) shown.push(...record.addedNodes);
  watch.disconnect();

  const b = await import(url(second.entries[PAGE]));
  expect(stale).toEqual([]);
  expect(globalThis.__secondCopy).toBe(true);
  expect(window.clay.blockeditor === facade).toBe(true);
  expect(globalThis[CURRENT] === b.page).toBe(true);
  expect(before.isDestroyed).toBe(true);
  const after = facade.view;
  expect(after === b.page.view).toBe(true);
  expect(after === before).toBe(false);
  expect(after.editable).toBe(true);
  expect(after.state.doc.textContent).toBe("Keep me?And me");
  expect(after.state.selection.head).toBe(positionIn(after.state.doc, "p2", 3));
  expect(copyOfSaves()).toBe("b");
  // The room stayed open: the same store, and the article never showed the saved page,
  // only a still picture of the editor and then the new editor.
  expect(storeOf("blockeditor") === store).toBe(true);
  expect(shown.filter((node) => node.nodeType === 1).map((node) => node.matches(".blockeditor-shell[data-still]") ? "still" : node.matches(".blockeditor-shell") ? "editor" : node.tagName)).toEqual(["still", "editor"]);
  expect(article.querySelectorAll(".blockeditor-shell")).toHaveLength(1);
  // The typing from before the swap is still this tab's to undo.
  expect(facade.history.canUndo).toBe(true);
  facade.history.undo();
  expect(after.state.doc.textContent).toBe("Keep meAnd me");
  after.dispatch(after.state.tr.insertText("!", positionIn(after.state.doc, "p2", 3)));
  expect(after.state.doc.textContent).toBe("Keep meAnd! me");
}, 60000);

test("a copy whose editor cannot open leaves the one before it running", async () => {
  const [, second, third] = built.manifests;
  const { url } = built;
  const facade = window.clay.blockeditor;
  const b = await import(url(second.entries[PAGE]));
  const before = facade.view;
  const swap = await built.chunkWith(second, "could not compare ClayJS's files with the ones this page runs");
  serveManifest(third);
  const errors = [];
  const error = console.error;
  console.error = (...args) => errors.push(args.map(String).join(" "));
  try {
    const kept = nextAppChange("clay:blockeditor");
    swap.noticed("m/changed.js", () => {});
    expect(await kept).toMatchObject({ kind: "kept", reason: "code-changed" });
    // The copy before it opens its editor again on the same page, and takes input once
    // its session is enabled.
    await facade.ready;
    for (let i = 0; i < 100 && !facade.view?.editable; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    console.error = error;
  }
  expect(errors.join("\n")).toContain("this copy cannot open its editor");
  expect(window.clay.blockeditor === facade).toBe(true);
  expect(globalThis[CURRENT] === b.page).toBe(true);
  expect(before.isDestroyed).toBe(true);
  expect(facade.view === b.page.view).toBe(true);
  expect(facade.view.editable).toBe(true);
  expect(facade.view.state.doc.textContent).toBe("Keep meAnd! me");
  expect(document.querySelectorAll("article[data-blockeditor] .blockeditor-shell")).toHaveLength(1);
  expect(document.querySelector("[data-still]")).toBe(null);
  expect(copyOfSaves()).toBe("b");
  // The failed copy handed the page back, so the steps from before the swap still undo.
  expect(facade.history.canUndo).toBe(true);
  facade.history.undo();
  expect(facade.view.state.doc.textContent).toBe("Keep meAnd me");
  facade.history.redo();
  expect(facade.view.state.doc.textContent).toBe("Keep meAnd! me");
}, 60000);

test("a swap waits while a dialog is open or a field outside the editor's text has focus", async () => {
  const [, second, , fourth] = built.manifests;
  const { url } = built;
  const facade = window.clay.blockeditor;
  const b = await import(url(second.entries[PAGE]));
  const dialog = document.createElement("dialog");
  dialog.setAttribute("open", "");
  // A card's title, typed and not yet committed.
  const field = document.createElement("input");
  document.body.append(dialog, field);
  field.focus();
  const swap = await built.chunkWith(second, "could not compare ClayJS's files with the ones this page runs");
  serveManifest(fourth);
  const changes = [];
  const seen = (event) => changes.push(event.detail.kind);
  document.addEventListener("clay:app-change", seen);
  try {
    const swapped = nextAppChange("clay:blockeditor");
    swap.noticed("m/changed.js", () => {});
    // The swap asks, is refused, and asks again after a second: still refused.
    await wait(1600);
    expect(changes).toEqual([]);
    expect(globalThis[CURRENT] === b.page).toBe(true);
    expect(facade.view.editable).toBe(true);
    dialog.removeAttribute("open");
    await wait(1600);
    expect(changes).toEqual([]);
    expect(globalThis[CURRENT] === b.page).toBe(true);
    facade.view.focus();
    expect(await swapped).toMatchObject({ kind: "swapped" });
  } finally {
    document.removeEventListener("clay:app-change", seen);
    dialog.remove();
    field.remove();
  }
  const d = await import(url(fourth.entries[PAGE]));
  expect(globalThis[CURRENT] === d.page).toBe(true);
  expect(facade.view === d.page.view).toBe(true);
  expect(facade.view.state.doc.textContent).toBe("Keep meAnd! me");
  expect(copyOfSaves()).toBe("d");
}, 60000);

test("a swap whose save fails closes the editor once, and lands after the next save", async () => {
  const [, , , fourth, fifth] = built.manifests;
  const { url } = built;
  const facade = window.clay.blockeditor;
  const view = facade.view;
  const host = globalThis.fetch;
  const unavailable = { ok: false, status: 503, json: async () => ({ msg: "Unavailable" }), text: async () => "Unavailable", headers: { get: () => null } };
  globalThis.fetch = async (input, init = {}) => ((init.method ?? "GET").toUpperCase() !== "GET" ? unavailable : host(input, init));
  const setProps = view.setProps;
  let closed = 0;
  view.setProps = function (props) {
    if (props.editable && !props.editable()) closed++;
    return setProps.call(this, props);
  };
  const changes = appChanges();
  try {
    view.dispatch(view.state.tr.insertText("?", positionIn(view.state.doc, "p1", 7)));
    const swap = await built.chunkWith(fourth, CHECK);
    serveManifest(fifth);
    const swapped = nextAppChange("clay:blockeditor");
    swap.noticed("m/changed.js", () => {});
    await wait(2600);
    expect(changes.kinds).toEqual([]);
    expect(closed).toBe(1);
    expect(view.editable).toBe(true);
    globalThis.fetch = host;
    view.dispatch(view.state.tr.insertText("!", positionIn(view.state.doc, "p1", 8)));
    expect(await swapped).toMatchObject({ kind: "swapped" });
  } finally {
    globalThis.fetch = host;
    changes.stop();
  }
  const e = await import(url(fifth.entries[PAGE]));
  expect(facade.view === e.page.view).toBe(true);
  expect(facade.view.state.doc.textContent).toBe("Keep me?!And! me");
  expect(copyOfSaves()).toBe("e");
}, 60000);

test("a copy that does not open within the deadline gives the page back to the one before it", async () => {
  const [first, , , , fifth, sixth] = built.manifests;
  const { url } = built;
  const facade = window.clay.blockeditor;
  const e = await import(url(fifth.entries[PAGE]));
  const { savesHeld } = await import(url(first.entries["core/save.js"]));
  const view = facade.view;
  const changes = appChanges();
  try {
    const swap = await built.chunkWith(fifth, CHECK);
    serveManifest(sixth);
    const kept = nextAppChange("clay:blockeditor", 30000);
    swap.noticed("m/changed.js", () => {});
    expect(await kept).toMatchObject({ kind: "kept", reason: "code-changed" });
    for (let i = 0; i < 100 && !facade.view?.editable; i++) await wait(20);
  } finally {
    changes.stop();
  }
  expect(globalThis[CURRENT] === e.page).toBe(true);
  expect(view.isDestroyed).toBe(true);
  expect(facade.view === e.page.view).toBe(true);
  expect(facade.view.editable).toBe(true);
  expect(facade.view.state.doc.textContent).toBe("Keep me?!And! me");
  expect(document.querySelectorAll("article[data-blockeditor] .blockeditor-shell")).toHaveLength(1);
  expect(document.querySelector("[data-still]")).toBe(null);
  // The copy that hangs had built its editor's document from the page's; it gave that
  // document back with the steps on it.
  expect(facade.history.canUndo).toBe(true);
  facade.history.undo();
  expect(facade.view.state.doc.textContent).toBe("Keep me?And! me");
  facade.history.redo();
  expect(facade.view.state.doc.textContent).toBe("Keep me?!And! me");
  // The copy that hangs took its save hold with it.
  expect(savesHeld()).toBe(false);
  expect(copyOfSaves()).toBe("e");
}, 60000);

// Runs last: the tab stays stopped.
test("a tab whose saves stopped stays read-only when new code lands", async () => {
  const [first, , , , fifth, , seventh] = built.manifests;
  const { url } = built;
  const facade = window.clay.blockeditor;
  const e = await import(url(fifth.entries[PAGE]));
  const { storeOf } = await import(url(first.entries["plugins/live.js"]));
  storeOf("blockeditor").deliver({ phase: "refused", code: "too-large" });
  for (let i = 0; i < 100 && facade.view.editable; i++) await wait(10);
  expect(facade.view.editable).toBe(false);
  const changes = appChanges();
  try {
    const swap = await built.chunkWith(fifth, CHECK);
    serveManifest(seventh);
    swap.noticed("m/changed.js", () => {});
    for (let i = 0; i < 250 && !globalThis.__lastCopy; i++) await wait(20);
    expect(globalThis.__lastCopy).toBe(true);
    await wait(500);
  } finally {
    changes.stop();
  }
  expect(changes.kinds).toEqual([]);
  expect(globalThis[CURRENT] === e.page).toBe(true);
  expect(facade.view === e.page.view).toBe(true);
  expect(facade.view.editable).toBe(false);
}, 60000);
