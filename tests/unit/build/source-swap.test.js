/**
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { answer, rewriteImports, sourceState, stampImports } from "../../../scripts/source-swap.mjs";

/**
 * A dev host serving ClayJS's source swaps the Block editor's code by stamping the modules
 * only it reaches (scripts/source-swap.mjs). The source graph has to name the same modules
 * the build gives the Block editor, or a stamped copy would split a shared module's state.
 */

const root = path.resolve(new URL("../../..", import.meta.url).pathname);
let state;
let work;

beforeAll(async () => {
  state = await sourceState(root);
});

afterAll(async () => {
  if (work) await rm(work, { recursive: true, force: true });
});

test("the source graph gives the Block editor the modules the build gives it", async () => {
  work = await mkdtemp(path.join(os.tmpdir(), "clay-source-swap-"));
  const out = path.join(work, "owned.json");
  const at = (file) => JSON.stringify(pathToFileURL(path.join(root, file)).href);
  // esbuild refuses to run in jest's realm, so the build runs in a child process.
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `const { emitChunks } = await import(${at("scripts/build-chunks.mjs")});
const { ownedModules, rootsOf, SWAPS } = await import(${at("scripts/ownership.mjs")});
const { satelliteTargets } = await import(${at("scripts/satellites.mjs")});
const { MODULES } = await import(${at("src/loader-logic.js")});
const r = await emitChunks({ root: ${JSON.stringify(root)}, outdir: ${JSON.stringify(path.join(work, "out"))} });
const owned = ownedModules(r.metafile.inputs, rootsOf(MODULES, await satelliteTargets(${JSON.stringify(root)})), SWAPS["clay:blockeditor"].map((p) => "src/" + p));
await (await import("node:fs/promises")).writeFile(${JSON.stringify(out)}, JSON.stringify([...owned]));`,
  ], { cwd: root, stdio: "pipe" });
  const built = JSON.parse(await readFile(out, "utf8")).sort();
  expect(built.length).toBeGreaterThan(100);
  expect([...state.owned].sort()).toEqual(built);
  expect(state.owned.has("src/page/editor.js")).toBe(true);
  expect(state.owned.has("src/core/save.js")).toBe(false);
}, 120000);

test("only the imports of other Block editor modules get the stamp", async () => {
  const code = await readFile(path.join(root, "src/plugins/page.js"), "utf8");
  const stamped = await stampImports(code, "src/plugins/page.js", state.owned, 7);
  const specifiers = [...stamped.matchAll(/(?:from |import\()\s*["']([^"']+)["']/g)].map((m) => m[1]);
  const relative = specifiers.filter((s) => s.startsWith("."));
  expect(relative.some((s) => s.endsWith("?v=7"))).toBe(true);
  for (const s of relative) {
    const target = path.posix.join("src/plugins", s.split("?")[0]);
    expect([s, s.endsWith("?v=7")]).toEqual([s, state.owned.has(target)]);
  }

  const owned = new Set(["src/x/a.js", "src/x/b.js"]);
  const sample = 'import a from "./a.js";\nimport { s } from "../core/s.js";\nexport { b } from "./b.js";\nconst c = await import("./b.js");\nconst d = await import(\'../core/s.js\');\n';
  expect(await rewriteImports(sample, "src/x/y.js", (to, spec) => (owned.has(to) ? `${spec}?v=2` : null))).toBe(
    'import a from "./a.js?v=2";\nimport { s } from "../core/s.js";\nexport { b } from "./b.js?v=2";\nconst c = await import("./b.js?v=2");\nconst d = await import(\'../core/s.js\');\n'
  );
});

test("a tab hears a swap for its own Block editor code, a reload for shared code and nothing for code it never runs", () => {
  const ask = (files, extra = {}) => answer(state, { changes: [{ stamp: 1, files }], since: 0, stamp: 1, plugins: ["blockeditor"], ...extra });
  const swap = ask(["src/page/editor.js"]);
  expect(swap.kind).toBe("swap");
  expect(swap.booted).toEqual({ "plugins/page.js": "src/plugins/page.js", "plugins/page-view.js": "src/plugins/page-view.js" });
  expect(swap.next.entries).toEqual({ "plugins/page.js": "src/plugins/page.js?v=1" });
  expect(swap.fresh).toContain("src/page/editor.js?v=1");
  for (const name of swap.fresh) {
    expect(swap.next.files[name].own).toBe("clay:blockeditor");
    for (const dep of [...swap.next.files[name].imports, ...swap.next.files[name].dynamicImports]) expect(swap.next.files[dep]).toBeTruthy();
  }

  expect(ask(["src/page/view.js"]).next.entries).toEqual({ "plugins/page-view.js": "src/plugins/page-view.js?v=1" });
  expect(ask(["src/core/save.js"]).kind).toBe("stale");
  const sheet = Object.keys(state.inputs).find((file) => file.startsWith("src/sheet/") && !state.owned.has(file));
  expect(ask([sheet]).kind).toBe(null);
  expect(ask([sheet], { plugins: ["sheet"] }).kind).toBe("stale");
  // A change the tab already heard about is not news.
  expect(ask(["src/page/editor.js"], { since: 1 }).kind).toBe(null);
  // The router runs only on a page that loaded clay-router.js by its own tag.
  expect(state.satellites["clay-router.js"]).toBe("route/route.js");
  expect(ask(["src/route/route.js"]).kind).toBe(null);
  expect(ask(["src/route/route.js"], { satellites: ["clay.js", "clay-router.js"] }).kind).toBe("stale");
});
