import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { access, cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_PATHS, resolveModules } from "../../../src/loader-logic.js";
import { pagePlan, verdict } from "../../../src/lib/runtime-swap.js";

/**
 * A watch build rewrites the ClayJS folder an open tab loaded, and the tab decides from
 * manifest.json alone whether to reload, swap the Block editor's own code, or do nothing.
 * Real builds of a copy of this tree, one after another into one folder as the watch
 * build writes them, each with one change.
 */

const root = path.resolve(new URL("../../..", import.meta.url).pathname);
let work;
let outdir;
let metafile;
const builds = [];

// esbuild refuses to run in jest's realm, so each build runs in a child process.
async function build({ keep = true, meta = null } = {}) {
  const script = pathToFileURL(path.join(work, "scripts/build-chunks.mjs")).href;
  const save = meta ? `await (await import("node:fs/promises")).writeFile(${JSON.stringify(meta)}, JSON.stringify(r.metafile));` : "";
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `const { emitChunks } = await import(${JSON.stringify(script)}); const r = await emitChunks({ root: ${JSON.stringify(work)}, outdir: ${JSON.stringify(outdir)}, keep: ${keep} }); ${save}`,
  ], { cwd: work, stdio: "pipe" });
  return JSON.parse(await readFile(path.join(outdir, "manifest.json"), "utf8"));
}

// A statement minification keeps, so the file's chunk really changes.
async function change(file, n) {
  const at = path.join(work, file);
  await writeFile(at, `${await readFile(at, "utf8")}\nglobalThis.__swapProbe${n} = ${n};\n`);
}

// The plugin names a page's clay.plugins and clay.editPlugins hold, as the loader sets them.
const NAMES = Object.fromEntries(Object.entries(PLUGIN_PATHS).flatMap(([name, spec]) => [spec.path, spec.ownerPath].filter(Boolean).map((p) => [p, name])));
const namesOf = (plugins, edit) => {
  const plan = resolveModules(new URLSearchParams(`plugins=${plugins}`), edit, { isDraftMode: false, hasSap: false });
  return [...plan.plugins, ...plan.late].map((p) => NAMES[p]);
};

// What a page booted from build `from` decides about build `to`, as check() asks it.
function decide(from, to, plugins, edit = true) {
  const next = builds[to];
  const plan = pagePlan(next, namesOf(plugins, edit), namesOf(plugins, true));
  return verdict({ booted: builds[from].entries, next, roots: plan.roots, swapRoots: plan.swapRoots, optional: plan.optional });
}

beforeAll(async () => {
  work = await mkdtemp(path.join(os.tmpdir(), "clay-swap-"));
  for (const dir of ["src", "entries"]) await cp(path.join(root, dir), path.join(work, dir), { recursive: true });
  await cp(path.join(root, "scripts/build-chunks.mjs"), path.join(work, "scripts/build-chunks.mjs"));
  await cp(path.join(root, "scripts/ownership.mjs"), path.join(work, "scripts/ownership.mjs"));
  await cp(path.join(root, "scripts/satellites.mjs"), path.join(work, "scripts/satellites.mjs"));
  await cp(path.join(root, "package.json"), path.join(work, "package.json"));
  await symlink(path.join(root, "node_modules"), path.join(work, "node_modules"));
  outdir = path.join(work, "out");
  const meta = path.join(work, "meta.json");
  builds.push(await build({ keep: false, meta }));   // 0: the release the tab booted
  metafile = JSON.parse(await readFile(meta, "utf8"));
  await change("src/page/editor.js", 1);
  builds.push(await build());                         // 1: a Block editor change
  await change("src/lib/style.js", 2);
  builds.push(await build());                         // 2: a change to shared code
  await change("src/sheet/sheet.js", 3);
  builds.push(await build());                         // 3: a change a Block editor page never loads
  builds.push(await build());                         // 4: no change
  await change("src/page/view.js", 5);
  builds.push(await build());                         // 5: a Block editor reader change
  await change("src/core/host-offers.js", 6);
  builds.push(await build());                         // 6: a module the loader imports itself
}, 120000);

afterAll(async () => {
  if (work) await rm(work, { recursive: true, force: true });
});

test("the build marks the Block editor's own chunks, and not the ones live sync, the menu or ProseMirror share", () => {
  const files = builds[0].files;
  const chunkOf = (module) => Object.entries(metafile.outputs).find(([, out]) => out.inputs[module])?.[0].replace(/^(.*\/)?out\//, "");
  expect(files[builds[0].entries["plugins/page.js"]].own).toBe("clay:blockeditor");
  expect(files[builds[0].entries["plugins/page-view.js"]].own).toBe("clay:blockeditor");
  expect(files[chunkOf("src/page/editor.js")].own).toBe("clay:blockeditor");
  for (const shared of ["src/page/ybind/parts.js", "src/page/ybind/containment.js", "src/page/document-title.js", "src/vendor/prosemirror.vendor.js"]) {
    expect([shared, files[chunkOf(shared)].own]).toEqual([shared, undefined]);
  }
});

test("a Block editor change swaps on a Block editor page, and every new file it loads is the Block editor's", () => {
  const out = decide(0, 1, "blockeditor");
  expect(out.kind).toBe("swap");
  expect(out.owner).toBe("clay:blockeditor");
  expect(out.fresh.length).toBeGreaterThan(0);
  expect(out.fresh.filter((file) => builds[1].files[file].own !== "clay:blockeditor")).toEqual([]);
});

test("a Block editor change leaves a page that never loads the Block editor alone", () => {
  expect(decide(0, 1, "live").kind).toBe(null);
});

test("a change to shared code asks a Block editor page to reload", () => {
  expect(decide(1, 2, "blockeditor").kind).toBe("stale");
});

test("a Sheet change leaves a Block editor page alone and asks a Sheet page to reload", () => {
  expect(decide(2, 3, "blockeditor").kind).toBe(null);
  expect(decide(2, 3, "sheet").kind).toBe("stale");
});

test("a rebuild with no change changes nothing", () => {
  expect(decide(3, 4, "blockeditor").kind).toBe(null);
});

test("a reader change reaches a Block editor page that booted in edit, which can switch to the reader", () => {
  const out = decide(4, 5, "blockeditor");
  expect(out.kind).toBe("swap");
  expect(out.owner).toBe("clay:blockeditor");
});

test("a change to a module the loader imports itself asks every page to reload", () => {
  expect(decide(5, 6, "blockeditor").kind).toBe("stale");
  expect(decide(5, 6, "live").kind).toBe("stale");
});

test("a watch build keeps every earlier file on disk and in the manifest", async () => {
  const first = Object.keys(builds[0].files);
  for (const file of first) await expect(access(path.join(outdir, file))).resolves.toBeUndefined();
  expect(first.filter((file) => !builds[4].files[file])).toEqual([]);
});
