/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/reading.html"}
 */
// A third app, neither Sheet nor Slides, on clay.appKit.mount() alone.
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { appKit } from "../../../src/plugins/app-kit.js";
import { menubar } from "../../../src/plugins/menubar.js";
import modal from "../../../src/ui/modal.js";
import { cleanSaveCopy } from "../../../src/lib/region-policy.js";
import { deepActiveElement } from "../../../src/dom/active-element.js";

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const deep = (root, selector) => [...root.querySelectorAll(selector), ...[...root.querySelectorAll("*")].flatMap((el) => (el.shadowRoot ? deep(el.shadowRoot, selector) : []))];
const one = (selector) => deep(document, selector)[0] ?? null;
const words = (selector) => deep(document, selector).map((el) => el.textContent.trim());
const dialogs = () => deep(document, '[role="dialog"]').map((el) => el.getAttribute("aria-label"));
const topMenus = () => words('[role="menubar"] [role="menuitem"]');
const rows = () => words('[role="menu"] [role^="menuitem"]');
const tool = (id) => one('[data-command="' + id + '"]');
const press = (init, target = document.body) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init }));
const click = (el) => {
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true, cancelable: true }));
  el.click();
};
const pick = (words) => deep(document, '[role="menu"] [role^="menuitem"]').find((el) => el.textContent.trim().startsWith(words)).click();

// jsdom sends a form without saying which button did it.
let pressed = null;
window.addEventListener("click", (event) => ((pressed = event.composedPath()[0]), setTimeout(() => (pressed = null))), true);
Object.defineProperty(Event.prototype, "submitter", { configurable: true, get() { return this.type === "submit" && pressed?.form === this.target ? pressed : undefined; } });

let app = null;
let warnings = [];
let ran = [];
let state = null;
beforeEach(() => {
  window.clay = { mode: "edit" };
  warnings = [];
  ran = [];
  state = { books: 1, sort: "Newest", unread: false, lists: [{ id: 1, label: "To read", detail: 3 }, { id: 2, label: "Read" }, { id: 3, label: "Given away" }], list: 1 };
  jest.spyOn(console, "warn").mockImplementation((text) => warnings.push(text));
  document.body.innerHTML = '<header><h1>Reading list</h1></header><main><ul id="books"><li>Dune</li></ul></main><input id="note">';
});
afterEach(() => {
  app?.unmount();
  app = null;
  menubar.clear();
  delete window.clay;
  jest.restoreAllMocks();
});

const OPTIONS = {
  id: "reading",
  workArea: "#books",
  commands: {
    "add-book": { label: "Add a book", icon: '<path d="M12 5v14M5 12h14"/>', keys: "Mod+K", editOnly: true, run: (at) => (state.books++, ran.push(["add-book", at.id])) },
    "remove-book": { label: "Remove", icon: '<path d="M5 12h14"/>', disabled: () => state.books < 1, run: () => state.books-- },
    search: { label: "Search", keys: "Mod+F", inFields: true, run: () => ran.push("search") },
    unread: { label: "Only unread", checked: () => state.unread, run: () => (state.unread = !state.unread) },
    sort: { label: "Sort", value: () => state.sort, items: () => ["Newest", "Title"].map((label) => ({ label, checked: state.sort === label, run: () => (state.sort = label) })) },
  },
  menus: [
    { label: "List", items: ["add-book", "remove-book", { type: "separator" }, { label: "Export", run: (at) => ran.push(["export", at.menu]) }] },
    { label: "View", items: ["unread", "sort"] },
  ],
  toolbar: { label: "Reading list tools", groups: [["add-book", "remove-book"], ["search", "unread", "sort"]] },
  strips: ["filters"],
  status: () => (state.books === 1 ? "1 book" : state.books + " books"),
};
const start = async (change = {}) => (app = await appKit.mount({ ...OPTIONS, ...change }));
const mode = (next) => {
  window.clay.mode = next;
  document.dispatchEvent(new CustomEvent("clay:modechange"));
};

test("one call gives the menus, tools, keys and status line, and after a command the kit looks again by itself", async () => {
  await start();
  expect(topMenus()).toEqual(["List", "View"]);
  expect(tool("sort").textContent).toContain("Newest");
  expect(one("[data-reading-status]").textContent).toBe("1 book");
  tool("remove-book").click();
  expect(one("[data-reading-status]").textContent).toBe("0 books");
  expect(tool("remove-book").getAttribute("aria-disabled") ?? String(tool("remove-book").disabled)).toBe("true");
  tool("add-book").click();
  press({ key: "k", ctrlKey: true });
  expect(ran).toEqual([["add-book", "add-book"], ["add-book", "add-book"]]);
  expect(one("[data-reading-status]").textContent).toBe("2 books");
  expect(tool("unread").getAttribute("aria-pressed")).toBe("false");
  tool("unread").click();
  expect(tool("unread").getAttribute("aria-pressed")).toBe("true");
  expect(app.layout()).toBe("wide");
  expect(warnings).toEqual([]);
});

test("keys belong to a field while somebody types in it, except where a command says so", async () => {
  await start();
  const note = document.getElementById("note");
  press({ key: "k", ctrlKey: true }, note);
  press({ key: "f", ctrlKey: true }, note);
  expect(ran).toEqual(["search"]);
  app.unmount();
  await start({ listenKeys: false });
  press({ key: "f", ctrlKey: true });
  expect(ran).toEqual(["search"]);
  const event = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true });
  document.body.addEventListener("keydown", (own) => app.handleKey(own), { once: true });
  document.body.dispatchEvent(event);
  expect([ran, event.defaultPrevented]).toEqual([["search", "search"], true]);
});

test("a command with items opens them as its menu, and as a submenu where it stands in a menu", async () => {
  await start();
  tool("sort").click();
  await settle();
  expect(rows()).toEqual(["Newest", "Title"]);
  pick("Title");
  expect(tool("sort").textContent).toContain("Title");
  await menubar.open("View");
  expect(rows()).toEqual(["Only unread", "Sort›"].map((text) => expect.stringContaining(text.replace("›", ""))));
  app.openMenu({ x: 20, y: 20, label: "Dune", items: ["remove-book", { label: "Lend", run: () => ran.push("lend") }] });
  expect(rows()).toEqual(["Remove", "Lend"]);
  pick("Lend");
  expect(ran).toEqual(["lend"]);
});

test("clay.menubar puts other menus beside those of the app, and has the page again when the app is gone", async () => {
  await start();
  menubar.addMenu({ label: "Help", items: ["search", { label: "About", keys: "Mod+E", run: () => ran.push("about") }] });
  expect(topMenus()).toEqual(["List", "View", "Help"]);
  expect(deep(document, '[role="menubar"]')).toHaveLength(1);
  expect(await menubar.open("List")).toBe(true);
  expect(rows().map((text) => text.replace(/Ctrl.*/, ""))).toEqual(["Add a book", "Remove", "Export"]);
  pick("Export");
  expect(ran).toEqual([["export", "List"]]);
  await menubar.open("Help");
  expect(rows()).toEqual(["SearchCtrl+F", "AboutCtrl+E"]);
  menubar.addMenu({ label: "Admin", locked: true, disabled() { return this.locked; }, items: ["search"] });
  expect(await menubar.open("Admin")).toBe(false);
  menubar.removeMenu("Admin");
  menubar.addMenu({ label: "Share", items: [{ label: "Copy link", run: () => {} }] }, { before: "View" });
  expect(topMenus()).toEqual(["List", "Share", "View", "Help"]);
  for (const name of ["Share", "View"]) menubar.removeMenu(name);
  expect(topMenus()).toEqual(["List", "View", "Help"]);
  app.unmount();
  // What another script added stays, without the rows that were commands of the app.
  expect(topMenus()).toEqual(["Help"]);
  await menubar.open("Help");
  expect(rows()).toEqual(["AboutCtrl+E"]);
  await start();
  expect(topMenus()).toEqual(["List", "View", "Help"]);
  app.unmount();
  menubar.set([{ label: "File", items: [{ label: "Print", run: () => {} }] }]);
  expect(topMenus()).toEqual(["File"]);
});

test("a reader has no tool, row or key that is only for editing, and a change to editing brings them", async () => {
  window.clay.mode = "view";
  await start({ list: { label: "Lists", entries: () => state.lists, current: () => state.list, onAdd: () => {} } });
  menubar.addMenu({ label: "Help", items: [{ label: "About", run: () => {} }] });
  app.strip("filters").textContent = "Unread";
  expect([tool("add-book"), tool("remove-book") !== null]).toEqual([null, true]);
  press({ key: "k", ctrlKey: true });
  expect([ran, app.can("add-book")]).toEqual([[], false]);
  await menubar.open("List");
  expect(rows()[0]).toBe("Remove");
  expect(one('[data-reading-list] [aria-label="Add"]')).toBe(null);
  mode("edit");
  expect(tool("add-book")).not.toBe(null);
  expect(topMenus()).toEqual(["List", "View", "Help"]);
  expect(one('[data-reading-list] [aria-label="Add"]')).not.toBe(null);
  expect(deep(document, "[data-app-content]").map((el) => el.textContent)).toContain("Unread");
  expect(deep(document, "[data-reading-status]")).toHaveLength(1);
});

test("a slip costs its own part, and the console says the closest right name", async () => {
  await start({
    statuss: "x",
    commands: { ...OPTIONS.commands, print: { label: "Print", icon: "serch", rum: () => {} } },
    toolbar: { groups: [["add-bok", "sort", "print"]], foldorder: [] },
  });
  expect(warnings).toEqual([
    'clay.appKit.mount: it has no "statuss"; did you mean "status"?',
    'clay.appKit.mount: toolbar has no "foldorder"; did you mean "foldOrder"?',
    'clay.appKit.mount: the command "print" has no "rum"; did you mean "run"?',
    'clay.appKit.mount: the command "print" has no run',
    'clay.appKit.mount: toolbar names the command "add-bok", which commands does not have; did you mean "add-book"?',
    'clay.appKit.mount: the command "print" has the icon "serch", which is no drawing; did you mean "search"?',
  ]);
  expect(tool("sort")).not.toBe(null);
  expect(tool("print").textContent).toBe("Print");
  await expect(appKit.mount({ id: "Reading List", workArea: "#books" })).rejects.toThrow("pass an id of lowercase letters");
  await expect(appKit.mount({ id: "reading", workArea: "#nothing" })).rejects.toThrow("pass workArea");
});

test("a script that runs twice leaves one app, and a second app leaves the first one's menus alone", async () => {
  await start();
  await start();
  expect([deep(document, '[role="toolbar"]').length, deep(document, '[role="menubar"]').length]).toEqual([1, 1]);
  press({ key: "k", ctrlKey: true });
  expect(ran).toHaveLength(1);
  document.querySelector("main").insertAdjacentHTML("beforeend", '<section><div id="other"></div></section>');
  const second = await appKit.mount({ id: "other", workArea: "#other", commands: { go: { label: "Go", run: () => {} } }, menus: [{ label: "Go", items: ["go"] }], toolbar: { groups: [["go"]] } });
  expect(topMenus()).toEqual(["List", "View"]);
  expect(warnings).toEqual(['clay.appKit.mount: a page has one menu bar, and "reading" has it, so "other" has no menus until that app is gone']);
  expect(tool("go")).not.toBe(null);
  app.unmount();
  expect(topMenus()).toEqual(["Go"]);
  second.unmount();
  expect(topMenus()).toEqual([]);
});

// Bugs: set() took the menus of the app away, a menu with the name of one of the app's was there twice when the app had
// gone, and a bar that was once only for editing hid the app's menus from readers.
test("what the page says to clay.menubar is for its own menus, and those of the app stay", async () => {
  const menu = (label, row = "About") => ({ label, items: [{ label: row, run: () => {} }] });
  menubar.set([menu("View", "Zoom"), menu("Help")], { editOnly: true });
  await start({ menus: [OPTIONS.menus[0], { id: "look", ...OPTIONS.menus[1] }] });
  expect(topMenus()).toEqual(["List", "View", "Help"]);
  menubar.set([menu("View", "Fit"), menu("Go")]);
  expect(topMenus()).toEqual(["List", "View", "Go"]);
  // Once for the one that was there first, and once for the one that came after.
  expect(warnings).toEqual(Array(2).fill(expect.stringContaining('"View" conflicts with an app menu')));
  mode("view");
  expect(topMenus()).toEqual(["List", "View"]);
  mode("edit");
  app.unmount();
  expect(topMenus()).toEqual(["View", "Go"]);
  await menubar.open("View");
  expect(rows()).toEqual(["Fit"]);
});

// Bugs: a small app without menus kept the bar from the app with menus, and a script that ran twice gave its bar away.
test("the menu bar is for the first app that has menus, also when its script runs again", async () => {
  document.querySelector("main").insertAdjacentHTML("beforeend", '<section><div id="other"></div></section><section><div id="third"></div></section>');
  menubar.set([{ label: "Help", items: [{ label: "About", run: () => {} }] }]);
  const counter = await appKit.mount({ id: "counter", workArea: "#third", status: "Ready" });
  expect(topMenus()).toEqual(["Help"]);
  await start();
  expect(topMenus()).toEqual(["List", "View", "Help"]);
  const second = await appKit.mount({ id: "other", workArea: "#other", commands: { go: { label: "Go", run: () => {} } }, menus: [{ label: "Go", items: ["go"] }] });
  await start();
  expect([topMenus(), deep(document, '[role="menubar"]').length]).toEqual([["List", "View", "Help"], 1]);
  for (const gone of [app, second, counter]) gone.unmount();
  expect(topMenus()).toEqual(["Help"]);
});

// Bug: with few enough tools for a phone there was no More button, and so no way to the menus.
test("on a phone the menus are in More, also when every tool has room", async () => {
  const wide = window.innerWidth;
  window.innerWidth = 390;
  await start({ toolbar: { groups: [["add-book", "sort"]] } });
  expect([app.layout(), tool("more").hidden]).toEqual(["narrow", false]);
  tool("more").click();
  expect(rows()).toEqual(["List", "View"]);
  window.innerWidth = wide;
});

test("a menu of the bar goes off and on with the app, and the page cannot open one that is off or empty", async () => {
  await start({ menus: [...OPTIONS.menus, { label: "Book", disabled: () => state.books < 1, items: ["remove-book"] }, { label: "Edit", items: [{ label: "Rename", editOnly: true, run: () => {} }] }] });
  const isOff = () => deep(document, '[role="menubar"] [role="menuitem"]').find((el) => el.textContent.trim() === "Book").getAttribute("aria-disabled") === "true";
  expect(isOff()).toBe(false);
  tool("remove-book").click();
  expect([isOff(), await menubar.open("Book")]).toEqual([true, false]);
  tool("add-book").click();
  expect([isOff(), await menubar.open("Book")]).toEqual([false, true]);
  mode("view");
  expect([topMenus(), await menubar.open("Edit")]).toEqual([["List", "View", "Book"], false]);
});

test("with two apps on a page, a key is for the one it was pressed in, or the one somebody pressed in last", async () => {
  const of = (name) => ({ [name]: { label: name, keys: "Delete", run: () => ran.push(name) } });
  await start({ commands: of("book") });
  document.querySelector("main").insertAdjacentHTML("afterend", '<section><div id="other"><i>Ann</i><button>Call</button></div></section>');
  const second = await appKit.mount({ id: "other", workArea: "#other", commands: of("person") });
  press({ key: "Delete" }, document.querySelector("#other button"));
  press({ key: "Delete" }, document.querySelector("#books li"));
  document.querySelector("#other i").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  press({ key: "Delete" });
  expect(ran).toEqual(["person", "book", "person"]);
  // Bug: a press outside of both, such as on the heading, sent the next Delete to the first app.
  const heading = document.querySelector("h1");
  heading.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  press({ key: "Delete" });
  expect(ran).toEqual(["person", "book", "person", "person"]);
  press({ key: "Delete" }, heading);
  expect(ran).toHaveLength(4);
  second.unmount();
  press({ key: "Delete" });
  expect(ran.at(-1)).toBe("book");
});

test("one wrong value costs its own part and not the app", async () => {
  const stop = new AbortController();
  await expect(appKit.mount({ ...OPTIONS, signal: stop })).rejects.toThrow("pass the signal of an AbortController");
  await start({
    strips: "filters",
    commands: { ...OPTIONS.commands, gone: null, late: { label: "Late", value: async () => "x", run: () => {} }, odd: { label: () => "Odd", icon: document.createElement("i"), keys: "Mod+S", run: () => {} } },
    toolbar: { groups: [["late", "odd", "sort"]], narrowTools: "sort" },
    list: { entries: () => [null, { id: 1, label: "To read" }], current: 1, entryMenu: "remove-book" },
  });
  expect([topMenus(), tool("sort") !== null, tool("odd").textContent, deep(document, "[data-entry]").length]).toEqual([["List", "View"], true, "odd", 1]);
  expect(warnings.map((text) => text.replace("clay.appKit.mount: ", ""))).toEqual([
    'the command "gone" is empty',
    "strips has to be an array",
    'the command "odd" has the keys "Mod+S", which ClayJS has itself (to save, or to change to reading), so they do not run it',
    expect.stringContaining('value of the command "late" is a promise'),
    'the label of the command "odd" has to be text; what changes goes in value',
    expect.stringContaining('the command "odd" has the icon "[object HTMLElement]", which is no drawing'),
    "narrowTools has to be an array",
    "entries of the list has an empty entry",
  ]);
  warnings = [];
  one("[data-entry]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, cancelable: true }));
  expect(warnings).toEqual(["clay.appKit.mount: entryMenu of the list has to be an array"]);
  await start({ menus: "List", status: () => ({ text: null }) });
  expect([topMenus(), warnings.at(-1), one("[data-reading-status]").textContent]).toEqual([[], "clay.appKit.mount: menus has to be an array", ""]);
});

test("a null is as good as nothing, a width can be written in px, and a wrong value of a call leaves the tools", async () => {
  await start();
  const asked = app.openDialog({ title: "Add a book", content: Object.assign(document.createElement("input"), { name: "title" }), values: null, width: null, confirmLabel: "Add" });
  await settle();
  one('button[type="submit"]').click();
  expect(await asked).toEqual({ title: "" });
  const again = app.openDialog({ title: "Add a book", content: [Object.assign(document.createElement("input"), { name: "title" }), null, false], confirmLabel: "Add" });
  await settle();
  expect(one("[data-app-content]:not([data-app-content='row'])").textContent).toBe("");
  one('button[type="submit"]').click();
  expect(await again).toEqual({ title: "" });
  await app.openPanel({ title: "About", content: null, width: "320px" });
  expect(one('[role="dialog"]').style.width).toBe("320px");
  app.openPanel({ title: "About", width: "20rem" });
  app.notice.show("Not sent", { actions: { label: "Again", run: () => {} } });
  app.openMenu({ x: 5, y: 5, items: [{ label: "Lend", disabled: async () => false, run: () => {} }] });
  expect(warnings).toEqual([expect.stringContaining('openPanel: width is "20rem"'), "clay.appKit.notice.show: actions has to be an array", expect.stringContaining('disabled of the item "Lend" is a promise')]);
  expect(one('[role="menuitem"][data-menu-item], [role="menu"] [role="menuitem"]').getAttribute("aria-disabled")).not.toBe("true");
  mode("view");
  expect(tool("sort")).not.toBe(null);
  await start({ commands: { ...OPTIONS.commands, mark: { label: "Mark", value: null, checked: null, run: () => {} } }, toolbar: { groups: [["mark"]], foldOrder: false } });
  await app.openPanel({ command: "mark", content: "Books" });
  expect([tool("mark").textContent, tool("mark").getAttribute("aria-pressed")]).toEqual(["Mark", "true"]);
  app.openMenu({ x: 5, y: 5, items: [{ command: "mark", label: null }] });
  expect(rows()).toEqual(["Mark"]);
  warnings = [];
  app.openDialog({ title: "Add a book", confirmLabel: "Add", signal: new AbortController() });
  await settle();
  expect([dialogs().at(-1), warnings]).toEqual(["Add a book", ["clay.appKit.openDialog: pass the signal of an AbortController, controller.signal"]]);
});

test("the list opens, adds and moves pages, and its menu has the moves that a drag makes", async () => {
  const list = {
    label: "Lists", addLabel: "Add a list", entries: () => state.lists, current: () => state.list,
    onSelect: (id) => (state.list = id),
    onAdd: () => state.lists.push({ id: 4, label: "New list" }),
    onMove: (id, index) => {
      const from = state.lists.findIndex((entry) => entry.id === id);
      state.lists.splice(index, 0, ...state.lists.splice(from, 1));
    },
    entryMenu: (id) => [{ label: "Rename", run: () => ran.push(["rename", id]) }],
  };
  await start({ list });
  const pages = () => deep(document, "[data-entry]");
  const names = () => pages().map((el) => el.firstChild.firstChild.textContent);
  const open = () => pages().filter((el) => el.getAttribute("aria-selected") === "true").map((el) => el.firstChild.firstChild.textContent);
  expect([names(), open()]).toEqual([["To read", "Read", "Given away"], ["To read"]]);
  pages()[1].click();
  expect([state.list, open()]).toEqual([2, ["Read"]]);
  pages()[1].focus();
  press({ key: "ArrowDown" }, pages()[1]);
  expect([state.list, open()]).toEqual([3, ["Given away"]]);
  expect(pages()[2].getRootNode().activeElement).toBe(pages()[2]);
  one('[aria-label="Add a list"]').click();
  expect(names()).toEqual(["To read", "Read", "Given away", "New list"]);
  const menuOf = async (at) => {
    pages()[at].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, cancelable: true, clientX: 5, clientY: 5 }));
    await settle();
  };
  await menuOf(0);
  expect(rows()).toEqual(["Rename", "Move up", "Move down"]);
  pick("Move down");
  expect(names()).toEqual(["Read", "To read", "Given away", "New list"]);
  await menuOf(1);
  pick("Rename");
  expect(ran).toEqual([["rename", 1]]);
  // Somebody else adds a list, or takes this one away, while its menu is open.
  await menuOf(1);
  state.lists.unshift({ id: 9, label: "Lent" });
  app.refresh();
  pick("Move down");
  expect(names()).toEqual(["Lent", "Read", "Given away", "To read", "New list"]);
  await menuOf(1);
  state.lists.splice(1, 1);
  app.refresh();
  pick("Move down");
  expect(names()).toEqual(["Lent", "Given away", "To read", "New list"]);
});

test("a panel closes with its tool, with Escape and with a press outside, and one that stays is beside the work", async () => {
  await start();
  const button = document.createElement("button");
  const panelOf = (title) => one('[role="dialog"][aria-label="' + title + '"]');
  const openSort = () => app.openPanel({ command: "sort", title: "Sort by", content: button, onClose: () => ran.push("closed") });
  const isOpen = () => [app.panelCommand(), tool("sort").getAttribute("aria-pressed")];
  await openSort();
  expect(panelOf("Sort by").contains(button)).toBe(true);
  expect(isOpen()).toEqual(["sort", "true"]);
  expect(await openSort()).toBe(null);
  expect([panelOf("Sort by"), ran]).toEqual([null, ["closed"]]);
  expect(isOpen()).toEqual([null, "false"]);
  await openSort();
  press({ key: "Escape" });
  expect(panelOf("Sort by")).toBe(null);
  await openSort();
  document.getElementById("note").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }));
  expect([panelOf("Sort by"), ran]).toEqual([null, ["closed", "closed", "closed"]]);
  // Its tool closes it also where it hangs from something else and was opened with keys.
  app.unmount();
  await start({ commands: { about: { label: "About", keys: "Mod+I", run: () => app.openPanel({ command: "about", anchor: document.getElementById("books"), content: "x" }) } }, menus: [], toolbar: { groups: [["about"]] } });
  press({ key: "i", ctrlKey: true });
  await settle();
  expect(app.panelCommand()).toBe("about");
  click(tool("about"));
  await settle();
  expect(app.panelCommand()).toBe(null);
  app.unmount();
  await start();
  const { close } = await app.openPanel({ command: "sort", title: "About this book", content: "Dune <b>1965</b>", place: "dock", width: 320, onClose: () => ran.push("away") });
  const dock = one("[data-reading-dock]");
  expect([dock.hidden, dock.textContent]).toEqual([false, "About this bookDune <b>1965</b>"]);
  expect([...dock.getRootNode().querySelectorAll("style")].map((el) => el.textContent).join("")).toContain("[data-app-content] textarea");
  expect([...document.querySelector("main").children].map((el) => el.getAttribute("data-clay-ui") ?? el.id)).toEqual(["reading-top", "books", "reading-dock", "reading-bottom"]);
  close();
  expect([dock.hidden, ran.at(-1)]).toEqual([true, "away"]);
});

test("a dialog gives what its fields hold, and nothing when somebody cancels", async () => {
  await start();
  const form = document.createElement("div");
  form.innerHTML = '<label>Title <input name="title" required></label><label><input type="checkbox" name="read" checked> Read</label>';
  const ask = async () => {
    const asked = app.openDialog({ title: "Add a book", content: form, confirmLabel: "Add", validate: ({ title }) => title !== "Emma" });
    asked.then((values) => ran.push(values));
    await settle();
  };
  const add = async () => (deep(document, 'button[type="submit"]')[0].click(), settle());
  tool("sort").focus();
  await ask();
  const field = form.querySelector("[name=title]");
  expect(field.getRootNode().activeElement).toBe(field);
  // An empty field that has to be filled keeps the dialog, and so does an app that says no.
  await add();
  field.value = "Emma";
  await add();
  expect([ran, one('[role="dialog"]') !== null]).toEqual([[], true]);
  field.value = "Dune";
  press({ key: "k", ctrlKey: true }, field);
  press({ key: "k", ctrlKey: true }, one('[role="dialog"]').parentNode);
  await add();
  expect(ran).toEqual([{ title: "Dune", read: true }]);
  expect(tool("sort").getRootNode().activeElement).toBe(tool("sort"));
  await ask();
  press({ key: "Escape" });
  await settle();
  expect(ran.at(-1)).toBe(null);
  await app.openShortcuts();
  expect(words("[data-shortcut-group] h3")).toEqual(["List", "Other"]);
  expect(words("[data-shortcut-keys]")).toEqual(["Ctrl+K", "Ctrl+F"]);
});

test("a dialog can start with values, says why the app keeps it open, and the kit looks again after the app used the answer", async () => {
  await start({ status: () => state.books + " books" });
  const form = document.createElement("template");
  form.innerHTML = '<input name="title"><input type="checkbox" name="read"><input type="radio" name="kind" value="novel"><input type="radio" name="kind" value="poems"><select name="list"><option value="1">To read<option value="2">Read</select><input type="checkbox" name="tags" value="new"><input type="checkbox" name="tags" value="lent">';
  const values = { title: "Emma", read: true, kind: "poems", list: 2, tags: ["lent"] };
  const button = () => deep(document, 'button[type="submit"]')[0];
  (async () => {
    const given = await app.openDialog({ title: "Edit", content: form, values, confirmLabel: "Save", validate: ({ title }) => (title === "Dune" ? "" : "Two books cannot have the same title.") });
    state.books = 7;
    ran.push(given);
  })();
  await settle();
  button().click();
  await settle();
  const said = () => one('[role="dialog"] [role="alert"]').textContent;
  expect([ran, said()]).toEqual([[], "Two books cannot have the same title."]);
  const field = one('[role="dialog"] [name=title]');
  expect(field.value).toBe("Emma");
  field.value = "Dune";
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  expect(said()).toBe("");
  button().click();
  await settle();
  expect(ran).toEqual([{ title: "Dune", read: true, kind: "poems", list: "2", tags: ["lent"] }]);
  expect(one("[data-reading-status]").textContent).toBe("7 books");
  app.openDialog({ title: "Edit", content: form, values: { titel: "x" } });
  await settle();
  expect(warnings).toEqual([expect.stringContaining("needs a confirmLabel"), expect.stringContaining('did you mean "title"')]);
});

test("while the app works on an answer nobody can write in the dialog, and when that fails it says so and keeps the words", async () => {
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  await start();
  let fail = null;
  const asked = app.openDialog({ title: "Add", content: Object.assign(document.createElement("input"), { name: "title", value: "Dune" }), confirmLabel: "Add", validate: () => (fail ? true : new Promise((_, no) => (fail = no))) });
  await settle();
  const field = one('[role="dialog"] input');
  const button = one('button[type="submit"]');
  const state = () => [field.closest("[inert]") !== null, button.disabled || button.getAttribute("aria-disabled") === "true"];
  button.click();
  expect(state()).toEqual([true, true]);
  field.blur(); // as a browser does for what is inert
  fail(new Error("no network"));
  await settle();
  expect([...state(), field.value, one('[role="dialog"] [role="alert"]').textContent !== "", errors.mock.calls.length]).toEqual([false, false, "Dune", true, 1]);
  expect(field.getRootNode().activeElement).toBe(field);
  button.click();
  expect(await asked).toEqual({ title: "Dune" });
});

test("the app draws its own part after everything that can change it, and may ask for a refresh there", async () => {
  let drawn = 0;
  await start({
    onRefresh() {
      drawn += 1;
      app?.refresh();
    },
  });
  expect(drawn).toBe(1);
  tool("unread").click();
  expect(drawn).toBe(2);
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  app.refresh();
  expect(drawn).toBe(4);
});

test("a save has nothing of the kit, and the page has nothing of it when the app is gone", async () => {
  const before = document.body.innerHTML;
  await start({ list: { label: "Lists", entries: () => state.lists, current: 1 } });
  await app.openPanel({ command: "sort", content: "x", place: "dock" });
  app.openMenu({ x: 1, y: 1, items: ["search"] });
  const copy = document.documentElement.cloneNode(true);
  cleanSaveCopy(copy);
  expect(copy.querySelector("body").innerHTML).toBe(before);
  app.unmount();
  expect(document.body.innerHTML).toBe(before);
  press({ key: "k", ctrlKey: true });
  expect(ran).toEqual([]);
});

test("the work area, or the place of the menus, can be another element after a sync", async () => {
  document.querySelector("header").insertAdjacentHTML("beforeend", "<div clay-menubar-slot></div>");
  await start();
  const slot = () => document.querySelector("[clay-menubar-slot]");
  expect(slot().children).toHaveLength(1);
  slot().replaceWith(slot().cloneNode(false));
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  expect([slot().children.length, topMenus()]).toEqual([1, ["List", "View"]]);
  document.querySelector("main").innerHTML = '<ul id="books"></ul>';
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  expect([...document.querySelector("main").children].map((el) => el.getAttribute("data-clay-ui") ?? el.id)).toEqual(["reading-top", "books", "reading-bottom"]);
  expect(topMenus()).toEqual(["List", "View"]);
});

test("a docked panel whose work area was away for a moment opens again at the first press", async () => {
  await start({ commands: { ...OPTIONS.commands, about: { label: "About", run: () => app.openPanel({ command: "about", place: "dock", content: "x" }) } } });
  const main = document.querySelector("main");
  app.run("about");
  await settle();
  expect(app.panelCommand()).toBe("about");
  const was = main.innerHTML;
  main.innerHTML = "";
  app.refresh();
  expect(app.panelCommand()).toBe(null);
  main.innerHTML = '<ul id="books"></ul>';
  app.refresh();
  app.run("about");
  await settle();
  expect(app.panelCommand()).toBe("about");
});

test("what an app shows out of its own page stays in the file", async () => {
  document.body.insertAdjacentHTML("beforeend", '<template id="form"><label>Title <input name="title"></label></template><div id="about" hidden>Books for the winter</div>');
  const before = document.body.innerHTML;
  await start();
  for (const content of [document.getElementById("form").content, document.getElementById("form")]) {
    const asked = app.openDialog({ title: "Add a book", content, confirmLabel: "Add" });
    await settle();
    one('[role="dialog"] [name="title"]').value = "Dune";
    one('button[type="submit"]').click();
    expect(await asked).toEqual({ title: "Dune" });
  }
  await app.openPanel({ title: "About", content: document.getElementById("about") });
  expect(one('[role="dialog"] #about').hidden).toBe(false);
  app.unmount();
  expect(document.body.innerHTML).toBe(before);
  // So does what stands in a strip. One that is moved into it is said, because the file loses it.
  await start({ strips: [{ id: "filters", content: document.getElementById("about") }, "more"] });
  expect(words('[data-app-content="row"]')).toEqual(["Books for the winter", ""]);
  app.strip("more").append(document.createElement("input"), document.getElementById("form").content);
  expect([words('[data-app-content="row"]')[1], document.getElementById("form").innerHTML.length > 0]).toEqual(["Title", true]);
  // A clone of it is the app's own, with what the app listens to on it.
  const clone = document.getElementById("form").content.cloneNode(true);
  const field = clone.querySelector("input");
  app.strip("more").replaceChildren(clone);
  expect(one('[data-app-content="row"] [name="title"]')).toBe(field);
  const another = document.getElementById("form").content.cloneNode(true);
  const inDialog = another.querySelector("input");
  app.openDialog({ title: "Add a book", content: another, confirmLabel: "Add" });
  await settle();
  expect(one('[role="dialog"] [name="title"]')).toBe(inDialog);
  expect(warnings).toEqual([]);
  app.strip("more").append(document.getElementById("about"));
  expect(warnings).toEqual([expect.stringContaining('the strip "more" was given an element of the page')]);
});

test("a dialog keeps what somebody wrote while the tools are drawn again, and no key reaches what is behind it", async () => {
  await start({ commands: { ...OPTIONS.commands, clear: { label: "Clear", keys: "Delete", run: () => ran.push("clear") } } });
  const answers = [];
  const ask = async (title) => (app.openDialog({ title, content: Object.assign(document.createElement("input"), { name: "title" }), confirmLabel: "Add" }).then((given) => answers.push([title, given])), settle());
  await ask("Add a book");
  one('[role="dialog"] input').value = "Dune";
  mode("view");
  mode("edit");
  document.querySelector("main").innerHTML = '<ul id="books"></ul>';
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  expect([one('[role="dialog"] input').value, tool("sort") !== null]).toEqual(["Dune", true]);
  press({ key: "Delete" });
  press({ key: "Delete" }, one('[role="dialog"]').parentNode);
  expect(ran).toEqual([]);
  // Of two that are open, Escape closes the one on top.
  await ask("Are you sure?");
  press({ key: "Escape" });
  await settle();
  expect([answers, dialogs()]).toEqual([[["Are you sure?", null]], ["Add a book"]]);
  app.unmount();
  await settle();
  expect(answers.at(-1)).toEqual(["Add a book", null]);
  expect(press({ key: "Tab" })).toBe(true);
  // A question that the page asks, and a menu, have them too when the app listens itself.
  await start({ listenKeys: false, commands: { ...OPTIONS.commands, clear: { label: "Clear", keys: "Delete", run: () => ran.push("clear") } } });
  const own = (event) => app.handleKey(event);
  document.addEventListener("keydown", own);
  modal.html = "Give Dune away?";
  modal.yes = "Give away";
  modal.open();
  press({ key: "Delete" }, document.querySelector("[data-clay-modal]").firstElementChild);
  modal.close();
  app.openMenu({ x: 5, y: 5, items: [{ label: "Lend", run: () => {} }] });
  press({ key: "Delete" });
  expect(ran).toEqual([]);
  menubar.close();
  press({ key: "Delete" });
  expect(ran).toEqual(["clear"]);
  document.removeEventListener("keydown", own);
  ran = [];
  // The page's own dialog has the keys too, whoever listens.
  document.body.insertAdjacentHTML("beforeend", "<dialog open><button>Close</button></dialog>");
  const passes = (event) => app.handleKey(event);
  await start({ listenKeys: false });
  document.addEventListener("keydown", passes);
  press({ key: "f", ctrlKey: true }, document.querySelector("dialog button"));
  document.removeEventListener("keydown", passes);
  await start();
  press({ key: "f", ctrlKey: true }, document.querySelector("dialog button"));
  expect(ran).toEqual([]);
});

test("a dialog reads each kind of field, one in a form of its own too, and a button in it only does its own work", async () => {
  await start();
  const form = document.createElement("form");
  // Bug: the plain button in it sent the whole dialog.
  form.innerHTML = '<button>Look it up</button><input type="hidden" name="id" value="7"><input name="title" value=" Dune "><input type="checkbox" name="read"><input type="checkbox" name="tag" value="long" checked><input type="checkbox" name="tag" value="sad"><input type="checkbox" name="tag" value="old" checked><select name="who" multiple><option selected>Ann</option><option>Bo</option><option selected>Cy</option></select><input type="radio" name="size" value="s"><input type="radio" name="size" value="m" checked><input name="off" disabled value="x"><input type="checkbox" name="lent" value="yes" checked>';
  const pickCover = Object.assign(document.createElement("button"), { textContent: "Pick a cover", onclick: () => pickCover.after(Object.assign(document.createElement("button"), { id: "later" }), (ran.push("cover"), "")) });
  const asked = app.openDialog({ title: "Add", content: [form, pickCover], confirmLabel: "Add" });
  await settle();
  expect(form.querySelector('[name="title"]').getRootNode().activeElement).toBe(form.querySelector('[name="title"]'));
  pickCover.click();
  form.querySelector("button").click();
  await settle();
  one('[role="dialog"] #later').click();
  await settle();
  expect([ran, one('[role="dialog"]') !== null]).toEqual([["cover"], true]);
  // Enter presses that button, as on any page.
  expect(press({ key: "Enter" }, form.querySelector('[name="title"]'))).toBe(true);
  await settle();
  expect(one('[role="dialog"]')).not.toBe(null);
  one('button[type="submit"]').click();
  expect(await asked).toEqual({ id: "7", title: " Dune ", read: false, tag: ["long", "old"], who: ["Ann", "Cy"], size: "m", lent: true });
});

test("Enter and a form in a dialog do what the app says, and only else confirm the dialog", async () => {
  await start();
  const make = (kind, html) => Object.assign(document.createElement(kind), { innerHTML: html });
  const book = make("form", '<input name="title"><input id="tag">');
  const tags = [];
  const tag = book.querySelector("#tag");
  tag.addEventListener("keydown", (event) => event.key === "Enter" && (event.preventDefault(), tags.push(tag.value)));
  const find = make("form", '<input type="search"><button type="submit">Find</button>');
  const look = make("form", '<input id="isbn">');
  // Bug: the button did nothing, and the empty field kept the dialog from closing.
  const shelf = make("form", '<input id="shelf" required><button>Add a shelf</button>');
  const shelves = [];
  shelf.addEventListener("submit", (event) => (event.preventDefault(), shelves.push(shelf.firstChild.value), (shelf.firstChild.value = "")));
  for (const form of [find, look]) form.addEventListener("submit", (event) => (event.preventDefault(), ran.push("find")));
  const asked = app.openDialog({ title: "Add a book", content: [book, find, look, shelf], confirmLabel: "Add" });
  await settle();
  tag.value = "winter";
  press({ key: "Enter" }, tag);
  find.querySelector("button").click();
  press({ key: "Enter" }, look.querySelector("input"));
  await settle();
  expect([tags, ran, dialogs()]).toEqual([["winter"], ["find", "find"], ["Add a book"]]);
  shelf.firstChild.value = "Kitchen";
  shelf.lastChild.click();
  book.firstChild.required = true;
  press({ key: "Enter" }, book.querySelector("input"));
  await settle();
  expect([shelves, dialogs()]).toEqual([["Kitchen"], ["Add a book"]]);
  book.firstChild.required = false;
  press({ key: "Enter" }, book.querySelector("input"));
  expect(await asked).toEqual({ title: "" });
});

test("several fields with one name are a list in their order, both ways", async () => {
  await start();
  const lines = Object.assign(document.createElement("div"), { innerHTML: '<input type="hidden" name="tag" value=""><input type="checkbox" name="tag" value="old"><input type="checkbox" name="tag" value="sad">' + '<p><input name="title"><select name="tax"><option>21</option><option>9</option></select></p>'.repeat(3) });
  const asked = app.openDialog({ title: "Add books", content: lines, values: { title: ["Dune", "Emma"], tax: ["9"], tag: ["sad"] }, confirmLabel: "Add" });
  await settle();
  expect([...lines.querySelectorAll('[name="title"]')].map(({ value }) => value)).toEqual(["Dune", "Emma", ""]);
  lines.querySelectorAll('[name="title"]')[2].value = "Persuasion";
  lines.querySelectorAll('[name="tax"]')[1].value = "21";
  lines.querySelectorAll('[name="tax"]')[2].value = "9";
  one('button[type="submit"]').click();
  expect(await asked).toEqual({ title: ["Dune", "Emma", "Persuasion"], tax: ["9", "21", "9"], tag: ["sad"] });
});

// Bug it catches: a locked row above the lines takes the first value, and the last line is gone with the next save. Or a
// list with no value for a row empties its choice.
test("what a dialog gave goes back into the same rows, past one that is locked", async () => {
  await start();
  const row = (title = "") => '<p><input name="title" value="' + title + '"><select name="tax"><option>21</option><option>9</option></select></p>';
  const ask = async (titles, values) => {
    const content = Object.assign(document.createElement("div"), { innerHTML: '<fieldset disabled><input name="only" value="x">' + row("Example") + "</fieldset>" + titles.map(row).join("") });
    const asked = app.openDialog({ title: "Books", content, values, confirmLabel: "Save" });
    await settle();
    const locked = content.querySelectorAll("fieldset input");
    one('button[type="submit"]').click();
    return [await asked, [...locked].map(({ value }) => value)];
  };
  const [given] = await ask(["Dune", "Emma"], { tax: ["9"] });
  expect(given).toEqual({ title: ["Dune", "Emma"], tax: ["9", "21"] });
  expect(await ask(["", ""], { ...given, only: "y" })).toEqual([given, ["y", "Example"]]);
  expect((await ask(["Dune"]))[0]).toEqual({ title: "Dune", tax: "21" });
  expect((await ask(["", ""], { tax: [] }))[0].tax).toEqual(["21", "21"]);
  // A list that was stored goes back into a form with one line as well.
  expect((await ask([""], given))[0]).toEqual({ title: "Dune", tax: "9" });
  expect((await ask(["New book"], { title: [], tax: [] }))[0]).toEqual({ title: "New book", tax: "21" });
});

// Bug it catches: a form that the app keeps and opens again has the lines of the last invoice under those of this one, or in
// a line that is locked now. Or what was stored, as text or as an empty list, ticks a box that was not ticked.
test("a form that is opened again has only what it is given, and a box that was not ticked stays so", async () => {
  await start();
  const ask = async (html, ...all) => {
    const content = Object.assign(document.createElement("div"), { innerHTML: html });
    const given = [];
    for (const values of all) {
      const asked = app.openDialog({ title: "Invoice", content, values: typeof values === "function" ? values(content) : values, confirmLabel: "Save" });
      await settle();
      one('button[type="submit"]').click();
      given.push(await asked);
    }
    return given;
  };
  const line = '<input name="line"><select name="tax"><option>21</option><option selected>9</option></select>';
  expect(await ask(line.repeat(3), { line: ["Bread", "Rolls", "Cake"], tax: ["21", "21", "21"] }, { line: ["Tea"], tax: ["21"] }, { line: "Milk" })).toEqual([
    { line: ["Bread", "Rolls", "Cake"], tax: ["21", "21", "21"] }, { line: ["Tea", "", ""], tax: ["21", "9", "9"] }, { line: ["Milk", "", ""], tax: ["21", "9", "9"] },
  ]);
  const pick = '<input name="line"><select name="tax"><option value="" disabled>Pick one</option><option>21</option><option>9</option></select>';
  let form = null;
  const locked = (content) => (([, content.querySelectorAll("input")[1].disabled] = [(form = content), true]), { line: ["Tea"], tax: ["9"] });
  expect(await ask(pick.repeat(2), { line: ["Bread", "40% off"], tax: ["9", "9"] }, locked)).toEqual([{ line: ["Bread", "40% off"], tax: ["9", "9"] }, { line: "Tea", tax: ["9", "21"] }]);
  expect(form.querySelectorAll("input")[1].value).toBe("");
  const paid = '<input type="checkbox" name="paid">';
  expect(await ask(paid, { paid: "false" }, { paid: "true" }, { paid: false })).toEqual([{ paid: false }, { paid: true }, { paid: false }]);
  const day = (value, more = "") => '<input type="checkbox" name="day" value="' + value + '"' + more + ">";
  expect(await ask(day("mon"), { day: [] }, { day: ["mon"] })).toEqual([{ day: false }, { day: true }]);
  // Two of its days are full, and the third is still one of several.
  expect(await ask(day("mon", " disabled") + day("tue", " disabled") + day("wed"), { day: ["mon"] }, { day: ["wed"] })).toEqual([{ day: [] }, { day: ["wed"] }]);
});

// Bug it catches: what somebody chose in an element that the app or a library made is not in the answer, so it is not saved.
test("an element of the app's own with a name and a value is a field of the dialog too", async () => {
  await start();
  const made = (name, start) => customElements.define(name, class extends HTMLElement { constructor() { super(); Object.assign(this, start); } });
  made("star-rating", { value: "1" });
  made("on-switch", { value: "on", checked: false });
  const content = Object.assign(document.createElement("div"), { innerHTML: '<input name="title"><star-rating name="stars"></star-rating><on-switch name="lent"></on-switch><not-known name="other"></not-known>' });
  const asked = app.openDialog({ title: "Rate", content, values: { title: "Dune", stars: "4", lent: true }, confirmLabel: "Save" });
  await settle();
  const [title, stars, lent] = content.children;
  expect([stars.value, lent.checked, warnings]).toEqual(["4", true, []]);
  // Tab goes on from it, and comes to it: a library draws what it has to write in or to press in a shadow root of its own.
  const inner = stars.attachShadow({ mode: "open" }).appendChild(document.createElement("input"));
  const [cancel, save] = one('button[type="submit"]').parentElement.children;
  for (const [from, shiftKey, to] of [[inner, false, null], [save, false, title], [title, true, save]]) {
    from.focus();
    const isOurs = !press({ key: "Tab", shiftKey }, from);
    expect([isOurs, (to ?? from).getRootNode().activeElement === (to ?? from)]).toEqual([to !== null, true]);
  }
  expect(cancel.textContent).toBe("Cancel");
  stars.value = "5";
  lent.checked = false;
  one('button[type="submit"]').click();
  expect(await asked).toEqual({ title: "Dune", stars: "5", lent: false });
  // One line takes the first of a list, one that takes a list has it all, and one whose library comes later has its value then.
  made("many-tags", { value: [] });
  const late = Object.assign(document.createElement("div"), { innerHTML: '<star-rating name="stars"></star-rating><many-tags name="tags"></many-tags><late-date name="day"></late-date>' });
  late.firstChild.tabIndex = 0;
  const again = app.openDialog({ title: "Rate", content: late, values: { stars: ["4", "5"], tags: ["old", "sad"], day: "May 1" }, confirmLabel: "Save" });
  await settle();
  expect(deepActiveElement() === late.firstChild).toBe(true);
  made("late-date", { value: "" });
  await settle();
  one('button[type="submit"]').click();
  expect(await again).toEqual({ stars: "4", tags: ["old", "sad"], day: "May 1" });
  // A value that is not there leaves such a field a list, which it has to be for the next one. What comes late fills only itself.
  const form = Object.assign(document.createElement("div"), { innerHTML: '<input name="line"><later-line name="line"></later-line><many-tags name="tags"></many-tags>' });
  const bill = async (values, change = () => {}) => {
    const answer = app.openDialog({ title: "Bill", content: form, values, confirmLabel: "Save" });
    await settle();
    await change();
    one('button[type="submit"]').click();
    return answer;
  };
  const write = async () => {
    form.firstChild.value = "Sourdough";
    made("later-line", { value: "" });
    await settle();
  };
  expect(await bill({ line: ["Bread", "Rolls"], tags: undefined }, write)).toEqual({ line: ["Sourdough", "Rolls"], tags: [] });
  expect(await bill({ line: "Cake", tags: ["wood", "metal"] })).toMatchObject({ tags: ["wood", "metal"] });
  expect(warnings).toEqual([]);
  // One that cannot have the keys leaves them with the button of the dialog.
  app.openDialog({ title: "Tags", content: document.createElement("many-tags"), confirmLabel: "Save" });
  await settle();
  expect(deepActiveElement() === one('button[type="submit"]')).toBe(true);
  press({ key: "Escape" });
});

// Bug it catches: a button of the page that opens a panel beside it, or at the side of the page, opens the panel again with
// each press. Or a panel that the app fills again as somebody types goes away.
test("a second press on the page's own button closes its panel, and a panel that is filled again stays", async () => {
  await start();
  const shown = async () => (await settle(), app.panelCommand() === null ? [] : deep(document, '[data-app-content=""]').map((el) => el.textContent));
  const button = (title, { anchor, place } = {}) => {
    const el = Object.assign(document.createElement("button"), { onclick: () => app.openPanel({ title, anchor: anchor ?? el, place, content: title }) });
    (anchor ?? document.body).append(el);
    return el;
  };
  for (const place of ["below", "dock"]) {
    const shelves = button("Shelves", { place });
    for (const open of [["Shelves"], [], ["Shelves"], []]) {
      click(shelves);
      expect(await shown()).toEqual(open);
    }
    // Two things to do with one book hang from that book, and a press on one is no second press on the other.
    const book = document.body.appendChild(document.createElement("article"));
    const [lend, rate] = ["Lend", "Rate"].map((title) => button(title, { anchor: book, place }));
    for (const [el, open] of [[lend, ["Lend"]], [rate, ["Rate"]], [rate, []], [lend, ["Lend"]], [lend, []]]) {
      click(el);
      expect(await shown()).toEqual(open);
    }
    book.onclick = (event) => event.target === book && app.openPanel({ title: "Book", anchor: book, place, content: "Book" });
    for (const open of [["Book"], []]) {
      click(book);
      expect(await shown()).toEqual(open);
    }
  }
  const note = document.getElementById("note");
  note.addEventListener("input", () => app.openPanel({ title: note.value, anchor: note, content: note.value }));
  const write = (key) => (press({ key }, note), (note.value += key), note.dispatchEvent(new Event("input")));
  write("d");
  expect((await settle(), dialogs())).toEqual(["d"]);
  click(note);
  write("u");
  expect((await settle(), dialogs())).toEqual(["du"]);
  for (const key of ["u", " ", " "]) {
    write(key);
    expect((await settle(), dialogs())).toEqual([note.value]);
  }
});

// Bug it catches: a panel stays beside the list, somebody presses the next row, and the keys go back to the row before it. An
// app that goes by the focus then has that one chosen, and Delete removes it.
test("a panel that is filled again or closed takes the keys from nobody who went on in the page", async () => {
  const list = document.getElementById("books");
  list.innerHTML = '<li tabindex="0">Dune</li><li tabindex="0">Emma</li><li tabindex="0">Ulysses</li>';
  const [dune, emma, ulysses] = list.children;
  let chosen = null;
  list.addEventListener("focusin", (event) => (chosen = event.target.textContent));
  await start({ workArea: "main", commands: { remove: { label: "Remove", keys: "Delete", run: () => ran.push(chosen) } }, menus: [], toolbar: null });
  const go = async (el) => {
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
    el.focus();
    el.click();
    await settle();
  };
  let panel = null;
  const about = async (anchor, place) => (panel = await app.openPanel({ title: "Book", anchor, place, content: Object.assign(document.createElement("input"), { value: anchor.textContent }) }));
  const field = () => deep(document, '[data-app-content=""] input').at(-1);
  dune.onclick = () => about(dune, "dock");
  emma.onclick = () => about(emma, "dock");
  ulysses.onclick = () => panel.close();
  for (const [row, open] of [[dune, "Dune"], [emma, "Emma"], [ulysses, undefined]]) {
    await go(row);
    expect([app.panelCommand() === null ? undefined : field().value, document.activeElement === row]).toEqual([open, true]);
    press({ key: "Delete" }, row);
  }
  expect(ran).toEqual(["Dune", "Emma", "Ulysses"]);
  // Somebody who was in the panel has the keys on its row again.
  for (const place of ["dock", "below"]) {
    await about(dune, place);
    field().focus();
    await panel.close();
    expect([place, document.activeElement === dune]).toEqual([place, true]);
    dune.blur();
  }
});

// Bug it catches: an app that draws its rows in onRefresh draws them when the pointer goes down beside a panel, the button
// under it is gone before it comes up, and the press does nothing. Or what somebody typed in the panel goes with it.
test("a press beside a panel is heard by the button under it, and by the field in the panel", async () => {
  const list = document.getElementById("books");
  await start({ onRefresh: () => (list.innerHTML = "<li><button>Lend</button></li>") });
  const lend = list.querySelector("button");
  const field = Object.assign(document.createElement("input"), { oninput: () => ran.push("heard"), onblur: () => (ran.push("left the field"), app.refresh()) });
  await app.openPanel({ title: "Note", anchor: document.getElementById("note"), content: field, onClose: () => ran.push("closed") });
  await settle();
  // The page is not told of what somebody types in the kit: it would look again, and put back what the field said.
  const heard = () => ran.push("the page heard");
  document.addEventListener("input", heard);
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  document.removeEventListener("input", heard);
  expect(ran.splice(0)).toEqual(["heard"]);
  const now = list.querySelector("button");
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) now.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
  await settle();
  expect([ran, app.panelCommand(), now.isConnected]).toEqual([["left the field", "closed"], null, true]);
  now.click();
  await settle();
  expect([lend, now].map((el) => el.isConnected)).toEqual([false, false]);
  // At the click the app can draw and find what it drew, and a right click is over when its menu comes.
  for (const ends of [["pointerup", "mouseup", "click"], ["contextmenu"]]) {
    press({ key: "x" });
    await app.openPanel({ title: "Note", anchor: document.getElementById("note"), content: "x" });
    await settle();
    const old = list.querySelector("button");
    old.addEventListener(ends.at(-1), () => (app.refresh(), ran.push(list.querySelector("button") !== old)));
    ran = [];
    for (const type of ["pointerdown", "mousedown", ...ends]) old.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    expect([ran, app.panelCommand()]).toEqual([[true], null]);
    await settle();
  }
  // A press that moves drags something, and the app draws that as it goes.
  press({ key: "x" });
  await app.openPanel({ title: "Note", anchor: document.getElementById("note"), content: "x" });
  await settle();
  const card = list.querySelector("button");
  const drawn = [["pointerdown", 10], ["pointermove", 12], ["pointermove", 20]].map(([type, clientX]) => {
    card.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, clientX }));
    app.refresh();
    return list.querySelector("button") !== card;
  });
  expect(drawn).toEqual([false, false, true]);
  // A docked one that is closed or filled again says it as well, before the app is told that the panel is gone.
  for (const go of [() => app.openPanel({ title: "Other", place: "dock", content: "x" }), () => press({ key: "Escape" }, field)]) {
    await app.openPanel({ title: "Note", place: "dock", content: field, onClose: () => ran.push("closed") });
    field.focus();
    ran = [];
    await go();
    expect(ran).toEqual(["left the field", "closed"]);
  }
});

// Bugs they catch: the app draws its cards anew after each press, so the button that opened the panel is another element at
// the second press and opens it again. Somebody presses the words beside a button, turns a page in the panel, or types a
// letter somewhere else, and after that the button cannot close the panel.
test("the button that opened a panel closes it, also when the page drew it anew or the panel changed in between", async () => {
  const cards = document.createElement("section");
  const note = document.getElementById("note");
  document.body.append(cards);
  let side = 1;
  let keysAt = null;
  cards.addEventListener("focusin", (event) => (keysAt = event.target));
  const show = (place) => app.openPanel({ title: "Book", anchor: cards.querySelector(".more"), place, content: Object.assign(document.createElement("button"), { textContent: "Page " + side, onclick: () => (side++, show(place)) }) });
  const draw = () => {
    // Text that comes from Word brings such a tag.
    cards.innerHTML = '<article id="b1"><o:p><label>Lent to <button class="more"><b>Ann</b></button></label></o:p></article>';
    cards.querySelector(".more").onclick = () => show(cards.dataset.place);
  };
  const shown = async () => (await settle(), app.panelCommand() === null ? [] : deep(document, '[data-app-content=""] button').map((el) => el.textContent));
  await start({ onRefresh: draw });
  for (const place of ["below", "dock"]) {
    cards.dataset.place = place;
    for (const what of ["b", "label"]) {
      side = 1;
      click(cards.querySelector("b"));
      expect(await shown()).toEqual(["Page 1"]);
      click(deep(document, '[data-app-content=""] button')[0]);
      expect(await shown()).toEqual(["Page 2"]);
      press({ key: "x" }, note);
      click(cards.querySelector(what));
      expect({ place, what, shown: await shown() }).toEqual({ place, what, shown: [] });
    }
    click(cards.querySelector("b"));
    await settle();
    app.openPanel({ title: "Book", anchor: cards.querySelector(".more"), place, content: "From a timer" });
    await settle();
    expect(app.panelCommand()).toBe("");
    keysAt = null;
    press({ key: "Escape" }, deep(document, '[data-app-content=""]')[0]);
    await settle();
    expect([app.panelCommand(), keysAt?.className]).toEqual([null, "more"]);
  }
  // So it is after a dialog of the app filled the panel, in a form with a field named "id", and where the cards change places.
  let order = ["b1", "b2"];
  const fill = (card, words) => app.openPanel({ title: words, anchor: card, place: "dock", content: words });
  const drawForms = () => {
    cards.innerHTML = order.map((id) => '<form data-id="' + id + '"><button type="button">' + id + "</button></form>").join("");
    for (const form of cards.children) {
      for (const name of ["id", "children"]) Object.defineProperty(form, name, { value: form.firstChild });
      form.firstChild.onclick = () => fill(form, form.dataset.id);
    }
  };
  cards.replaceChildren();
  app.unmount();
  await start();
  drawForms();
  const button = (id) => [...cards.querySelectorAll("button")].find((el) => el.textContent === id);
  const card = button("b1").parentElement;
  click(button("b1"));
  await settle();
  const asked = app.openDialog({ title: "Lend", content: "To Ann", confirmLabel: "Lend", validate: () => void fill(card, "Lent") });
  await settle();
  click(one('button[type="submit"]'));
  await asked;
  await settle();
  expect(words('[data-app-content=""]')).toEqual(["Lent"]);
  click(button("b1"));
  await settle();
  expect(app.panelCommand()).toBe(null);
  click(button("b1"));
  await settle();
  order = ["b2", "b1"];
  drawForms();
  keysAt = null;
  press({ key: "Escape" }, one('[data-app-content=""]'));
  expect(keysAt?.textContent).toBe("b1");
  // Or the button itself says which one it is, in rows that do not.
  const drawRows = (ids) => (cards.innerHTML = ids.map((id) => '<p><button data-id="' + id + '">' + id + "</button></p>").join(""));
  drawRows([1, 2]);
  await app.openPanel({ title: "Two", anchor: button("2"), place: "dock", content: "Two" });
  drawRows([2, 1]);
  keysAt = null;
  press({ key: "Escape" }, one('[data-app-content=""]'));
  expect(keysAt?.textContent).toBe("2");
  // Two lists of the page can use the same data-id, and the app can draw them anew before it opens the panel.
  const drawLists = () => (cards.innerHTML = ["Out", "In"].map((name) => '<ul><li data-id="1" tabindex="0">' + name + "</li></ul>").join(""));
  const row = (at) => cards.querySelectorAll("li")[at];
  const openRow = async (at) => {
    for (const type of ["pointerdown", "mousedown"]) row(at).dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    drawLists();
    await app.openPanel({ title: "Row", anchor: row(at), place: "dock", content: "Row " + at });
    return words('[data-app-content=""]');
  };
  drawLists();
  for (const [at, shown] of [[1, ["Row 1"]], [0, ["Row 0"]], [1, ["Row 1"]], [1, []]]) {
    const now = await openRow(at);
    expect({ at, now: app.panelCommand() === null ? [] : now }).toEqual({ at, now: shown });
  }
  await openRow(1);
  drawLists();
  keysAt = null;
  press({ key: "Escape" }, one('[data-app-content=""]'));
  expect(keysAt?.textContent).toBe("In");
  // What comes up beside a field while somebody types in it leaves the keys there.
  note.focus();
  app.openPanel({ title: "Found", anchor: note, content: Object.assign(document.createElement("button"), { textContent: "Dune" }) });
  await settle();
  expect([dialogs(), document.activeElement === note]).toEqual([["Found"], true]);
});

test("two quick presses open one dialog, and the app can take it away", async () => {
  await start();
  const stop = new AbortController();
  const first = app.openDialog({ title: "First" });
  const second = app.openDialog({ title: "Second", signal: stop.signal });
  expect(await first).toBe(null);
  await settle();
  expect(dialogs()).toEqual(["Second"]);
  stop.abort();
  expect(await second).toBe(null);
  expect(one('[role="dialog"]')).toBe(null);
});

test("keys can be written as people write them, and a name that is no key runs nothing", async () => {
  const command = (id, keys) => [id, { label: id, keys, run: () => ran.push(id) }];
  await start({ commands: { ...OPTIONS.commands, ...Object.fromEntries([command("cmd", "Cmd+Backspace"), command("control", "Control+Option+J"), command("space", "Space"), command("back", "Shift+Space"), command("esc", "Esc"), command("slip", "Shfit+Y")]) } });
  for (const key of ["Backspace", "j", "y"]) press({ key });
  expect(ran).toEqual([]);
  press({ key: "Backspace", ctrlKey: true });
  press({ key: "j", ctrlKey: true, altKey: true });
  press({ key: " " });
  press({ key: " ", shiftKey: true });
  press({ key: "Escape" });
  expect(ran).toEqual(["cmd", "control", "space", "back", "esc"]);
  expect(warnings).toEqual(['clay.appKit.mount: the command "slip" has the keys "Shfit+Y", and "Shfit" is no key; did you mean "Shift"?']);
  // A button that has the focus is pressed, whatever a command says.
  press({ key: " " }, tool("sort"));
  expect(ran).toHaveLength(5);
});

// Bugs: a key with inFields did nothing in a field of a strip, a panel's own key could not close it, and Ctrl+S was not
// said to be taken on Windows.
test("a command's keys work in a strip and in its panel as they do in the page", async () => {
  const field = document.createElement("input");
  const inPanel = document.createElement("input");
  await start({
    strips: [{ id: "filters", content: field }],
    commands: {
      next: { label: "Next", keys: "ArrowDown", inFields: true, run: () => ran.push("next") },
      away: { label: "Away", keys: "x", run: () => ran.push("away") },
      about: { label: "About", keys: "Mod+I", run: () => app.openPanel({ command: "about", content: inPanel }) },
      save: { label: "Save", keys: ["Ctrl+S", "Mod+J"], run: () => ran.push("save") },
    },
    menus: [],
    toolbar: null,
  });
  expect(warnings).toEqual([expect.stringContaining('has the keys "Ctrl+S", which ClayJS has itself')]);
  // The browser's own Save as, which a reader has there, is left alone.
  expect(press({ key: "s", ctrlKey: true })).toBe(true);
  expect(press({ key: "j", ctrlKey: true })).toBe(false);
  expect(ran.splice(0)).toEqual(["save"]);
  expect(press({ key: "ArrowDown" }, field)).toBe(false);
  expect(press({ key: "x" }, field)).toBe(true);
  expect(ran).toEqual(["next"]);
  const toggle = async (target) => (press({ key: "i", ctrlKey: true }, target), settle());
  await toggle(document.body);
  press({ key: "ArrowDown" }, inPanel);
  expect([app.panelCommand(), ran]).toEqual(["about", ["next", "next"]]);
  await toggle(one('[role="dialog"]'));
  expect(app.panelCommand()).toBe(null);
});

test("a menu on a button of the page writes nothing on that button", async () => {
  document.body.insertAdjacentHTML("beforeend", '<button id="more" aria-expanded="false">...</button>');
  await start();
  const more = document.getElementById("more");
  const before = more.outerHTML;
  app.openMenu({ anchor: more, items: ["search"] });
  expect([rows(), more.outerHTML]).toEqual([["SearchCtrl+F"], before]);
  press({ key: "Escape" }, one('[role="menu"]'));
  expect([rows(), more.outerHTML]).toEqual([[], before]);
});

test("an answer that throws costs its own part, and is said once", async () => {
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  state.first = null;
  await start({ status: () => state.first.title, commands: { ...OPTIONS.commands, "remove-book": { label: "Remove", disabled: () => state.first.gone, run: () => {} } } });
  expect([topMenus(), one("[data-reading-status]").textContent]).toEqual([["List", "View"], ""]);
  press({ key: "k", ctrlKey: true });
  expect(ran).toHaveLength(1);
  expect(errors.mock.calls.map(([text]) => text)).toEqual(['clay.appKit: disabled of the command "remove-book" did not answer', "clay.appKit: status did not answer"]);
  state.first = { title: "Dune" };
  app.refresh();
  expect(one("[data-reading-status]").textContent).toBe("Dune");
  // A list that is not there yet takes its own row, and a panel that closes badly is closed.
  errors.mockClear();
  await start({ commands: { ...OPTIONS.commands, sort: { label: "Sort", items: () => state.orders.map((label) => ({ label })) }, lent: { label: "Lent", items: 0 } }, menus: [{ label: "View", items: ["unread", "sort", "lent"] }, { label: "Odd", items: () => state.orders.length }] });
  await menubar.open("View");
  expect(rows()).toEqual(["Only unread", "Sort", "Lent"]);
  expect(await menubar.open("Odd")).toBe(false);
  await app.openPanel({ title: "About", content: "Books", onClose: () => state.orders.length });
  await app.openPanel({ title: "Help", content: "Books" });
  expect(dialogs()).toEqual(["Help"]);
  await app.openPanel({ title: "About", content: "Books", onClose: () => state.orders.length });
  app.unmount();
  expect(document.querySelector("clay-editor-ui")).toBe(null);
  expect(errors.mock.calls.map(([text]) => text)).toEqual(['clay.appKit: items of the command "sort" did not answer', 'clay.appKit: items of the menu "Odd" did not answer', "clay.appKit: onClose of the panel threw an error, so the kit continued without it", "clay.appKit: onClose of the panel threw an error, so the kit continued without it"]);
});

test("the kit looks again after a menu item, a promise, a notice and a sync", async () => {
  const books = () => one("[data-reading-status]").textContent;
  await start({ menus: [{ label: "List", items: [{ label: "Clear", run: () => (state.books = 0) }] }], list: { entries: () => state.lists, current: 1, onAdd: async () => (await settle(), (state.books = 5)) } });
  await menubar.open("List");
  pick("Clear");
  expect(books()).toBe("0 books");
  one('[data-reading-list] [aria-label="Add"]').click();
  await settle();
  await settle();
  expect(books()).toBe("5 books");
  app.notice.show("Three books went away", { actions: [{ label: "Undo", run: () => (state.books = 8) }] });
  const notice = one("[data-reading-notice]");
  expect([notice.getAttribute("role"), deep(notice, "button").filter((el) => !el.hidden).map((el) => el.textContent)]).toEqual(["status", ["Undo", "Dismiss"]]);
  one("[data-reading-notice-action]").click();
  expect([books(), notice.hidden]).toEqual(["8 books", true]);
  // A notice is still there after the tools are drawn again, until somebody closes it.
  const said = () => [one("[data-reading-notice]")].map((el) => !el.hidden && el.textContent)[0];
  app.notice.show("A photo was not sent", { type: "error" });
  mode("view");
  expect(said()).toContain("A photo was not sent");
  deep(one("[data-reading-notice]"), "button").find((el) => el.textContent === "Dismiss").click();
  mode("edit");
  expect(said()).toBe(false);
  state.books = 9;
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  expect(books()).toBe("9 books");
});

test("the tools come back when the app draws its page again", async () => {
  const area = document.getElementById("books");
  await start({ workArea: area });
  document.querySelector("main").innerHTML = '<ul id="books"><li>Emma</li></ul>';
  expect(tool("sort")).toBe(null);
  app.refresh();
  expect(tool("sort")).not.toBe(null);
  expect([...document.querySelector("main").children].map((el) => el.getAttribute("data-clay-ui") ?? el.id)).toEqual(["reading-top", "books", "reading-bottom"]);
});

test("a menu takes the app's colors and its values, and a reader is shown no menu that has nothing for them", async () => {
  const commands = {
    ...OPTIONS.commands,
    color: { label: "Color", items: [{ type: "swatches", label: "Color", colors: ["#123456"], run: (color) => ran.push(color) }] },
    order: { label: "Order", value: () => state.sort, run: () => (state.sort = "Title") },
  };
  await start({ commands, menus: [{ label: "Look", items: ["color", "order"] }, { label: "Change", items: ["add-book", { label: "Tidy", editOnly: true, run: () => {} }] }], toolbar: { groups: [["order", "sort"]] } });
  expect([tool("order").getAttribute("aria-haspopup"), tool("sort").getAttribute("aria-haspopup")]).toEqual([null, "menu"]);
  await menubar.open("Look");
  expect(rows()).toEqual(["Color", "OrderNewest"]);
  pick("Color");
  deep(document, '[role="menu"] [data-color="#123456"], [role="menu"] [aria-label="#123456"], [role="menu"] [title="#123456"]')[0].click();
  expect(ran).toEqual(["#123456"]);
  mode("view");
  expect(topMenus()).toEqual(["Look"]);
});

// Bug it catches: colors in a submenu are one empty row that gives the app no color, and a menu in a submenu closes it all.
test("what a submenu cannot draw opens as the next menu", async () => {
  const commands = { ...OPTIONS.commands, color: { label: "Color", items: [{ type: "swatches", colors: ["#123456"], run: (color, at) => ran.push([color, at.menu]) }] } };
  await start({ commands, menus: [{ id: "card", label: "Card", items: [{ label: "Ground", items: commands.color.items }, { label: "More", items: ["sort", "color"] }] }, { id: "view", label: "View", items: [{ label: "More", items: ["sort"] }] }, { id: "help", label: "Help", items: [{ label: "Help", run() {} }] }] });
  for (const path of [["Ground"], ["More", "Color"]]) {
    await menubar.open("card");
    for (const words of path) pick(words);
    one("[data-swatch]").click();
  }
  expect(ran).toEqual([["#123456", "card"], ["#123456", "card"]]);
  await menubar.open("card");
  for (const words of ["More", "Sort", "Title"]) pick(words);
  expect([state.sort, rows()]).toEqual(["Title", []]);
  // The arrow goes on from the menu it was opened in.
  for (const [from, next] of [["card", ["More"]], ["view", ["Help"]]]) {
    await menubar.open(from);
    for (const words of ["More", "Sort"]) pick(words);
    for (const [key, shown] of [["ArrowRight", next], ["Escape", []]]) {
      press({ key }, deepActiveElement());
      await settle();
      expect([from, key, rows()]).toEqual([from, key, shown]);
    }
  }
});

// Bug it catches: a command does not hear from which menu it was picked, or is given a part of the kit in place of a button.
test("a command is told the menu and the button it was run from", async () => {
  const at = ({ anchor, menu }) => ran.push([menu, anchor]);
  await start({ commands: { both: { label: "Both", keys: "Mod+B", run: at }, only: { label: "Only", keys: "Mod+M", run: at }, sub: { label: "Sub", items: (given) => (at(given), [{ label: "Go", run: at }]) } }, menus: [{ id: "file", label: "File", items: ["both", "only", "sub"] }], toolbar: { groups: [["both"]] } });
  const file = one('[role="menubar"] [role="menuitem"]');
  const heard = () => ran.splice(0).map(([menu, anchor]) => [menu, anchor === file ? "File" : anchor === tool("both") ? "tool" : anchor]);
  for (const words of ["Both", "Only"]) {
    await menubar.open("file");
    expect(heard()).toEqual([["file", "File"]]);
    pick(words);
    expect(heard()).toEqual([["file", "File"]]);
  }
  tool("both").click();
  press({ key: "b", ctrlKey: true });
  press({ key: "m", ctrlKey: true });
  app.run("only");
  expect(heard()).toEqual([[undefined, "tool"], [undefined, "tool"], [undefined, null], [undefined, null]]);
});

test("a command that is only in a menu hangs its panel from that menu", async () => {
  await start({ menus: [{ label: "View", items: [{ command: "about" }] }], commands: { ...OPTIONS.commands, about: { label: "About", run: async (at) => (ran.push(at.anchor), await settle(), app.openPanel({ command: "about", content: "x" })) } } });
  const view = one('[role="menubar"] [role="menuitem"]');
  view.getBoundingClientRect = () => ({ left: 210, top: 10, right: 260, bottom: 40, width: 50, height: 30 });
  await menubar.open("View");
  pick("About");
  await settle();
  await settle();
  expect([ran[0] === view, one('[role="dialog"]').style.left]).toEqual([true, "210px"]);
  press({ key: "Escape" });
  expect(view.getRootNode().activeElement).toBe(view);
});

test("the list stands between the tools and the work, and a new count leaves the buttons, a drag and the scroll alone", async () => {
  await start({ list: { entries: () => state.lists, current: () => state.list, onMove: (id, index) => ran.push([id, index]) } });
  expect([...document.querySelector("main").children].map((el) => el.getAttribute("data-clay-ui") ?? el.id)).toEqual(["reading-top", "reading-list", "books", "reading-bottom"]);
  const scrolled = [];
  window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    scrolled.push(this.getAttribute("data-entry"));
  };
  const [first, second] = deep(document, "[data-entry]");
  state.lists[1].detail = 4;
  app.refresh();
  const now = deep(document, "[data-entry]");
  expect([now[0] === first, now[1] === second, now[1].textContent, scrolled]).toEqual([true, true, "Read4", []]);
  // Somebody drags an entry whose clock ticks.
  const pointer = (type, y) => second.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, button: 0, clientY: y }), { pointerId: 1, pointerType: "mouse" }));
  pointer("pointerdown", 1);
  pointer("pointermove", 20);
  state.lists[1].detail = 5;
  app.refresh();
  pointer("pointerup", 40);
  expect([ran, second.textContent]).toEqual([[[2, 2]], "Read5"]);
  delete state.lists[1].detail;
  app.refresh();
  expect(second.textContent).toBe("Read");
  state.list = 3;
  app.refresh();
  expect(scrolled).toEqual(["3"]);
  state.lists.reverse();
  state.list = null;
  app.refresh();
  expect(deep(document, "[data-entry]").map((el) => el.tabIndex)).toEqual([0, -1, -1]);
  delete window.HTMLElement.prototype.scrollIntoView;
});

test("an item of the list has commands in its menu, which are told which one it was", async () => {
  await start({ commands: { ...OPTIONS.commands, rename: { label: "Rename", run: (at) => ran.push([at.id, at.entry]) }, lend: { label: "Lend", disabled: true, run: () => {} } }, list: { entries: () => state.lists, current: 1, entryMenu: ["rename", { label: "Share", run: (at) => ran.push(at.entry) }, { command: "lend", disabled: false }] } });
  for (const name of ["Rename", "Share"]) {
    deep(document, "[data-entry]")[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, cancelable: true, clientX: 5, clientY: 5 }));
    await settle();
    expect(deep(document, '[role="menu"] [role^="menuitem"]').map((el) => el.disabled || el.getAttribute("aria-disabled") === "true")).toEqual([false, false, true]);
    pick(name);
  }
  expect(ran).toEqual([["rename", 2], 2]);
});

test("without menus of its own the kit draws those of the page, a row can be for editing only, and a signal ends it all", async () => {
  const before = document.body.innerHTML;
  const stop = new AbortController();
  await start({ menus: undefined, signal: stop.signal, strips: ["filters", { id: "formula", editOnly: true }] });
  menubar.set([{ label: "File", items: ["search"] }]);
  expect(topMenus()).toEqual(["File"]);
  await menubar.open("File");
  expect(rows()).toEqual(["SearchCtrl+F"]);
  app.strip("filters").textContent = "Unread";
  app.strip("formula").textContent = "= 2 + 2";
  const shown = () => words('[data-app-content="row"]');
  expect(shown()).toEqual(["Unread", "= 2 + 2"]);
  mode("view");
  expect(shown()).toEqual(["Unread"]);
  mode("edit");
  expect(shown()).toEqual(["Unread", "= 2 + 2"]);
  menubar.clear();
  stop.abort();
  expect(document.body.innerHTML).toBe(before);
});

test("a wrong name in a menu, the list, a notice or a call is said as well", async () => {
  await start({
    menus: [{ label: "List", items: ["serch", { label: "Cut", onClick: () => {} }, { label: "Print", keys: "Mod+P", run: () => {} }] }, { title: "File", items: [] }],
    list: { place: "right", entries: [{ id: 1, title: "One" }, { label: "Two" }], current: 1 },
    status: () => ["1 book", "1"],
  });
  app.strip("filter");
  app.run("serch");
  app.notice.show("Saved", { label: "Undo" });
  app.refresh();
  expect(warnings).toEqual([
    'clay.appKit.mount: list.place is "right", and it can be "side" or "bottom"',
    'clay.appKit.mount: a menu names the command "serch", which commands does not have; did you mean "search"?',
    'clay.appKit.mount: the item "Cut" has no "onClick"; did you mean "run"?',
    'clay.appKit.mount: the item "Print" shows keys that nothing listens to; make it a command, and its keys run',
    'clay.appKit.mount: the menu "undefined" has no "title"; did you mean "label"?',
    'clay.appKit.mount: the list\'s entry "undefined" has no "title"; did you mean "label"?',
    'clay.appKit.mount: the list\'s entry "Two" has no id',
    'clay.appKit.mount: status has no "0"',
    'clay.appKit.mount: status has no "1"',
    'clay.appKit.strip: there is no strip "filter"; did you mean "filters"?',
    'clay.appKit.run: it names the command "serch", which commands does not have; did you mean "search"?',
    'clay.appKit.notice.show: it has no "label"',
  ]);
});
