import { afterEach, jest } from "@jest/globals";
import { hostOf, $, $$ } from "./helpers/editor-ui.js";

// Scenario: a draft visitor with no account gets a settings gear, not the Claygoo, in the
// document's slot, holding exactly Undo, Redo, Download copy and Make your own copy (David,
// Nov 11), plus New blank document first on a page with a starting values tag (Nov 19): no
// theme row, no page items and no Start over.
// It makes no host request and loads no owner code, and its download flushes the draft
// first so the file it gives holds the latest text.

const SLOT = "/notes.html";
const RULES =
  '<script data-rules-name="api" data-rules-version="1" type="application/json">{"title":"h1"}</script>';
const BODY = '<div id="slot"><div clay-menu-slot></div></div><h1 id="title">start</h1>';
const NO_SLOT_BODY = '<h1 id="title">start</h1>';

const readBlob = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function clearRoot() {
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (attribute) => attribute.name)) root.removeAttribute(name);
}

async function boot({ draft = true, body = BODY, params, rules = RULES } = {}) {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  clearRoot();
  if (draft) document.documentElement.setAttribute("visitor-drafts", "draft-slot-1");
  window.history.replaceState({}, "", SLOT);
  document.head.innerHTML = draft ? rules : "";
  document.body.innerHTML = body;
  const fetchMock = jest.fn(async () => ({
    ok: false,
    status: 404,
    statusText: "Not Found",
    headers: { get: () => null },
    text: async () => "",
    json: async () => ({}),
  }));
  window.fetch = fetchMock;
  window.clay = {};
  const named =
    params ??
    (draft ? "plugins=visitor-drafts,visitor-menu&exclude=richclay,source" : "plugins=visitor-menu&exclude=richclay,source");
  const ready = [];
  document.addEventListener("clay:menu-ready", () => ready.push(true));
  const { boot: run } = await import("../../src/loader.js");
  await new Promise((resolve) => run(null, new URLSearchParams(named), resolve));
  await flush();
  return { fetchMock, ready };
}

const listOf = () => $(".clay-menu-list", "menu");
const gooOf = () => $(".clay-menu-goo", "menu");
const itemIds = () => $$("[data-menu-id]", "menu").map((el) => el.dataset.menuId);

function click(el) {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

test("mounts inside the document's slot and hands the page clay.menu and clay:menu-ready", async () => {
  const { ready } = await boot();

  const host = hostOf("menu");
  expect(host).not.toBeNull();
  expect(host.parentElement.hasAttribute("clay-menu-slot")).toBe(true);
  expect(window.clay.menu.embedded).toBe(true);
  expect(ready.length).toBe(1);
  expect(typeof window.clay.menu.addItem).toBe("function");
  expect(typeof window.clay.menu.removeItem).toBe("function");
  expect(window.clay.menu.button).toBe(gooOf());
});

test("makes no host request", async () => {
  const { fetchMock } = await boot();

  expect(hostOf("menu")).not.toBeNull();
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/_/"))).toEqual([]);
});

test("mounts on the body when the document has no slot", async () => {
  await boot({ body: NO_SLOT_BODY });

  const host = hostOf("menu");
  expect(host).not.toBeNull();
  expect(host.parentElement).toBe(document.body);
  expect(window.clay.menu.embedded).toBe(false);
});

test("mounts nothing outside a draft", async () => {
  await boot({ draft: false });

  expect(window.clay.isDraftMode).toBe(false);
  await import("../../src/plugins/visitor-menu.js");
  await flush();

  expect(hostOf("menu")).toBeNull();
  expect(window.clay.menu).toBeUndefined();
});

test("the list holds Download copy and Make your own copy, and nothing the owner menu or the page carries", async () => {
  document.addEventListener("clay:menu-ready", () => {}, { once: true });
  await boot({ body: BODY + '<a data-id="thanks" clay-menu-item href="mailto:x@example.com">Thanks</a>' });

  click(gooOf());
  expect(listOf().hidden).toBe(false);

  expect(itemIds()).toEqual(["clay.download", "clay.copy"]);
  expect(listOf().querySelector('[data-menu-id="clay.download"]').textContent.trim()).toBe("Download copy");
  for (const id of ["clay.mode", "seo", "clay.people", "clay.versions", "clay.variants.keep", "clay.start-over", "clay.look", "dom.thanks"]) {
    expect(listOf().querySelector(`[data-menu-id="${id}"]`)).toBeNull();
  }
});

// A Block editor draft ends on the file's own settings: Appearance on a page that offers dark
// mode, then the two checklist switches, in one group after the copies (David, Dec 17).
test("Appearance and a Block editor's switches sit together after the copies", async () => {
  await boot();
  document.head.insertAdjacentHTML("beforeend", '<meta name="color-scheme" content="light dark">');
  window.clay.menu.addItem({ id: "blockeditor.dates", label: "Checklist due dates", toggle: true, checked: true, run() {} });
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  window.clay.menu.addItem({ id: "blockeditor.assignees", label: "Checklist assignees", toggle: true, checked: true, run() {} });
  click(gooOf());
  const rows = [...listOf().children].map((node) => (node.getAttribute("part") === "separator" ? "|" : node.dataset.menuId)).filter(Boolean);
  expect(rows.slice(rows.indexOf("clay.download"))).toEqual(["clay.download", "clay.copy", "|", "clay.appearance", "blockeditor.assignees", "blockeditor.dates"]);
});

test("Make your own copy links to this document's copy page on the host", async () => {
  await boot();
  click(gooOf());
  const copy = listOf().querySelector('[data-menu-id="clay.copy"]');
  expect(copy.textContent.trim()).toBe("Make your own copy");
  expect(copy.closest("a, [href]")?.getAttribute("href") ?? copy.getAttribute("href")).toBe("/_/copy/notes.html");
});

// The template says what a blank copy is with its starting values tag, so only such a page offers it.
test("a page with a starting values tag also offers New blank document and Duplicate document, first", async () => {
  await boot({ body: BODY + '<script type="application/json" clay-new-document>{}</script>' });
  click(gooOf());
  expect(itemIds()).toEqual(["clay.new", "clay.duplicate", "clay.download", "clay.copy"]);
  expect(listOf().querySelector('[data-menu-id="clay.new"]').textContent.trim()).toBe("New blank document");
  expect(listOf().querySelector('[data-menu-id="clay.duplicate"]').textContent.trim()).toBe("Duplicate document");
});

test("clicking New [item] or Duplicate [item] in visitor demo mode archives the current draft and reveals indented Previous [items] (N) with the stacked files icon", async () => {
  await boot({
    body:
      BODY +
      '<script type="application/json" clay-new-document="screenplay">{"title":"Untitled screenplay"}</script>',
  });
  click(gooOf());
  expect(itemIds()).toEqual(["clay.new", "clay.duplicate", "clay.download", "clay.copy"]);
  expect(listOf().querySelector('[data-menu-id="clay.new"]').textContent.trim()).toBe("New screenplay");
  expect(listOf().querySelector('[data-menu-id="clay.duplicate"]').textContent.trim()).toBe("Duplicate screenplay");
  expect(listOf().querySelector('[data-menu-id="clay.previous"]')).toBeNull();

  // Type something in the initial draft and click "New screenplay"
  document.getElementById("title").textContent = "The Night Train";
  click(listOf().querySelector('[data-menu-id="clay.new"]'));
  await flush();

  expect(document.getElementById("title").textContent).toBe("Untitled screenplay");
  click(gooOf());
  expect(itemIds()).toEqual(["clay.new", "clay.duplicate", "clay.previous", "clay.download", "clay.copy"]);
  const prevBtn = listOf().querySelector('[data-menu-id="clay.previous"]');
  expect(prevBtn).not.toBeNull();
  expect(prevBtn.classList.contains("clay-menu-nested")).toBe(true);
  expect(prevBtn.querySelector("svg.clay-menu-nested-icon")).not.toBeNull();
  expect(prevBtn.textContent.trim()).toBe("Previous screenplays (1)");

  // Click "New screenplay" a second time and verify the count increments to (2)
  document.getElementById("title").textContent = "Millbrook Junction";
  click(listOf().querySelector('[data-menu-id="clay.new"]'));
  await flush();
  click(gooOf());
  expect(listOf().querySelector('[data-menu-id="clay.previous"]').textContent.trim()).toBe("Previous screenplays (2)");

  // Click "Duplicate screenplay" and verify current data stays intact while count increments to (3)
  document.getElementById("title").textContent = "Station Zero";
  click(listOf().querySelector('[data-menu-id="clay.duplicate"]'));
  await flush();
  expect(document.getElementById("title").textContent).toBe("Station Zero");
  click(gooOf());
  expect(listOf().querySelector('[data-menu-id="clay.previous"]').textContent.trim()).toBe("Previous screenplays (3)");
});

test("Switch brings an earlier draft back and tells the page, as another tab's write does", async () => {
  await boot({ body: BODY + '<script type="application/json" clay-new-document="screenplay">{"title":"Untitled screenplay"}</script>' });
  document.getElementById("title").textContent = "The Night Train";
  click(gooOf());
  click(listOf().querySelector('[data-menu-id="clay.new"]'));
  await flush();
  const told = [];
  document.addEventListener("clay:drafts-restored", (event) => told.push([event.detail.external, document.getElementById("title").textContent]));
  click(gooOf());
  click(listOf().querySelector('[data-menu-id="clay.previous"]'));
  await flush();
  await flush();
  const inside = (root) => [...root.querySelectorAll("*")].flatMap((el) => [el, ...(el.shadowRoot ? inside(el.shadowRoot) : [])]);
  click(inside(document).find((el) => el.tagName === "BUTTON" && el.textContent.trim() === "Switch"));
  await flush();
  expect(told).toEqual([[true, "The Night Train"]]);
});

// Bug: one press too many in the list took a whole talk away for good, and two talks with one name stood in it.
test("Remove asks first, and a duplicate has a name of its own, also in the document", async () => {
  await boot({ body: BODY + '<script type="application/json" clay-new-document="screenplay">{"title":"Untitled screenplay"}</script>' });
  const inside = (root) => [...root.querySelectorAll("*")].flatMap((el) => [el, ...(el.shadowRoot ? inside(el.shadowRoot) : [])]);
  const rows = () => inside(document).filter((el) => el.dataset?.draftId);
  const names = () => rows().map((row) => row.querySelector("strong").textContent);
  const press = async (row, words) => {
    click(inside(row).find((el) => el.tagName === "BUTTON" && el.textContent.trim() === words));
    await flush();
  };
  const fromMenu = async (id) => {
    click(gooOf());
    click(listOf().querySelector('[data-menu-id="clay.' + id + '"]'));
    await flush();
    await flush();
  };
  document.getElementById("title").textContent = "The Night Train";
  await fromMenu("duplicate");
  await fromMenu("duplicate");
  await fromMenu("previous");
  expect(names()).toEqual(["The Night Train copy 2", "The Night Train copy"]);
  await press(rows()[0], "Remove");
  await press(rows()[0], "Cancel");
  await press(rows()[0], "Remove");
  expect(names()).toHaveLength(2);
  await press(rows()[0], "Remove");
  expect(names()).toEqual(["The Night Train copy"]);
  await press(rows()[0], "Switch");
  expect(document.getElementById("title").textContent).toBe("The Night Train copy");
});

// Bug: an app's File menu keeps its own list of these, and offers what the page's author left out of the menu.
test("an app's File menu gets what the menu has for the whole file, and only that", async () => {
  await boot({ body: BODY + '<script type="application/json" clay-new-document="talk">{}</script>' });
  await flush();
  const rows = () => window.clay.menu.fileItems().map(({ type, label }) => type ?? label);
  expect(rows()).toEqual(["New talk", "Duplicate talk", "separator", "Download copy"]);
  document.getElementById("title").textContent = "Monday";
  window.clay.menu.fileItems()[1].run();
  expect(rows()).toEqual(["New talk", "Duplicate talk", "Previous talks (1)", "separator", "Download copy"]);
  document.documentElement.setAttribute("clay-menu-deny", "download duplicate new");
  expect(rows()).toEqual([]);
  document.documentElement.removeAttribute("clay-menu-deny");
});

// Bug it catches: after Previous was closed the keys went nowhere, because an app's list or grid is in a shadow root.
test("what opens from an app's File menu gives the focus back to where it was inside the app", async () => {
  await boot();
  const host = document.body.appendChild(document.createElement("div"));
  const field = host.attachShadow({ mode: "open" }).appendChild(document.createElement("input"));
  field.focus();
  const run = jest.fn();
  window.clay.menu.addItem({ id: "clay.previous", label: "Previous", run });
  window.clay.menu.fileItems().find(({ id }) => id === "clay.previous").run();
  expect(run).toHaveBeenCalledWith({ anchor: field });
});

// Bug: a deck or a workbook is no plain value, so Duplicate kept a presentation's name and lost its slides.
test("a part of the page with a format of its own is kept, emptied and brought back with the rest", async () => {
  await boot({
    rules: '<script data-rules-name="api" data-rules-version="2" type="application/json">{"title":"h1","deck":"[deck]@codec(deck)"}</script>',
    body: BODY + '<div><div deck hidden><p>starter</p></div></div><script type="application/json" clay-new-document="talk">{"title":"New talk"}</script>',
  });
  const root = document.querySelector("[deck]");
  // An editor that holds its own text, and shows something else.
  let text = "<p hidden>starter</p>";
  const { own } = await import("../../src/lib/owned-regions.js");
  own("[deck]", { serialize: () => text, revision: () => 1 });
  const taken = [];
  document.addEventListener("clay:drafts-region-external", ({ detail }) => {
    if (root.matches(detail.selector) && detail.another) taken.push((text = root.innerHTML));
  });
  document.addEventListener("clay:newdocument", () => (root.innerHTML = "<p>empty</p>"), { once: true });
  const inside = (at) => [...at.querySelectorAll("*")].flatMap((el) => [el, ...(el.shadowRoot ? inside(el.shadowRoot) : [])]);
  const press = (id) => (click(gooOf()), click(listOf().querySelector('[data-menu-id="clay.' + id + '"]')), flush());
  const inList = async (words) => {
    await press("previous");
    await flush();
    click(inside(document).filter((el) => el.tagName === "BUTTON" && el.textContent.trim() === words).at(-1));
    await flush();
  };

  document.getElementById("title").textContent = "Monday";
  text = "<p>my own words</p>";
  await press("duplicate");
  expect(taken).toEqual([]);
  text = "<p>changed since</p>";
  await press("new");
  expect([text, document.getElementById("title").textContent]).toEqual(["<p>empty</p>", "New talk"]);
  await inList("Switch");
  expect([text, document.getElementById("title").textContent]).toEqual(["<p>my own words</p>", "Monday copy"]);
  await inList("Restore");
  expect([text, document.getElementById("title").textContent]).toEqual(["<p>starter</p>", "start"]);
  // Bug it catches: the example stood in the list twice once somebody had left it untouched.
  await press("new");
  await press("previous");
  await flush();
  const buttons = inside(document).filter((el) => el.tagName === "BUTTON").map((el) => el.textContent.trim());
  expect(buttons).not.toContain("Restore");
});

test("slides that nobody touched are the starter example, so opening another file keeps no copy of them", async () => {
  const { own } = await boot({
    rules: '<script data-rules-name="api" data-rules-version="2" type="application/json">{"title":"h1","deck":"[deck]@codec(deck)"}</script>',
    body: LIST_BODY + '<div><div deck><p hidden>starter</p></div></div>',
  }).then(() => import("../../src/lib/owned-regions.js"));
  let text = "<p hidden>starter</p>";
  own("[deck]", { serialize: () => text, revision: () => 1 });
  expect(await window.clay.newDocument.replace(() => {})).toEqual({ result: undefined, kept: false });
  text = "<p hidden>mine</p>";
  expect(await window.clay.newDocument.replace(() => {})).toEqual({ result: undefined, kept: true });
});

const LIST_BODY = BODY + '<script type="application/json" clay-new-document="list">{"title":"New list"}</script>';
const previousLabel = () => listOf().querySelector('[data-menu-id="clay.previous"]')?.textContent.trim() ?? null;
const titleIs = (text) => () => { document.getElementById("title").textContent = text; };

test("clay.newDocument.replace keeps what the page held under Previous [items], and leaves the starter example out", async () => {
  await boot({ body: LIST_BODY });
  click(gooOf());
  expect(await window.clay.newDocument.replace(titleIs("Groceries"))).toEqual({ result: undefined, kept: false });
  expect(previousLabel()).toBeNull();

  expect(await window.clay.newDocument.replace(titleIs("Holiday"))).toEqual({ result: undefined, kept: true });
  expect(previousLabel()).toBe("Previous lists (1)");
  const [key] = Object.keys(localStorage).filter((name) => name.endsWith(":previous-drafts"));
  expect(JSON.parse(localStorage.getItem(key)).map((draft) => draft.title)).toEqual(["Groceries"]);

  // A file that could not be opened changed nothing, so there is nothing to keep.
  expect(await window.clay.newDocument.replace(async () => false)).toEqual({ result: false, kept: false });
  expect(previousLabel()).toBe("Previous lists (1)");
});

const fullFor = async (part, run) => {
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, ...rest) {
    if (key.endsWith(part)) throw new Error("QuotaExceededError");
    return setItem.call(this, key, ...rest);
  };
  try { return await run(); } finally { Storage.prototype.setItem = setItem; }
};

// Review, December 26, 2026: a second large table took the place of the first, and only then was there no room to keep it.
test("with no room to keep what the page holds, clay.newDocument.replace does not run the change", async () => {
  await boot({ body: LIST_BODY });
  titleIs("Groceries")();
  const change = jest.fn(titleIs("Holiday"));
  expect(await fullFor(":previous-drafts", () => window.clay.newDocument.replace(change))).toEqual({ result: false, kept: false });
  expect(change).not.toHaveBeenCalled();
  expect(document.getElementById("title").textContent).toBe("Groceries");
});

test("a change that fails leaves the Previous [items] as they were, the oldest one too", async () => {
  await boot({ body: LIST_BODY });
  for (let i = 0; i <= 15; i++) { titleIs("List " + i)(); await window.clay.newDocument.replace(titleIs("List " + (i + 1))); }
  const [key] = Object.keys(localStorage).filter((name) => name.endsWith(":previous-drafts"));
  const titles = () => JSON.parse(localStorage.getItem(key)).map((draft) => draft.title);
  const before = titles();
  expect(before).toHaveLength(15);
  expect(await window.clay.newDocument.replace(() => false)).toEqual({ result: false, kept: false });
  expect(titles()).toEqual(before);
  await expect(window.clay.newDocument.replace(() => { throw new Error("unreadable"); })).rejects.toThrow("unreadable");
  expect(titles()).toEqual(before);
});

test("a page with no visitor draft runs the change and keeps nothing", async () => {
  await boot({ draft: false, body: LIST_BODY });
  expect(await window.clay.newDocument.replace(titleIs("Groceries"))).toEqual({ result: undefined, kept: false });
  expect(document.getElementById("title").textContent).toBe("Groceries");
});

test("with no room left in the browser, New [item] changes nothing and says so", async () => {
  await boot({ body: LIST_BODY });
  document.getElementById("title").textContent = "Groceries";
  click(gooOf());
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, ...rest) {
    if (key.endsWith(":previous-drafts")) throw new Error("QuotaExceededError");
    return setItem.call(this, key, ...rest);
  };
  try {
    click(listOf().querySelector('[data-menu-id="clay.new"]'));
    await flush();
  } finally {
    Storage.prototype.setItem = setItem;
  }
  expect(document.getElementById("title").textContent).toBe("Groceries");
  expect(hostOf("menu").shadowRoot.querySelector(".clay-menu-note").textContent).toBe("This browser has no room to keep this list. Download a copy first.");
});

test("the button is a gear named Settings, and a slot's own icon and label still win", async () => {
  await boot();
  expect(gooOf().getAttribute("aria-label")).toBe("Settings");
  expect(gooOf().querySelector("svg path").getAttribute("d")).toMatch(/^M12 9a3 3/);

  await boot({ body: '<div id="slot"><div clay-menu-slot clay-menu-label="Options"><template clay-menu-icon><svg id="own"></svg></template></div></div><h1 id="title">start</h1>' });
  expect(gooOf().getAttribute("aria-label")).toBe("Options");
  expect(gooOf().querySelector("#own")).not.toBeNull();
});

test("a page that loads undo gets Undo and Redo first, and they run the page's history", async () => {
  await boot({ params: "plugins=visitor-drafts,visitor-menu,undo&exclude=richclay,source" });
  click(gooOf());
  const ids = itemIds();
  expect(ids.slice(0, 3)).toEqual(["clay.undo", "clay.undo.undo", "clay.undo.redo"]);
  expect(ids.slice(-2)).toEqual(["clay.download", "clay.copy"]);

  expect(listOf().querySelector('[data-menu-id="clay.undo.undo"]').getAttribute("aria-disabled")).toBe("true");
  document.dispatchEvent(new CustomEvent("clay:undo-change", { detail: { canUndo: true, canRedo: false } }));
  await flush();
  expect(listOf().querySelector('[data-menu-id="clay.undo.undo"]').hasAttribute("aria-disabled")).toBe(false);
  const undo = jest.spyOn(window.clay.undo, "undo").mockImplementation(() => {});
  click(listOf().querySelector('[data-menu-id="clay.undo.undo"]'));
  await flush();
  expect(undo).toHaveBeenCalled();
});

const dialog = () => document.querySelector('[role="dialog"]');
const draftKeys = () => Object.keys(localStorage).filter((key) => !key.endsWith(":reset"));

async function typeDraft() {
  const title = document.getElementById("title");
  title.textContent = "typed by the visitor";
  title.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();
  window.clay.visitorDrafts.saveNow();
  expect(window.clay.visitorDrafts.hasDraft()).toBe(true);
}

test("with storage refusing, the download flushes first and gives a file with the latest text", async () => {
  const { ready } = await boot();
  expect(ready.length).toBe(1);

  const title = document.getElementById("title");
  title.textContent = "text typed just now";
  title.dispatchEvent(new Event("input", { bubbles: true }));
  await flush();

  const realSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function () {
    throw new Error("QuotaExceededError");
  };
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;
  const blobs = [];
  URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return "blob:clay-test";
  };
  URL.revokeObjectURL = () => {};

  const order = [];
  const clicked = [];
  const onStoreFailed = () => order.push("store-failed");
  // The prompt's own handler runs on its shadow root, so this listener is on the
  // bubble phase: by the time it sees the link click, the prompt has had its say.
  const onClick = (event) => {
    const target = event.composedPath()[0];
    const link = target && target.closest ? target.closest("a") : null;
    if (!link) return;
    order.push("link-click");
    clicked.push({ href: link.getAttribute("href") || "", prevented: event.defaultPrevented });
    event.preventDefault();
  };
  document.addEventListener("clay:drafts-store-failed", onStoreFailed);
  document.addEventListener("click", onClick);

  try {
    click(gooOf());
    click(listOf().querySelector('[data-menu-id="clay.download"]'));
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(order[0]).toBe("store-failed");
    expect(order).toContain("link-click");
    expect(order.indexOf("store-failed")).toBeLessThan(order.indexOf("link-click"));

    const prompt = hostOf("download-prompt").shadowRoot.getElementById("hcp");
    expect(prompt.getAttribute("data-hcp-reason")).toBe("error");

    const record = clicked.find((entry) => entry.href.includes("/_/download"));
    expect(record).toBeDefined();
    expect(record.prevented).toBe(true);

    expect(clicked.some((entry) => entry.href.startsWith("blob:"))).toBe(true);
    expect(blobs.length).toBe(1);
    const file = await readBlob(blobs[0]);
    expect(file).toContain("text typed just now");
  } finally {
    document.removeEventListener("clay:drafts-store-failed", onStoreFailed);
    document.removeEventListener("click", onClick);
    Storage.prototype.setItem = realSetItem;
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  }
});

const trialBar = (dismissed) => ({
  kind: "trial",
  dismissed,
  actions: [
    { id: "download", label: "Download your copy", href: "/_/download/notes.html" },
    { id: "host", label: "Host and share online", href: "/_/download/notes.html?next=host" },
  ],
  show: jest.fn(),
});

afterEach(() => {
  delete window.hyperclayBar;
});

test("a trial bar closed before the menu loads leaves its Host action and a way back on the menu", async () => {
  window.hyperclayBar = trialBar(true);
  await boot();

  click(gooOf());
  expect(listOf().hidden).toBe(false);
  expect(itemIds()).toEqual(["clay.download", "clay.copy", "clay.bar.host", "clay.bar.show"]);

  const host = listOf().querySelector('[data-menu-id="clay.bar.host"]');
  expect(host.textContent.trim()).toBe("Host and share online");
  expect(host.closest("a, [href]")?.getAttribute("href") ?? host.getAttribute("href")).toBe("/_/download/notes.html?next=host");

  click(listOf().querySelector('[data-menu-id="clay.bar.show"]'));
  await flush();
  expect(window.hyperclayBar.show).toHaveBeenCalledTimes(1);
});

test("a trial bar closed and reopened after the menu loads adds and removes its rows", async () => {
  window.hyperclayBar = trialBar(false);
  await boot();
  click(gooOf());
  expect(itemIds()).toEqual(["clay.download", "clay.copy"]);

  window.hyperclayBar.dismissed = true;
  document.dispatchEvent(new CustomEvent("hyperclay:bar", { detail: window.hyperclayBar }));
  await flush();
  expect(itemIds()).toContain("clay.bar.host");
  expect(itemIds()).toContain("clay.bar.show");

  window.hyperclayBar.dismissed = false;
  document.dispatchEvent(new CustomEvent("hyperclay:bar", { detail: window.hyperclayBar }));
  await flush();
  expect(itemIds()).toEqual(["clay.download", "clay.copy"]);
});

test("another kind of bar adds nothing to the menu", async () => {
  window.hyperclayBar = { ...trialBar(true), kind: "temp" };
  await boot();

  click(gooOf());
  expect(itemIds()).toEqual(["clay.download", "clay.copy"]);
});

test("New [item] forgets the replaced draft's edits, so Undo cannot replay them into the new draft", async () => {
  await boot({
    params: "plugins=visitor-drafts,visitor-menu,undo&exclude=richclay,source",
    body:
      BODY +
      '<script type="application/json" clay-new-document="screenplay">{"title":"Untitled screenplay"}</script>',
  });
  window.clay.undo.commit("Edit", () => {
    document.getElementById("title").textContent = "The Night Train";
  });
  expect(window.clay.undo.canUndo).toBe(true);
  click(gooOf());
  click(listOf().querySelector('[data-menu-id="clay.new"]'));
  await flush();
  expect(document.getElementById("title").textContent).toBe("Untitled screenplay");
  expect(window.clay.undo.canUndo).toBe(false);
});
