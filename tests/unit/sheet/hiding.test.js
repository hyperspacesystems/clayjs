/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

// Hiding rows and columns by hand (F5): the header menus, Google's keys (⌘⌥9, ⌘⇧9, ⌘⌥0, ⌘⇧0),
// the unhide arrows, and one undo entry per step. The file keeps the cells; only `hidden` changes.

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 6; i++) await turn();
};

const THREE = `<tr data-id="r1" data-pos="V"><td n v="3">3</td><td n v="30">30</td><td></td></tr>
<tr data-id="r2" data-pos="l"><td n v="4">4</td><td n v="8">8</td><td n v="9">9</td></tr>
<tr data-id="r3" data-pos="t"><td>Note</td><td></td><td></td></tr>`;

// Rows 4 and 5 hold values in every column, hidden column B too, so a block pasted there one
// column off shows.
const FIVE = `<tr data-id="r1" data-pos="V"><td n v="1">1</td><td n v="100">100</td><td n v="3">3</td></tr>
<tr data-id="r2" data-pos="l"><td n v="4">4</td><td n v="8">8</td><td n v="9">9</td></tr>
<tr data-id="r3" data-pos="t"><td n v="5">5</td><td n v="6">6</td><td n v="7">7</td></tr>
<tr data-id="r4" data-pos="v"><td>x</td><td>keep</td><td>y</td></tr>
<tr data-id="r5" data-pos="x"><td>x</td><td>keep</td><td>y</td></tr>`;

const BOOK = (rows = THREE) => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"></colgroup>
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
const row = (root, id) => root.querySelector(`tr[data-id="${id}"]`);
const col = (root, id) => root.querySelector(`col[data-id="${id}"]`);
const menuItem = (inst, id) => inst.chrome.topShadow.querySelector(`[data-menu-item="${id}"]`);
const header = (inst, attr, i) => inst.overlays.shadow.querySelector(`[${attr}="${i}"]`);
const texts = (root, id) => [...row(root, id).cells].map((td) => td.textContent);
const clipboard = (inst) => {
  const store = {};
  return (type) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: (kind) => store[kind] ?? "", setData: (kind, value) => { store[kind] = value; } } });
    inst.editor.textarea.dispatchEvent(event);
    return store;
  };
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

// Bug: ⌘⌥9 did nothing (⌥9 types "ª", so a check on the key missed it), hid the rows in several
// undo steps, or left the selection on a row nobody can see.
test("⌘⌥9 hides the selected row in one undo step and moves the selection past it", async () => {
  const { root, inst } = await start();
  press(inst, "ArrowDown");
  press(inst, "ª", { code: "Digit9", metaKey: true, altKey: true });
  await settle();

  expect(row(root, "r2").hidden).toBe(true);
  expect(row(root, "r2").cells[1].textContent).toBe("8");
  expect(inst.selection.anchor).toEqual({ row: "r3", col: "c1" });

  press(inst, "z", { metaKey: true });
  await settle();
  expect(row(root, "r2").hidden).toBe(false);
});

// Bug: an arrow key stopped on a hidden row or column, so the cursor went out of sight.
test("the arrow keys step over a hidden row and a hidden column", async () => {
  const { inst } = await start();
  press(inst, "ArrowDown");
  press(inst, "ª", { code: "Digit9", metaKey: true, altKey: true });
  await settle();
  press(inst, "ArrowUp");
  expect(inst.selection.anchor).toEqual({ row: "r1", col: "c1" });
  press(inst, "ArrowDown");
  expect(inst.selection.anchor).toEqual({ row: "r3", col: "c1" });

  press(inst, "ArrowRight");
  press(inst, "º", { code: "Digit0", metaKey: true, altKey: true });
  await settle();
  press(inst, "ArrowLeft");
  expect(inst.selection.anchor).toEqual({ row: "r3", col: "c1" });
  press(inst, "ArrowRight");
  expect(inst.selection.anchor).toEqual({ row: "r3", col: "c3" });
});

// Bug: ⌘⇧9 or ⌘⇧0 showed nothing, or showed rows a filter hid; ⌘⌥0 hid the wrong column.
test("⌘⇧9 shows the hidden rows inside the selection, and ⌘⌥0 and ⌘⇧0 do the same for columns", async () => {
  const { root, inst } = await start();
  press(inst, "ArrowDown");
  press(inst, "ª", { code: "Digit9", metaKey: true, altKey: true });
  await settle();
  press(inst, "ArrowUp", { shiftKey: true });
  press(inst, "(", { code: "Digit9", metaKey: true, shiftKey: true });
  await settle();
  expect(row(root, "r2").hidden).toBe(false);

  press(inst, "ArrowRight");
  press(inst, "º", { code: "Digit0", metaKey: true, altKey: true });
  await settle();
  expect(col(root, "c2").hidden).toBe(true);
  expect(inst.selection.anchor.col).toBe("c3");

  press(inst, "ArrowLeft", { shiftKey: true });
  press(inst, ")", { code: "Digit0", metaKey: true, shiftKey: true });
  await settle();
  expect(col(root, "c2").hidden).toBe(false);
});

// Bug: the header menu had no Hide item, or its Unhide item named rows that were not hidden.
test("the row header menu hides rows and offers Unhide for the hidden rows a span holds", async () => {
  const { root, inst } = await start();
  header(inst, "data-row", 1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 60 }));
  await settle();
  expect(menuItem(inst, "hide-rows").textContent).toBe("Hide row 2");
  expect(menuItem(inst, "unhide-rows")).toBeNull();
  menuItem(inst, "hide-rows").click();
  await settle();
  expect(row(root, "r2").hidden).toBe(true);

  header(inst, "data-row", 0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  header(inst, "data-row", 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  header(inst, "data-row", 0).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 30 }));
  await settle();
  expect(menuItem(inst, "unhide-rows").textContent).toBe("Unhide row 2");
  menuItem(inst, "unhide-rows").click();
  await settle();
  expect(row(root, "r2").hidden).toBe(false);
});

// Bug: a hidden column left no mark on the header, so nobody could find or show it again.
test("a hidden column gets an unhide arrow on its header line that shows it again", async () => {
  const { root, inst } = await start();
  header(inst, "data-col", 1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 150, clientY: 10 }));
  await settle();
  expect(menuItem(inst, "hide-cols").textContent).toBe("Hide column B");
  menuItem(inst, "hide-cols").click();
  await settle();
  expect(col(root, "c2").hidden).toBe(true);

  const arrow = inst.overlays.shadow.querySelector('[data-unhide="cols"]');
  expect(arrow.getAttribute("aria-label")).toBe("Unhide column B");
  arrow.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await settle();
  expect(col(root, "c2").hidden).toBe(false);
  expect(inst.overlays.shadow.querySelector('[data-unhide="cols"]')).toBeNull();
});

// Bug: hiding every row left a tab nobody could select or type in.
test("hiding every row is refused with a notice and nothing changes", async () => {
  const { root, inst } = await start();
  header(inst, "data-row", 0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  header(inst, "data-row", 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  press(inst, "ª", { code: "Digit9", metaKey: true, altKey: true });
  await settle();
  expect([...root.querySelectorAll("tr")].some((tr) => tr.hidden)).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Keep at least one row showing.");
});

// Bug: hiding a span that held a row a filter hid saved that row as hidden, so it stayed hidden for
// every coworker, and here after the filter was cleared.
test("hiding rows around a row a filter hid leaves that row to the filter", async () => {
  const { root, inst } = await start(BOOK(FIVE));
  const { setFilteredRows } = await import("../../../src/sheet/geometry.js");
  setFilteredRows(root.querySelector("table[grid]"), new Set(["r2"]));
  header(inst, "data-row", 0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  header(inst, "data-row", 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  press(inst, "ª", { code: "Digit9", metaKey: true, altKey: true });
  await settle();
  expect(["r1", "r2", "r3"].map((id) => row(root, id).hidden)).toEqual([true, false, true]);

  press(inst, "z", { metaKey: true });
  await settle();
  expect(["r1", "r2", "r3"].map((id) => row(root, id).hidden)).toEqual([false, false, false]);
});

// Bug: a copy left out the rows and columns hidden by hand while a paste wrote a solid block, so
// every value right of a hidden column landed one column to the left, in the hidden one, and
// replaced what it held. Google Sheets copies what a person hid and leaves out only rows a filter hid.
test("a copy keeps the rows and the columns hidden by hand, leaves out the rows a filter hid, and pastes each value in its own column", async () => {
  const { root, inst } = await start(BOOK(FIVE));
  press(inst, "ArrowDown");
  press(inst, "ª", { code: "Digit9", metaKey: true, altKey: true });
  await settle();
  press(inst, "ArrowRight");
  press(inst, "º", { code: "Digit0", metaKey: true, altKey: true });
  await settle();
  const { setFilteredRows } = await import("../../../src/sheet/geometry.js");
  setFilteredRows(root.querySelector("table[grid]"), new Set(["r3"]));
  expect([row(root, "r2").hidden, col(root, "c2").hidden]).toEqual([true, true]);

  header(inst, "data-row", 0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  header(inst, "data-row", 2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  const clip = clipboard(inst);
  const store = clip("copy");
  expect(store["text/plain"]).toBe("1\t100\t3\r\n4\t8\t9");

  press(inst, "ArrowDown");
  expect(inst.selection.anchor).toEqual({ row: "r4", col: "c1" });
  clip("paste");
  await settle();
  expect([texts(root, "r4"), texts(root, "r5"), texts(root, "r3")]).toEqual([["1", "100", "3"], ["4", "8", "9"], ["5", "6", "7"]]);
});

// Bug: a cut across a hidden column moved the cells around it and left the hidden one behind, so at
// the paste the value right of it landed in the hidden column and replaced what was there.
test("a cut and paste across a hidden column moves the hidden cells with the rest", async () => {
  const { root, inst } = await start(BOOK(FIVE));
  press(inst, "ArrowRight");
  press(inst, "º", { code: "Digit0", metaKey: true, altKey: true });
  await settle();
  press(inst, "ArrowLeft");
  press(inst, "ArrowRight", { shiftKey: true });
  const clip = clipboard(inst);
  clip("cut");
  press(inst, "ArrowDown");
  press(inst, "ArrowDown");
  press(inst, "ArrowDown");
  clip("paste");
  await settle();

  expect(texts(root, "r4")).toEqual(["1", "100", "3"]);
  expect(texts(root, "r1").join("")).toBe("");
  expect(col(root, "c2").hidden).toBe(true);
});
