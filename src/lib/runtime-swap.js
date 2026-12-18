// ClayJS's own code changed under an open tab: a watch build (scripts/watch.mjs) rewrote
// the folder clay.js loaded from. This compares the release the tab booted with the one on
// disk now and answers what the tab should do:
// - "stale": shared code this page runs changed, and only a reload brings it in;
// - "swap": only a swappable plugin's own files changed (`swap` in manifest.json);
// - null: nothing this page runs or can still load changed.
// The build records each file's owner (`own`) and its code without chunk names (`code`)
// in manifest.json, and a watch build keeps the records of earlier builds' files, so the
// files this tab booted with can still be looked up.

/**
 * The logical paths a page runs or can still switch to, from its plugin names
 * (clay.plugins, clay.editPlugins) and the manifest: roots to compare, the swappable
 * groups it touches (a group counts whole, so an edit boot also covers its reader half),
 * and the plugin paths it never loads (optional), which the loader's thunks would reach.
 */
export function pagePlan(next, plugins, editPlugins) {
  const pathsOf = (list) => (list ?? []).flatMap((name) => next.plugins?.[name] ?? []);
  const running = [...new Set(pathsOf(plugins))];
  const planned = [...new Set([...running, ...pathsOf(editPlugins)])];
  const swapRoots = Object.values(next.swap ?? {}).filter((paths) => paths.some((path) => planned.includes(path))).flat();
  const roots = ["loader.js", ...(next.core ?? []), ...planned];
  const optional = Object.values(next.plugins ?? {}).flat().filter((path) => !roots.includes(path) && !swapRoots.includes(path));
  return { running, roots, swapRoots, optional };
}

/**
 * booted: logical path to file name, as this tab booted. next: the manifest.json on disk.
 * roots: the logical paths this tab ran or can switch to. swapRoots: the swappable plugin
 * paths among them. optional: plugin paths it never loads, skipped among the loader's
 * imports.
 */
export function verdict({ booted, next, roots, swapRoots = [], optional = [] }) {
  const files = next?.files ?? {};
  const from = [...new Set([...roots, ...swapRoots])];
  const walk = (names) => {
    const loader = names["loader.js"];
    const skip = new Set(optional.map((path) => names[path]).filter(Boolean));
    const seen = new Set();
    const stack = [];
    for (const root of from) {
      if (!names[root]) return null;
      stack.push(names[root]);
    }
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file)) continue;
      const record = files[file];
      if (!record) return null;
      seen.add(file);
      stack.push(...(record.imports ?? []));
      // The loader can import every plugin, and this tab runs only the ones in roots.
      stack.push(...(record.dynamicImports ?? []).filter((dep) => file !== loader || !skip.has(dep)));
    }
    return seen;
  };
  const before = walk(booted ?? {});
  const after = walk(next?.entries ?? {});
  if (!before || !after) return { kind: "stale" };
  const shared = (set) => [...set].filter((file) => !files[file].own).map((file) => files[file].code ?? file).sort().join("\n");
  if (shared(before) !== shared(after)) return { kind: "stale" };
  const fresh = [...after].filter((file) => !before.has(file) && files[file].own);
  return fresh.length ? { kind: "swap", owner: files[fresh[0]].own, fresh } : { kind: null };
}

// The satellites (entries/*.js) this page loaded by their own script tag. The manifest
// sits in <folder>/m/ and the satellites in <folder>/.
function satelliteRoots(satellites = {}, base) {
  const dir = new URL("..", base).pathname;
  const loaded = new Set([...document.querySelectorAll("script[src]")].map((script) => {
    try {
      return new URL(script.getAttribute("src"), document.baseURI).pathname;
    } catch {
      return null;
    }
  }));
  return Object.entries(satellites).filter(([name]) => loaded.has(dir + name)).map(([, target]) => target);
}

/** What this tab should do about the ClayJS files that just changed on disk. */
export async function check() {
  // The chunked bootstrap keeps the release this tab booted. The module tree has none, so
  // only a reload brings in its new code.
  const booted = await window.clay?.__runtime;
  if (!booted?.chunks) return { kind: "stale" };
  let next;
  try {
    const response = await fetch(new URL("manifest.json", booted.dir), { cache: "no-store" });
    if (!response.ok) return { kind: "stale" };
    next = await response.json();
  } catch {
    return { kind: "stale" };
  }
  const edit = booted.edit ?? (await booted.loadEditHints?.().catch(() => null)) ?? null;
  const names = { ...booted.manifest.entries, ...edit?.entries };
  const plan = pagePlan(next, window.clay.plugins, window.clay.editPlugins);
  const roots = [...plan.roots, ...satelliteRoots(next.satellites, booted.dir)];
  const swapRoots = plan.swapRoots.filter((path) => names[path]);
  return { ...verdict({ booted: names, next, roots, swapRoots, optional: plan.optional }), running: swapRoots.filter((path) => plan.running.includes(path)) };
}

// file-change.js already waited for each path to go quiet; this joins the paths of one build.
const DEBOUNCE_MS = 100;
let timer = null;

/** file-change.js hands over every notice for ClayJS's own code: one check per burst. */
export function noticed(path, emit) {
  clearTimeout(timer);
  timer = setTimeout(() => changed(path, emit), DEBOUNCE_MS);
}

// A page running changed shared code reloads to get it. Until the swap lands, so does a
// page running a changed swappable plugin.
async function changed(path, emit) {
  const outcome = await check().catch((err) => {
    console.warn("clayjs: could not compare ClayJS's files with the ones this page runs:", err);
    return { kind: "stale" };
  });
  if (outcome.kind === "stale" || (outcome.kind === "swap" && outcome.running.length)) emit({ path, kind: "stale" });
}
