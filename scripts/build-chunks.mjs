// One esbuild build of every runtime entry: the loader, each module the loader can ask
// for (MODULES in src/loader-logic.js) and each satellite's target. Splitting gives
// every module exactly one output, so a page never runs two copies of save, sync or
// page state. The manifest maps logical paths to hashed files and lists each file's
// static imports, so a bootstrap and the loader can preload a closure in one round trip.
import * as esbuild from "esbuild";
import { createHash } from "node:crypto";
import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BOOT_IMPORTS, EDIT_BOOT_IMPORTS, EDITOR_BOOT_IMPORTS } from "../src/lib/boot-imports.js";
import { ownedModules, READER_CORE, rootsOf, SWAPS } from "./ownership.mjs";
import { satelliteTargets } from "./satellites.mjs";

export const BOOT_PREFIX = ["core/draft-mode.js", "core/is-edit-mode.js", "lib/region-policy.js"];
// Chunks an edit boot fetches through a dynamic import, which no static closure sees:
// live sync and conflicts each start their edit half as they evaluate, and edit-mode
// fetches the mode lifecycle when the initial edit activates. They are listed in the
// supplement's edit boot imports, so the loader preloads them with the rest of its plan,
// and only a page that fetched the supplement ever sees the list.
export const EDIT_DYNAMIC_IMPORTS = ["sync/live-sync-edit.js", "sync/conflicts-edit.js", "sync/conflicts.js", "sync/conflict-footprints.js", "core/mode-lifecycle.js", "sync/presence-store.js", "lib/app-versions.js"];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
// A file's code without the names of the chunks it imports: a file renamed only because a
// chunk it names got a new hash keeps the same `code` (src/lib/runtime-swap.js).
const CHUNK_NAME = /(["'])(?:\.\.?\/)+[\w./-]*?-[A-Z0-9]{8}\.js\1/g;
const codeOf = (text) => sha256(text.replace(CHUNK_NAME, '"#"')).slice(0, 16);

// What one build of the runtime entries needs: the loader's tables, the package, and the
// logical paths esbuild builds.
async function chunkPlan(root) {
  const { MODULES, CORE_WAVES, PLUGIN_PATHS, READER_HALF, IMPLIES } = await import(pathToFileURL(path.join(root, "src/loader-logic.js")).href);
  const { version, name: pkgName } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const satellites = await satelliteTargets(root);
  const bootImports = Object.values(BOOT_IMPORTS).flat();
  const coreExports = Object.fromEntries(CORE_WAVES.always.map((file) => [file, file]));
  // A satellite whose own target is an always-wave module keeps an individual entry
  // as a compatibility wrapper, so it never evaluates the whole wave early.
  const satellitesInCore = new Set(Object.values(satellites).filter((file) => coreExports[file]));
  const logical = [...new Set([
    "loader.js",
    READER_CORE,
    ...Object.keys(MODULES).filter((file) => !coreExports[file] || satellitesInCore.has(file)),
    ...Object.values(satellites),
    ...bootImports,
    ...EDIT_BOOT_IMPORTS,
    ...EDITOR_BOOT_IMPORTS,
  ])];
  return { MODULES, CORE_WAVES, PLUGIN_PATHS, READER_HALF, IMPLIES, version, pkgName, satellites, coreExports, logical };
}

function chunkOptions({ coreExports, logical }, { root, outdir, plugins }) {
  return {
    absWorkingDir: root,
    entryPoints: logical.map((p) => `src/${p}`),
    outbase: "src",
    outdir,
    bundle: true,
    splitting: true,
    format: "esm",
    minify: true,
    entryNames: "[dir]/[name]-[hash]",
    chunkNames: "c-[hash]",
    external: ["https://*"],
    legalComments: "linked",
    metafile: true,
    logLevel: "warning",
    logOverride: { "commonjs-variable-in-esm": "silent" },
    plugins: [readerCorePlugin(coreExports), pageNamePlugin(), recoveryControlsPlugin(), ...plugins],
  };
}

export async function emitChunks({ root, outdir, plugins = [], keep = false }) {
  const plan = await chunkPlan(root);
  // A watch build keeps the files it wrote before: a tab running an earlier build still
  // lazy imports them, and the manifest keeps their records.
  const kept = keep ? await keptFiles(outdir) : {};
  if (!keep) await rm(outdir, { recursive: true, force: true });
  const result = await esbuild.build(chunkOptions(plan, { root, outdir, plugins }));
  return finishChunks(plan, result, { root, outdir, kept });
}

// The watch build's esbuild context (scripts/watch.mjs): the same build, rebuilt on demand,
// keeping earlier files.
export async function chunkContext({ root, outdir, plugins = [] }) {
  const plan = await chunkPlan(root);
  const context = await esbuild.context(chunkOptions(plan, { root, outdir, plugins }));
  return {
    async rebuild() {
      const kept = await keptFiles(outdir);
      return finishChunks(plan, await context.rebuild(), { root, outdir, kept });
    },
    dispose: () => context.dispose(),
  };
}

// The records of an earlier build's files still on disk, from the manifest it wrote.
async function keptFiles(outdir) {
  let old;
  try {
    old = JSON.parse(await readFile(path.join(outdir, "manifest.json"), "utf8"));
  } catch {
    return {};
  }
  const kept = {};
  for (const [file, record] of Object.entries(old.files ?? {})) {
    if (await access(path.join(outdir, file)).then(() => true, () => false)) kept[file] = record;
  }
  return kept;
}

async function finishChunks({ MODULES, CORE_WAVES, PLUGIN_PATHS, READER_HALF, IMPLIES, version, pkgName, satellites, coreExports }, result, { root, outdir, kept }) {
  const rel = (p) => path.relative(outdir, path.resolve(root, p)).split(path.sep).join("/");
  const entries = {};
  const files = {};
  for (const [out, meta] of Object.entries(result.metafile.outputs)) {
    const file = rel(out);
    const bytes = await readFile(path.resolve(root, out));
    files[file] = {
      sha256: sha256(bytes),
      ...(file.endsWith(".js") ? { code: codeOf(bytes.toString("utf8")) } : {}),
      bytes: bytes.length,
      contentType: file.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/plain; charset=utf-8",
      imports: (meta.imports ?? []).filter((i) => i.kind === "import-statement" && !i.external).map((i) => rel(i.path)),
      dynamicImports: (meta.imports ?? []).filter((i) => i.kind === "dynamic-import" && !i.external).map((i) => rel(i.path)),
    };
    if (meta.entryPoint) entries[meta.entryPoint.replace(/^src\//, "")] = file;
  }
  // The modules each swappable plugin alone reaches (scripts/ownership.mjs): a chunk made
  // only of them is that plugin's (`own`), and an open tab may run a new copy of it.
  const roots = rootsOf(MODULES, satellites);
  const owners = Object.entries(SWAPS).map(([name, paths]) => [name, ownedModules(result.metafile.inputs, roots, paths.map((p) => `src/${p}`))]);
  const glue = [];
  for (const [out, meta] of Object.entries(result.metafile.outputs)) {
    const file = rel(out);
    const inputs = Object.keys(meta.inputs);
    if (!inputs.length) {
      glue.push(file);
      continue;
    }
    const owner = owners.find(([, owned]) => inputs.every((m) => owned.has(m)));
    if (owner) files[file].own = owner[0];
  }
  // A chunk with no modules of its own (esbuild's re-export glue) holds no state: it is a
  // plugin's when every file that imports it is that plugin's.
  for (let changed = true; changed;) {
    changed = false;
    for (const file of glue) {
      if (files[file].own) continue;
      const by = Object.values(files).filter((f) => f.imports.includes(file) || f.dynamicImports.includes(file));
      const own = by[0]?.own;
      if (own && by.every((f) => f.own === own)) {
        files[file].own = own;
        changed = true;
      }
    }
  }
  // Every always-wave logical path names the aggregate's one file, so the loader, the
  // bootstraps and the meter treat five entries as one request.
  const aggregate = entries[READER_CORE];
  if (!aggregate) throw new Error(`the manifest has no ${READER_CORE} entry`);
  for (const file of Object.keys(coreExports)) entries[file] ??= aggregate;
  // The paths a view-mode plan can name and a satellite preloads: the always core
  // wave, both halves of every plugin that is not edit-only (view names the owner half,
  // a draft the plain one), the boot imports those paths pull in, and every satellite
  // target, which is its own script tag on a page of any mode. Everything else is
  // edit-only and goes to the supplement, so a reader never downloads its index.
  const viewPaths = new Set([
    "loader.js",
    READER_CORE,
    ...CORE_WAVES.always,
    ...Object.values(PLUGIN_PATHS).filter((s) => !s.editOnly).flatMap((s) => [s.path, s.ownerPath].filter(Boolean)),
    ...Object.values(satellites),
  ]);
  const viewBootImports = Object.fromEntries(Object.entries(BOOT_IMPORTS).filter(([p]) => viewPaths.has(p)));
  const editBootImports = Object.fromEntries(Object.entries(BOOT_IMPORTS).filter(([p]) => !viewPaths.has(p)));
  for (const list of Object.values(viewBootImports)) for (const file of list) viewPaths.add(file);
  // The import closure of a set of entries: every file preloadEntries can reach from
  // them, one file at a time in the order it meets them.
  const closureKeys = (paths) => {
    const seen = new Set();
    const add = (file) => {
      if (!file || seen.has(file)) return;
      seen.add(file);
      for (const dep of files[file]?.imports ?? []) add(dep);
    };
    for (const p of paths) add(entries[p]);
    return seen;
  };
  // An empty import list is the same as no key: preloadEntries reads a missing list as
  // an empty one. The supplement skips what the main manifest already lists.
  const importsOf = (want, known = new Set()) => Object.fromEntries(
    [...want].filter((file) => !known.has(file) && files[file].imports.length).map((file) => [file, files[file].imports]),
  );
  const viewEntries = Object.fromEntries(Object.entries(entries).filter(([p]) => viewPaths.has(p)));
  const editEntries = Object.fromEntries(Object.entries(entries).filter(([p]) => !viewPaths.has(p)));
  const viewFiles = closureKeys(Object.keys(viewEntries));
  const viewImports = importsOf(viewFiles);
  const editImports = importsOf(closureKeys(Object.keys(editEntries)), viewFiles);
  const code = `export default ${JSON.stringify({ version, entries: viewEntries, imports: viewImports, bootImports: viewBootImports })};\n`;
  const runtime = `manifest-${sha256(code).slice(0, 8).toUpperCase()}.js`;
  const editCode = `export default ${JSON.stringify({ entries: editEntries, imports: editImports, bootImports: editBootImports, editBootImports: [...EDIT_BOOT_IMPORTS, ...EDIT_DYNAMIC_IMPORTS], editorBootImports: EDITOR_BOOT_IMPORTS })};\n`;
  const editRuntime = `manifest-edit-${sha256(editCode).slice(0, 8).toUpperCase()}.js`;
  const packed = await packedScripts({ root, entries, satellites });
  for (const [name, body] of [[runtime, code], [editRuntime, editCode], ...packed.files]) {
    await writeFile(path.join(outdir, name), body);
    files[name] = { sha256: sha256(body), code: codeOf(body), bytes: Buffer.byteLength(body), contentType: "text/javascript; charset=utf-8", imports: [], dynamicImports: [] };
  }
  const build = sha256(Object.keys(files).sort().map((f) => `${f} ${files[f].sha256}`).join("\n"));
  // A watch build's earlier files stay listed while they stay on disk.
  for (const [file, record] of Object.entries(kept)) files[file] ??= record;
  // What a tab needs to find the paths it runs or can switch to from clay.plugins
  // (src/lib/runtime-swap.js): each plugin's paths, with its reader half's.
  const pathsOf = (spec) => [spec?.path, spec?.ownerPath].filter(Boolean);
  const plugins = Object.fromEntries(Object.entries(PLUGIN_PATHS).map(([name, spec]) => [name, [...pathsOf(spec), ...pathsOf(PLUGIN_PATHS[READER_HALF[name]])]]));
  // What a page brings in, for the ClayJS that goes into a downloaded page (src/pack/runtime.js): the plugins that load
  // unasked, what each one brings with it, and the libraries that only clay.assets asks for.
  const defaults = Object.entries(PLUGIN_PATHS).filter(([, spec]) => spec.default).map(([name]) => name);
  const assets = result.metafile.inputs["src/lib/assets.js"].imports.filter((i) => i.kind === "dynamic-import").map((i) => i.path.replace(/^src\//, ""));
  const manifest = { schema: 1, package: pkgName, version, build, runtime, edit: editRuntime, entries, files, satellites, swap: SWAPS, plugins, defaults, implies: IMPLIES, assets, packed: packed.names, core: [...CORE_WAVES.always, ...CORE_WAVES.editOnly] };
  // Written whole or not at all: an open tab may read it the moment a watch build ends.
  const target = path.join(outdir, "manifest.json");
  await writeFile(`${target}.tmp`, `${JSON.stringify(manifest, null, 1)}\n`);
  await rename(`${target}.tmp`, target);
  return { manifest, metafile: result.metafile, satellites };
}

// The loader asks for each always-wave module through MODULES, and every one of
// those thunks is a dynamic import: esbuild gives each its own chunk, so dropping the
// entry roots alone would still cost one request per module. In the built graph each
// of those exact thunks is rewritten to read the namespace src/reader-core.js exports
// under the same logical path. Source mode keeps the plain thunks: only this build
// runs the transform, and it asserts one replacement per path.
function readerCorePlugin(coreExports) {
  return {
    name: "reader-core",
    setup(build) {
      build.onLoad({ filter: /src[\/\\]loader-logic\.js$/ }, async (args) => {
        let source = await readFile(args.path, "utf8");
        for (const [file, key] of Object.entries(coreExports)) {
          source = replaceOnce(
            source,
            `() => import("./${file}")`,
            `() => import("./${READER_CORE}").then((m) => m.core["${key}"])`,
            `the ${file} thunk`,
          );
        }
        return { contents: source, loader: "js" };
      });
    },
  };
}

// The rule for page names is a few lines that many parts share. A shared module gets a file of its
// own, one more request on every page, so each part that imports this one carries its own copy.
function pageNamePlugin() {
  return {
    name: "page-name",
    setup(build) {
      const root = build.initialOptions.absWorkingDir;
      const relative = (file) => path.relative(root, file).split(path.sep).join("/");
      build.onResolve({ filter: /\/page-name\.js$/ }, (args) => ({
        path: `${relative(path.resolve(args.resolveDir, args.path))}?${relative(args.importer)}`, namespace: "page-name",
      }));
      build.onLoad({ filter: /.*/, namespace: "page-name" }, async (args) => ({
        contents: await readFile(path.resolve(root, args.path.split("?")[0]), "utf8"), loader: "js",
      }));
    },
  };
}

// Inline the stateless serializer in its lazy consumers (recovery, New blank document) so
// they cannot split the existing persist chunk and add a request to every edit or draft boot.
function recoveryControlsPlugin() {
  return {
    name: "recovery-controls",
    setup(build) {
      build.onResolve({ filter: /control-serialize\.vendor\.js$/ }, (args) => {
        if (!/[\\/](?:plugins[\\/]visitor-drafts[\\/]recovery|core[\\/]new-document)\.js$/.test(args.importer)) return;
        // esbuild hashes a plugin namespace's path as given, so an absolute path would make
        // every chunk name depend on the folder the build runs in. Keep it root-relative.
        const root = build.initialOptions.absWorkingDir;
        // New blank document gets its own namespace, so it inlines its own copy: one module both
        // imported would be split into a chunk they share.
        const namespace = /new-document\.js$/.test(args.importer) ? "new-document-controls" : "recovery-controls";
        return { path: path.relative(root, path.resolve(args.resolveDir, args.path)).split(path.sep).join("/"), namespace };
      });
      build.onLoad({ filter: /.*/, namespace: "recovery-controls" }, async (args) => ({
        contents: await readFile(path.resolve(build.initialOptions.absWorkingDir, args.path), "utf8"), loader: "js",
      }));
      build.onLoad({ filter: /.*/, namespace: "new-document-controls" }, async (args) => ({
        contents: await readFile(path.resolve(build.initialOptions.absWorkingDir, args.path), "utf8"), loader: "js",
      }));
    },
  };
}

function replaceOnce(source, needle, replacement, label) {
  const parts = source.split(needle);
  if (parts.length !== 2) throw new Error(`${label} must contain ${needle} exactly once, found ${parts.length - 1}`);
  return parts.join(replacement);
}

function closureOf(manifest, seeds) {
  const want = [];
  const seen = new Set();
  const add = (file) => {
    if (!file || seen.has(file)) return;
    seen.add(file);
    want.push(file);
    for (const dep of manifest.files[file]?.imports ?? []) add(dep);
  };
  for (const seed of seeds) add(seed);
  return want;
}

// The one statement every entry's `/* clay:chunk-prelude */` marker becomes. The
// first bootstrap to run chooses, once, between this release's chunks and the module
// tree beside them, and records the choice on window.clay; every later bootstrap
// imports its own entry from that same choice, so a page never runs two copies of a
// module (two save pipelines, two transform registries).
function bootstrapSource(payload) {
  return `var __clayChunks = (function (M) {
  var clay = window.clay = window.clay || {};
  var dir = new URL(M.dir, base + "/").href;
  var tree = base.slice(-5) === "/dist" ? base.slice(0, -5) : base;
  var have = {};
  document.head.querySelectorAll('link[rel="modulepreload"]').forEach(function (link) { have[link.href] = true; });
  // Only an explicit ?editmode=true asks for the supplement, or the window.clayEditMode
  // global a standalone page sets before this script; the owner cookie is not an edit
  // request, because an owner who opens a document in view resolves to view.
  function __clayLikelyEdit(search) {
    var asked = new URLSearchParams(search).get("editmode");
    if (asked) return asked === "true";
    if (typeof clayEditMode !== "undefined") return Boolean(clayEditMode);
    return typeof __hyperclayEditMode !== "undefined" && Boolean(__hyperclayEditMode);
  }
  var likelyEdit = __clayLikelyEdit(window.location.search);
  // The supplement an edit page is about to import, preloaded like the manifest.
  if (likelyEdit) M.preload.push(M.edit);
  M.preload.forEach(function (file) {
    var href = dir + file;
    if (have[href]) return;
    have[href] = true;
    var link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = href;
    link.setAttribute("clay", "no-save");
    document.head.appendChild(link);
  });
  if (!clay.__runtime) {
    clay.__runtime = Promise.all([
      import(dir + M.manifest),
      likelyEdit ? import(dir + M.edit).catch(function () { return null; }) : null
    ]).then(function (r) {
      var manifest = r[0].default;
      manifest.base = dir;
      var edit = r[1] ? r[1].default : null;
      var hints = null;
      // The cached hint fetch a resolved edit, draft or first entry uses. A failed one
      // clears itself for retry and never selects another release.
      function loadEditHints() {
        if (!hints) {
          hints = (edit ? Promise.resolve(edit) : import(dir + M.edit).then(function (m) { return m.default; }))
            .catch(function (err) { hints = null; throw err; });
        }
        return hints;
      }
      // A code swap (src/lib/runtime-swap.js) imports the chunks a watch build adds here.
      function load(file) { return import(dir + file); }
      return { chunks: true, dir: dir, manifest: manifest, edit: edit, loadEditHints: loadEditHints, load: load };
    }, function (err) {
      console.warn("clayjs: the bundled runtime did not load, loading the module tree instead:", err);
      return { chunks: false, tree: tree };
    });
  }
  return { tree: tree, runtime: clay.__runtime };
})(${JSON.stringify(payload)})`;
}

const PRELUDE = "/* clay:chunk-prelude */";

// Every script of ClayJS once more, for a page that has ClayJS in it (src/pack/runtime.js). It reads its address from the
// packed one, which is as the page wrote it, preloads nothing, and gets its chunks from the registry in the first ClayJS script of the page
// (src/pack/registry.js), also when it runs before that one.
const PACKED_ADDRESS = 'new URL(decodeURIComponent((/;from=([^;,]*)/.exec(script.src.slice(0, 8000)) || [])[1] || "").replace(/&(?:amp|#38|#x26);/gi, "&"), location.href)';
const PACKED_PRELUDE = `var __clayPacked = clay.__packed = clay.__packed || {};
  if (!__clayPacked.load) {
    var __clayOpened = new Promise(function (resolve) { __clayPacked.open = resolve; });
    __clayPacked.load = function (file) { return __clayOpened.then(function (load) { return load(file); }); };
  }
  // Where a host tells a page that ClayJS changed on its disk, this one can only load again (src/lib/runtime-swap.js).
  clay.__runtime = clay.__runtime || Promise.resolve({ chunks: false });
`;

async function packedScripts({ root, entries, satellites }) {
  const names = { registry: null, scripts: {} };
  const files = [];
  const emit = (name, body) => {
    const file = `packed-${name}-${sha256(body).slice(0, 8).toUpperCase()}.js`;
    files.push([file, body]);
    return file;
  };
  const registry = await readFile(path.join(root, "src/pack/registry.js"), "utf8");
  names.registry = emit("registry", registry.slice(registry.indexOf("\n(function") + 1));
  for (const [name, target] of Object.entries(satellites)) {
    let code = await readFile(path.join(root, "entries", name), "utf8");
    code = replaceOnce(code, "new URL(script.src, location.href)", PACKED_ADDRESS, `entries/${name}`);
    code = replaceOnce(code, PRELUDE, PACKED_PRELUDE, `entries/${name}`);
    code = replaceOnce(code, `import(base + "/src/${target}")`, `__clayPacked.load(${JSON.stringify(entries[target])})`, `entries/${name}`);
    names.scripts[name] = emit(name.replace(/\.js$/, ""), (await esbuild.transform(code, { minify: true, target: "es2020" })).code);
  }
  return { names, files };
}

export async function emitBootstraps({ root, outdir, manifest, satellites }) {
  const loader = manifest.entries["loader.js"];
  if (!loader) throw new Error("the manifest has no loader.js entry");
  const preload = closureOf(manifest, [loader, manifest.runtime, ...BOOT_PREFIX.map((p) => manifest.entries[p])]);
  const clay = await readFile(path.join(root, "entries/clay.js"), "utf8");
  const code = replaceOnce(
    replaceOnce(
      clay,
      PRELUDE,
      bootstrapSource({ dir: "m/", manifest: manifest.runtime, edit: manifest.edit, preload }),
      "entries/clay.js",
    ),
    'import(base + "/src/loader.js")',
    `__clayChunks.runtime.then(function (R) {
  if (!R.chunks) return import(__clayChunks.tree + "/src/loader.js");
  window.clay.__chunked = true;
  return import(R.dir + R.manifest.entries["loader.js"]).then(function (m) {
    return { boot: function (b, p, resolve) { return m.boot(b, p, resolve, R.manifest, R.edit, R.loadEditHints); } };
  });
})`,
    "entries/clay.js",
  );
  await writeFile(path.join(outdir, "clay.js"), code);
  for (const [name, target] of Object.entries(satellites)) {
    if (name === "clay.js") continue;
    const entry = manifest.entries[target];
    if (!entry) throw new Error(`the manifest has no ${target} entry`);
    const source = await readFile(path.join(root, "entries", name), "utf8");
    const prelude = bootstrapSource({
      dir: "m/",
      manifest: manifest.runtime,
      edit: manifest.edit,
      preload: closureOf(manifest, [entry, manifest.runtime]),
    });
    const satellite = replaceOnce(
      replaceOnce(source, PRELUDE, prelude, `entries/${name}`),
      `import(base + "/src/${target}")`,
      `__clayChunks.runtime.then(function (R) {
  if (!R.chunks) return import(__clayChunks.tree + "/src/${target}");
  var file = R.manifest.entries["${target}"];
  if (!file) throw new Error("clayjs: release " + R.manifest.version + " has no ${target}");
  return import(R.dir + file);
})`,
      `entries/${name}`,
    );
    await writeFile(path.join(outdir, name), satellite);
  }
}
