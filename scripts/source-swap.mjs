// The source half of a code swap (src/lib/runtime-swap.js), for a dev host that serves
// ClayJS's source tree (the starter-templates dev server). The host stamps the Block
// editor's own modules: a request for an owned module with `?v=<stamp>` gets its imports of
// other owned modules stamped the same way, so the tab runs a new copy of them, while every
// shared module and vendor bundle keeps its one copy. `answer` tells a tab what changed
// since the stamp it last saw, in the shape the built manifest gives the swap.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { init, parse } from "es-module-lexer";
import { CORE_WAVES, MODULES, PLUGIN_PATHS, READER_HALF } from "../src/loader-logic.js";
import { pagePlan } from "../src/lib/runtime-swap.js";
import { satelliteTargets } from "./satellites.mjs";
import { ownedModules, rootsOf, SWAPS } from "./ownership.mjs";

const OWNER = "clay:blockeditor";
const HALVES = SWAPS[OWNER];
const isVendor = (file) => /(^|\/)vendor\//.test(file);
const relative = (spec) => typeof spec === "string" && (spec.startsWith("./") || spec.startsWith("../"));
const target = (file, spec) => path.posix.join(path.posix.dirname(file), spec.split("?")[0]);

// Each plugin name to its paths and its reader half's, as the build writes manifest.plugins.
const pathsOf = (spec) => [spec?.path, spec?.ownerPath].filter(Boolean);
const PLUGINS = Object.fromEntries(Object.entries(PLUGIN_PATHS).map(([name, spec]) => [name, [...pathsOf(spec), ...pathsOf(PLUGIN_PATHS[READER_HALF[name]])]]));
const CORE = [...CORE_WAVES.always, ...CORE_WAVES.editOnly];

/**
 * The source tree's import graph from every module something loads by name, in esbuild's
 * metafile.inputs shape ("src/page/editor.js": { imports: [{ path, kind }] }), and the
 * modules only the Block editor reaches. Vendor bundles are leaves: they import nothing
 * of ClayJS's.
 */
export async function sourceState(root) {
  await init;
  const satellites = await satelliteTargets(root);
  const roots = rootsOf(MODULES, satellites);
  const inputs = {};
  const stack = [...roots];
  while (stack.length) {
    const file = stack.pop();
    if (inputs[file]) continue;
    const imports = [];
    inputs[file] = { imports };
    if (isVendor(file)) continue;
    let code;
    try {
      code = await readFile(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    for (const record of parse(code)[0]) {
      if (!relative(record.n)) continue;
      const to = target(file, record.n);
      imports.push({ path: to, kind: record.d === -1 ? "import-statement" : "dynamic-import" });
      stack.push(to);
    }
  }
  return { inputs, satellites, owned: ownedModules(inputs, roots, HALVES.map((p) => `src/${p}`)) };
}

/**
 * `code` (the module at `file`, from the build root) with its relative imports rewritten:
 * `to(target, specifier)` gets each imported module's path from the build root and returns
 * the specifier to import it by, or null to keep the one it has.
 */
export async function rewriteImports(code, file, to) {
  await init;
  let out = "";
  let at = 0;
  for (const record of parse(code)[0]) {
    if (!relative(record.n)) continue;
    const next = to(target(file, record.n), record.n);
    if (next == null) continue;
    // A static import's span is the bare specifier; a dynamic one's keeps its quotes.
    const quoted = record.d > -1 && /["'`]/.test(code[record.s]);
    out += code.slice(at, quoted ? record.s + 1 : record.s) + next;
    at = quoted ? record.e - 1 : record.e;
  }
  return out + code.slice(at);
}

/** An owned module's code with its imports of other owned modules stamped `?v=<stamp>`. */
export function stampImports(code, file, owned, stamp) {
  return rewriteImports(code, file, (to, specifier) => (owned.has(to) ? `${specifier}?v=${stamp}` : null));
}

/**
 * What a tab should do about the source changes after `since`. `changes` is the host's
 * log, [{ stamp, files: ["src/page/editor.js"] }]; `plugins` and `editPlugins` are the
 * tab's clay.plugins and clay.editPlugins, and `satellites` the entry scripts it loaded by
 * their own tag (clay-router.js). A changed shared module the page runs asks for
 * a reload; a changed half of the Block editor names its stamped entry and the owned
 * modules it reaches, which the tab imports before the swap; anything else is nothing.
 */
export function answer({ inputs, owned, satellites: targets = {} }, { changes, since, stamp, plugins = [], editPlugins = [], satellites = [] }) {
  const changed = new Set(changes.filter((change) => change.stamp > since).flatMap((change) => change.files));
  const plan = pagePlan({ plugins: PLUGINS, core: CORE }, plugins, editPlugins);
  const reach = (from, stop = new Set()) => {
    const seen = new Set();
    const stack = [...from];
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file) || stop.has(file)) continue;
      seen.add(file);
      stack.push(...(inputs[file]?.imports ?? []).map((i) => i.path));
    }
    return seen;
  };
  const roots = [...plan.roots, ...satellites.filter((name) => targets[name]).map((name) => targets[name])];
  const runs = reach(roots.map((p) => `src/${p}`), new Set(plan.optional.map((p) => `src/${p}`)));
  if ([...changed].some((file) => runs.has(file) && !owned.has(file))) return { stamp, kind: "stale" };
  const halves = HALVES.filter((half) => runs.has(`src/${half}`) && [...reach([`src/${half}`])].some((file) => owned.has(file) && changed.has(file)));
  if (!halves.length) return { stamp, kind: null };
  const name = (file) => `${file}?v=${stamp}`;
  const files = {};
  for (const file of reach(halves.map((half) => `src/${half}`))) {
    if (!owned.has(file)) continue;
    const ownedOf = (kind) => (inputs[file]?.imports ?? []).filter((i) => (i.kind === "dynamic-import") === kind && owned.has(i.path)).map((i) => name(i.path));
    files[name(file)] = { imports: ownedOf(false), dynamicImports: ownedOf(true), own: OWNER };
  }
  return {
    stamp,
    kind: "swap",
    // The names a tab booted with: the source files, unstamped.
    booted: Object.fromEntries(HALVES.map((half) => [half, `src/${half}`])),
    next: { entries: Object.fromEntries(halves.map((half) => [half, name(`src/${half}`)])), files },
    fresh: Object.keys(files),
  };
}
