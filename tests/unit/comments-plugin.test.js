import { jest } from "@jest/globals";

/**
 * The comments plugin draws a discussion under every `<div comments>`: published
 * comments with their replies, a visitor composer, and — for an owner or an editor
 * only — the lazily loaded moderation strip. Nothing it draws is saved, comment
 * text never becomes markup, and a held comment stays in this tab until the server
 * lists it.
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

const reply = (over = {}) => ({ id: "2", name: "Bob", author: "visitor", body: "A reply", createdAt: "2026-12-02T00:00:00.000Z", replies: [], ...over });
const comment = (over = {}) => ({ id: "1", name: "Ada", author: "visitor", body: "Hello", createdAt: "2026-12-01T00:00:00.000Z", replies: [], ...over });

const thread = (over = {}) => respond(200, { thread: "main", enabled: true, count: 0, next: null, comments: [], formToken: "t1", ...over });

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
    mod = await import("../../src/plugins/comments.js");
  } finally {
    window.MutationObserver = RealObserver;
  }
  if (document.readyState === "loading") document.dispatchEvent(new Event("DOMContentLoaded"));
  await settle();
  return mod;
}

const root = () => document.querySelector('[clay="editor-ui"]');

async function submit(form) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

beforeEach(() => {
  mode.canEdit = false;
  mode.isOwner = false;
  mode.isDraftMode = false;
  localStorage.clear();
  sessionStorage.clear();
  responses = () => thread();
});

afterEach(() => {
  stop();
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

test("spaces a published comment and indents its reply", async () => {
  responses = () => thread({ count: 1, comments: [comment({ replies: [reply()] })] });
  await load("<div comments></div>");
  const [item, child] = root().querySelectorAll("article");
  expect(item.style.getPropertyValue("padding")).toBe("14px 18px");
  expect(child.style.getPropertyValue("margin")).toBe("8px 0px 0px 24px");
});

test("draws published comments with textContent, never as HTML", async () => {
  responses = () => thread({ count: 1, comments: [comment({ body: "<img src=x onerror=alert(1)>", replies: [reply()] })] });
  await load("<div comments></div>");
  const box = root();
  expect(box.querySelector("img")).toBeNull();
  expect(box.textContent).toContain("<img src=x onerror=alert(1)>");
  expect(box.textContent).toContain("A reply");
});

test("the drawn box is editor-ui and not editable", async () => {
  responses = () => thread({ count: 1, comments: [comment()] });
  await load("<div comments></div>");
  const el = document.querySelector("[comments]");
  const box = root();
  expect(box.getAttribute("clay")).toBe("editor-ui");
  expect(box.getAttribute("contenteditable")).toBe("false");
  expect(el.children.length).toBe(1);
  expect(el.children[0]).toBe(box);
});

test("a held comment survives a reload of the module as \"(you)\" until the server lists it", async () => {
  responses = (url, options = {}) => {
    if ((options.method || "GET") === "POST") {
      return respond(201, { ok: true, status: "pending", comment: { id: "9", pending: true }, formToken: "t2" });
    }
    return thread();
  };
  const { COPY } = await load("<div comments></div>");
  let box = root();
  const form = box.querySelector("form");
  form.querySelectorAll("input")[0].value = "Grace";
  form.querySelector("textarea").value = "Waiting on review";
  const posted = [];
  document.addEventListener("clay:comment-posted", (event) => posted.push(event), { once: true });
  await submit(form);
  expect(box.textContent).toContain("Waiting on review");
  expect(box.textContent).toContain(COPY.pending);
  expect(posted).toHaveLength(1);
  expect(posted[0].target).toBe(document.querySelector("[comments]"));
  expect(posted[0].detail).toEqual({ thread: "", status: "pending" });

  const reloaded = await load("<div comments></div>");
  box = root();
  expect(box.textContent).toContain("Waiting on review");
  expect(box.textContent).toContain(reloaded.COPY.you);
  expect(box.textContent).toContain(reloaded.COPY.pending);

  responses = () => thread({ count: 1, comments: [comment({ id: "9", name: "Grace", body: "Waiting on review" })] });
  await load("<div comments></div>");
  box = root();
  expect(box.querySelectorAll('[data-comment-id="9"]')).toHaveLength(1);
  expect(box.textContent).not.toContain(reloaded.COPY.pending);
});

test("the name and email are remembered for the next comment", async () => {
  localStorage.setItem("clay-comments-author", JSON.stringify({ name: "Grace", email: "grace@example.com" }));
  await load("<div comments></div>");
  const inputs = root().querySelectorAll("form input");
  expect(inputs[0].value).toBe("Grace");
  expect(inputs[1].value).toBe("grace@example.com");
});

// Bug: a page in a company tells its editor to buy a plan of hyperclay.com, and its request for comments goes to the sign-in.
test("a host that keeps nothing from visitors is not asked, and its editor reads no word about plans", async () => {
  mode.canEdit = true;
  responses = (url) => (String(url).includes("/_/meta") ? Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({ spec: 1, extensions: [], document: { visitors: false } })) }) : htmlResponse(404));
  const { COPY } = await load("<div comments></div>");
  expect(root().textContent).toBe(COPY.noVisitors);
  expect(calls.filter(({ url }) => String(url).includes("public-comments"))).toEqual([]);
});

test("a host without comments leaves readers nothing and shows editors the plan note", async () => {
  responses = () => htmlResponse(404);
  const { COPY } = await load("<div comments></div>");
  expect(root().hidden).toBe(true);
  expect(root().textContent).toBe("");

  mode.canEdit = true;
  const editor = await load("<div comments></div>");
  expect(root().hidden).toBe(false);
  expect(root().textContent).toContain(editor.COPY.editNote);
  expect(COPY.editNote).toBe(editor.COPY.editNote);
});

test("readers never load the owner module", async () => {
  responses = () => thread();
  await load("<div comments></div>");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls.filter((call) => call.url.includes("public-comments-moderate"))).toHaveLength(0);
});

test("an owner gets the waiting count and Approve posts approve for that id", async () => {
  mode.isOwner = true;
  responses = (url, options = {}) => {
    if (url.startsWith("/_/public-comments-moderate?")) {
      return respond(200, { ok: true, live: true, canEdit: false, mode: "auto-clean", modeSource: "page",
        comments: [comment({ id: "5", name: "Grace", body: "Held for review", parentId: null, pendingReason: "link" })] });
    }
    if (url === "/_/public-comments-moderate-action") return respond(200, { ok: true, formToken: "t3" });
    return thread({ count: 1, comments: [comment()] });
  };
  await load("<div comments></div>");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const queue = root().querySelector("article");
  expect(queue).not.toBeNull();
  expect(root().textContent).toContain("Held for review");
  const approve = queue.querySelectorAll("button")[0];
  approve.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await settle();
  const actions = calls.filter((call) => call.url === "/_/public-comments-moderate-action");
  expect(actions).toHaveLength(1);
  expect(actions[0].options.credentials).toBe("include");
  expect(JSON.parse(actions[0].options.body)).toMatchObject({ op: "approve", ids: ["5"] });
});

test("the moderation label sits above its dropdown, and the dropdown keeps its look on hover", async () => {
  mode.isOwner = true;
  responses = (url) => {
    if (url.startsWith("/_/public-comments-moderate?")) return respond(200, { ok: true, live: true, canEdit: true, mode: "auto-clean", modeSource: "page", comments: [] });
    return thread();
  };
  await load("<div comments></div>");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const select = root().querySelector("select");
  const field = select.closest("label");
  expect(field.style.getPropertyValue("flex-direction")).toBe("column");
  expect(field.firstChild.textContent).toBe("Owner moderation");
  select.dispatchEvent(new Event("pointerenter"));
  expect(select.style.getPropertyValue("appearance")).toBe("none");
  expect(select.style.getPropertyValue("padding")).toBe("6px 28px 6px 10px");
});

test("an invalid thread name mounts nothing", async () => {
  await load('<div comments="Bad Key!"></div>');
  expect(root()).toBeNull();
  expect(document.querySelector("[comments]").children).toHaveLength(0);
  expect(calls).toHaveLength(0);
});

const clickOn = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const buttonWith = (scope, label) => [...scope.querySelectorAll("button")].find((button) => button.textContent.trim() === label);

test("a save keeps the empty comments box and drops the owner strip and visitor email", async () => {
  mode.isOwner = true;
  responses = (url) => {
    if (url.startsWith("/_/public-comments-moderate?")) {
      return respond(200, { ok: true, live: true, canEdit: true, mode: "auto-clean", modeSource: "page",
        comments: [comment({ id: "5", name: "Grace", email: "grace@example.com", body: "Held for review", parentId: null, pendingReason: "link" })] });
    }
    return thread();
  };
  await load("<div comments></div><p>Body</p>");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(root().textContent).toContain("grace@example.com");

  const { captureSaveClone, serializeClone } = await import("../../src/core/snapshot.js");
  const html = serializeClone(captureSaveClone({ flushUndo: false, authored: false }));
  expect(html).toContain('<div comments="">');
  expect(html).toContain("<p>Body</p>");
  expect(html).not.toContain("grace@example.com");
  expect(html).not.toContain("clay-comments");
});

test("an editor asks with the cookie, which the dashboard's frame needs, and a reader asks without one", async () => {
  const asked = () => calls.find((call) => call.url.startsWith("/_/public-comments?")).options.credentials;
  await load("<div comments></div>");
  expect(asked()).toBe("omit");
  calls.length = 0;
  mode.canEdit = true;
  await load("<div comments></div>");
  expect(asked()).toBe("same-origin");
});

test("a free page with no comments stays hidden for readers and shows editors the plan note", async () => {
  responses = () => respond(200, { thread: "", enabled: false, count: 0, next: null, comments: [] });
  await load("<div comments></div>");
  expect(root().hidden).toBe(true);
  expect(root().textContent).toBe("");

  mode.canEdit = true;
  const { COPY } = await load("<div comments></div>");
  expect(root().hidden).toBe(false);
  expect(root().textContent).toContain(COPY.editNote);
});

test("an owner filters to Waiting and moderates a published comment inline", async () => {
  mode.isOwner = true;
  mode.canEdit = true;
  responses = (url) => {
    if (url.startsWith("/_/public-comments-moderate?")) {
      return respond(200, { ok: true, live: true, canEdit: true, mode: "auto-clean", modeSource: "site",
        comments: [comment({ id: "5", name: "Grace", body: "Held for review", parentId: null, pendingReason: "link" })] });
    }
    if (url === "/_/public-comments-moderate-action") return respond(200, { ok: true, formToken: "t3" });
    return thread({ count: 1, comments: [comment({ id: "1", body: "Published body" })] });
  };
  await load("<div comments></div>");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const moderated = [];
  document.addEventListener("clay:comment-moderated", (event) => moderated.push(event.detail));

  clickOn(buttonWith(root(), "Waiting (1)"));
  await settle();
  expect(root().textContent).toContain("Held for review");
  expect(root().textContent).not.toContain("Published body");
  expect(root().querySelector("form")).toBeNull();

  clickOn(buttonWith(root(), "All (2)"));
  await settle();
  expect(root().textContent).toContain("Published body");
  expect(root().querySelector("[data-comments-reply]")).toBeNull();

  clickOn(buttonWith(root().querySelector('[data-comment-id="1"]'), "Reply as Author"));
  const item = root().querySelector('[data-comment-id="1"]');
  item.querySelector("textarea").value = "Thanks for reading";
  const sendButtons = item.querySelectorAll("button");
  clickOn(sendButtons[sendButtons.length - 1]);
  await settle();
  const replies = calls.filter((call) => call.url === "/_/public-comments-moderate-action");
  expect(replies).toHaveLength(1);
  expect(replies[0].options.credentials).toBe("include");
  expect(JSON.parse(replies[0].options.body)).toMatchObject({ op: "reply", parentId: "1", body: "Thanks for reading" });
  expect(calls.filter((call) => call.url === "/_/public-comments")).toHaveLength(0);

  clickOn(buttonWith(root().querySelector('[data-comment-id="1"]'), "Hide"));
  await settle();
  const hides = calls.filter((call) => call.url === "/_/public-comments-moderate-action");
  expect(JSON.parse(hides[hides.length - 1].options.body)).toMatchObject({ op: "reject", ids: ["1"] });
  expect(moderated).toContainEqual({ thread: "", op: "reply", ids: [] });
  expect(moderated).toContainEqual({ thread: "", op: "reject", ids: ["1"] });

  const select = root().querySelector("select");
  select.value = "pre-moderate-all";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  const policies = calls.filter((call) => call.url === "/_/public-comments-moderate-action");
  expect(JSON.parse(policies[policies.length - 1].options.body)).toMatchObject({ op: "mode", scope: "page", mode: "pre-moderate-all" });
});

test("comments attributes set the heading, the placeholder and headless rendering", async () => {
  responses = () => thread({ count: 1, comments: [comment()] });
  await load('<div comments data-heading="" data-placeholder="Say hi"></div>');
  expect(root().querySelector("h2")).toBeNull();
  expect(root().querySelector("form textarea").placeholder).toBe("Say hi");

  await load('<div comments data-heading="Notes"></div>');
  expect(root().querySelector("h2").textContent).toBe("Notes");

  const { comments } = await load('<div comments comments-render="none"></div>');
  expect(root().hidden).toBe(true);
  expect(root().textContent).toBe("");
  expect(comments.count("")).toBe(1);
  expect(calls.filter((call) => call.url.startsWith("/_/public-comments?"))).toHaveLength(1);
});

test("a held reply to a published comment comes back inside that comment", async () => {
  responses = (url, options = {}) => {
    if ((options.method || "GET") === "POST") {
      return respond(201, { ok: true, status: "pending", comment: { id: "9", pending: true }, formToken: "t2" });
    }
    return thread({ count: 1, comments: [comment({ id: "1", body: "Hello" })] });
  };
  const { COPY } = await load("<div comments></div>");
  clickOn(root().querySelector('[data-comment-id="1"] [data-comments-reply]'));
  const form = root().querySelector('[data-comment-id="1"] form');
  form.querySelectorAll("input")[0].value = "Grace";
  form.querySelector("textarea").value = "Waiting on review";
  await submit(form);

  const parent = root().querySelector('[data-comment-id="1"]');
  const held = parent.querySelector('[data-comment-id="9"]');
  expect(held).not.toBeNull();
  expect(held.textContent).toContain("Waiting on review");
  expect(held.textContent).toContain(COPY.pending);
});

test("a refused comment fires a cancelable clay:comment-failed", async () => {
  responses = (url, options = {}) => ((options.method || "GET") === "POST"
    ? respond(429, { ok: false, code: "rate", error: "Too fast" })
    : thread());
  await load("<div comments></div>");
  const seen = [];
  document.addEventListener("clay:comment-failed", (event) => seen.push(event));
  const form = root().querySelector("form");
  form.querySelectorAll("input")[0].value = "Grace";
  form.querySelector("textarea").value = "Hi";
  await submit(form);
  const sent = calls.find((call) => call.url === "/_/public-comments");
  expect(JSON.parse(sent.options.body)).toMatchObject({ "contact-me-by-fax-only": "" });
  expect(seen).toHaveLength(1);
  expect(seen[0].cancelable).toBe(true);
  expect(seen[0].target).toBe(document.querySelector("[comments]"));
  expect(seen[0].detail).toEqual({ thread: "", code: "rate", error: "Too fast" });
});
