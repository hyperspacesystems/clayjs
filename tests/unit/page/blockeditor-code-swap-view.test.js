import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { bootBuilt, builds, nextAppChange, serveManifest } from "../../helpers/two-builds.js";

/**
 * A watch build changes the Block editor's code under a tab that reads a page and
 * switches mode in place (lib/runtime-swap.js): the reader of the copy it booted stops
 * and the new copy's reader starts, and the loader's entries name the new copy, so the
 * editor this tab never loaded opens from the new code. Two real builds of a copy of
 * this tree into one folder, the first booted in view in a real (jsdom) document.
 */

const rendered = renderFromTags([JSON.stringify(seedValue([{ id: "p1", t: "paragraph", text: "Keep me" }]))]);
const BODY = `<article data-blockeditor="1" data-rev="${rendered.rev}">${rendered.html}</article>`;
// The fixture comes from this tree's Yjs, and the built copy the tab boots brings its own.
delete globalThis["__ $YJS$ __"];
const PAGE = "plugins/page.js";
const VIEW = "plugins/page-view.js";
let built;

beforeAll(async () => {
  const start = "export function start({ represented = null, documentURL, servedEtag = null, stream = null, feed = null, doc = document } = {}) {\n";
  built = await builds("clay-code-swap-view-", 2, async (rewrite, step) => {
    const mark = `  globalThis.__readerStarts = (globalThis.__readerStarts ?? "") + "${"ab"[step]}";\n`;
    if (step === 0) return rewrite("src/page/view.js", start, start + mark);
    await rewrite("src/plugins/page.js", "let listening = null;\n", "globalThis.__pageCopies = [...(globalThis.__pageCopies ?? []), importedBySwap];\nlet listening = null;\n");
    return rewrite("src/page/view.js", `"") + "a";`, `"") + "b";`);
  });
}, 120000);

afterAll(async () => {
  document.documentElement.removeAttribute("clay-mode-switch");
  await built?.cleanup();
});

test("a reading tab starts the new copy's reader, and its editor entry loads the new copy", async () => {
  const [first, second] = built.manifests;
  const { url } = built;
  document.documentElement.setAttribute("clay-mode-switch", "live");
  await bootBuilt(built, first, { edit: false, body: BODY });
  const handle = globalThis[Symbol.for("clay.liveSwitch")];
  const a = await import(url(first.entries[VIEW]));
  expect(handle.loaded[VIEW]).toBe(a);
  expect(handle.loaded[PAGE]).toBeUndefined();
  expect(globalThis.__readerStarts).toBe("a");
  expect(a.ready).not.toBeNull();
  expect(a.follows()).toBe(false);
  // The plugins a live entry adds stay named after its exit stops their lanes: the reader
  // follows its own stream either way.
  window.clay.plugins = Object.freeze([...window.clay.plugins, "sync"]);

  const stale = [];
  const swap = await built.chunkWith(first, "could not compare ClayJS's files with the ones this page runs");
  serveManifest(second);
  const swapped = nextAppChange("clay:blockeditor-view");
  swap.noticed("m/changed.js", (detail) => stale.push(detail));
  expect(await swapped).toMatchObject({ kind: "swapped", reason: "code-changed" });

  const b = await import(url(second.entries[VIEW]));
  expect(stale).toEqual([]);
  expect(globalThis.__readerStarts).toBe("ab");
  expect(a.ready).toBeNull();
  expect(b.ready).not.toBeNull();
  expect(b.represented()).not.toBeNull();
  expect(b.follows()).toBe(false);
  expect(handle.loaded[VIEW]).toBe(b);
  expect(document.querySelector("article[data-blockeditor]").textContent).toContain("Keep me");

  // The editor half never ran here, so no swap imported it: the entry loads the new copy
  // as a live one, not as an inert copy waiting for a swap to start it.
  expect(window.clay.blockeditor).toBeUndefined();
  expect(globalThis.__pageCopies).toBeUndefined();
  const editor = await handle.modules[PAGE]();
  expect(editor).toBe(await import(url(second.entries[PAGE])));
  expect(globalThis.__pageCopies).toEqual([false]);
}, 60000);
