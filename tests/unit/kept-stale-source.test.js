/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * A kept file saves onto the version it is holding, or it does not save.
 *
 * The stored copy is the file, so the bytes this tab composes from have to be the bytes
 * on disk. A disk frame that carried an agent's fix is the file now: composing from the
 * copy read at boot would write the fix back out of the document. And when the version
 * this tab holds is no longer the one a save would replace, the save is refused rather
 * than composed over somebody else's work.
 */

import { jest } from "@jest/globals";

let snapshot, session, etag;

const SRC = [
  "<!DOCTYPE html>",
  '<html lang=en save="marked">',
  "<head><title>Groceries</title></head>",
  "<body>",
  '<header class=toolbar><span id=badge>0</span> &copy; shop</header>',
  '<ul id="items" save>',
  "  <li data-id=a>Apples</li>",
  "  <li data-id=b class='x'>Bread &mdash; fresh</li>",
  "</ul>",
  "<footer>end</footer>",
  "</body>",
  "</html>",
].join("\n");

const S2 = SRC.replace("<footer>end</footer>", "<footer>the end</footer>");

beforeAll(async () => {
  window.clayEditMode = true;
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    redirected: false,
    type: "basic",
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? "text/html" : name.toLowerCase() === "etag" ? '"v1"' : null),
    },
    text: async () => SRC,
  }));
  snapshot = await import("../../src/core/snapshot.js");
  etag = await import("../../src/core/etag.js");
  session = await import("../../src/source/session.js");
  await session.start();
  expect(session.installed()).toBe(true);
  etag.recordEtag('"v1"');
});

afterAll(() => snapshot.setSaveRenderer(null));

const save = () => snapshot.captureForSaveAndComparison({ forRequest: true, emitForSync: false }).forSave;

test("an agent's fix written to disk survives this tab's save", () => {
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk", html: S2, etag: '"v2"' } }));
  etag.recordEtag('"v2"');
  document.querySelector('[data-id="b"]').firstChild.data = "Bread, rye";

  const out = save();
  expect(out).toContain("<footer>the end</footer>");
  expect(out).toContain("Bread, rye");
});

test("a save onto a version this tab does not hold is refused", () => {
  etag.recordEtag('"v3"');
  let thrown = null;
  try { save(); } catch (err) { thrown = err; }
  expect(thrown).not.toBeNull();
  expect(thrown.code).toBe("kept-stale-source");
});

test("a weak ETag header is not the stored version", async () => {
  const stamped = SRC.replace('save="marked"', 'save="marked" documentetag="d1abc"');
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    redirected: false,
    type: "basic",
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? "text/html" : name.toLowerCase() === "etag" ? 'W/"64-x"' : null),
    },
    text: async () => stamped,
  }));
  etag.recordEtag("d1abc");
  await session.start();
  expect(session.installed()).toBe(true);

  const out = save();
  expect(out).toContain('id="items"');
  expect(out).not.toContain('documentetag="W/');
});

test("a save after the version moved waits for the stored copy", async () => {
  const v2 = SRC.replace("save=\"marked\"", "save=\"marked\" documentetag=\"v2\"")
    .replace("<footer>end</footer>", "<footer>the end</footer>");
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    redirected: false,
    type: "basic",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? "text/html" : null) },
    text: async () => v2,
  }));
  etag.recordEtag("v2");
  document.querySelector('[data-id="b"]').firstChild.data = "Bread, rye";

  await session.catchUp();
  const out = save();
  expect(out).toContain("Bread, rye");
  expect(out).toContain("<footer>the end</footer>");

  expect(session.catchUp()).toBe(null);
});

test("a catch-up that cannot read the stored copy resolves, and is not tried twice", async () => {
  global.fetch = jest.fn(async () => {
    throw new Error("offline");
  });
  etag.recordEtag("v3");

  await expect(session.catchUp()).resolves.toBeUndefined();
  expect(session.catchUp()).toBe(null);
});
