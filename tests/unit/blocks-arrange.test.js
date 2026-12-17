/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";

/**
 * editable="blocks", arranging: Escape selects a block's unit, Cmd+D duplicates it,
 * the clipboard copies and pastes whole units, the keys, the grip's menu and a drag
 * move a unit among its siblings, and each is one step of the page's undo history
 * that undo puts back. Layout is a browser's to prove; this file proves the DOM, with
 * stub boxes where a drag measures.
 */

jest.setTimeout(30000);

const SLOT = "/page.html";

const BODY = `
<main editable="blocks">
  <h2 class="title">Heading</h2>
  <p class="body" id="first" data-id="p1">One <b>bold</b> two</p>
  <p class="body" data-id="p2">Second</p>
  <ul><li>Item one</li><li>Item two</li></ul>
  <table><tbody>
    <tr><td style="padding:0 0 16px"><p style="margin:0;font-size:16px">Row text</p></td></tr>
    <tr><td style="padding:0"><img src="a.png" width="600" height="300" alt=""></td></tr>
  </tbody></table>
  <div class="lead" id="lead">Lead words here</div>
  <h3 id="last">Last heading</h3>
</main>
`;

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const rest = async () => {
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 20));
};

function response({ ok = true, status = 200, body = "" } = {}) {
  return { ok, status, statusText: ok ? "OK" : "Not Found", headers: { get: () => null }, text: async () => body, json: async () => JSON.parse(body || "{}") };
}

// jsdom has no scrollingElement, which a drag's autoscroll measures against.
beforeEach(() => {
  Object.defineProperty(document, "scrollingElement", { configurable: true, value: document.documentElement });
});

// Each boot loads fresh module copies, so the last boot's sessions are ended here: a
// blocks session left listening on the document would act on the next test's page.
const booted = [];
afterEach(async () => {
  if (booted.length === 0) return;
  for (const path of ["../../src/plugins/blocks.js", "../../src/plugins/richclay.js", "../../src/plugins/sortable.js"]) (await (await import(path)).ready)?.dispose();
  for (const clay of booted.splice(0)) clay?.undo?.stop?.();
});

async function boot({ body = BODY } = {}) {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  for (const name of Array.from(document.documentElement.attributes, (a) => a.name)) document.documentElement.removeAttribute(name);
  window.history.replaceState({}, "", `${SLOT}?editmode=true`);
  document.head.innerHTML = "";
  document.body.innerHTML = body;
  window.fetch = async (input, options = {}) => {
    const method = options?.method || "GET";
    if (method === "HEAD") return response();
    if (method === "POST") return response({ body: JSON.stringify({ msg: "Saved" }) });
    if (String(input).includes("/_/meta")) return response({ body: JSON.stringify({ spec: 1, extensions: [], document: {} }) });
    return response({ ok: false, status: 404 });
  };
  window.scrollTo = () => {};
  window.clay = {};
  const { boot: run } = await import("../../src/loader.js");
  await new Promise((resolve) => run(null, new URLSearchParams(""), resolve));
  await settle();
  booted.push(window.clay);
  return window.clay;
}

const main = () => document.querySelector("main");
// The next sibling past richclay's floating toolbar, which sits beside the block it edits.
const next = (el) => {
  let at = el.nextElementSibling;
  while (at?.matches("[data-richclay-float], [data-richclay-toolbar]")) at = at.nextElementSibling;
  return at;
};
const saved = (clay) => clay.RichClay.savedClone(main()).outerHTML;
const labels = (clay) => clay.undo.history.map((entry) => entry.label);
const active = () => [...main().querySelectorAll('[data-richclay-active="true"]')];
const order = (parent) => [...parent.children].filter((el) => !el.matches("[data-richclay-float], [data-richclay-toolbar]")).map((el) => el.textContent.trim());
const ui = () => document.querySelector('clay-editor-ui[data-clay-ui="blocks"]').shadowRoot;
const grip = () => ui().querySelector('button[aria-label="Block actions"]');
const item = (label) => [...ui().querySelectorAll('[role="menu"] button')].find((button) => button.textContent.startsWith(label));
const COMMAND = { metaKey: true, ctrlKey: true };

function watchRefusals() {
  const seen = [];
  for (const type of ["clay:undo-refused", "clay:undo-skipped"]) document.addEventListener(type, (event) => seen.push(event.detail?.code ?? type));
  return seen;
}

async function press(el) {
  el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
  await rest();
}

function caret(node, offset) {
  const selection = document.getSelection();
  selection.removeAllRanges();
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  selection.addRange(range);
}

async function key(el, name, init = {}) {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(event);
  await rest();
  return event;
}

// A copy, cut or paste event with a clipboard a test can read and fill.
async function clip(type, target, data = {}) {
  const store = { ...data };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { get types() { return Object.keys(store); }, setData: (kind, value) => { store[kind] = value; }, getData: (kind) => store[kind] ?? "" } });
  target.dispatchEvent(event);
  await rest();
  return { event, store };
}

// The key a person presses, then the clipboard event the browser fires for it.
async function shortcut(letter, type, target, data) {
  await key(target, letter, COMMAND);
  return clip(type, target, data);
}

// Mounts a block, then Escape: its unit is selected and nothing is mounted.
async function selectUnit(block) {
  await press(block);
  caret(block.firstChild, 0);
  await key(block, "Escape");
}

const ptr = (type, { x = 0, y = 0 } = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: 1 });
  Object.defineProperty(e, "pointerType", { value: "mouse" });
  return e;
};

test("Escape selects the block's unit, ArrowDown selects the next, Backspace deletes it, and Enter opens a unit at its end", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.firstChild, 2);
  const escape = await key(first, "Escape");
  expect(escape.defaultPrevented).toBe(true);
  expect(active()).toEqual([]);
  const second = next(first);
  await key(document.body, "ArrowDown");
  await key(document.body, "Backspace");
  expect(second.isConnected).toBe(false);
  expect(first.isConnected).toBe(true);
  expect(labels(clay)).toEqual(["Delete"]);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);

  const heading = main().querySelector("h2");
  await selectUnit(heading);
  const enter = await key(document.body, "Enter");
  expect(enter.defaultPrevented).toBe(true);
  expect(active()).toEqual([heading]);
  expect(document.getSelection().anchorNode).toBe(heading.firstChild);
  expect(document.getSelection().anchorOffset).toBe(heading.firstChild.length);
});

test("Cmd+D duplicates the unit in one step: the copy has no id, a fresh data-id and its words selected", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.lastChild, 1);
  const event = await key(first, "d", COMMAND);
  expect(event.defaultPrevented).toBe(true);
  const copy = next(first);
  expect(copy.hasAttribute("id")).toBe(false);
  expect(copy.getAttribute("data-id")).toMatch(/^[a-z0-9]+$/);
  expect(copy.getAttribute("data-id")).not.toBe("p1");
  expect(clay.RichClay.savedClone(copy).innerHTML).toBe("One <b>bold</b> two");
  expect(active()).toEqual([copy]);
  expect(document.getSelection().toString()).toBe("One bold two");
  expect(labels(clay)).toEqual(["Duplicate"]);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("a copied unit pastes after the selected unit as a new node, and cut removes it in one step", async () => {
  const clay = await boot();
  const first = document.getElementById("first");
  await selectUnit(first);
  const { event: copied, store } = await shortcut("c", "copy", document.body);
  expect(copied.defaultPrevented).toBe(true);
  expect(store["text/html"]).toBe('<div data-clay-blocks=""><p class="body" id="first" data-id="p1">One <b>bold</b> two</p></div>');
  expect(store["text/plain"]).toBe("One bold two");

  const lead = document.getElementById("lead");
  await selectUnit(lead);
  const pasted = await shortcut("v", "paste", document.body, store);
  expect(pasted.event.defaultPrevented).toBe(true);
  const made = next(lead);
  expect(made.localName).toBe("p");
  expect(made.innerHTML).toBe("One <b>bold</b> two");
  expect(made.hasAttribute("id")).toBe(false);
  expect(made.getAttribute("data-id")).not.toBe("p1");
  expect(labels(clay)).toEqual(["Paste"]);

  await selectUnit(made);
  const cut = await shortcut("x", "cut", document.body);
  expect(cut.event.defaultPrevented).toBe(true);
  expect(made.isConnected).toBe(false);
  expect(labels(clay)).toEqual(["Paste", "Cut"]);
});

test("a pasted block from another site keeps its markup and loses its scripts", async () => {
  await boot();
  const lead = document.getElementById("lead");
  await selectUnit(lead);
  const html = '<div data-clay-blocks><p class="body" onclick="alert(1)">Hi <a href="javascript:alert(2)">there</a><img src="x.png" onerror="alert(3)"></p><script>alert(4)</script></div>';
  await clip("paste", document.body, { "text/html": html });
  const made = next(lead);
  expect(made.outerHTML).toMatch(/^<p class="body" data-id="[a-z0-9]+">Hi <a>there<\/a><img src="x.png"><\/p>$/);
  expect(next(made).id).toBe("last");
});

test("a table row copies inside a table, so it pastes back as a row", async () => {
  await boot();
  const cell = main().querySelector("td p");
  const row = cell.closest("tr");
  await selectUnit(cell);
  const { store } = await clip("copy", document.body);
  expect(store["text/html"]).toMatch(/^<div data-clay-blocks=""><table data-clay-rows=""><tbody><tr>/);
  await clip("paste", document.body, store);
  const made = next(row);
  expect(made.localName).toBe("tr");
  expect(made.querySelector("td").getAttribute("style")).toBe("padding:0 0 16px");
  expect(made.textContent).toBe("Row text");
});

test("two paragraphs of plain text pasted mid-block make blocks in one Paste step, and undo puts the block back", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.firstChild, 4);
  const pasted = await clip("paste", first, { "text/plain": "Alpha\n\nBeta\nline\n\nGamma" });
  expect(pasted.event.defaultPrevented).toBe(true);
  const middle = next(first);
  const tail = next(middle);
  expect(first.textContent).toBe("One Alpha");
  expect(clay.RichClay.savedClone(middle).outerHTML).toMatch(/^<p class="body" data-id="[a-z0-9]+">Beta<br>line<\/p>$/);
  expect(tail.innerHTML).toBe("Gamma<b>bold</b> two");
  expect(active()).toEqual([tail]);
  expect(labels(clay)).toEqual(["Paste"]);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("Cmd+Shift+ArrowDown moves a selected unit one sibling in one Move step, and a unit never leaves its parent", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const list = main().querySelector("ul");
  const [one, two] = list.children;
  await selectUnit(one);
  const moved = await key(document.body, "ArrowDown", { ...COMMAND, shiftKey: true });
  expect(moved.defaultPrevented).toBe(true);
  expect(order(list)).toEqual(["Item two", "Item one"]);
  expect(labels(clay)).toEqual(["Move"]);
  await key(document.body, "ArrowDown", { ...COMMAND, shiftKey: true });
  expect(order(list)).toEqual(["Item two", "Item one"]);
  expect(clay.sortable.move(two, main(), null)).toEqual({ ok: false, code: "item" });
  expect(two.parentElement).toBe(list);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("Tab from a block focuses its grip, and the grip's menu moves the unit down", async () => {
  const clay = await boot();
  const first = document.getElementById("first");
  await press(first);
  caret(first.firstChild, 0);
  const tab = await key(first, "Tab");
  expect(tab.defaultPrevented).toBe(true);
  expect(ui().activeElement).toBe(grip());
  grip().click();
  await rest();
  expect(item("Move up").getAttribute("aria-disabled")).toBe(null);
  item("Move down").click();
  await rest();
  expect(order(main()).slice(0, 3)).toEqual(["Heading", "Second", "One bold two"]);
  expect(labels(clay)).toEqual(["Move"]);
});

test("a drag on the grip drops the unit in the gap under the pointer, in one Move step", async () => {
  const clay = await boot();
  const first = document.getElementById("first");
  const units = [main().querySelector("h2"), first, next(first), document.getElementById("lead"), document.getElementById("last")];
  units.forEach((el, i) => {
    el.getBoundingClientRect = () => ({ left: 40, right: 640, width: 600, top: i * 30, bottom: i * 30 + 20, height: 20 });
  });
  await press(first);
  grip().dispatchEvent(ptr("pointerdown", { x: 10, y: 35 }));
  grip().dispatchEvent(ptr("pointermove", { x: 10, y: 100 }));
  await rest();
  expect(ui().querySelector(".line").hidden).toBe(false);
  grip().dispatchEvent(ptr("pointermove", { x: 10, y: 105 }));
  grip().dispatchEvent(ptr("pointerup", { x: 10, y: 105 }));
  await rest();
  expect(next(document.getElementById("lead"))).toBe(first);
  expect(ui().querySelector(".line").hidden).toBe(true);
  expect(labels(clay)).toEqual(["Move"]);
});

test("paragraphs copied from a web page land as blocks in one Paste step, keeping their links and bold and losing scripts", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.lastChild, first.lastChild.length);
  const html = '<meta charset="utf-8"><p>Read <a href="https://example.com/guide" onclick="alert(1)">the guide</a>\n   first.</p><p>Then <b>ship</b> it.<img src="x.png" onerror="alert(2)"></p><ul><li>Last <a href="javascript:alert(3)">step</a></li></ul>';
  const pasted = await clip("paste", first, { "text/html": html, "text/plain": "Read the guide first.\nThen ship it.\nLast step" });
  expect(pasted.event.defaultPrevented).toBe(true);
  const second = next(first);
  const third = next(second);
  expect(first.innerHTML).toBe('One <b>bold</b> twoRead <a href="https://example.com/guide">the guide</a> first.');
  expect(clay.RichClay.savedClone(second).outerHTML).toMatch(/^<p class="body" data-id="[a-z0-9]+">Then <b>ship<\/b> it\.<\/p>$/);
  expect(third.innerHTML).toBe("Last <a>step</a>");
  expect(labels(clay)).toEqual(["Paste"]);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("a Google Docs paste keeps its bold and italic words and drops the bold wrapper around them", async () => {
  await boot();
  const first = document.getElementById("first");
  await press(first);
  caret(first.lastChild, first.lastChild.length);
  const html = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-4f2a"><p dir="ltr" style="line-height:1.38;margin-top:0pt;"><span style="font-size:11pt;font-weight:700;">Big</span><span style="font-size:11pt;font-weight:400;"> news</span></p><br><p dir="ltr" style="line-height:1.38;"><span style="font-style:italic;font-weight:400;">Second</span><span style="font-weight:400;"> line</span></p></b>';
  await clip("paste", first, { "text/html": html, "text/plain": "Big news\nSecond line" });
  expect(first.innerHTML).toBe("One <b>bold</b> two<b>Big</b> news");
  expect(next(first).innerHTML).toBe("<i>Second</i> line");
});

test("code copied from an editor, laid out line by line, stays one paste for richclay", async () => {
  await boot();
  const first = document.getElementById("first");
  const count = main().querySelectorAll("p").length;
  await press(first);
  caret(first.lastChild, first.lastChild.length);
  const html = '<meta charset="utf-8"><div style="color: #d4d4d4; white-space: pre;"><div><span>const a = 1;</span></div><div><span>const b = 2;</span></div></div>';
  await clip("paste", first, { "text/html": html, "text/plain": "const a = 1;\nconst b = 2;" });
  expect(main().querySelectorAll("p").length).toBe(count);
});

const SECTION = `
<main editable="blocks">
  <h2 class="title">Top</h2>
  <section id="about"><h3 class="title">About us</h3><p class="body">We make things.</p></section>
</main>
`;

test("deleting the last block of a section empties it and opens it for typing, so the section keeps a block", async () => {
  const clay = await boot({ body: SECTION });
  const refusals = watchRefusals();
  const before = saved(clay);
  const about = document.getElementById("about");
  const [heading, words] = about.children;
  await selectUnit(words);
  await key(document.body, "Backspace");
  expect(words.isConnected).toBe(false);
  await selectUnit(heading);
  await key(document.body, "Backspace");
  expect(heading.parentElement).toBe(about);
  expect(heading.textContent).toBe("");
  expect(active()).toEqual([heading]);
  expect(labels(clay)).toEqual(["Delete", "Delete"]);
  await clay.undo.undo();
  await rest();
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

const CARDS = `
<main editable="blocks">
  <div class="card" editable="block" id="card"><svg width="24" height="24" viewBox="0 0 24 24"><defs><linearGradient id="g1"><stop offset="0" stop-color="#8F6310"></stop></linearGradient><clipPath id="c1"><rect width="24" height="24"></rect></clipPath></defs><path id="shape" d="M0 0h24v24H0z" fill="url(#g1)" clip-path="url(#c1)" style="stroke: url('#g1')"></path><use href="#sprite-star"></use></svg><h3 class="card-title">Fast</h3><p class="body">Card words</p></div>
  <p class="body" id="tail">Tail</p>
</main>
`;

test("a duplicated card gets its own SVG gradient and clip ids, so deleting the original leaves the copy's icon whole", async () => {
  const clay = await boot({ body: CARDS });
  const card = document.getElementById("card");
  await selectUnit(card.querySelector("h3"));
  await key(document.body, "d", COMMAND);
  const copy = next(card);
  const gradient = copy.querySelector("linearGradient").id;
  const clipId = copy.querySelector("clipPath").id;
  expect(gradient).toMatch(/^g1-[a-z0-9]+$/);
  expect(clipId).toMatch(/^c1-[a-z0-9]+$/);
  const path = copy.querySelector("path");
  expect(path.getAttribute("fill")).toBe(`url(#${gradient})`);
  expect(path.getAttribute("clip-path")).toBe(`url(#${clipId})`);
  expect(path.getAttribute("style")).toBe(`stroke: url('#${gradient}')`);
  expect(path.hasAttribute("id")).toBe(false);
  expect(copy.hasAttribute("id")).toBe(false);
  expect(copy.querySelector("use").getAttribute("href")).toBe("#sprite-star");
  expect(card.querySelector("linearGradient").id).toBe("g1");
  expect(card.querySelector("path").getAttribute("fill")).toBe("url(#g1)");
  await selectUnit(card.querySelector("h3"));
  await key(document.body, "Backspace");
  expect(card.isConnected).toBe(false);
  expect(document.getElementById(gradient)).not.toBeNull();
  expect(labels(clay)).toEqual(["Duplicate", "Delete"]);
});

test("the grip menu's Copy runs the browser's copy, so it writes exactly what Cmd+C writes", async () => {
  await boot();
  const first = document.getElementById("first");
  const store = {};
  const write = jest.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText: write } });
  document.execCommand = (command) => {
    if (command !== "copy") return false;
    const event = new Event("copy", { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, "clipboardData", { value: { setData: (kind, value) => { store[kind] = value; }, getData: (kind) => store[kind] ?? "" } });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return true;
  };
  try {
    await press(first);
    grip().click();
    await rest();
    item("Copy").click();
    await rest();
    expect(store["text/html"]).toBe('<div data-clay-blocks=""><p class="body" id="first" data-id="p1">One <b>bold</b> two</p></div>');
    expect(store["text/plain"]).toBe("One bold two");
    expect(write).not.toHaveBeenCalled();
  } finally {
    delete document.execCommand;
    delete navigator.clipboard;
  }
});

test("a plain Tab on the grip goes back into the block, so the browser's Tab goes on to the page's next control", async () => {
  await boot();
  const first = document.getElementById("first");
  await press(first);
  caret(first.firstChild, 0);
  await key(first, "Tab");
  expect(ui().activeElement).toBe(grip());
  const tab = await key(grip(), "Tab");
  expect(tab.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(first);
  await key(first, "Tab");
  const back = await key(grip(), "Tab", { shiftKey: true });
  expect(back.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(first);
});

test("under a finger the grip stays off the block being typed in, and still shows beside a selected image", async () => {
  const had = Object.prototype.hasOwnProperty.call(window, "matchMedia");
  const real = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === "(pointer: coarse)", media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  try {
    await boot();
    const first = document.getElementById("first");
    await press(first);
    expect(active()).toEqual([first]);
    expect(ui().querySelector(".slot").hidden).toBe(true);
    await press(main().querySelector("img"));
    expect(ui().querySelector(".slot").hidden).toBe(false);
  } finally {
    if (had) window.matchMedia = real;
    else delete window.matchMedia;
  }
});
