import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveModules } from "../../../src/loader-logic.js";

/**
 * A code swap imports a second copy of the Block editor's own files beside the copy the
 * page booted. Importing it changes nothing: no second install, no throw over a name the
 * first copy registered, and saves still projected by the first copy, until the swap
 * starts the new copy. Two real builds of a copy of this tree, one after another into one
 * folder as the watch build writes them, the first booted in a real (jsdom) document as
 * chunks-boot.test.js boots it.
 */

const root = path.resolve(new URL("../../..", import.meta.url).pathname);
const BODY = `<article class="blockeditor" clay="freeze"><p data-id="p1">Keep me</p></article>`;
const IMPORTING = Symbol.for("clay.swap.importing");
let work;
let outdir;
let first;
let second;

// esbuild refuses to run in jest's realm, so each build runs in a child process.
async function build(keep) {
  const script = pathToFileURL(path.join(work, "scripts/build-chunks.mjs")).href;
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `const { emitChunks } = await import(${JSON.stringify(script)}); await emitChunks({ root: ${JSON.stringify(work)}, outdir: ${JSON.stringify(outdir)}, keep: ${keep} });`,
  ], { cwd: work, stdio: "pipe" });
  return JSON.parse(await readFile(path.join(outdir, "manifest.json"), "utf8"));
}

async function rewrite(file, from, to) {
  const at = path.join(work, file);
  const text = await readFile(at, "utf8");
  if (!text.includes(from)) throw new Error(`${file} no longer holds ${from}`);
  await writeFile(at, text.replace(from, to));
}

beforeAll(async () => {
  work = await mkdtemp(path.join(os.tmpdir(), "clay-second-copy-"));
  for (const dir of ["src", "entries"]) await cp(path.join(root, dir), path.join(work, dir), { recursive: true });
  await cp(path.join(root, "scripts/build-chunks.mjs"), path.join(work, "scripts/build-chunks.mjs"));
  await cp(path.join(root, "scripts/ownership.mjs"), path.join(work, "scripts/ownership.mjs"));
  await cp(path.join(root, "package.json"), path.join(work, "package.json"));
  await symlink(path.join(root, "node_modules"), path.join(work, "node_modules"));
  outdir = path.join(work, "out");
  // Each copy marks the saves it projects, before the projection reads the page: a save
  // that two projections ran shows both marks.
  const opening = "export function projectInto(clone) {\n";
  await rewrite("src/page/save-projection.js", opening, `${opening}  clone.setAttribute?.("data-copy", (clone.getAttribute?.("data-copy") ?? "") + "a");\n`);
  first = await build(false);
  await rewrite("src/page/save-projection.js", `"") + "a"`, `"") + "b"`);
  await rewrite("src/page/blocks.js", "class BlockBookmark {", "globalThis.__secondCopy = true;\nclass BlockBookmark {");
  second = await build(true);
}, 120000);

afterAll(async () => {
  delete globalThis[IMPORTING];
  if (work) await rm(work, { recursive: true, force: true });
});

function stubHost() {
  globalThis.EventSource = class extends EventTarget {
    static CONNECTING = 0;
    static CLOSED = 2;
    readyState = 0;
    close() { this.readyState = 2; }
  };
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ extensions: [] }),
    text: async () => "",
    headers: { get: () => null },
  }));
}

const url = (file) => new URL(file, pathToFileURL(outdir + path.sep)).href;
const owned = (manifest) => Object.entries(manifest.files).filter(([, record]) => record.own === "clay:blockeditor").map(([file]) => file);

async function bootFirst() {
  document.head.innerHTML = "";
  document.body.innerHTML = BODY;
  window.clay = {};
  window.clayEditMode = true;
  stubHost();
  const plan = resolveModules(new URLSearchParams("plugins=blockeditor"), true, { isDraftMode: false, hasSap: false });
  const pendingLate = new Set(plan.late.map((p) => p.slice(p.lastIndexOf("/") + 1, -3)));
  const announced = (event) => pendingLate.delete(event.detail.plugin);
  document.addEventListener("clay:plugin-ready", announced);
  const base = pathToFileURL(outdir + path.sep).href;
  const runtime = { ...(await import(url(first.runtime))).default, base };
  const edit = { ...(await import(url(first.edit))).default, base };
  const { boot } = await import(url(first.entries["loader.js"]));
  await boot("https://clayjs.com/1.0.0", new URLSearchParams("plugins=blockeditor"), () => {}, runtime, edit);
  for (let i = 0; i < 200 && pendingLate.size; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  document.removeEventListener("clay:plugin-ready", announced);
  // Every file of the first copy runs, as it would once the page has used each part.
  for (const file of owned(first)) await import(url(file));
}

const copyOfSaves = () => /data-copy="([ab]+)"/.exec(window.clay.getHTML())?.[1] ?? null;

test("importing a second copy of the Block editor changes nothing until the swap starts it", async () => {
  await bootFirst();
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
