/** @jest-environment node */
// A page and everything it shows in one file (src/pack), and the page again out of that file.
import { jest } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addressOf, packed, packedIn, unpack } from "../../src/pack/form.js";
import { gather, sizeOf, write } from "../../src/pack/pack.js";
import { fit } from "../../src/pack/photos.js";
import { parse } from "../../src/vendor/es-module-lexer.vendor.js";

const PAGE = "https://ann.example.com/club/sign-up.html";
const FILES = {
  "https://ann.example.com/_/uploads/0123456789abcdef/a%20b.jpg": ["image/jpeg", "photo"],
  "https://ann.example.com/_/uploads/0123456789abcdef/c.png": ["image/png", "drawing"],
  "https://ann.example.com/club/paper.webp": ["image/webp", "paper"],
  "https://fonts.example.com/css2?family=Inter&display=swap": ["text/css", "@font-face{font-family:Inter;src:url(/inter.woff2)}\n@font-face{src:url(/greek.woff2);unicode-range:U+0370-03FF}"],
  "https://fonts.example.com/inter.woff2": ["text/html; charset=utf-8", "wOF2 letters"],
  "https://cdn.example.com/react.js": ["text/javascript", "window.React = {}"],
  "https://cdn.example.com/web.css": ["text/css", "body { background: url('dots.png') }"],
  "https://cdn.example.com/dots.png": ["image/png", "dots"],
  "https://cdn.example.com/chunks.js": ["text/javascript", "const base = document.currentScript.src"],
  "https://cdn.example.com/map.css": ["text/css", ".pin { background: url('dots.png') }"],
  "https://cdn.example.com/map.js": ["text/javascript", `const home = document.querySelector('link[href$="map.css"]').href`],
  "https://cdn.example.com/old.js": ["text/javascript; charset=iso-8859-1", Buffer.from([0x63, 0x61, 0x66, 0xe9])],
  "https://cdn.example.com/twice.png": ["image/png, image/png", "twice"],
  "https://cdn.example.com/any.jpg": ["image/*", "any"],
  "https://esm.example.com/react": ["text/javascript", 'export * from "/react/dev.mjs"'],
  "https://esm.example.com/react/dev.mjs": ["text/javascript", "export const useState = 1"],
  "https://esm.example.com/dom": ["text/javascript", 'import { useState } from "/react"'],
  "https://esm.example.com/base": ["text/javascript", "export default import.meta.url"],
};
const read = async (href) => (FILES[href] ? { blob: new Blob([FILES[href][1]]), type: FILES[href][0] } : null);
const gathered = (html) => gather(html, { address: PAGE, read, parse });
const packedPage = async (html) => write(await gathered(html));
const inside = (address) => Buffer.from(address.slice(address.indexOf(";base64,") + 8), "base64").toString();
const bytesOf = (text, from) => {
  const piece = packedIn(text).find((each) => each.from === from);
  return piece ? inside(text.slice(piece.start, piece.end)) : null;
};

test("puts what a page shows into the page, and gives back the same page, letter for letter", async () => {
  const html = `\ufeff<!doctype html>
<link href='https://fonts.example.com/css2?family=Inter&amp;display=swap' rel="stylesheet">
<script src=https://cdn.example.com/react.js></script>
<img src="/_/uploads/0123456789abcdef/a b.jpg" srcset="../_/uploads/0123456789abcdef/c.png 1x, paper.webp 2x">
<p style="background:url(&quot;paper.webp&quot;)">Café</p>
<script type="application/json">{"photo":"\\/_\\/uploads\\/0123456789abcdef\\/c.png"}</script>`;
  const out = await packedPage(html);

  expect(out).not.toMatch(/https?:|\/_\/uploads|paper\.webp"/);
  expect(bytesOf(out, "/_/uploads/0123456789abcdef/a b.jpg")).toBe("photo");
  expect(bytesOf(out, "https://cdn.example.com/react.js")).toBe("window.React = {}");
  expect(bytesOf(out, "\\/_\\/uploads\\/0123456789abcdef\\/c.png")).toBe("drawing");
  const sheet = bytesOf(out, "https://fonts.example.com/css2?family=Inter&amp;display=swap");
  expect(bytesOf(sheet, "https://fonts.example.com/inter.woff2")).toBe("wOF2 letters");
  expect(unpack(out)).toBe(html);
});

// Catches: a bought app that loses the text that says what its owner may do with it, or gets a picture in the middle of it.
test("the license of a bought app stays as it is written", async () => {
  const license = `<script type="text/plain" data-app-license>
License for "paper.webp" & 'web.css' (https://cdn.example.com/react.js)
</script>`;
  const html = `<!doctype html><head>${license}<title>Shop</title></head><img src="paper.webp">`;
  const out = await packedPage(html);
  expect(packedIn(out)).toHaveLength(1);
  expect(out).toContain(license);
  expect(unpack(out)).toBe(html);
});

test("leaves on the web what would not work inside the file", async () => {
  const stays = async (html) => (await gathered(html)).stays.map(({ href, why }) => [href, why]);
  expect(await stays('<a href="/_/uploads/0123456789abcdef/c.png">c</a><script src="https://clayjs.com/v1/clay.js?plugins=menu"></script>')).toEqual([["https://clayjs.com/v1/clay.js?plugins=menu", "clayjs"]]);
  expect(await stays('<script src="https://cdn.example.com/chunks.js"></script><img src="gone.png">')).toEqual([["https://cdn.example.com/chunks.js", "own-address"], ["https://ann.example.com/club/gone.png", "unreadable"]]);
  // A map finds its pins through the address of its style sheet. A script in another encoding would count as UTF-8.
  expect(await stays('<link rel="stylesheet" href="https://cdn.example.com/map.css"><script src="https://cdn.example.com/map.js"></script><script src="https://cdn.example.com/old.js"></script>')).toEqual([["https://cdn.example.com/map.css", "looked-for"], ["https://cdn.example.com/old.js", "unreadable"]]);
  // Things that are more than one file, so the note does not say that everything is in the page.
  expect((await stays('<script type="importmap">{"imports":{"three/addons/":"https://esm.example.com/jsm/"}}</script><iframe src="map.html"></iframe><svg><use href="icons.svg#a"/></svg>')).map(([href]) => href)).toEqual(["https://esm.example.com/jsm/", "https://ann.example.com/club/map.html", "https://ann.example.com/club/icons.svg#a"]);
  const three = await gathered('<script type="importmap">{"imports":{"three":"https://esm.example.com/react/dev.mjs","three/addons/":"https://esm.example.com/jsm/"}}</script>');
  expect(three.places.map(({ address }) => address)).toEqual(["https://esm.example.com/react/dev.mjs"]);
  const policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' https:; img-src https: data:\">";
  const page = await gathered(policy + '<script src="https://cdn.example.com/react.js"></script><img src="paper.webp">');
  expect(page.stays).toEqual([{ href: "https://cdn.example.com/react.js", kind: "script", why: "policy" }]);
  expect(page.places.map(({ address }) => address)).toEqual(["paper.webp"]);
});

test("a type that a server writes in its own way does not break the picture", async () => {
  const html = '<img src="https://cdn.example.com/twice.png"><img src="https://cdn.example.com/any.jpg">';
  const out = await packedPage(html);
  expect(packedIn(out).map(({ type }) => type)).toEqual(["image/png", "image/jpeg"]);
  expect(unpack(out)).toBe(html);
});

const startOfHash = async (contents) => Buffer.from(await crypto.subtle.digest("SHA-256", typeof contents === "string" ? new TextEncoder().encode(contents) : contents)).toString("hex").slice(0, 16);

test("a file with other bytes than on the web says which file it was, and one with the same bytes does not", async () => {
  const [sheet, photo] = packedIn(await packedPage('<link rel="stylesheet" href="https://cdn.example.com/web.css"><img src="paper.webp">'));
  expect([sheet.of, photo.of]).toEqual([await startOfHash(FILES["https://cdn.example.com/web.css"][1]), null]);
});

test("a module that two others import is one module in the packed page too", async () => {
  const map = '<script type="importmap">{"imports":{"react":"https://esm.example.com/react","dom":"https://esm.example.com/dom"}}</script>';
  const out = await packedPage(map);
  const [react, dom] = packedIn(out).map(({ start, end }) => out.slice(start, end));
  expect(inside(dom)).toContain(react);

  const broken = await gathered(map.replace("/dom", "/base"));
  expect(broken.places).toEqual([]);
});

test("a style sheet that got its fonts still passes the hash the page gives for it", async () => {
  const html = '<link rel="stylesheet" href="https://cdn.example.com/web.css" integrity="sha384-old" crossorigin="anonymous">';
  const out = await packedPage(html);
  const [, hash] = /integrity="sha384-old sha384-([^"?]+)\?packed"/.exec(out);
  const digest = await crypto.subtle.digest("SHA-384", new TextEncoder().encode(bytesOf(out, "https://cdn.example.com/web.css")));
  expect(hash).toBe(Buffer.from(digest).toString("base64"));
  expect(unpack(out)).toBe(html);
  expect(await packedPage(html.replace("sha384-old", "sha512-old"))).toContain("sha512-old sha512-");

  // A host that takes only the first of two sheets out: the second hash of that one would keep the sheet from the web out.
  const other = '<link href="https://fonts.example.com/css2?family=Inter&display=swap" integrity="sha384-kept" rel="stylesheet">';
  const both = await packedPage(html + other);
  const one = unpack(both, ({ from }) => (from.includes("web.css") ? from : null));
  expect(one).toBe(html + both.slice(both.indexOf('<link href="data:')));
  expect(one).toMatch(/sha384-kept sha384-[^"]+\?packed"/);
});

test("a packed address somebody made up cannot say more than an address", () => {
  const made = (from) => packed({ type: "image/png", from, base64: "AAAA" });
  for (const page of [
    `<img src="${made('x.png" onerror="alert(1)')}">`,
    `<img src='${made("x.png' onerror='alert(1)")}'>`,
    `<img src=${made("x.png onerror=alert(1)")}>`,
    `<style>a{background:url(${made("x.png)}body{display:none}")})}</style>`,
    `<script>const a = "${made("x.png\\")}"; go()</script>`,
    `<p>"${made("<script>alert(1)</script>")}"</p>`,
  ]) expect(unpack(page)).toBe(page);
  expect(unpack(`<img src="${made("it's.png")}">`)).toBe('<img src="it\'s.png">');
  const example = `<pre>${made("photo.png")}</pre>`;
  expect(unpack(example)).toBe(example);
});

test("takes a photo of 12 MB out of a page", () => {
  const html = '<img src="/_/uploads/0123456789abcdef/a.jpg">';
  const out = html.replace("/_/uploads/0123456789abcdef/a.jpg", packed({ type: "image/jpeg", from: "/_/uploads/0123456789abcdef/a.jpg", base64: "A".repeat(12 * 1024 * 1024) }));
  expect(unpack(out)).toBe(html);
  expect(addressOf(out.slice(10, -2))).toBe("/_/uploads/0123456789abcdef/a.jpg");
});

describe("photos that are too large", () => {
  const MB = 1024 * 1024;
  const html = '<img src="1.jpg"><img src="2.jpg">';
  const photos = (size) => gather(html, { address: PAGE, read: async () => ({ blob: new Blob([new Uint8Array(size)]), type: "image/jpeg" }) });
  const lighten = async (blob, [side]) => ({ blob: new Blob([new Uint8Array(Math.round((blob.size * side) / 4000))]), type: "image/webp" });

  test("keep their quality in a page that fits, and otherwise lose no more than they have to", async () => {
    expect(await fit(await photos(2 * MB), { lighten })).toMatchObject({ state: "whole", smaller: new Map() });

    const large = await photos(4 * MB);
    const { state, side, smaller } = await fit(large, { lighten });
    expect([state, side, smaller.size]).toEqual(["smaller", 2560, 2]);
    const out = await write(large, smaller);
    expect(Buffer.byteLength(out)).toBeLessThan(7.5 * MB);
    expect(sizeOf(large, smaller)).toBeGreaterThanOrEqual(Buffer.byteLength(out));
    expect(packedIn(out)[0].of).toBe(await startOfHash(new Uint8Array(4 * MB)));
    expect(unpack(out)).toBe(html);

    expect(await fit(await photos(20 * MB), { lighten })).toMatchObject({ state: "too-large" });
  });
});

describe("a download", () => {
  const MB = 1024 * 1024;
  const entries = JSON.stringify({ docs: Object.fromEntries(Array.from({ length: 200 }, (_, n) => ["people/" + n, {}])) });
  const html = `<script type="application/json" merge="claude" clay="live kept">${entries}</script><img src="/_/uploads/0123456789abcdef/team.jpg">`;
  const start = async ({ size, answer = null, page = html }) => {
    globalThis.location = new URL(PAGE);
    const { downloadPage } = await import("../../src/pack/index.js");
    const saved = [], said = [];
    const ask = jest.fn(async () => answer);
    await downloadPage({ html: page, name: "sign-up.html", address: PAGE, say: (text) => said.push(text), ask, save: (contents, name) => saved.push({ contents, name }), read: async () => ({ blob: new Blob([new Uint8Array(size).fill(7)]), type: "image/jpeg" }) });
    return { saved, said, ask };
  };
  afterAll(() => { delete globalThis.location; });

  test("asks nothing when everything fits, and says how many entries went along", async () => {
    const { saved, said, ask } = await start({ size: MB });
    expect(ask).not.toHaveBeenCalled();
    expect(said).toEqual(["Downloaded sign-up.html with 200 saved entries."]);
    expect(saved.map(({ name }) => name)).toEqual(["sign-up.html"]);
    expect(unpack(saved[0].contents)).toBe(html);
  });

  // Bug: an owner hands on a page with 200 strangers in it, and the note says "as one file" and names no entry.
  test("counts what visitors added too", async () => {
    const { said } = await start({ size: MB, page: html.replace('"claude" clay="live kept"', '"claude-visitors" clay="live kept no-copy-unless:owner"') });
    expect(said).toEqual(["Downloaded sign-up.html with 200 saved entries."]);
  });

  test("gives a zip with the photos as they were", async () => {
    // No picture can be drawn here, so the photos do not get smaller and the zip is the first answer.
    const { saved } = await start({ size: 9 * MB, answer: "first" });
    expect(saved[0].name).toBe("sign-up.zip");
    const folder = mkdtempSync(join(tmpdir(), "pack-"));
    try {
      writeFileSync(join(folder, "a.zip"), Buffer.from(await saved[0].contents.arrayBuffer()));
      execFileSync("python3", ["-m", "zipfile", "-e", "a.zip", "."], { cwd: folder });
      expect(readFileSync(join(folder, "sign-up.html"), "utf8")).toBe(html.replace("/_/uploads/0123456789abcdef/", "uploads/"));
      expect(readFileSync(join(folder, "uploads/team.jpg")).equals(Buffer.alloc(9 * MB, 7))).toBe(true);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("gives a zip with a photo that has a percent sign in its name", async () => {
    const { filesIn } = await import("../../src/pack/zip.js");
    const { saved } = await start({ size: 9 * MB, answer: "first", page: '<img src="/_/uploads/0123456789abcdef/50% off.jpg">' });
    expect((await filesIn(saved[0].contents)).map(({ name }) => name)).toEqual(["sign-up.html", "uploads/50-20off.jpg"]);
  });

  // Bug: every accented letter of an old page is gone from the downloaded file, for good.
  test("saves a page in an older encoding as it is", async () => {
    globalThis.location = new URL(PAGE);
    const { downloadCopy } = await import("../../src/pack/index.js");
    const saved = [], said = [];
    const page = { name: "old.html", address: PAGE, say: (text) => said.push(text), save: (contents) => saved.push(contents), read: async () => null };
    const old = Uint8Array.from([0x3c, 0x70, 0x3e, 0x43, 0x61, 0x66, 0xe9]).buffer;
    await downloadCopy({ html: old, ...page });
    await downloadCopy({ html: new TextEncoder().encode("\ufeff<p>Café").buffer, ...page });
    expect(saved).toEqual([old, "\ufeff<p>Café"]);
    expect(said).toEqual(["Downloaded old.html.", "Downloaded old.html as one file."]);
  });

  // Bug: a page of a host that has its own ClayJS names it by an address that works only there, so the file has no ClayJS at
  // all on a disk, and an old one for good when it is uploaded again.
  test("names ClayJS by its public address in the file", async () => {
    globalThis.location = new URL(PAGE);
    const { downloadPage } = await import("../../src/pack/index.js");
    const saved = [], asked = [];
    const tags = (home) => `<link rel="stylesheet" href="${home}fonts/inter.css"><script src='${home}clay.js?plugins=sync&amp;exclude=menu'></script><script>"/_/lib/clay.js"</script>`;
    await downloadPage({ html: tags("/_/lib/"), name: "a.html", address: PAGE, release: "https://ann.example.com/_/lib/", say() {}, save: (contents) => saved.push(contents), read: async (href) => (asked.push(href), null) });
    expect(saved).toEqual([tags("https://clayjs.com/v1/")]);
    expect(asked).toContain("https://ann.example.com/_/lib/m/manifest.json");
  });

  // Bug: a bought app of several pages comes as a zip whose pages need the web, or lose the pictures that lie beside them.
  test("puts what each page of a zip shows from the web into that page, and leaves what lies beside it", async () => {
    globalThis.location = new URL(PAGE);
    const { downloadPages } = await import("../../src/pack/index.js");
    const { filesIn, zipOf } = await import("../../src/pack/zip.js");
    const file = (name, text) => ({ name, blob: new Blob([text]) });
    const page = '<script src="https://cdn.example.com/react.js"></script><img src="../uploads/dépôt 1.jpg"><img src="/_/uploads/0123456789abcdef/c.png"><a href="../index.html">Home</a>';
    const zip = await zipOf([file("index.html", "<h1>Shop</h1>"), file("orders/new order.html", page), file("uploads/dépôt 1.jpg", "photo"), file("site.json", "{}")]);
    const saved = [], said = [], asked = [];
    await downloadPages({ zip, name: "app.zip", address: "https://ann.example.com/k7/", say: (text) => said.push(text), save: (contents, name, type) => saved.push({ contents, name, type }), read: (href) => (asked.push(href), read(href)) });
    expect([saved.length, saved[0].name, saved[0].type]).toEqual([1, "app.zip", "application/zip"]);
    const files = Object.fromEntries(await Promise.all((await filesIn(saved[0].contents)).map(async ({ name, blob }) => [name, await blob.text()])));
    expect(Object.keys(files)).toEqual(["index.html", "orders/new order.html", "uploads/dépôt 1.jpg", "site.json"]);
    expect([files["index.html"], files["uploads/dépôt 1.jpg"], files["site.json"]]).toEqual(["<h1>Shop</h1>", "photo", "{}"]);
    expect(packedIn(files["orders/new order.html"]).map(({ from }) => from)).toEqual(["https://cdn.example.com/react.js", "/_/uploads/0123456789abcdef/c.png"]);
    expect(unpack(files["orders/new order.html"])).toBe(page);
    expect(asked.some((href) => href.includes("k7/uploads"))).toBe(false);
    expect(said).toEqual(["Downloaded app.zip."]);
  });

  // Bug: a host gives a picture only to the page it belongs to, and the pictures of every page but the first were missing.
  test("reads what a page of a zip shows as that page, and says so when ClayJS cannot be read", async () => {
    globalThis.location = new URL(PAGE);
    const { downloadPages } = await import("../../src/pack/index.js");
    const { WORDS } = await import("../../src/pack/words.js");
    const { zipOf } = await import("../../src/pack/zip.js");
    const zip = await zipOf([{ name: "week.html", blob: new Blob(['<script src="https://clayjs.com/v1/clay.js"></script><img src="/_/uploads/0123456789abcdef/c.png">']) }]);
    const asked = {}, said = [], realFetch = globalThis.fetch;
    globalThis.fetch = async (href, { referrer }) => ((asked[new URL(href).pathname] = referrer), new Response("", { status: 503 }));
    try {
      await downloadPages({ zip, name: "app.zip", address: "https://ann.example.com/k7/", release: "https://ann.example.com/_/lib/", say: (text) => said.push(text), save() {} });
    } finally { globalThis.fetch = realFetch; }
    expect(asked["/_/uploads/0123456789abcdef/c.png"]).toBe("https://ann.example.com/k7/week.html");
    expect(said).toEqual(["Downloaded app.zip. " + WORDS.online]);
  });

  // Bug: the internet stopped for a moment, "Downloaded app.zip." stood there, and the app did not work on the plane.
  test("gives what the host sent when it cannot be packed, and says that this file needs internet", async () => {
    globalThis.location = new URL(PAGE);
    const { downloadPage, downloadPages } = await import("../../src/pack/index.js");
    const { WORDS } = await import("../../src/pack/words.js");
    const zip = new Blob(["no zip"]), saved = [], said = [];
    const how = { say: (text) => said.push(text), save: (contents) => saved.push(contents), read };
    await downloadPages({ zip, name: "app.zip", address: PAGE, ...how });
    await downloadPage({ html: "<img src=a.png>", name: "app.html", address: "no address", ...how });
    expect(saved).toEqual([zip, "<img src=a.png>"]);
    expect(said).toEqual(["Downloaded app.zip. " + WORDS.online, "Downloaded app.html. " + WORDS.online]);
  });

  test("downloads nothing when the person closes the window", async () => {
    const { saved, said } = await start({ size: 9 * MB });
    expect([saved, said]).toEqual([[], []]);
  });
});
