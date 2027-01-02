import { jest } from "@jest/globals";
import { $, active } from "./helpers/editor-ui.js";

// Scenario: the host names the pages a person may open for this document in the
// `document.actions` block of `GET /_/meta`. The menu shows each one as a link that
// opens in a new tab, in the section where it belongs, and offers nothing the host
// did not name. Only http(s) URLs survive discovery.

const SLOT = "/notes.html";
const BODY = '<div id="content">start</div>';

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function clearRoot() {
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (attribute) => attribute.name)) root.removeAttribute(name);
}

const notFound = () => ({
  ok: false,
  status: 404,
  statusText: "Not Found",
  headers: { get: () => null },
  text: async () => "",
  json: async () => ({}),
});

function metaResponse(body) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: { get: () => "application/json" },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const metaDocument = (documentBlock) => ({ spec: 2, extensions: [], document: documentBlock });

const fetchSomewhere = (url) => (typeof url === "string" ? url : String((url && url.href) || url));

// `meta` is the whole discovery body; a falsy one is a 404 for every route.
function metaFetch(meta) {
  return jest.fn(async (url, options) => {
    const href = fetchSomewhere(url);
    if (meta && href.includes("/_/meta")) return metaResponse(meta);
    return notFound();
  });
}

async function boot({ meta = null, plugins = "menu", edit = false, head = "" } = {}) {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  clearRoot();
  window.history.replaceState({}, "", edit ? `${SLOT}?editmode=true` : SLOT);
  document.head.innerHTML = head;
  document.body.innerHTML = BODY;
  window.fetch = metaFetch(meta);
  window.clay = {};
  const params = new URLSearchParams(`plugins=${plugins}&exclude=richclay,source`);
  const { boot: run } = await import("../../src/loader.js");
  await new Promise((resolve) => run(null, params, resolve));
  await flush();
  await flush();
}

const listOf = () => $(".clay-menu-list", "menu");
const gooOf = () => $(".clay-menu-goo", "menu");
const buttonOf = (id) => $(`[role="menuitem"][data-menu-id="${id}"]`, "menu");
const ids = () => [...listOf().querySelectorAll('[role="menuitem"]')].map((el) => el.dataset.menuId);
const indexOf = (id) => ids().indexOf(id);

function key(el, name) {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
}

const ALL_ACTIONS = {
  codeEditor: { href: "/_/edit/notes.html" },
  versions: { href: "/_/versions/notes.html" },
  duplicate: { href: "/_/copy/notes.html" },
};

test("all three host links render as new-tab anchors in their sections", async () => {
  await boot({ meta: metaDocument({ actions: ALL_ACTIONS }) });

  const code = buttonOf("clay.code");
  const duplicate = buttonOf("clay.duplicate");
  const versions = buttonOf("clay.versions");

  for (const link of [code, duplicate, versions]) {
    expect(link).not.toBeNull();
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("role")).toBe("menuitem");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener");
  }

  expect(code.getAttribute("href")).toBe(new URL("/_/edit/notes.html", location.origin).href);
  expect(duplicate.getAttribute("href")).toBe(new URL("/_/copy/notes.html", location.origin).href);
  expect(versions.getAttribute("href")).toBe(new URL("/_/versions/notes.html", location.origin).href);

  expect(code.textContent).toBe("Open the code editor");
  expect(duplicate.textContent).toBe("Duplicate as a new page");
  expect(versions.textContent).toBe("Version history\u2026");

  expect(indexOf("clay.duplicate")).toBe(0);
  expect(indexOf("clay.code")).toBeGreaterThan(indexOf("clay.duplicate"));
  expect(indexOf("clay.code")).toBeLessThan(indexOf("seo"));
  expect(indexOf("clay.versions")).toBeGreaterThan(indexOf("clay.download"));
});

test("only the actions the host named appear", async () => {
  await boot({ meta: metaDocument({ actions: { duplicate: { href: "/_/copy/x.html" } } }) });

  expect(buttonOf("clay.duplicate")).not.toBeNull();
  expect(buttonOf("clay.code")).toBeNull();
  expect(buttonOf("clay.versions")).toBeNull();
});

test("no actions block and a 404 both mean no links", async () => {
  await boot({ meta: metaDocument({}) });
  expect(buttonOf("clay.code")).toBeNull();
  expect(buttonOf("clay.duplicate")).toBeNull();
  expect(buttonOf("clay.versions")).toBeNull();
  expect(listOf()).not.toBeNull();

  await boot();
  expect(buttonOf("clay.code")).toBeNull();
  expect(buttonOf("clay.duplicate")).toBeNull();
  expect(buttonOf("clay.versions")).toBeNull();
  expect(listOf()).not.toBeNull();
});

test("unsafe or malformed hrefs are dropped", async () => {
  await boot({
    meta: metaDocument({
      actions: {
        codeEditor: { href: "javascript:alert(1)" },
        versions: { href: 42 },
        duplicate: { href: "data:text/html,x" },
      },
    }),
  });

  expect(buttonOf("clay.code")).toBeNull();
  expect(buttonOf("clay.versions")).toBeNull();
  expect(buttonOf("clay.duplicate")).toBeNull();
});

test("an absolute cross-origin https href is kept exactly", async () => {
  const href = "https://hyperclay.com/_/dashboard/site/9/versions";
  await boot({ meta: metaDocument({ actions: { versions: { href } } }) });

  const versions = buttonOf("clay.versions");
  expect(versions).not.toBeNull();
  expect(versions.getAttribute("href")).toBe(href);
});

test("the code editor link is reachable from the keyboard", async () => {
  await boot({ meta: metaDocument({ actions: ALL_ACTIONS }) });

  const goo = gooOf();
  goo.focus();
  key(goo, "Enter");
  expect(listOf().hidden).toBe(false);

  const code = buttonOf("clay.code");
  expect(active()).toBe(buttonOf("clay.duplicate"));
  key(active(), "ArrowDown");
  expect(active()).toBe(code);
  expect(active().tagName).toBe("A");
});

test("hostActions() keeps a same-origin post and drops one elsewhere", async () => {
  jest.resetModules();
  const meta = metaDocument({
    actions: {
      reveal: { post: "/_/reveal/tok" },
      export: { post: "https://elsewhere.example/_/export" },
      versions: { post: "javascript:void 0" },
      newDocument: { post: "/_/new-document/tok" },
    },
  });
  window.fetch = metaFetch(meta);

  const { hostActions } = await import("../../src/core/host-meta.js");
  const actions = await hostActions();

  expect(actions).toEqual({
    reveal: { post: new URL("/_/reveal/tok", location.origin).href },
    newDocument: { post: new URL("/_/new-document/tok", location.origin).href },
  });
});

test("a host action the host does itself is a button that posts, opens what it answers, and says why it could not", async () => {
  const meta = metaDocument({
    actions: {
      reveal: { post: "/_/reveal/tok" },
      duplicate: { post: "/_/duplicate/tok" },
      export: { post: "/_/export/tok" },
    },
  });
  await boot({ meta });
  const posts = [];
  window.fetch = jest.fn(async (url, options = {}) => {
    const href = fetchSomewhere(url);
    if (href.includes("/_/meta")) return metaResponse(meta);
    if (options.method === "POST") {
      posts.push({ href, documentUrl: options.headers?.["Document-URL"] });
      if (href.endsWith("/_/duplicate/tok")) return metaResponse({ ok: true, href: "http://localhost/notes-copy.html" });
      if (href.endsWith("/_/export/tok")) return { ...metaResponse({ ok: false, message: "The Downloads folder is missing." }), ok: false, status: 500 };
      return metaResponse({ ok: true });
    }
    return notFound();
  });
  const tab = { opener: window };
  const opened = jest.spyOn(window, "open").mockImplementation(() => tab);

  gooOf().click();
  for (const id of ["clay.reveal", "clay.duplicate", "clay.export"]) {
    expect(buttonOf(id)).not.toBeNull();
    expect(buttonOf(id).tagName).toBe("BUTTON");
  }
  expect(indexOf("clay.download")).toBeLessThan(indexOf("clay.export"));
  expect(indexOf("clay.export")).toBeLessThan(indexOf("clay.reveal"));

  buttonOf("clay.reveal").click();
  await flush();
  expect(posts.at(-1)).toEqual({ href: new URL("/_/reveal/tok", location.origin).href, documentUrl: location.href });

  gooOf().click();
  buttonOf("clay.duplicate").click();
  await flush();
  // Without "noopener", which hides from the page that a popup blocker refused the tab.
  expect(opened).toHaveBeenCalledWith("http://localhost/notes-copy.html", "_blank");
  expect(tab.opener).toBeNull();

  gooOf().click();
  buttonOf("clay.export").click();
  await flush();
  expect($(".clay-menu-note", "menu").textContent).toBe("The Downloads folder is missing.");
  opened.mockRestore();
});

test("a page that saves by itself saves what was typed a moment ago before the host works on the file", async () => {
  const meta = metaDocument({ actions: { duplicate: { post: "/_/duplicate/tok" } } });
  await boot({ meta });
  const order = [];
  window.fetch = jest.fn(async (url, options = {}) => {
    if (options.method === "POST") order.push("duplicate");
    return metaResponse({ ok: true });
  });
  window.clay.hasUnsavedChanges = () => true;
  window.clay.save = { flush: async () => { order.push("save"); throw new Error("Save failed"); } };

  gooOf().click();
  buttonOf("clay.duplicate").click();
  await flush();
  expect(order).toEqual(["duplicate"]);

  document.documentElement.setAttribute("autosave", "");
  gooOf().click();
  buttonOf("clay.duplicate").click();
  await flush();
  expect(order).toEqual(["duplicate", "save", "duplicate"]);
});

test("New blank document is the first item when the page has an api rules tag, opens the created page or shows the refusal, and is absent without an api tag", async () => {
  const rulesTag = '<script type="application/json" data-rules-name="api" data-rules-version="1">{"title":"h1"}</script>';
  const apiHead = rulesTag + '<script type="application/json" clay-new-document>{}</script>';
  const meta = metaDocument({ actions: { newDocument: { post: "/_/new-document/tok" } } });
  await boot({ meta, head: apiHead });

  let reply = { ok: true, status: 200, json: async () => ({ ok: true, href: "http://localhost/notes-2.html" }) };
  window.fetch = jest.fn(async (url, options = {}) => {
    const href = fetchSomewhere(url);
    if (href.includes("/_/meta")) return metaResponse(meta);
    if (options.method === "POST") return reply;
    return {
      ok: true,
      status: 200,
      text: async () => `<!DOCTYPE html><html><head>${apiHead}</head><body><h1>Old</h1></body></html>`,
    };
  });
  const tab = { opener: window };
  const opened = jest.spyOn(window, "open").mockImplementation(() => tab);

  gooOf().click();
  await flush();
  expect(ids()[0]).toBe("clay.new");
  expect(ids()[1]).toBe("clay.duplicate");
  expect(buttonOf("clay.new").textContent.trim()).toBe("New blank document");
  expect(buttonOf("clay.duplicate").textContent.trim()).toBe("Duplicate document");

  buttonOf("clay.new").click();
  gooOf().click();
  buttonOf("clay.new").click();
  await flush();
  expect(opened).toHaveBeenCalledWith("http://localhost/notes-2.html", "_blank");
  // The second click came while the first was under way, so it made nothing.
  expect(window.fetch.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  expect(tab.opener).toBeNull();

  reply = { ok: false, status: 403, json: async () => ({ msg: "Free plan limit reached.", msgType: "error", code: "forbidden" }) };
  gooOf().click();
  buttonOf("clay.new").click();
  await flush();
  expect($(".clay-menu-note", "menu").textContent).toBe("Free plan limit reached.");

  // Bug: a host that keeps no files for this person gives the new one to the browser, and the page said nothing.
  window.clay.newDocument.create = async () => ({ ok: true, downloaded: true });
  gooOf().click();
  buttonOf("clay.new").click();
  await flush();
  expect($(".clay-menu-note", "menu").textContent).toContain("document was downloaded");
  opened.mockRestore();

  // Rules alone do not say what a blank copy keeps, so the page also needs the starting values tag.
  await boot({ meta: metaDocument({}), head: rulesTag });
  gooOf().click();
  await flush();
  expect(ids()).not.toContain("clay.new");
});

test("Install as app sits beside Show in Finder, asks the host, says the app opened, and becomes Open in app", async () => {
  let meta = metaDocument({ actions: { reveal: { post: "/_/reveal/tok" }, versions: { href: "/_/versions/notes.html" }, installApp: { post: "/_/install-app/tok" } } });
  await boot({ meta });
  const posts = [];
  window.fetch = jest.fn(async (url, options = {}) => {
    const href = fetchSomewhere(url);
    if (href.includes("/_/meta")) return metaResponse(meta);
    if (options.method === "POST") {
      posts.push(href);
      meta = metaDocument({ actions: { openApp: { post: "/_/open-app/tok" } } });
      return metaResponse({ ok: true });
    }
    return notFound();
  });

  gooOf().click();
  expect(buttonOf("clay.app").textContent).toContain("Install as app");
  expect(indexOf("clay.reveal")).toBeGreaterThanOrEqual(0);
  expect(indexOf("clay.app")).toBe(indexOf("clay.reveal") + 1);
  expect(indexOf("clay.versions")).toBeGreaterThan(indexOf("clay.app"));
  buttonOf("clay.app").click();
  await flush();
  await flush();
  expect(posts).toEqual([new URL("/_/install-app/tok", location.origin).href]);
  expect($(".clay-menu-note", "menu").textContent).toBe("Installed. It opened in its own window.");

  gooOf().click();
  expect(buttonOf("clay.app").textContent).toContain("Open in app");
  buttonOf("clay.app").click();
  await flush();
  expect(posts.at(-1)).toBe(new URL("/_/open-app/tok", location.origin).href);
});

test("a declined install keeps Install as app and shows why, and a host that offers no app shows no item", async () => {
  const meta = metaDocument({ actions: { installApp: { post: "/_/install-app/tok" } } });
  await boot({ meta });
  window.fetch = jest.fn(async (url, options = {}) => {
    const href = fetchSomewhere(url);
    if (href.includes("/_/meta")) return metaResponse(meta);
    if (options.method === "POST") return { ...metaResponse({ ok: false, message: "Not installed." }), ok: false, status: 403 };
    return notFound();
  });

  gooOf().click();
  buttonOf("clay.app").click();
  await flush();
  expect($(".clay-menu-note", "menu").textContent).toBe("Not installed.");
  gooOf().click();
  expect(buttonOf("clay.app").textContent).toContain("Install as app");

  await boot({ meta: metaDocument({ actions: { reveal: { post: "/_/reveal/tok" } } }) });
  gooOf().click();
  expect(buttonOf("clay.reveal")).not.toBeNull();
  expect(buttonOf("clay.app")).toBeNull();
});

test("the menu offers Install again after the app was thrown away", async () => {
  let meta = metaDocument({ actions: { openApp: { post: "/_/open-app/tok" } } });
  await boot({ meta });
  window.fetch = jest.fn(async (url, options = {}) => {
    const href = fetchSomewhere(url);
    if (href.includes("/_/meta")) return metaResponse(meta);
    if (options.method === "POST") {
      meta = metaDocument({ actions: { installApp: { post: "/_/install-app/tok" } } });
      return { ...metaResponse({ ok: false, message: "The app was removed. Install it again from this menu." }), ok: false, status: 403 };
    }
    return notFound();
  });

  gooOf().click();
  expect(buttonOf("clay.app").textContent).toContain("Open in app");
  buttonOf("clay.app").click();
  await flush();
  await flush();
  expect($(".clay-menu-note", "menu").textContent).toBe("The app was removed. Install it again from this menu.");
  gooOf().click();
  expect(buttonOf("clay.app").textContent).toContain("Install as app…");
});

// Guards: an HTML file declaring window:"none" shows "Install as service…" in
// the page menu, says it was installed as a background service (never "opened
// in its own window"), and removes the item once installed. Bug that fails it:
// showing "Install as app…" or leaving a stale install item after installation.
test("Install as service shows service copy and clears after install", async () => {
  let meta = metaDocument({ actions: { reveal: { post: "/_/reveal/tok" }, installService: { post: "/_/install-app/tok" } } });
  await boot({ meta });
  const posts = [];
  window.fetch = jest.fn(async (url, options = {}) => {
    const href = fetchSomewhere(url);
    if (href.includes("/_/meta")) return metaResponse(meta);
    if (options.method === "POST") {
      posts.push(href);
      meta = metaDocument({ actions: { reveal: { post: "/_/reveal/tok" } } });
      return metaResponse({ ok: true });
    }
    return notFound();
  });

  gooOf().click();
  expect(buttonOf("clay.app").textContent).toContain("Install as service…");
  buttonOf("clay.app").click();
  await flush();
  await flush();
  expect(posts).toEqual([new URL("/_/install-app/tok", location.origin).href]);
  expect($(".clay-menu-note", "menu").textContent).toBe("Installed as a background service.");

  gooOf().click();
  expect(buttonOf("clay.app")).toBeNull();
});
