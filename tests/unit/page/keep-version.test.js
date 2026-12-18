/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/notes.html"}
 */
import { jest } from "@jest/globals";
import { webcrypto } from "node:crypto";
import { keepVersion, pageFileOf } from "../../../src/page/keep-version.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";

// Scenario: the page hands its host a version to keep. Only an answer naming the version
// is a receipt, the request never leaves the page's own origin, and the file it sends is
// the page file showing the state being kept.

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });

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
