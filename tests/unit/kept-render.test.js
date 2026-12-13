/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * The session renderer for a kept file, end to end.
 *
 * A file that says <html save="marked"> is saved from the bytes it was served with.
 * That is the whole claim, and it has three consequences a whole-page save cannot have:
 *
 *   chrome the page draws for itself never reaches the file. The badge, the class a
 *   theme switcher puts on <html>, the element a browser extension appends \u2014 none of
 *   it is a kept part, so none of it is saved.
 *
 *   an edit inside a kept part is saved, and the bytes around it stay exactly as they
 *   were: not re-serialized, not re-quoted, not re-indented.
 *
 *   a save that cannot be built safely is refused rather than sent. Here the render is
 *   corrupted on purpose, the verifier catches it, and no bytes go out at all.
 */

import { jest } from "@jest/globals";

let snapshot, session;

const SRC = [
  "<!DOCTYPE html>",
  '<html lang=en save="marked">',
  "<head><title>Groceries</title></head>",
  "<body>",
  '<header class=toolbar><span id=badge>0</span> &copy; shop</header>',
  '<ul id="items" save>',
  "  <li data-id=a>Apples</li>",
  "  <li data-id=b class='x'>Bread &mdash; fresh</li>",
  "  <li data-id=c>Cheese</li>",
  "  <li data-id=d>Dates</li>",
  "</ul>",
  "<footer>end</footer>",
  "</body>",
  "</html>",
].join("\n");

function seedDocument() {
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
}

// Seeded ONCE: the map is keyed by live node identity.
beforeAll(async () => {
  window.clayEditMode = true;
  seedDocument();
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
  session = await import("../../src/source/session.js");
  await session.start();
  expect(session.installed()).toBe(true);
});

afterAll(() => {
  snapshot.setSaveRenderer(null);
});

const save = () => snapshot.captureForSaveAndComparison({ forRequest: true, emitForSync: false }).forSave;
const li = (id) => document.querySelector(`[data-id="${id}"]`);

test("an untouched page saves its own bytes, and again", () => {
  expect(save()).toBe(SRC);
  expect(save()).toBe(SRC);
});

test("churn outside the kept parts never reaches the file", () => {
  document.querySelector("#badge").firstChild.data = "7";
  document.documentElement.setAttribute("class", "dark");
  const extra = document.createElement("div");
  extra.setAttribute("data-grammarly-shadow-root", "true");
  document.querySelector("header").append(extra);

  expect(save()).toBe(SRC);

  document.querySelector("#badge").firstChild.data = "0";
  document.documentElement.removeAttribute("class");
  extra.remove();
});

test("an edit inside a kept part is saved, and nothing around it moves", () => {
  li("b").firstChild.data = "Bread, rye";
  const e = document.createElement("li");
  e.setAttribute("data-id", "e");
  e.innerHTML = "Eggs &lt;6&gt;";
  document.querySelector("#items").append(e);

  const out = save();
  const open = '<ul id="items"';
  const j = SRC.indexOf("</ul>") + "</ul>".length;
  const oi = out.indexOf(open);
  const oj = out.indexOf("</ul>", oi) + "</ul>".length;

  expect(out.slice(0, oi)).toBe(SRC.slice(0, SRC.indexOf(open)));
  expect(out.slice(oj)).toBe(SRC.slice(j));
  expect(out).toContain("Bread, rye");
  expect(out).toContain("Eggs &lt;6&gt;");

  li("b").firstChild.data = "Bread \u2014 fresh";
  e.remove();
});

test("a render that does not verify is refused, never sent", () => {
  const clone = snapshot.captureSaveClone({ flushUndo: false, authored: false });
  const today = "<!DOCTYPE html>" + clone.outerHTML;
  let thrown = null;
  try { session.renderKeptSave(clone, today, { corrupt: "drop-first-text" }); } catch (err) { thrown = err; }
  expect(thrown).not.toBeNull();
  expect(thrown.code).toBe("kept-render-failed");
});

test("a kept part the stored copy has never seen is announced, not written", () => {
  const late = document.createElement("div");
  late.id = "late";
  late.setAttribute("save", "");
  late.textContent = "x";
  document.body.append(late);

  const seen = [];
  const listen = (event) => seen.push(event.detail);
  document.addEventListener("clay:kept-unmatched", listen);
  const out = save();
  document.removeEventListener("clay:kept-unmatched", listen);

  expect(out).not.toContain("late");
  expect(seen.length).toBe(1);
  expect(seen[0].elements[0]).toBe(late);

  late.remove();
});

describe("a kept file with a noscript fallback in its head", () => {
  let fresh, freshSession;

  const WITH_NOSCRIPT = [
    "<!DOCTYPE html>",
    '<html lang=en save="marked">',
    "<head>",
    "<title>Groceries</title>",
    '<meta name="description" content="shop">',
    '<noscript><link rel="stylesheet" href="f.css"></noscript>',
    "</head>",
    "<body>",
    '<ul id="items" save><li data-id=a>Apples</li></ul>',
    "</body>",
    "</html>",
  ].join("\n");

  beforeAll(async () => {
    jest.resetModules();
    window.clayEditMode = true;
    const parsed = new DOMParser().parseFromString(WITH_NOSCRIPT, "text/html");
    document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      redirected: false,
      type: "basic",
      headers: { get: (name) => (name.toLowerCase() === "content-type" ? "text/html" : null) },
      text: async () => WITH_NOSCRIPT,
    }));
    fresh = await import("../../src/core/snapshot.js");
    freshSession = await import("../../src/source/session.js");
    await freshSession.start();
    expect(freshSession.installed()).toBe(true);
  });

  afterAll(() => fresh.setSaveRenderer(null));

  test("the fallback saves raw and a removed description stays removed", () => {
    document.querySelector('meta[name="description"]').remove();
    const out = fresh.captureForSaveAndComparison({ forRequest: true, emitForSync: false }).forSave;
    expect(out).toContain('<noscript><link rel="stylesheet" href="f.css"></noscript>');
    expect(out).not.toContain('name="description"');
  });
});
