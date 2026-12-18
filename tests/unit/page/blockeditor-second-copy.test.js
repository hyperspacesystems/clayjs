import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { bootBuilt, builds } from "../../helpers/two-builds.js";

/**
 * A code swap imports a second copy of the Block editor's own files beside the copy the
 * page booted. Importing it changes nothing: no second install, no throw over a name the
 * first copy registered, and saves still projected by the first copy, until the swap
 * starts the new copy. Two real builds of a copy of this tree into one folder, the first
 * booted in a real (jsdom) document.
 */

const BODY = `<article class="blockeditor" clay="freeze"><p data-id="p1">Keep me</p></article>`;
const IMPORTING = Symbol.for("clay.swap.importing");
let built;

beforeAll(async () => {
  // Each copy marks the saves it projects, before the projection reads the page: a save
  // that two projections ran shows both marks.
  const opening = "export function projectInto(clone) {\n";
  built = await builds("clay-second-copy-", 2, async (rewrite, step) => {
    if (step === 0) return rewrite("src/page/save-projection.js", opening, `${opening}  clone.setAttribute?.("data-copy", (clone.getAttribute?.("data-copy") ?? "") + "a");\n`);
    await rewrite("src/page/save-projection.js", `"") + "a"`, `"") + "b"`);
    await rewrite("src/page/blocks.js", "class BlockBookmark {", "globalThis.__secondCopy = true;\nclass BlockBookmark {");
  });
}, 120000);

afterAll(async () => {
  delete globalThis[IMPORTING];
  await built?.cleanup();
});

const copyOfSaves = () => /data-copy="([ab]+)"/.exec(window.clay.getHTML())?.[1] ?? null;

test("importing a second copy of the Block editor changes nothing until the swap starts it", async () => {
  const [first, second] = built.manifests;
  const { url, owned } = built;
  await bootBuilt(built, first, { edit: true, body: BODY });
  // Every file of the first copy runs, as it would once the page has used each part.
  for (const file of owned(first)) await import(url(file));
  const a = await import(url(first.entries["plugins/page.js"]));
  expect(a.page.ready).not.toBeNull();
  expect(window.clay.blockeditor).toBe(a.page);
  expect(copyOfSaves()).toBe("a");

  const fresh = owned(second).filter((file) => !owned(first).includes(file));
  expect(fresh).toContain(second.entries["plugins/page.js"]);
  globalThis[IMPORTING] = "clay:blockeditor";
  try {
    for (const file of fresh) await import(url(file));
  } finally {
    delete globalThis[IMPORTING];
  }
  const b = await import(url(second.entries["plugins/page.js"]));
  expect(b).not.toBe(a);
  expect(globalThis.__secondCopy).toBe(true);
  expect(b.page.ready).toBeNull();
  expect(window.clay.blockeditor).toBe(a.page);
  expect(copyOfSaves()).toBe("a");

  await b.copy.start();
  a.copy.retire();
  expect(copyOfSaves()).toBe("b");

  // The way back when the new copy fails: one projection runs, so the old copy's wins.
  await a.copy.start();
  b.copy.retire();
  expect(copyOfSaves()).toBe("a");
}, 60000);
