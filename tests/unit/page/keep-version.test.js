/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/notes.html"}
 */
import { jest } from "@jest/globals";
import { webcrypto } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { IDBFactory } from "fake-indexeddb";
import { keepVersion, pageFileOf } from "../../../src/page/keep-version.js";
import { createRecovery } from "../../../src/core/recovery.js";
import { replacedChannel, replacedBlocks, keepCopy, readCopies, HOST_BACKED_MS } from "../../../src/page/replaced-copies.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";

// Scenario: the page hands its host a version to keep. Only an answer naming the version
// is a receipt, the request never leaves the page's own origin, and the file it sends is
// the page file showing the state being kept.

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone ??= (value) => deserialize(serialize(value));

const HREF = "/_/versions/tok/keep";
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const request = { html: "<!doctype html><html></html>", label: "Unsaved typing from 14:02", key: "capsule:w-1:0" };

test("a receipt is a 200 that names the version", async () => {
  const fetch = jest.fn(async () => answer(200, { ok: true, version: "2026-12-17-14-02-00" }));
  expect(await keepVersion({ ...request, href: HREF, fetch })).toEqual({ ok: true, version: "2026-12-17-14-02-00" });
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("https://example.com/_/versions/tok/keep");
  expect(init.method).toBe("POST");
  expect(init.credentials).toBe("same-origin");
  expect(JSON.parse(init.body)).toEqual(request);
});

test("anything short of a named version keeps nothing", async () => {
  const cases = [
    [async () => answer(200, { ok: true }), "invalid-answer"],
    [async () => answer(200, "not json"), "invalid-answer"],
    [async () => answer(404, {}), "no-keep-version"],
    [async () => answer(413, {}), "too-large"],
    [async () => answer(503, {}), "unavailable"],
    [async () => { throw new Error("offline"); }, "unavailable"],
  ];
  for (const [fetch, code] of cases) expect(await keepVersion({ ...request, href: HREF, fetch })).toEqual({ ok: false, code });
});

test("a host that has enough versions for now gets no page until the time it named has passed", async () => {
  const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
  try {
    const full = { ...answer(429, { error: "too-many-versions" }), headers: { get: (name) => (name === "Retry-After" ? "600" : null) } };
    const fetch = jest.fn(async () => full);
    const send = () => keepVersion({ ...request, href: HREF, fetch });
    expect(await send()).toEqual({ ok: false, code: "unavailable" });
    now.mockReturnValue(1_000_000 + 599_000);
    expect(await send()).toEqual({ ok: false, code: "unavailable" });
    expect(fetch).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000_000 + 600_000);
    fetch.mockResolvedValue(answer(200, { ok: true, version: "v2" }));
    expect(await send()).toEqual({ ok: true, version: "v2" });
  } finally {
    now.mockRestore();
  }
});

test("no route, another origin or a missing key sends nothing", async () => {
  const fetch = jest.fn(async () => answer(200, { ok: true, version: "v" }));
  expect(await keepVersion({ ...request, href: null, fetch })).toEqual({ ok: false, code: "no-keep-version" });
  expect(await keepVersion({ ...request, href: "https://elsewhere.test/keep", fetch })).toEqual({ ok: false, code: "no-keep-version" });
  expect(await keepVersion({ ...request, key: "", href: HREF, fetch })).toEqual({ ok: false, code: "invalid" });
  expect(fetch).not.toHaveBeenCalled();
});

test("a version file is the page file showing the kept state", () => {
  const saved = seedValue([{ id: "p", text: "hello" }]);
  const kept = seedValue([{ id: "p", text: "hello" }, { id: "q", text: "typed before the crash" }]);
  const { html, rev } = renderFromTags([JSON.stringify(saved)]);
  const file = `<!DOCTYPE html>
<html><head><title>Notes</title><script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(saved)}</script></head><body><article data-blockeditor="1" data-rev="${rev}">${html}</article><p>after</p></body></html>`;

  const out = pageFileOf(file, kept);
  expect(out.startsWith("<!DOCTYPE html>\n<html>")).toBe(true);
  const doc = new DOMParser().parseFromString(out, "text/html");
  const tag = doc.querySelector('script[merge="blockeditor"]');
  expect(blocksFromYValue(JSON.parse(tag.textContent)).q.c).toBe("typed before the crash");
  expect(doc.querySelector("article").textContent).toContain("typed before the crash");
  expect(doc.querySelector("article").getAttribute("data-rev")).toBe(renderFromTags([JSON.stringify(kept)]).rev);
  expect(doc.title).toBe("Notes");
  expect(doc.body.lastElementChild.textContent).toBe("after");

  // A file that is not one Block editor page gives no version file.
  expect(pageFileOf(file.replace("</head>", `${tag.outerHTML}</head>`), kept)).toBe(null);
});

test("a request still out at the deadline is aborted and keeps nothing", async () => {
  const controller = new AbortController();
  const fetch = jest.fn((url, init) => new Promise((resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  }));
  const pending = keepVersion({ ...request, href: HREF, fetch, signal: controller.signal });
  controller.abort();
  expect(await pending).toEqual({ ok: false, code: "unavailable" });
});

// Scenario: an outside change replaced a tab's page on a host that keeps no versions. The
// browser keeps the words the new page does not hold, for this person only, until Restore,
// Dismiss or the page holds them again.

const PRINCIPAL = "/notes.html";
const words = (text, at = Date.now()) => ({ v: 1, reason: "changed-outside", at, blocks: [{ id: "p", t: "paragraph", text, after: "h" }], principalId: PRINCIPAL });
const service = (factory, options = {}) => createRecovery({ indexedDB: factory, ...options });

test("the words kept are the tab's typed words that neither the saved page nor the new file holds", () => {
  const tab = seedValue([{ id: "h", text: "Notes" }, { id: "p", text: "Hello typed today" }, { id: "q", text: "kept by the agent" }, { id: "r", text: "yes" }]);
  const saved = seedValue([{ id: "h", text: "Notes" }, { id: "p", text: "Hello" }]);
  const next = seedValue([{ id: "x", text: "kept by the agent" }, { id: "y", text: "yes, and more" }]);
  expect(replacedBlocks(tab, [saved, next])).toEqual([
    { id: "p", t: "paragraph", text: "Hello typed today", after: "h" },
    { id: "r", t: "paragraph", text: "yes", after: "q" },
  ]);
  expect(replacedBlocks(tab, [tab])).toEqual([]);
});

// Restore turns each kept string into a paragraph, so settings nobody typed (a code block's
// language, an image's data address, a list's kind) must stay out of the copy.
test("a copy keeps typed words only, never a block's settings", () => {
  const tab = seedValue([
    { id: "c", t: "code_block", text: "print(1)", attrs: { lang: "python" } },
    { id: "i", t: "image", attrs: { src: "data:image/png;base64,AAAA", alt: "cat" } },
    { id: "l", t: "list_item", text: "buy milk", attrs: { kind: "check" } },
  ]);
  const texts = replacedBlocks(tab, []).map((block) => block.text).join("\n");
  expect(texts).toContain("print(1)");
  expect(texts).toContain("buy milk");
  expect(texts).toContain("cat");
  expect(texts).not.toContain("python");
  expect(texts).not.toContain("data:image");
  expect(texts).not.toMatch(/\bcheck\b/);
});

test("a copy counts as kept only once the store committed it, and a refusal leaves earlier copies alone", async () => {
  const factory = new IDBFactory();
  const channel = replacedChannel(service(factory, { maxScopeBytes: 4096 }));
  expect(await keepCopy(channel, "left:1", words("first words"))).toMatchObject({ ok: true });
  expect(await keepCopy(channel, "left:2", words("x".repeat(8192)))).toEqual({ ok: false, code: "over-budget" });
  const rows = await readCopies(channel, { principalId: PRINCIPAL });
  expect(rows.map((row) => row.blocks[0].text)).toEqual(["first words"]);
});

test("a copy too large with its earlier file is kept without the file", async () => {
  const channel = replacedChannel(service(new IDBFactory(), { maxScopeBytes: 8192 }));
  const kept = await keepCopy(channel, "left:1", { ...words("small words"), html: `<!DOCTYPE html><html><body>${"y".repeat(16384)}</body></html>` });
  expect(kept).toMatchObject({ ok: true });
  const [row] = await readCopies(channel, { principalId: PRINCIPAL });
  expect(row.blocks[0].text).toBe("small words");
  expect(row.html).toBe(null);
});

test("another person on this browser, and a visitor's draft, read nothing", async () => {
  const factory = new IDBFactory();
  const channel = replacedChannel(service(factory));
  expect(await keepCopy(channel, "left:1", words("mine only"))).toMatchObject({ ok: true });
  expect(await readCopies(channel, { principalId: "someone-else" })).toEqual([]);
  expect(await readCopies(replacedChannel(service(factory, { mode: "draft" })), { principalId: PRINCIPAL })).toEqual([]);
  expect(await readCopies(replacedChannel(service(factory)), { principalId: PRINCIPAL })).toHaveLength(1);
});

test("words the page holds again are dropped, and a host-backed copy goes a day after it was taken", async () => {
  const channel = replacedChannel(service(new IDBFactory()));
  const at = Date.now();
  await keepCopy(channel, "left:1", words("typed again"));
  await keepCopy(channel, "left:2", { ...words("in the owner's history", at), hostVersion: "v-1" });
  const page = seedValue([{ id: "z", text: "typed again" }]);
  expect((await readCopies(channel, { principalId: PRINCIPAL, page, now: at + HOST_BACKED_MS - 1 })).map((row) => row.blocks[0].text)).toEqual(["in the owner's history"]);
  expect(await readCopies(channel, { principalId: PRINCIPAL, now: at + HOST_BACKED_MS })).toEqual([]);
  expect((await channel.list()).records).toHaveLength(0);
});
