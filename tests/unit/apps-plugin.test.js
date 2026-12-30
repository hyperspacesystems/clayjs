import { jest } from "@jest/globals";

/**
 * The apps plugin fills `<div apps>` with a creator's apps on sale and a form for people who bought one before. It keeps
 * its boxes in module scope, so every mount loads a fresh module instance.
 */

const mode = { canEdit: false };
jest.unstable_mockModule("../../src/core/is-edit-mode.js", () => ({ canEdit: mode.canEdit, isOwner: mode.canEdit, isDraftMode: false }));

const WORDS = { try: "Try it", tryNamed: "Try {name}", title: "Already bought one?", text: "Type your email address.", email: "Email", send: "Send me my link", sent: "On the way.", failed: "That did not work." };
const RATE = { name: "Rate calculator", price: "$9.00", href: "https://nellhart.example/rate.html", picture: "/_/app/picture?of=7-a" };
const LOG = { name: "Late <Payment> Log", price: "$7.00", href: "https://nellhart.example/log.html", picture: null };

let posts;
let tokens;
let answer;
let accepted;
let observers = [];

const json = (status, body) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
const settle = async () => { for (let n = 0; n < 5; n += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const box = () => document.querySelector("[apps]");

async function load(html = "<div apps></div>") {
  document.body.innerHTML = html;
  const Real = window.MutationObserver;
  window.MutationObserver = class extends Real {
    constructor(callback) {
      super(callback);
      observers.push(this);
    }
  };
  jest.resetModules();
  try {
    return await import("../../src/plugins/apps.js");
  } finally {
    window.MutationObserver = Real;
    await settle();
  }
}

beforeEach(() => {
  mode.canEdit = false;
  posts = [];
  tokens = 0;
  accepted = true;
  answer = () => json(200, { apps: [RATE, LOG], token: `t${(tokens += 1)}`, words: WORDS });
  window.matchMedia ??= () => ({ matches: false });
  global.fetch = jest.fn((url, options = {}) => {
    if (url === "/_/app/list") return answer();
    posts.push([url, Object.fromEntries(options.body)]);
    return Promise.resolve({ ok: accepted });
  });
});

afterEach(() => {
  for (const observer of observers) observer.disconnect();
  observers = [];
  document.body.innerHTML = "";
});

test("each app stands there with its picture, name, price and a link to its page", async () => {
  await load();
  const rows = [...box().querySelectorAll("li")].map((row) => [row.querySelector("strong").textContent, row.querySelector("span").textContent, row.querySelector("a").href, row.querySelector("a").getAttribute("aria-label"), row.querySelector("img")?.getAttribute("src") ?? null]);
  expect(rows).toEqual([
    ["Rate calculator", "$9.00", RATE.href, "Try Rate calculator", RATE.picture],
    ["Late <Payment> Log", "$7.00", LOG.href, "Try Late <Payment> Log", null],
  ]);
});

test("a save leaves the element empty", async () => {
  await load();
  expect(box().children.length).toBeGreaterThan(0);
  const { captureSaveClone, serializeClone } = await import("../../src/core/snapshot.js");
  const html = serializeClone(captureSaveClone({ flushUndo: false, authored: false }));
  expect(html).toMatch(/<div apps="">\s*<\/div>/);
  expect(html).not.toContain("Rate calculator");
});

test("the form posts the address with a token of its own each time, and says what happened", async () => {
  await load();
  const form = box().querySelector("form");
  const email = form.querySelector("input");
  const status = form.querySelector('[role="status"]');
  const send = async (value) => {
    email.value = value;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
  };
  expect(status.hidden).toBe(true);
  await send("omar@example.com");
  expect([status.hidden, status.textContent, email.value]).toEqual([false, WORDS.sent, ""]);
  accepted = false;
  await send("claire@example.com");
  expect([status.textContent, email.value]).toEqual([WORDS.failed, "claire@example.com"]);
  expect(posts).toEqual([
    ["/_/app/links", { email: "omar@example.com", formToken: "t2" }],
    ["/_/app/links", { email: "claire@example.com", formToken: "t3" }],
  ]);
});

test("a host without a list shows a visitor nothing, and whoever can edit reads why", async () => {
  answer = () => json(404, { error: "not found" });
  const { COPY } = await load();
  expect(box().children).toHaveLength(0);
  mode.canEdit = true;
  await load();
  expect(box().textContent).toBe(COPY.elsewhere);
});

test("with nothing on sale the form for earlier buyers stays, and only whoever can edit reads that the list is empty", async () => {
  answer = () => json(200, { apps: [], token: "t", words: WORDS });
  const { COPY } = await load();
  expect(box().querySelectorAll("li, form")).toHaveLength(1);
  expect(box().textContent).not.toContain(COPY.none);
  mode.canEdit = true;
  await load();
  expect(box().textContent).toContain(COPY.none);
});

test("an element that is added later is filled too", async () => {
  await load("<main></main>");
  document.querySelector("main").innerHTML = "<section><div apps></div></section>";
  await settle();
  expect(box().querySelectorAll("li")).toHaveLength(2);
});
