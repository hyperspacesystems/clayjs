import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { bootBuilt, builds, nextAppChange, serveManifest } from "../../helpers/two-builds.js";

/**
 * A watch build changes the Block editor's code under a tab that booted in edit and
 * switches mode in place (lib/runtime-swap.js), after the person's first exit was
 * refused: the swap closes the editor the tab booted with and opens the new copy's, and
 * the next exit commits view. The page carries its tag, so the live plugin opens its store,
 * and the swap hands the new copy that store, the Yjs document and the undo history. Two
 * real builds of a copy of this tree into one folder, the first booted in edit in a real
 * (jsdom) document.
 */

const value = seedValue([{ id: "p1", t: "paragraph", text: "Keep me" }]);
const rendered = renderFromTags([JSON.stringify(value)]);
const BODY = `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script><article data-blockeditor="1" data-rev="${rendered.rev}">${rendered.html}</article>`;
// The fixture comes from this tree's Yjs, and the built copy the tab boots brings its own.
delete globalThis["__ $YJS$ __"];
const PAGE = "plugins/page.js";
let built;

beforeAll(async () => {
  const opening = "export function projectInto(clone) {\n";
  built = await builds("clay-code-swap-switch-", 2, async (rewrite, step) => {
    if (step === 0) return rewrite("src/page/save-projection.js", opening, `${opening}  clone.setAttribute?.("data-copy", "a");\n`);
    return rewrite("src/page/save-projection.js", `"data-copy", "a"`, `"data-copy", "b"`);
  });
}, 120000);

afterAll(async () => {
  document.documentElement.removeAttribute("clay-mode-switch");
  await built?.cleanup();
});

test("after a refused exit, a swap closes the editor the tab booted with, and the next exit commits view", async () => {
  const [first, second] = built.manifests;
  const { url } = built;
  document.documentElement.setAttribute("clay-mode-switch", "live");
  await bootBuilt(built, first, { edit: true, body: BODY });
  const a = await import(url(first.entries[PAGE]));
  await a.page.ready;
  const facade = window.clay.blockeditor;
  const before = facade.view;
  expect(before.editable).toBe(true);
  // A composition in flight refuses the exit, and the tab stays in edit with its editor.
  before.input.composing = true;
  const refused = await window.clay.setMode("view");
  before.input.composing = false;
  expect(refused).toMatchObject({ ok: false, mode: "edit", code: "composition" });
  expect(before.editable).toBe(true);
  before.dispatch(before.state.tr.insertText("!", 1 + "Keep me".length));
  const { storeOf } = await import(url(first.entries["plugins/live.js"]));
  const store = storeOf("blockeditor");

  const swap = await built.chunkWith(first, "could not compare ClayJS's files with the ones this page runs");
  serveManifest(second);
  const swapped = nextAppChange("clay:blockeditor");
  swap.noticed("m/changed.js", () => {});
  expect(await swapped).toMatchObject({ kind: "swapped", reason: "code-changed" });
  const b = await import(url(second.entries[PAGE]));
  expect(before.isDestroyed).toBe(true);
  expect(facade.view === b.page.view).toBe(true);
  expect(facade.view.editable).toBe(true);
  expect(facade.view.state.doc.textContent).toBe("Keep me!");
  expect(document.querySelectorAll("article[data-blockeditor] .blockeditor-editor").length).toBe(1);
  expect(storeOf("blockeditor") === store).toBe(true);
  facade.history.undo();
  expect(facade.view.state.doc.textContent).toBe("Keep me");
  facade.history.redo();
  expect(facade.view.state.doc.textContent).toBe("Keep me!");
  // The new copy writes over the same document, and its writes reach a save.
  const host = globalThis.fetch;
  const saves = [];
  globalThis.fetch = async (input, init = {}) => {
    if ((init.method ?? "GET").toUpperCase() !== "GET") saves.push(String(init.body ?? ""));
    return host(input, init);
  };
  try {
    facade.view.dispatch(facade.view.state.tr.insertText("?", 1 + "Keep me!".length));
    for (let i = 0; i < 250 && !saves.some((body) => body.includes("Keep me!?")); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    globalThis.fetch = host;
  }
  expect(saves.some((body) => body.includes("Keep me!?"))).toBe(true);

  const left = await window.clay.setMode("view");
  expect(left).toMatchObject({ ok: true, mode: "view" });
  expect(document.querySelectorAll("article[data-blockeditor] .blockeditor-editor").length).toBe(0);
  expect(document.querySelector("article[data-blockeditor]").textContent).toContain("Keep me!");
}, 60000);
