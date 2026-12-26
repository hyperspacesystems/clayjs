/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

// Moving rows and columns (M10): Move up, down, left and right in the header menus, a header drag
// with a mouse, one undo step each, and a notice for a move that would split a merge or a filter.

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 6; i++) await turn();
};

const FOUR = `<tr data-id="r1" data-pos="V"><td>Task</td><td>Owner</td><td>Status</td></tr>
<tr data-id="r2" data-pos="l"><td>Pens</td><td>Ann</td><td>Done</td></tr>
<tr data-id="r3" data-pos="t"><td>Ink</td><td>Ben</td><td>Todo</td></tr>
<tr data-id="r4" data-pos="v"><td>Paper</td><td>Cy</td><td>Done</td></tr>`;

const MERGED = `<tr data-id="r1" data-pos="V"><td>Task</td><td>Owner</td><td>Status</td></tr>
<tr data-id="r2" data-pos="l"><td rowspan="2">Pens</td><td>Ann</td><td>Done</td></tr>
<tr data-id="r3" data-pos="t"><td hidden></td><td>Ben</td><td>Todo</td></tr>
<tr data-id="r4" data-pos="v"><td>Paper</td><td>Cy</td><td>Done</td></tr>`;

const BOOK = (rows = FOUR) => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"><col data-id="c4" data-pos="v"></colgroup>
<tbody>
${rows}
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

function installAdoptedStyleSheets() {
  let adopted = [];
  window.CSSStyleSheet = class {
    replaceSync(text) {
      this.text = text;
    }
  };
  Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, get: () => adopted, set: (next) => { adopted = next; } });
}

async function start(book = BOOK()) {
  jest.resetModules();
  window.sessionStorage.clear();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = book;
  installAdoptedStyleSheets();

  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { startShell } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  await import("../../helpers/sheet-parts.js");
  const { startInterface } = await import("../../../src/sheet/interface.js");

  let ui = null;
  const shell = startShell({ windowOptions: { schedule: (fn) => fn() } });
  const books = ownWorkbooks({ onRebuild: () => { shell.restart(); ui?.restart(); } });
  await books.ready;
  Sap.mount();
  await turn();

  const root = document.querySelector("[sheet-workbook]");
  ui = startInterface({ shell, platform: "MacIntel" });
  const inst = ui.of(root);
  await settle();
  return { root, inst };
}

const press = (inst, key, opts = {}) =>
  inst.editor.textarea.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...opts }));
const order = (root) => [...root.querySelectorAll("tbody tr")].map((tr) => tr.getAttribute("data-id"));
const colOrder = (root) => [...root.querySelectorAll("colgroup col")].map((col) => col.getAttribute("data-id"));
const texts = (root, id) => [...root.querySelector(`tr[data-id="${id}"]`).cells].map((td) => td.textContent);
const menuItem = (inst, id) => inst.chrome.topShadow.querySelector(`[data-menu-item="${id}"]`);
const header = (inst, attr, i) => inst.overlays.shadow.querySelector(`[${attr}="${i}"]`);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...opts }));
const menuOn = async (inst, attr, i) => {
  header(inst, attr, i).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 40 }));
  await settle();
};

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  window.Sap?.unmount?.();
  delete window.CSSStyleSheet;
  delete document.adoptedStyleSheets;
  delete window.Sap;
  delete window.clay;
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  jest.restoreAllMocks();
});

// Bug: Sheet had no way to move a row or a column, so reordering a list meant cut, insert and paste.
test("the row header menu moves the selected row down and up in one undo step each, past a row hidden by hand", async () => {
  const { root, inst } = await start();
  await menuOn(inst, "data-row", 1);
  expect(menuItem(inst, "move-rows-up").textContent).toBe("Move row 2 up");
  expect(menuItem(inst, "move-rows-down").textContent).toBe("Move row 2 down");
  menuItem(inst, "move-rows-down").click();
  await settle();
  expect(order(root)).toEqual(["r1", "r3", "r2", "r4"]);
  expect([inst.selection.anchor.row, inst.selection.focus.row]).toEqual(["r2", "r2"]);

  press(inst, "z", { metaKey: true });
  await settle();
  expect(order(root)).toEqual(["r1", "r2", "r3", "r4"]);

  await menuOn(inst, "data-row", 0);
  expect(menuItem(inst, "move-rows-up").getAttribute("aria-disabled")).toBe("true");
  await menuOn(inst, "data-row", 3);
  expect(menuItem(inst, "move-rows-down").getAttribute("aria-disabled")).toBe("true");

  await menuOn(inst, "data-row", 2);
  menuItem(inst, "hide-rows").click();
  await settle();
  await menuOn(inst, "data-row", 1);
  menuItem(inst, "move-rows-down").click();
  await settle();
  expect(order(root)).toEqual(["r1", "r3", "r4", "r2"]);
  expect(root.querySelector('tr[data-id="r3"]').hidden).toBe(true);
});

test("the column header menu moves the selected columns right and left with their cells", async () => {
  const { root, inst } = await start();
  await menuOn(inst, "data-col", 0);
  expect(menuItem(inst, "move-cols-left").getAttribute("aria-disabled")).toBe("true");
  expect(menuItem(inst, "move-cols-right").textContent).toBe("Move column A right");
  menuItem(inst, "move-cols-right").click();
  await settle();
  expect(colOrder(root)).toEqual(["c2", "c1", "c3", "c4"]);
  expect(texts(root, "r2").slice(0, 3)).toEqual(["Ann", "Pens", "Done"]);

  await menuOn(inst, "data-col", 2);
  menuItem(inst, "move-cols-left").click();
  await settle();
  expect(colOrder(root)).toEqual(["c2", "c3", "c1", "c4"]);
  expect(texts(root, "r1").slice(0, 3)).toEqual(["Owner", "Status", "Task"]);
});

// Bug: a move that cut a merge showed the grid's own wording, or moved part of the merge.
test("a move that would split a merge is refused with a notice and changes nothing", async () => {
  const { root, inst } = await start(BOOK(MERGED));
  const before = root.innerHTML;
  await menuOn(inst, "data-row", 2);
  menuItem(inst, "move-rows-down").click();
  await settle();
  expect(inst.chrome.noticeBar.textContent).toContain("This move would split merged cells.");
  expect(order(root)).toEqual(["r1", "r2", "r3", "r4"]);
  expect(root.innerHTML).toBe(before);
});

// Bug: a move could carry a filter's header row away from its rows, or put a column between the
// filter's columns.
test("a move that would split the filter is refused with a notice, and a move inside it goes through", async () => {
  const { root, inst } = await start();
  inst.chrome.topShadow.querySelector('[data-command="filter"]').click();
  await settle();
  expect(inst.overlays.shadow.querySelectorAll("[data-filter-col]").length).toBe(3);

  await menuOn(inst, "data-col", 2);
  menuItem(inst, "move-cols-right").click();
  await settle();
  expect(inst.chrome.noticeBar.textContent).toContain("This move would split the filter.");
  expect(colOrder(root)).toEqual(["c1", "c2", "c3", "c4"]);

  await menuOn(inst, "data-row", 0);
  menuItem(inst, "move-rows-down").click();
  await settle();
  expect(inst.chrome.noticeBar.textContent).toContain("This move would split the filter.");
  expect(order(root)).toEqual(["r1", "r2", "r3", "r4"]);

  await menuOn(inst, "data-row", 2);
  menuItem(inst, "move-rows-down").click();
  await settle();
  expect(order(root)).toEqual(["r1", "r2", "r4", "r3"]);
});

// Bug: selected headers could not be dragged, and a drag that worked on touch would fight scrolling.
test("dragging selected column headers drops them at the line in one undo step, a press without a drag selects that header, and a touch never drags", async () => {
  const { root, inst } = await start();
  mouse(header(inst, "data-col", 1), "mousedown");
  await settle();

  mouse(header(inst, "data-col", 1), "mousedown", { clientX: 10 });
  mouse(header(inst, "data-col", 3), "mousemove", { clientX: 100000 });
  mouse(window, "mouseup");
  await settle();
  expect(colOrder(root)).toEqual(["c1", "c3", "c4", "c2"]);
  expect(texts(root, "r2").slice(0, 3)).toEqual(["Pens", "Done", ""]);
  expect([inst.selection.anchor.col, inst.selection.focus.col]).toEqual(["c2", "c2"]);

  press(inst, "z", { metaKey: true });
  await settle();
  expect(colOrder(root)).toEqual(["c1", "c2", "c3", "c4"]);

  mouse(header(inst, "data-col", 1), "mousedown");
  mouse(header(inst, "data-col", 2), "mousedown", { shiftKey: true });
  await settle();
  mouse(header(inst, "data-col", 2), "mousedown", { clientX: 10 });
  mouse(window, "mouseup");
  await settle();
  expect([inst.selection.anchor.col, inst.selection.focus.col]).toEqual(["c3", "c3"]);
  expect(colOrder(root)).toEqual(["c1", "c2", "c3", "c4"]);

  const touch = new Event("pointerdown", { bubbles: true });
  Object.defineProperty(touch, "pointerType", { value: "touch" });
  header(inst, "data-row", 1).dispatchEvent(touch);
  mouse(header(inst, "data-row", 1), "mousedown");
  await settle();
  header(inst, "data-row", 1).dispatchEvent(touch);
  mouse(header(inst, "data-row", 1), "mousedown", { clientY: 10 });
  mouse(header(inst, "data-row", 3), "mousemove", { clientY: 90 });
  mouse(window, "mouseup");
  await settle();
  expect(order(root)).toEqual(["r1", "r2", "r3", "r4"]);
});
