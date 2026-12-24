import { jest } from "@jest/globals";

/**
 * The newsletter plugin turns the owner's own `<form newsletter>` into a signup form
 * for `/_/subscribe`, and fills an empty `<div newsletter>` with a small Bevel form.
 * Nothing it draws or adds is saved: the honeypot and the status line are
 * `clay="editor-ui"`, and so is the whole drawn form.
 *
 * The plugin keeps its boxes and its document listeners in module scope, so every
 * mount loads a fresh module instance. The previous instance's MutationObserver is
 * disconnected first, which leaves each test's request log and DOM its own.
 */

const mode = { canEdit: false, isOwner: false, isDraftMode: false };
jest.unstable_mockModule("../../src/core/is-edit-mode.js", () => ({
  canEdit: mode.canEdit,
  isOwner: mode.isOwner,
  isDraftMode: mode.isDraftMode,
}));

let calls = [];
let responses;
let observers = [];

function respond(status, body) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
}

function htmlResponse(status) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.reject(new SyntaxError("not json")) });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle() {
  await flush();
  await flush();
  await flush();
}

const FORM = '<form newsletter><input type="email" name="email" required><button>Subscribe</button></form>';
const DIV = "<div newsletter></div>";

// The lane's answers: a form token, a live newsletter for the status GET, and a
// successful signup for the POST unless a test says otherwise.
const live = (over = {}) => respond(200, { ok: true, enabled: true, ready: true, formToken: "t1", ...over });

function lane({ post = () => respond(200, { ok: true, status: "check-inbox", formToken: "t1" }), get = () => live() } = {}) {
  return (url, options = {}) => {
    if (url === "/_/form-token") return respond(200, { token: "t0" });
    if ((options.method || "GET") === "POST") return post();
    return get();
  };
}

function stop() {
  for (const observer of observers) observer.disconnect();
  observers = [];
}

async function load(html) {
  stop();
  calls = [];
  document.body.innerHTML = html;
  const RealObserver = window.MutationObserver;
  window.MutationObserver = function (callback) {
    const observer = new RealObserver(callback);
    observers.push(observer);
    this.observe = observer.observe.bind(observer);
    this.disconnect = observer.disconnect.bind(observer);
    this.takeRecords = observer.takeRecords.bind(observer);
  };
  window.MutationObserver.prototype = RealObserver.prototype;
  jest.resetModules();
  global.fetch = jest.fn((url, options = {}) => {
    calls.push({ url, options });
    return responses(url, options);
  });
  let mod;
  try {
    mod = await import("../../src/plugins/newsletter.js");
  } finally {
    window.MutationObserver = RealObserver;
  }
  if (document.readyState === "loading") document.dispatchEvent(new Event("DOMContentLoaded"));
  await settle();
  return mod;
}

const root = () => document.querySelector('[clay~="editor-ui"]');
const element = () => document.querySelector("[newsletter]");
const status = () => element().querySelector('[role="status"]');
const emailField = () => element().querySelector('input[type="email"]');

async function submit(form = element()) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

const sentPost = () => calls.find((call) => call.url === "/_/subscribe" && call.options.method === "POST");

beforeEach(() => {
  mode.canEdit = false;
  mode.isOwner = false;
  mode.isDraftMode = false;
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState({}, "", "/");
  responses = lane();
});

afterEach(() => {
  stop();
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

test("a newsletter form posts the email, the page's utm values and an empty honeypot without cookies", async () => {
  history.replaceState({}, "", "/?utm_source=x&utm_campaign=y");
  await load(FORM);
  emailField().value = "ada@example.com";
  await submit();
  const sent = sentPost();
  const body = JSON.parse(sent.options.body);
  expect(body.email).toBe("ada@example.com");
  expect(body.signupUtm).toEqual({ utm_source: "x", utm_campaign: "y" });
  expect(body["contact-me-by-fax-only"]).toBe("");
  expect(sent.options.credentials).toBe("omit");
});

test("a successful signup clears the field, shows the check-inbox line and fires clay:newsletter-subscribed once", async () => {
  const { COPY } = await load(FORM);
  const seen = [];
  element().addEventListener("clay:newsletter-subscribed", (event) => seen.push(event));
  emailField().value = "ada@example.com";
  await submit();
  expect(emailField().value).toBe("");
  expect(status().hidden).toBe(false);
  expect(status().textContent).toBe(COPY.checkInbox);
  expect(seen).toHaveLength(1);
  expect(seen[0].detail.status).toBe("check-inbox");
});

test("a refusal fires a cancelable clay:newsletter-failed, and preventing it hides the plugin's message", async () => {
  const { COPY } = await load(FORM);
  responses = lane({ post: () => respond(429, { ok: false, code: "rate-limited", error: "slow" }) });
  const seen = [];
  element().addEventListener("clay:newsletter-failed", (event) => seen.push(event));
  emailField().value = "ada@example.com";
  await submit();
  expect(seen).toHaveLength(1);
  expect(seen[0].cancelable).toBe(true);
  expect(seen[0].detail).toEqual({ code: "rate-limited", error: "slow", offline: false, unsupported: false });
  expect(status().hidden).toBe(false);
  expect(status().textContent).toBe(COPY.rateLimited);

  await load(FORM);
  responses = lane({ post: () => respond(429, { ok: false, code: "rate-limited", error: "slow" }) });
  element().addEventListener("clay:newsletter-failed", (event) => event.preventDefault());
  emailField().value = "ada@example.com";
  await submit();
  expect(status().hidden).toBe(true);
  expect(status().textContent).toBe("");
});

test("a full list is said in the server's own words", async () => {
  await load(FORM);
  responses = lane({ post: () => respond(409, { ok: false, code: "list-full", error: "This list is full." }) });
  emailField().value = "ada@example.com";
  await submit();
  expect(status().textContent).toBe("This list is full.");
});

test("an empty div newsletter gets a Bevel form inside one editor-ui box", async () => {
  await load(DIV);
  const el = element();
  const box = root();
  expect(box.getAttribute("clay")).toBe("editor-ui");
  expect(el.children[0]).toBe(box);
  expect(box.querySelector("form")).not.toBeNull();
  expect(box.querySelector('input[type="email"]')).not.toBeNull();
  expect([...el.children].filter((child) => child.getAttribute("clay") !== "editor-ui")).toHaveLength(0);
});

test("the owner's own form markup is unchanged apart from editor-ui nodes", async () => {
  const authored = document.createElement("div");
  authored.innerHTML = FORM;
  await load(FORM);
  const clone = element().cloneNode(true);
  for (const node of clone.querySelectorAll('[clay~="editor-ui"]')) node.remove();
  expect(clone.outerHTML).toBe(authored.firstChild.outerHTML);
});

test("a save drops the honeypot, the status line and the drawn form", async () => {
  await load(`${FORM}${DIV}`);
  const { captureSaveClone, serializeClone } = await import("../../src/core/snapshot.js");
  const html = serializeClone(captureSaveClone({ flushUndo: false, authored: false }));
  expect(html).toContain("<form newsletter=\"\">");
  expect(html).toMatch(/<div newsletter="">\s*<\/div>/);
  expect(html).not.toContain("contact-me-by-fax-only");
  expect(html).not.toContain('placeholder="Email address"');
});

test("a visitor never triggers the status GET; an editor sees the not-live note when the lane answers enabled false", async () => {
  responses = lane({ get: () => live({ enabled: false, ready: false }) });
  await load(FORM);
  expect(calls.filter((call) => call.url === "/_/subscribe")).toHaveLength(0);

  mode.canEdit = true;
  await load(FORM);
  // Without the cookie the dashboard's frame sends the question to the sign-in page, and a paying person reads "not live".
  expect(calls.find((call) => call.url === "/_/subscribe").options.credentials).toBe("same-origin");
  const note = element().nextElementSibling;
  expect(note.getAttribute("clay")).toBe("editor-ui");
  expect(note.textContent).toBe((await import("../../src/plugins/newsletter.js")).COPY.notLive);
});

test("an editor of a private page is told that it is private, and nothing about plans", async () => {
  mode.canEdit = true;
  responses = lane({ get: () => respond(404, { ok: false, code: "not-found" }) });
  const { COPY } = await load(FORM);
  expect(element().nextElementSibling.textContent).toBe(COPY.whilePrivate);
});

const EMPTY_FORM = "<form newsletter></form>";
const INPUT_SUBMIT_FORM = '<form newsletter><input type="email" name="email"><input type="submit" value="Subscribe"></form>';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

test("an empty form newsletter gets a Bevel field and submit inside it, never a form within a form", async () => {
  const { COPY } = await load(EMPTY_FORM);
  const el = element();
  expect(el.querySelector("form")).toBeNull();
  const box = root();
  expect(box.getAttribute("clay")).toBe("editor-ui");
  expect(box.parentElement).toBe(el);
  expect(box.querySelector('input[type="email"]')).not.toBeNull();
  expect(box.querySelector('button[type="submit"]')).not.toBeNull();
  emailField().value = "ada@example.com";
  await submit();
  expect(JSON.parse(sentPost().options.body).email).toBe("ada@example.com");
  expect(status().textContent).toBe(COPY.checkInbox);
});

test("a save leaves an empty form newsletter empty", async () => {
  await load(EMPTY_FORM);
  const { captureSaveClone, serializeClone } = await import("../../src/core/snapshot.js");
  const html = serializeClone(captureSaveClone({ flushUndo: false, authored: false }));
  expect(html).toContain('<form newsletter=""></form>');
  expect(html).not.toContain("editor-ui");
});

test("a second submit while a signup is in flight posts nothing more, on a drawn button or an input submit", async () => {
  for (const html of [INPUT_SUBMIT_FORM, DIV]) {
    const gate = deferred();
    responses = lane({ post: () => gate.promise });
    await load(html);
    emailField().value = "ada@example.com";
    const form = element().querySelector("form") ?? element();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    const posts = () => calls.filter((call) => call.url === "/_/subscribe" && call.options.method === "POST");
    expect(posts()).toHaveLength(1);
    const control = form.querySelector('input[type="submit"], button[type="submit"]');
    expect(control.disabled).toBe(true);
    gate.resolve(answer(200, { ok: true, status: "check-inbox", formToken: "t1" }));
    await settle();
    expect(posts()).toHaveLength(1);
    expect(control.disabled).toBe(false);
  }
});

test("clay.newsletter.subscribe takes an options object as well as an email and options", async () => {
  const first = await load(FORM);
  await first.newsletter.subscribe("ada@example.com", { name: "Ada", tags: ["beta"] });
  await settle();
  const positional = JSON.parse(sentPost().options.body);

  const second = await load(FORM);
  await second.newsletter.subscribe({ email: "ada@example.com", name: "Ada", tags: ["beta"] });
  await settle();
  const object = JSON.parse(sentPost().options.body);

  expect(object).toEqual(positional);
  expect(object).toMatchObject({ email: "ada@example.com", name: "Ada", tags: ["beta"] });
});

test("data-tags tags the signup and a custom newsletter message replaces the check-inbox line", async () => {
  await load('<form newsletter="Custom thanks" data-tags="weekly, guides"><input type="email" name="email"><button>Subscribe</button></form>');
  emailField().value = "ada@example.com";
  await submit();
  expect(JSON.parse(sentPost().options.body).tags).toEqual(["weekly", "guides"]);
  expect(status().textContent).toBe("Custom thanks");
});

test("newsletter-tags still tags the signup", async () => {
  await load('<form newsletter newsletter-tags="Team"><input type="email" name="email"><button>Subscribe</button></form>');
  emailField().value = "ada@example.com";
  await submit();
  expect(JSON.parse(sentPost().options.body).tags).toEqual(["team"]);
});

test("the not-live note does not stack when a morphed form already carries one", async () => {
  mode.canEdit = true;
  responses = lane({ get: () => live({ enabled: false, ready: false }) });
  const { COPY } = await load(`${FORM}<p clay="editor-ui" data-clay-newsletter-hint="1">old</p>`);
  const notes = document.querySelectorAll('[data-clay-newsletter-hint="1"]');
  expect(notes).toHaveLength(1);
  expect(element().nextElementSibling).toBe(notes[0]);
  expect(notes[0].textContent).toBe(COPY.notLive);
});

test("on a host with no lane the editor sees the not-live note", async () => {
  mode.canEdit = true;
  responses = (url) => (url === "/_/form-token" ? htmlResponse(404) : htmlResponse(404));
  const { COPY } = await load(FORM);
  const note = element().nextElementSibling;
  expect(note.getAttribute("clay")).toBe("editor-ui");
  expect(note.textContent).toBe(COPY.notLive);
});
