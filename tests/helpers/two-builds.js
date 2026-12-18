import { jest } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveModules } from "../../src/loader-logic.js";

/**
 * Real builds of a copy of this tree, one after another into one folder as the watch
 * build (scripts/watch.mjs) writes them: the copy a tab boots, then the code that changed
 * under it. `edits(rewrite, step)` runs before each build, with the build's index.
 */
export async function builds(prefix, count, edits) {
  const root = path.resolve(new URL("../..", import.meta.url).pathname);
  const work = await mkdtemp(path.join(os.tmpdir(), prefix));
  for (const dir of ["src", "entries"]) await cp(path.join(root, dir), path.join(work, dir), { recursive: true });
  for (const file of ["scripts/build-chunks.mjs", "scripts/ownership.mjs", "scripts/satellites.mjs", "package.json"]) await cp(path.join(root, file), path.join(work, file));
  await symlink(path.join(root, "node_modules"), path.join(work, "node_modules"));
  const outdir = path.join(work, "out");
  const rewrite = async (file, from, to) => {
    const at = path.join(work, file);
    const text = await readFile(at, "utf8");
    if (!text.includes(from)) throw new Error(`${file} no longer holds ${from}`);
    await writeFile(at, text.replace(from, to));
  };
  // esbuild refuses to run in jest's realm, so each build runs in a child process.
  const script = pathToFileURL(path.join(work, "scripts/build-chunks.mjs")).href;
  const manifests = [];
  for (let step = 0; step < count; step++) {
    await edits(rewrite, step);
    execFileSync(process.execPath, [
      "--input-type=module",
      "-e",
      `const { emitChunks } = await import(${JSON.stringify(script)}); await emitChunks({ root: ${JSON.stringify(work)}, outdir: ${JSON.stringify(outdir)}, keep: ${step > 0} });`,
    ], { cwd: work, stdio: "pipe" });
    manifests.push(JSON.parse(await readFile(path.join(outdir, "manifest.json"), "utf8")));
  }
  const base = pathToFileURL(outdir + path.sep).href;
  return {
    manifests,
    base,
    url: (file) => new URL(file, base).href,
    owned: (manifest) => Object.entries(manifest.files).filter(([, record]) => record.own === "clay:blockeditor").map(([file]) => file),
    // The built chunk whose code holds `text`, for a module the manifest gives no name.
    async chunkWith(manifest, text) {
      const found = [];
      for (const file of Object.keys(manifest.files)) if ((await readFile(path.join(outdir, file), "utf8")).includes(text)) found.push(file);
      if (found.length !== 1) throw new Error(`${found.length} chunks hold ${text}`);
      return import(new URL(found[0], base).href);
    },
    cleanup: () => rm(work, { recursive: true, force: true }),
  };
}

// A host that offers the Block editor: a read answers with its capability document, and
// a save is accepted with a new stamp.
export function stubHost() {
  globalThis.EventSource = class extends EventTarget {
    static CONNECTING = 0;
    static CLOSED = 2;
    readyState = 0;
    close() { this.readyState = 2; }
  };
  let stamp = 1;
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const saving = (init.method ?? "GET").toUpperCase() !== "GET";
    const etag = saving ? `"stamp-${++stamp}"` : `"stamp-${stamp}"`;
    const body = saving ? { msg: "Saved", etag } : { spec: 1, extensions: ["blockeditor"], document: { etag } };
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: { get: (name) => (String(name).toLowerCase() === "etag" ? etag : null) },
    };
  });
}

/**
 * Boot a build in a real (jsdom) document as chunks-boot.test.js boots it, and keep what
 * the chunked bootstrap keeps for lib/runtime-swap.js.
 */
export async function bootBuilt({ base, url }, manifest, { edit, body, params = "plugins=blockeditor" }) {
  document.head.innerHTML = "";
  document.body.innerHTML = body;
  window.clay = {};
  window.clayEditMode = edit;
  stubHost();
  const plan = resolveModules(new URLSearchParams(params), edit, { isDraftMode: false, hasSap: false });
  const pendingLate = new Set(plan.late.map((p) => p.slice(p.lastIndexOf("/") + 1, -3)));
  const announced = (event) => pendingLate.delete(event.detail.plugin);
  document.addEventListener("clay:plugin-ready", announced);
  const runtime = { ...(await import(url(manifest.runtime))).default, base };
  const hints = { ...(await import(url(manifest.edit))).default, base };
  const { boot } = await import(url(manifest.entries["loader.js"]));
  await boot("https://clayjs.com/1.0.0", new URLSearchParams(params), () => {}, runtime, edit ? hints : null, async () => hints);
  for (let i = 0; i < 200 && pendingLate.size; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  document.removeEventListener("clay:plugin-ready", announced);
  window.clay.__runtime = Promise.resolve({ chunks: true, dir: base, manifest: runtime, edit: edit ? hints : null, loadEditHints: async () => hints, load: (file) => import(new URL(file, base).href) });
}

/** The host serves `manifest` as the folder's manifest.json from now on. */
export function serveManifest(manifest) {
  const host = globalThis.fetch;
  globalThis.fetch = jest.fn(async (input, init) => (String(input).endsWith("/manifest.json") ? { ok: true, status: 200, json: async () => manifest } : host(input, init)));
}

/** The next clay:app-change for a slot, after `act`. */
export function nextAppChange(name, ms = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no clay:app-change for ${name} within ${ms} ms`)), ms);
    document.addEventListener("clay:app-change", function seen(event) {
      if (event.detail?.name !== name) return;
      clearTimeout(timer);
      document.removeEventListener("clay:app-change", seen);
      resolve(event.detail);
    });
  });
}
