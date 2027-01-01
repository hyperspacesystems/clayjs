/**
 * @jest-environment-options {"url": "file:///tmp/shop/about.html"}
 */
import { jest } from "@jest/globals";

// Bug: somebody changes the shop's name on one page of a downloaded app, follows a link, and the next page has the old name.
//
// The page boots through the real loader, as about.html of an app of several pages. The other pages are what they left in
// this browser. The tests follow one visit, and each leaves the page saved.

const PAGE = "clay:demo:/tmp/shop/about.html";
const SITE = "clay:demo:/tmp/shop/site.json";
const kept = new Map();
let noRoomFor = null;
let room = 40;
// jsdom gives a file: page no storage.
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      if (key === noRoomFor && String(value).length > room) throw new DOMException("full", "QuotaExceededError");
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

const RULES = '{"site":{"name":".shop","menu":[".menu > li",{"label":"a","href":"a@href"}],"phone":".phone","closed":".closed@hidden","logo":{"alt":".logo@alt","src":".logo@src"}},"own":".own"}';
// A photo that the download put into the file.
const LOGO = "data:image/png;from=%2F_%2Fuploads%2Flogo.png;base64," + "iVBORw0KGgo".repeat(40);
const BODY = '<b class="shop">Pie Shop</b><ul class="menu"><template><li><a href="#">x</a></li></template><li><a href="index.html">Home</a></li><li><a href="about.html">About</a></li></ul><i class="phone">555 01</i><p class="closed" hidden>Closed today</p><img class="logo" alt="Pie" src="' + LOGO + '"><p class="own">We bake.</p>';
const text = (selector) => document.querySelector(selector).textContent;
const put = (selector, words) => { document.querySelector(selector).textContent = words; };
const shared = () => JSON.parse(kept.get(SITE) ?? "{}");
const now = (name) => (shared()[name] ? JSON.parse(shared()[name].value) : undefined);
const FILED = { name: '"Pie Shop"', phone: '"555 01"' };
const fromAnotherPage = (values) => kept.set(SITE, JSON.stringify({ ...shared(), ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { was: FILED[name], value: JSON.stringify(value) }])) }));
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

const savedOwn = (words) => until(() => kept.get(PAGE).includes(words) && document.documentElement.getAttribute("savestatus") === "saved");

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
// What the demo plugin hands over: the page as its file has it, without the bytes of its photo.
const BYTES = LOGO.slice(LOGO.indexOf("base64,"));
const asFiled = (change = (html) => html) => ({
  html: change('<html><head><script type="application/json" data-rules-name="api" data-rules-version="1">' + RULES + "</script></head><body>" + BODY.replace(BYTES, "base64,") + "</body></html>"),
  withoutFiles: (text) => text.replace(BYTES, "base64,"),
  withFiles: (text) => text.replace('png;base64,"', "png;" + BYTES + '"'),
});

beforeAll(async () => {
  document.documentElement.setAttribute("autosave", "");
  document.documentElement.setAttribute("opens-in", "edit");
  document.head.innerHTML = '<script type="application/json" data-rules-name="api" data-rules-version="1">' + RULES + "</script>";
  document.body.innerHTML = BODY;
  fromAnotherPage({ name: "Rosa's Pies" });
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
  expect(shared()).toEqual({ name: { was: FILED.name, value: '"Rosa\'s Pies"' }, phone: { was: FILED.phone, value: '"555 02"' } });
});

test("a save passes on a changed menu", async () => {
  document.querySelector(".menu").insertAdjacentHTML("beforeend", '<li><a href="cakes.html">Cakes</a></li>');
  expect(await window.clay.save()).toMatchObject({ ok: true, siteData: { written: ["menu"], refused: [] } });
  expect(now("menu")).toEqual([{ label: "Home", href: "index.html" }, { label: "About", href: "about.html" }, { label: "Cakes", href: "cakes.html" }]);
});

// Bug: she typed "Rosa", went on to "Rosa and Ann", and changed tabs. The save of "Rosa" was still on its way.
test("a save that was sent before the page was left does not put its older value over the newer one", async () => {
  put(".phone", "555 0");
  const saving = window.clay.save();
  put(".phone", "555 04");
  leave();
  await saving;
  expect(now("phone")).toBe("555 04");
  expect((await window.clay.save()).ok).toBe(true);
});

test("a tab that was out of sight takes what another tab changed, and keeps what was typed here", async () => {
  show("hidden");
  fromAnotherPage({ name: "Pies by Rosa", phone: "555 03" });
  put(".phone", "555 99");
  show("visible");
  expect([text(".shop"), text(".phone")]).toEqual(["Pies by Rosa", "555 99"]);
  await savedOwn("555 99");
  expect([now("phone"), now("name")]).toEqual(["555 99", "Pies by Rosa"]);
});

// Two windows side by side are both in sight all the time.
test("a window takes what the other one changed when the person goes to it", async () => {
  fromAnotherPage({ name: "Pies and more" });
  window.dispatchEvent(new Event("focus"));
  expect(text(".shop")).toBe("Pies and more");
  await savedOwn("Pies and more");
});

test("a page that saves only by hand does not save trial words because another tab changed something", async () => {
  const { setAutosaveActive } = await import("../../src/lib/autosave-state.js");
  setAutosaveActive(false);
  put(".own", "Only a try");
  fromAnotherPage({ name: "Late Pies" });
  window.dispatchEvent(new Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect([text(".shop"), kept.get(PAGE).includes("Only a try")]).toEqual(["Pies and more", false]);
  put(".own", "We bake and we deliver.");
  setAutosaveActive(true);
  window.dispatchEvent(new Event("focus"));
  expect(text(".shop")).toBe("Late Pies");
  await savedOwn("Late Pies");
});

test("a part that is hidden on every page can be shown again on every page", async () => {
  document.querySelector(".closed").removeAttribute("hidden");
  expect((await window.clay.save()).siteData).toEqual({ written: ["closed"], refused: [] });
  expect(shared().closed).toEqual({ was: '""', value: "null" });
});

test("a photo that the file holds is not stored once more", async () => {
  document.querySelector(".logo").alt = "Rosa in her shop";
  expect((await window.clay.save()).siteData.written).toEqual(["logo"]);
  expect(shared().logo.value).toContain("logo.png;base64,\"");
  const page = await openSite(asFiled());
  document.querySelector(".logo").alt = "Pie";
  page.put();
  expect([document.querySelector(".logo").alt, document.querySelector(".logo").getAttribute("src")]).toEqual(["Rosa in her shop", LOGO]);
});

test("a new photo goes to the other pages, and no address that is not a photo", async () => {
  const photo = "data:image/webp;base64,UklGRg==";
  document.querySelector(".logo").src = photo;
  expect((await window.clay.save()).siteData.written).toEqual(["logo"]);
  document.querySelector(".logo").src = LOGO;
  const page = await openSite(asFiled());
  page.put();
  expect(document.querySelector(".logo").getAttribute("src")).toBe(photo);

  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  kept.set(SITE, JSON.stringify({ ...shared(), logo: { ...shared().logo, value: '{"alt":"x","src":"data:text/html,<b>x</b>"}' } }));
  page.put();
  expect(document.querySelector(".logo").getAttribute("src")).toBe(photo);
  expect(error).toHaveBeenCalled();
  error.mockRestore();
  kept.set(SITE, JSON.stringify({ ...shared(), logo: undefined }));
});

test("what no other page can show stays on this page, and the others keep what they have", async () => {
  const menu = [{ label: "Home", href: "index.html" }, { label: "About", href: "about.html" }];
  kept.set(SITE, JSON.stringify({ ...shared(), menu: { ...shared().menu, value: JSON.stringify(menu) } }));
  document.querySelector(".menu > li:last-child").innerHTML = "Cakes, soon";
  document.querySelector(".phone").remove();
  expect((await window.clay.save()).siteData.refused).toEqual([{ key: "menu", code: "unreadable" }, { key: "phone", code: "unreadable" }]);
  (await openSite(asFiled())).put();
  expect(document.querySelector(".menu > li:last-child").textContent).toBe("Cakes, soon");
  for (const item of document.querySelectorAll(".menu > li")) item.remove();
  expect((await window.clay.save()).siteData.refused).toEqual([{ key: "menu", code: "empty-list" }, { key: "phone", code: "unreadable" }]);
  expect([now("menu"), now("phone")]).toEqual([menu, "555 99"]);

  // This page opens again: its own menu stays as she left it.
  const site = await openSite(asFiled());
  site.put();
  expect(document.querySelectorAll(".menu > li").length).toBe(0);
});

test("with no room for the shared values the page itself is still stored", async () => {
  noRoomFor = SITE;
  put(".shop", "Rosa and Daughters, bakers of pies since 1984");
  const { ok, siteData } = await window.clay.save();
  expect([ok, siteData.refused.map(({ code }) => code)]).toEqual([true, expect.arrayContaining(["store-too-large"])]);
  expect(kept.get(PAGE)).toContain("Rosa and Daughters");
  noRoomFor = null;
});

test("with no room for a longer value the other pages keep the one from before, and this page its own", async () => {
  fromAnotherPage({ name: "Rosa's Pies" });
  [noRoomFor, room] = [SITE, kept.get(SITE).length + 60];
  const long = "Rosa and Daughters, " + "bakers of pies ".repeat(20);
  put(".shop", long);
  expect((await window.clay.save()).siteData.refused).toContainEqual({ key: "name", code: "store-too-large" });
  expect(now("name")).toBe("Rosa's Pies");
  (await openSite(asFiled())).put();
  expect(text(".shop")).toBe(long);
  [noRoomFor, room] = [null, 40];
});

// Safari gives no time of the file, so the value itself says whether the file is a newer one.
test("a newer download in the same folder shows its own name, not the one from the browser", async () => {
  kept.set(SITE, JSON.stringify({ name: { was: FILED.name, value: '"From the browser"' } }));
  const newer = await openSite(asFiled((html) => html.replace("Pie Shop", "Pie Palace")));
  expect(newer.put()).toBe(false);
  const same = await openSite(asFiled());
  expect(same.put()).toBe(true);
  expect(text(".shop")).toBe("From the browser");
});

test("the app is the nearest folder that has site.json, and a page without one shares nothing", async () => {
  onDisk.clear();
  onDisk.add("file:///tmp/site.json");
  asked.length = 0;
  kept.set("clay:demo:/tmp/site.json", JSON.stringify({ name: { was: FILED.name, value: '"One folder up"' } }));
  (await openSite(asFiled())).put();
  expect(asked).toEqual(["file:///tmp/shop/site.json", "file:///tmp/site.json"]);
  expect(text(".shop")).toBe("One folder up");
  onDisk.clear();
  expect(await openSite(asFiled())).toBe(null);
  expect(document.querySelector('link[rel="preload"]')).toBe(null);
});
