/**
 * @jest-environment-options {"url": "file:///tmp/shop/about.html"}
 */
// Bug: somebody changes the shop's name on one page of a downloaded app, follows a link, and the next page has the old name.
//
// The page boots through the real loader, as about.html of an app of several pages. The other pages are what they left in
// this browser. The tests follow one visit.

const PAGE = "clay:demo:/tmp/shop/about.html";
const SITE = "clay:demo:/tmp/shop/site.json";
const kept = new Map();
let noRoomFor = null;
// jsdom gives a file: page no storage.
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      if (key === noRoomFor && String(value).length > 40) throw new DOMException("full", "QuotaExceededError");
      kept.set(key, String(value));
    },
    removeItem: (key) => { kept.delete(key); },
  },
});

// jsdom has no Response.
globalThis.Response ??= class {
  constructor(body, { status = 200, headers = {} } = {}) {
    Object.assign(this, { status, ok: status < 300, statusText: "", headers: { get: (name) => headers[name] ?? null }, text: async () => body, json: async () => JSON.parse(body) });
  }
};

const RULES = '{"site":{"name":".shop","menu":[".menu > li",{"label":"a","href":"a@href"}],"phone":".phone"},"own":".own"}';
const BODY = '<b class="shop">Pie Shop</b><ul class="menu"><template><li><a href="#">x</a></li></template><li><a href="index.html">Home</a></li><li><a href="about.html">About</a></li></ul><i class="phone">555 01</i><p class="own">We bake.</p>';
const text = (selector) => document.querySelector(selector).textContent;
const put = (selector, words) => { document.querySelector(selector).textContent = words; };
const shared = () => JSON.parse(kept.get(SITE) ?? "{}");
const until = async (done) => {
  for (const end = Date.now() + 4000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (done()) return;
  throw new Error("it did not happen in 4 seconds");
};

// The disk: a preload loads when the file is there.
const onDisk = new Set(["file:///tmp/shop/site.json"]);
const asked = [];
new MutationObserver((records) => {
  for (const link of records.flatMap((record) => [...record.addedNodes])) {
    if (link.localName !== "link" || link.rel !== "preload") continue;
    asked.push(link.href);
    link.dispatchEvent(new Event(onDisk.has(link.href) ? "load" : "error"));
  }
}).observe(document.head, { childList: true });

let visibility = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
function show(state) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}
function leave() {
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  window.dispatchEvent(new Event("pagehide"));
}

let openSite;
beforeAll(async () => {
  document.documentElement.setAttribute("autosave", "");
  document.documentElement.setAttribute("opens-in", "edit");
  document.head.innerHTML = '<script type="application/json" data-rules-name="api" data-rules-version="1">' + RULES + "</script>";
  document.body.innerHTML = BODY;
  kept.set(SITE, JSON.stringify({ name: { at: Date.now() - 1000, value: "Rosa's Pies" } }));
  window.clay = {};
  window.fetch = async () => new Response("", { status: 404 });
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) => boot(null, new URLSearchParams("exclude=richclay,source"), resolve));
  ({ openSite } = await import("../../src/plugins/demo-site.js"));
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
});

test("a name that another page changed is on this page when it opens, and does not count as a change made here", () => {
  expect(text(".shop")).toBe("Rosa's Pies");
  expect(text(".phone")).toBe("555 01");
  expect(window.clay.demo.hasEdits()).toBe(true);
  leave();
  expect(kept.has(PAGE)).toBe(false);
});

test("leaving right after a change passes on that value, and no other", () => {
  put(".phone", "555 02");
  put(".own", "We bake and we deliver.");
  leave();
  expect(kept.get(PAGE)).toContain("555 02");
  expect(shared()).toEqual({ name: { at: expect.any(Number), value: "Rosa's Pies" }, phone: { at: expect.any(Number), value: "555 02" } });
});

test("a save passes on a changed menu", async () => {
  document.querySelector(".menu").insertAdjacentHTML("beforeend", '<li><a href="cakes.html">Cakes</a></li>');
  expect(await window.clay.save()).toMatchObject({ ok: true, siteData: { written: ["menu"], refused: [] } });
  expect(shared().menu.value).toEqual([{ label: "Home", href: "index.html" }, { label: "About", href: "about.html" }, { label: "Cakes", href: "cakes.html" }]);
});

test("a tab that was out of sight takes what another tab changed, and keeps what was typed here", async () => {
  show("hidden");
  kept.set(SITE, JSON.stringify({ ...shared(), name: { at: Date.now(), value: "Pies by Rosa" }, phone: { at: Date.now(), value: "555 03" } }));
  put(".phone", "555 99");
  show("visible");
  expect([text(".shop"), text(".phone")]).toEqual(["Pies by Rosa", "555 99"]);
  await until(() => shared().phone.value === "555 99");
  expect(shared().name.value).toBe("Pies by Rosa");
});

test("an emptied menu stays on its page: no other page could show it again", async () => {
  for (const item of document.querySelectorAll(".menu > li")) item.remove();
  expect((await window.clay.save()).siteData.refused).toEqual([{ key: "menu", code: "empty-list" }]);
  expect(shared().menu).toBeUndefined();
  expect(shared().name.value).toBe("Pies by Rosa");
});

test("with no room for the shared values the page itself is still stored", async () => {
  noRoomFor = SITE;
  put(".shop", "Rosa and Daughters, bakers of pies since 1984");
  const { ok, siteData } = await window.clay.save();
  expect([ok, siteData.refused.map(({ code }) => code)]).toEqual([true, expect.arrayContaining(["store-too-large"])]);
  expect(kept.get(PAGE)).toContain("Rosa and Daughters");
  noRoomFor = null;
});

test("a file that changed after the value wins over it", async () => {
  const at = Date.now();
  kept.set(SITE, JSON.stringify({ name: { at, value: "From the browser" } }));
  const newer = await openSite(at + 5000);
  expect(newer.put()).toBe(false);
  const older = await openSite(at - 5000);
  expect(older.put()).toBe(true);
  expect(text(".shop")).toBe("From the browser");
});

test("the app is the nearest folder that has site.json, and a page without one shares nothing", async () => {
  onDisk.clear();
  onDisk.add("file:///tmp/site.json");
  asked.length = 0;
  kept.set("clay:demo:/tmp/site.json", JSON.stringify({ name: { at: Date.now(), value: "One folder up" } }));
  (await openSite(0)).put();
  expect(asked).toEqual(["file:///tmp/shop/site.json", "file:///tmp/site.json"]);
  expect(text(".shop")).toBe("One folder up");
  onDisk.clear();
  expect(await openSite(0)).toBe(null);
  expect(document.querySelector('link[rel="preload"]')).toBe(null);
});
