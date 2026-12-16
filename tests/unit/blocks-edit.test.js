/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";
import { resolveModules } from "../../src/loader-logic.js";

/**
 * editable="blocks": a click mounts one editor on the block under it, and Enter,
 * Backspace and Delete at a block's edge make, split, join and remove blocks, each one
 * step of the page's undo history that undo and redo replay without a refusal. Layout
 * and caret placement from a point are a browser's to prove; this file proves the DOM.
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
    <tr><td style="padding:0 0 16px"><p style="margin:0;font-size:16px">After image</p></td></tr>
  </tbody></table>
  <div editable="off"><p>Locked</p></div>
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

// Each boot loads fresh module copies, so the last boot's sessions are ended here: a
// blocks session left listening on the document would mount the next test's blocks too.
const booted = [];
afterEach(async () => {
  if (booted.length === 0) return;
  for (const path of ["../../src/plugins/blocks.js", "../../src/plugins/richclay.js"]) (await (await import(path)).ready)?.dispose();
  for (const clay of booted.splice(0)) clay?.undo?.stop?.();
});

async function boot({ edit = true } = {}) {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  for (const name of Array.from(document.documentElement.attributes, (a) => a.name)) document.documentElement.removeAttribute(name);
  window.history.replaceState({}, "", edit ? `${SLOT}?editmode=true` : SLOT);
  document.head.innerHTML = "";
  document.body.innerHTML = BODY;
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
const last = (el) => [...el.children].findLast((child) => !child.matches("[data-richclay-float], [data-richclay-toolbar]"));
const saved = (clay) => clay.RichClay.savedClone(main()).outerHTML;
const labels = (clay) => clay.undo.history.map((entry) => entry.label);
const active = () => [...main().querySelectorAll('[data-richclay-active="true"]')];

// The page's undo skips a step it refuses, so a skip is a refusal here.
function watchRefusals() {
  const seen = [];
  for (const type of ["clay:undo-refused", "clay:undo-skipped"]) document.addEventListener(type, (event) => seen.push(event.detail?.code ?? type));
  return seen;
}

// A mouse press on an element, the way the layer hears it before the browser places
// the caret.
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

test("a blocks page resolves blocks and undo in Edit, and nothing of them in View", () => {
  const edit = resolveModules(new URLSearchParams(""), true, { hasBlocks: true });
  expect(edit.plugins).toEqual(expect.arrayContaining(["plugins/richclay.js", "plugins/undo.js", "plugins/blocks.js"]));
  expect(resolveModules(new URLSearchParams(""), false, { hasBlocks: true }).plugins).not.toContain("plugins/blocks.js");
  expect(resolveModules(new URLSearchParams("exclude=richclay"), true, { hasBlocks: true }).plugins).not.toContain("plugins/blocks.js");
  expect(resolveModules(new URLSearchParams(""), true, {}).plugins).not.toContain("plugins/blocks.js");
});

test("opening in Edit mounts nothing and changes no byte of the container", async () => {
  const before = new DOMParser().parseFromString(BODY, "text/html").querySelector("main").outerHTML;
  const clay = await boot();
  expect(clay.plugins).toEqual(expect.arrayContaining(["blocks", "undo"]));
  expect(main().querySelector("[contenteditable]")).toBeNull();
  expect(main().outerHTML).toBe(before);
});

test("a press mounts one block, a press on another moves the editor, and neither is a step", async () => {
  const clay = await boot();
  const [first, second] = main().querySelectorAll("p.body");
  await press(first.firstChild.parentElement);
  expect(active()).toEqual([first]);
  await press(second);
  expect(active()).toEqual([second]);
  await press(main().querySelector('[editable="off"] p'));
  expect(active()).toEqual([]);
  clay.undo.flush();
  expect(labels(clay)).toEqual([]);
});

test("Enter at the end adds a blank copy with a fresh data-id and no id, and undo and redo replay it", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.lastChild, first.lastChild.length);
  const event = await key(first, "Enter");
  expect(event.defaultPrevented).toBe(true);
  const made = next(first);
  expect(made.className).toContain("body");
  expect(made.hasAttribute("id")).toBe(false);
  expect(made.getAttribute("data-id")).toMatch(/^[a-z0-9]+$/);
  expect(made.getAttribute("data-id")).not.toBe("p1");
  expect(made.textContent).toBe("");
  expect(active()).toEqual([made]);
  expect(labels(clay)).toEqual(["New block"]);
  await clay.undo.undo();
  await rest();
  expect(saved(clay)).toBe(before);
  await clay.undo.redo();
  await rest();
  expect(next(document.getElementById("first")).textContent).toBe("");
  expect(refusals).toEqual([]);
});

test("Enter in the middle splits the block, and a bold word cut by the caret stays bold in both halves", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.querySelector("b").firstChild, 2);
  await key(first, "Enter");
  const made = next(first);
  expect(first.innerHTML).toBe("One <b>bo</b>");
  expect(made.innerHTML).toBe("<b>ld</b> two");
  expect(made.hasAttribute("id")).toBe(false);
  expect(active()).toEqual([made]);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("Enter at the end of a heading adds the paragraph that follows it, words removed", async () => {
  const clay = await boot();
  const heading = main().querySelector("h2");
  await press(heading);
  caret(heading.firstChild, heading.firstChild.length);
  await key(heading, "Enter");
  const made = next(heading);
  expect(made.localName).toBe("p");
  expect(clay.RichClay.savedClone(made).className).toBe("body");
  expect(made.innerHTML).toBe("<br>");
  expect(labels(clay)).toEqual(["New block"]);
});

test("Enter in an email row copies the whole row with its padding", async () => {
  await boot();
  const cell = main().querySelector("td p");
  const row = cell.closest("tr");
  await press(cell);
  caret(cell.firstChild, cell.firstChild.length);
  await key(cell, "Enter");
  const made = next(row);
  expect(made.localName).toBe("tr");
  expect(made.querySelector("td").getAttribute("style")).toBe("padding:0 0 16px");
  expect(made.querySelector("p").getAttribute("style")).toBe("margin:0;font-size:16px");
  expect(made.textContent).toBe("");
});

test("Backspace at the start joins two blocks of the same kind, and undo puts both back", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const [first, second] = main().querySelectorAll("p.body");
  await press(second);
  caret(second.firstChild, 0);
  await key(second, "Backspace");
  expect(second.isConnected).toBe(false);
  expect(first.textContent).toBe("One bold twoSecond");
  expect(active()).toEqual([first]);
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("Backspace next to an image highlights it first, and the second press removes its row", async () => {
  const clay = await boot();
  const after = [...main().querySelectorAll("td p")].find((p) => p.textContent === "After image");
  const imageRow = main().querySelector("img").closest("tr");
  await press(after);
  caret(after.firstChild, 0);
  await key(after, "Backspace");
  expect(imageRow.isConnected).toBe(true);
  expect(labels(clay)).toEqual([]);
  await key(after, "Backspace");
  expect(imageRow.isConnected).toBe(false);
  expect(after.textContent).toBe("After image");
  expect(labels(clay)).toEqual(["Delete"]);
});

test("Enter on an empty last list item leaves the list for a paragraph, and undo puts the list back", async () => {
  const clay = await boot();
  const refusals = watchRefusals();
  const before = saved(clay);
  const list = main().querySelector("ul");
  const item = last(list);
  await press(item);
  caret(item.firstChild, item.firstChild.length);
  await key(item, "Enter");
  const empty = last(list);
  expect(empty.localName).toBe("li");
  expect(empty.innerHTML).toBe("<br>");
  caret(empty, 0);
  await key(empty, "Enter");
  expect(list.querySelectorAll("li")).toHaveLength(2);
  expect(next(list).localName).toBe("p");
  expect(clay.RichClay.savedClone(next(list)).className).toBe("body");
  expect(labels(clay)).toEqual(["New block", "New block"]);
  await clay.undo.undo();
  await clay.undo.undo();
  await rest();
  expect(refusals).toEqual([]);
  expect(saved(clay)).toBe(before);
});

test("the save carries no editor state while a block is mounted", async () => {
  const clay = await boot();
  const before = new DOMParser().parseFromString(BODY, "text/html").querySelector("main").outerHTML;
  await press(document.getElementById("first"));
  const copy = document.documentElement.cloneNode(true);
  clay.RichClay.stripFromClone(copy);
  expect(copy.querySelector("main").outerHTML).toBe(before);
});
