/**
 * @jest-environment node
 */
// ClayJS inside a downloaded page (src/pack/runtime.js), against a real build of the release. That it then runs with no
// internet is what scripts/verify-offline-download.mjs shows, in three browsers.
import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { emitBootstraps, emitChunks } from "../../../scripts/build-chunks.mjs";
import { resolveModules } from "../../../src/loader-logic.js";
import { packedIn, unpack } from "../../../src/pack/form.js";
import { gather, write } from "../../../src/pack/pack.js";
import { chunksFor, piecesOf, runtimeFrom } from "../../../src/pack/runtime.js";
import { parse } from "../../../src/vendor/es-module-lexer.vendor.js";

const root = path.resolve(new URL("../../..", import.meta.url).pathname);
const BASE = "https://clayjs.com/v1/";
let dist;
let manifest;

beforeAll(async () => {
  dist = await mkdtemp(path.join(os.tmpdir(), "clay-packed-"));
  const built = await emitChunks({ root, outdir: path.join(dist, "m") });
  manifest = built.manifest;
  await emitBootstraps({ root, outdir: dist, manifest, satellites: built.satellites });
}, 120000);

afterAll(() => rm(dist, { recursive: true, force: true }));

async function read(href) {
  if (!href.startsWith(BASE)) return null;
  const file = href.slice(BASE.length).split("?")[0];
  for (const folder of [dist, path.join(root, "entries")]) {
    const bytes = await readFile(path.join(folder, file)).catch(() => null);
    if (bytes) return { blob: new Blob([bytes]), type: "text/javascript" };
  }
  return null;
}
const gathered = (html, how = {}) => gather(html, { address: "https://ann.example.com/list.html", read, parse, clayjs: runtimeFrom({ base: BASE, read }), ...how });
const inside = (text, { dataStart, end }) => Buffer.from(text.slice(dataStart, end), "base64").toString();
const chunksIn = (code) => Object.keys(JSON.parse(gunzipSync(Buffer.from(/\)\("([A-Za-z0-9+/=]+)"\);/.exec(code)[1], "base64"))));

// Bug: somebody opens a bought app on a plane, and the one plugin that the list forgot stops the whole page.
test("the file has every module that the loader can ask for, in every mode", () => {
  const facts = [
    ["", {}],
    ['<main sap>', { hasSap: true }],
    ['<div editable="blocks">', { hasBlocks: true }],
    ['<form message-form>', { hasMessage: true }],
    ['<form data-type="form">', { hasMessage: true }],
    ['<style clay-variant="a"></style><style clay-variant="b"></style>', { hasVariants: true }],
    ['<meta name="hyper-source" content="https://hyperclay.com/templates/kanban">', { templateSource: "https://hyperclay.com/templates/kanban" }],
    ["<script data-rules-name=api>{site: 1}</script>", { hasSite: true }],
    ['<html visitor-drafts="a">', { isDraftMode: true }],
  ];
  const queries = ["", "plugins=menu", "plugins=cms&exclude=menu", "plugins=blockeditor,visitor-drafts,visitor-menu", "plugins=sheet&exclude=sheet-tabs", "plugins=ai-edit&exclude=wire", "exclude=richclay,source", ...Object.keys(manifest.plugins).filter((name) => !/-view$/.test(name)).map((name) => "plugins=" + name)];
  let asked = 0;
  for (const query of queries) {
    for (const [html, fact] of facts) {
      const params = new URLSearchParams(query);
      const found = new Set(chunksFor(manifest, { html, scripts: [{ path: "clay.js", params }] }));
      for (const edit of [true, false]) {
        for (const fromDisk of [true, false]) {
          const { core, plugins, late } = resolveModules(params, edit || fact.isDraftMode === true, { canEdit: true, fromDisk, ...fact });
          for (const module of [...core, ...plugins, ...late]) {
            asked += 1;
            if (!found.has(manifest.entries[module])) throw new Error(`${query} ${html} asks for ${module}`);
          }
          for (const file of found) for (const next of manifest.files[file].imports) if (!found.has(next)) throw new Error(`${file} imports ${next}`);
        }
      }
    }
  }
  expect(asked).toBeGreaterThan(10000);
});

test("a page that does not use a library or an editor does not carry it", () => {
  const size = (html, query = "plugins=menu") => chunksFor(manifest, { html, scripts: [{ path: "clay.js", params: new URLSearchParams(query) }] });
  const sheet = manifest.entries["sheet/sheet.js"], library = manifest.entries["vendor/highlight.vendor.js"];
  expect(size("<p>")).not.toContain(sheet);
  expect(size("<p>")).not.toContain(library);
  expect(size("<script>clay.assets.load('highlight')</script>")).toContain(library);
  expect(size("<p>", "plugins=sheet")).toContain(sheet);
});

// Bug: a chunk that still names another one by its address finds nothing, because a blob has no folder.
test("no chunk of the release imports another one by its address once it is in pieces", async () => {
  let links = 0;
  for (const [file, record] of Object.entries(manifest.files)) {
    if (!file.endsWith(".js") || file.startsWith("packed-")) continue;
    const pieces = piecesOf(file, await readFile(path.join(dist, "m", file), "utf8"), record);
    links += (pieces.length - 1) / 2;
    const code = pieces.map((piece, i) => (i % 2 ? "blob:" + piece : piece)).join("");
    const left = parse(code)[0].filter(({ n }) => n && /^\.{0,2}\//.test(n));
    if (left.length) throw new Error(`${file} still imports ${left.map(({ n }) => n)}`);
    const later = [...code.matchAll(/__packed\.load\("([^"]+)"\)/g)].map(([, name]) => name);
    expect(new Set(later)).toEqual(new Set(record.dynamicImports));
  }
  expect(links).toBeGreaterThan(500);
});

test("the scripts of a page go in with the chunks once, and the page comes back letter for letter", async () => {
  const html = `<!doctype html><head>
<script src="https://clayjs.com/v1/clay.js?plugins=menu,undo&amp;exclude=source" defer></script>
<script src="https://clayjs.com/v1/clay-router.js"></script>
<script src="https://clayjs.com/v1/sap.js"></script></head><main sap>`;
  const page = await gathered(html);
  expect(page.stays).toEqual([]);
  const out = await write(page);
  const [clay, router, sap] = packedIn(out);
  expect(clay.from).toBe("https://clayjs.com/v1/clay.js?plugins=menu,undo&amp;exclude=source");
  expect([clay, router].every(({ of }) => /^[0-9a-f]{16}$/.test(of))).toBe(true);
  expect(sap.of).toBeNull();
  const chunks = chunksIn(inside(out, clay));
  for (const module of ["loader.js", "plugins/undo.js", "plugins/demo.js", "plugins/derive.js", manifest.satellites["clay-router.js"]]) expect(chunks).toContain(manifest.entries[module]);
  expect(chunks).not.toContain(manifest.entries["plugins/cms.js"]);
  expect(inside(out, router).length).toBeLessThan(5000);
  expect(unpack(out)).toBe(html);
});

// Bug: a page that writes "&amp;" in the address of ClayJS, as HTML asks for, lost every plugin behind it once it was opened
// from a disk, so its buttons did nothing.
test("a packed script reads its own address as the page meant it", async () => {
  const out = await write(await gathered('<script src="https://clayjs.com/v1/clay-router.js?a=1&amp;b=2&#38;c=3"></script>'));
  const [piece] = packedIn(out);
  const script = { src: out.slice(piece.start, piece.end), dataset: {}, getAttribute: () => null };
  const address = /new URL\(decodeURIComponent\(.*?location\.href\)/.exec(inside(out, piece))[0];
  const url = new Function("location", address.match(/[\w$]+(?=\.src\b)/)[0], "return " + address)({ href: "file:///tmp/a.html" }, script);
  expect([url.href, url.searchParams.get("b"), url.searchParams.get("c")]).toEqual(["https://clayjs.com/v1/clay-router.js?a=1&b=2&c=3", "2", "3"]);
});

// Bug: an app with a SapJS plugin of its own, or a tag for one of ours, got no ClayJS into its file at all.
test("a plugin that the page brings itself, or by a tag of its own, keeps nothing out", async () => {
  const html = '<script src="https://clayjs.com/v1/sap-plugins/grid.js"></script><script src="https://clayjs.com/v1/sap.js"></script><main sap plugins="my-own">';
  const page = await gathered(html);
  expect([page.stays, page.runtimeLost]).toEqual([[], false]);
  expect(inside(await write(page), packedIn(await write(page))[0])).toBe(await readFile(path.join(root, "entries/sap-plugins/grid.js"), "utf8"));
});

test("sap.js brings the plugins that the page's markup asks for", async () => {
  const html = '<script src="https://clayjs.com/v1/sap.js"></script><main sap plugins="grid">';
  const out = await write(await gathered(html));
  const code = inside(out, packedIn(out)[0]);
  expect(code).toContain(await readFile(path.join(root, "entries/sap-plugins/grid.js"), "utf8"));
  expect(code.endsWith(await readFile(path.join(root, "entries/sap.js"), "utf8"))).toBe(true);
});

// Bug: one script from this release and one from another are two copies of the save, and neither knows what the other did.
test("ClayJS goes in as a whole or not at all, and the person hears that it stays", async () => {
  const main = '<script src="https://clayjs.com/v1/clay.js"></script>';
  const why = async (html, how) => (await gathered(html, how)).stays.map(({ kind, why }) => [kind, why]);
  expect(await why(main + '<script src="https://clayjs.com/1.2.0/clay-router.js"></script>')).toEqual([["script", "clayjs"], ["script", "clayjs"]]);
  expect(await why(main + '<script type="module">import { a } from "https://clayjs.com/v1/src/lib/style.js"</script>')).toEqual([["script", "clayjs"], ["module", "clayjs"]]);
  expect(await why('<script src="https://clayjs.com/v2/clay.js"></script>')).toEqual([["script", "clayjs"]]);
  expect(await why('<script src="https://clayjs.com/v1/clay.standalone.js"></script>')).toEqual([["script", "clayjs"]]);
  expect(await why(main, { read: async () => null, clayjs: runtimeFrom({ base: BASE, read: async () => null }) })).toEqual([["script", "clayjs"]]);
  // A page whose own policy allows no blob could not start a chunk.
  const policy = (rule) => `<meta http-equiv="Content-Security-Policy" content="script-src ${rule}">`;
  expect(await why(policy("https: data:") + main)).toEqual([["script", "clayjs"]]);
  expect(await why(policy("https: data: blob:") + main)).toEqual([]);
});
