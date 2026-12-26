/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

// A command over a selection leaves the rows a filter hides alone. Bug: deleting, pasting, sorting
// and formatting changed them too, and nobody saw it until the filter was cleared.

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 6; i++) await turn();
};

const POS = ["V", "l", "t", "v", "x", "z"];
const cell = (v) => (v === null ? "<td></td>" : typeof v === "number" ? `<td n v="${v}">${v}</td>` : v.startsWith("=") ? `<td f="${v}"></td>` : `<td>${v}</td>`);
const BOOK = (rows) => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup>${rows[0].map((_, c) => `<col data-id="c${c + 1}" data-pos="${POS[c]}">`).join("")}</colgroup>
<tbody>
${rows.map((row, r) => `<tr data-id="r${r + 1}" data-pos="${POS[r]}">${row.map(cell).join("")}</tr>`).join("\n")}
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

// `hidden` names the rows a filter hides.
async function start(rows, hidden = []) {
  jest.resetModules();
  window.sessionStorage.clear();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = BOOK(rows);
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
  const table = root.querySelector("table[grid]");
  if (hidden.length > 0) (await import("../../../src/sheet/geometry.js")).setFilteredRows(table, new Set(hidden));
  return { root, inst, grid: window.Sap.grid(table) };
}


const press = (inst, key, opts = {}) =>
  inst.editor.textarea.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...opts }));
const command = (inst, id) => inst.chrome.topShadow.querySelector(`[data-command="${id}"]`).click();
const menuItem = (inst, id) => inst.chrome.topShadow.querySelector(`[data-menu-item="${id}"]`);
const header = (inst, attr, i) => inst.overlays.shadow.querySelector(`[${attr}="${i}"]`);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...opts }));
const rowsOf = (root) => [...root.querySelectorAll("tbody tr")].map((tr) => [...tr.cells].map((td) => td.getAttribute("f") ?? td.textContent));
const styles = (root, c = 0) => [...root.querySelectorAll("tbody tr")].map((tr) => tr.cells[c].getAttribute("style") ?? "");
const select = (inst, from, to) => {
  for (let i = 0; i < from[0]; i++) press(inst, "ArrowDown");
  for (let i = 0; i < from[1]; i++) press(inst, "ArrowRight");
  for (let i = 0; i < to[0]; i++) press(inst, "ArrowDown", { shiftKey: true });
  for (let i = 0; i < to[1]; i++) press(inst, "ArrowRight", { shiftKey: true });
};
const clip = (inst, type, data = {}) => {
  const store = { ...data };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (kind) => store[kind] ?? "", setData: (kind, value) => { store[kind] = value; } } });
  inst.editor.textarea.dispatchEvent(event);
  return store;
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

test("deleting rows keeps the hidden ones between them, and the menu counts what goes", async () => {
  const { root, inst } = await start([["Name"], ["Ada"], ["Ben"], ["Cy"], ["Dee"]], ["r3", "r5"]);
  mouse(header(inst, "data-row", 1), "mousedown");
  mouse(header(inst, "data-row", 3), "mousedown", { shiftKey: true });
  mouse(header(inst, "data-row", 1), "contextmenu", { clientX: 20, clientY: 60 });
  await settle();
  expect(menuItem(inst, "delete-rows").textContent).toContain("Delete 2 rows");
  menuItem(inst, "delete-rows").click();
  await settle();
  expect(rowsOf(root)).toEqual([["Name"], ["Ben"], ["Dee"]]);
  command(inst, "undo");
  await settle();
  expect(rowsOf(root)).toEqual([["Name"], ["Ada"], ["Ben"], ["Cy"], ["Dee"]]);
});

// Bug: with only hidden rows chosen the command wrote a delete of no rows, and the engine's refusal
// was shown to the person.
test("deleting when every chosen row is hidden does nothing, and the menu says so", async () => {
  const { root, inst } = await start([["Name"], ["Ada"], ["Ben"], ["Cy"]], []);
  mouse(header(inst, "data-row", 1), "mousedown");
  mouse(header(inst, "data-row", 2), "mousedown", { shiftKey: true });
  const { setFilteredRows } = await import("../../../src/sheet/geometry.js");
  setFilteredRows(root.querySelector("table[grid]"), new Set(["r2", "r3"]));
  press(inst, "-", { ctrlKey: true, altKey: true });
  await settle();
  expect(rowsOf(root)).toEqual([["Name"], ["Ada"], ["Ben"], ["Cy"]]);
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  mouse(header(inst, "data-row", 1), "contextmenu", { clientX: 20, clientY: 60 });
  await settle();
  expect(menuItem(inst, "delete-rows").disabled || menuItem(inst, "delete-rows").getAttribute("aria-disabled") === "true").toBe(true);
});

test("a copied block lands on the rows in sight, each formula moved to its own row, in one undo step", async () => {
  const before = [[10, "=A1*2", null], [20, "keep", "keep"], [30, "=A3*2", null], [40, "=A4*2", null]];
  const { root, inst } = await start(before, ["r2"]);
  select(inst, [0, 1], [2, 0]);
  const copied = clip(inst, "copy");
  press(inst, "ArrowUp");
  press(inst, "ArrowUp");
  press(inst, "ArrowRight");
  clip(inst, "paste", copied);
  await settle();
  expect(rowsOf(root).map((row) => row[2])).toEqual(["=B1*2", "keep", "=B3*2", "=B4*2"]);
  command(inst, "undo");
  await settle();
  expect(rowsOf(root).map((row) => row[2] ?? "")).toEqual(["", "keep", "", ""]);
});

test("one copied formula fills the rows in sight of a larger selection", async () => {
  const { root, inst } = await start([[10, "=A1*2"], [20, "keep"], [30, null], [40, null]], ["r2"]);
  select(inst, [0, 1], [0, 0]);
  const copied = clip(inst, "copy");
  press(inst, "ArrowDown");
  press(inst, "ArrowDown", { shiftKey: true });
  clip(inst, "paste", copied);
  await settle();
  expect(rowsOf(root).map((row) => row[1])).toEqual(["=A1*2", "keep", "=A3*2", "=A4*2"]);
});

test("pasted text passes over hidden rows and goes on past the last row", async () => {
  const { root, inst } = await start([["a"], ["keep"], ["c"]], ["r2"]);
  clip(inst, "paste", { "text/plain": "1\n2\n3\n4" });
  await settle();
  expect(rowsOf(root).map((row) => row[0])).toEqual(["1", "keep", "2", "3", "4"]);
});

test("formulas and styles from Google Sheets land beside their own text", async () => {
  const { root, inst } = await start([[1, null], [2, "keep"], [3, null]], ["r2"]);
  press(inst, "ArrowRight");
  clip(inst, "paste", {
    "text/plain": "x\n9",
    "text/html": '<google-sheets-html-origin><table><tr><td>x</td></tr><tr><td style="font-weight:bold" data-sheets-formula="=R[0]C[-1]*3">9</td></tr></table>',
  });
  await settle();
  expect(rowsOf(root).map((row) => row[1])).toEqual(["x", "keep", "=A3*3"]);
  expect(styles(root, 1)).toEqual(["", "", expect.stringContaining("bold")]);
});

test("cut cells move to the rows in sight", async () => {
  const { root, inst } = await start([["a", null], ["keep", "keep"], ["b", null]], ["r2"]);
  select(inst, [0, 0], [1, 0]);
  const cut = clip(inst, "cut");
  press(inst, "ArrowRight");
  clip(inst, "paste", cut);
  await settle();
  expect(rowsOf(root)).toEqual([["", "a"], ["keep", "keep"], ["", "b"]]);
});

test("formatting changes the rows in sight, with one border around them all", async () => {
  const { root, inst, grid } = await start([["a"], ["b"], ["c"], ["d"]], ["r2"]);
  select(inst, [0, 0], [2, 0]);
  command(inst, "bold");
  await settle();
  expect(styles(root).map((style) => style.includes("bold"))).toEqual([true, false, true, true]);
  command(inst, "undo");
  await settle();
  expect(styles(root)).toEqual(["", "", "", ""]);

  const { applyBorder } = await import("../../../src/sheet/format-commands.js");
  const hidden = (r) => r === 1;
  const view = { rows: ["r1", "r2", "r3", "r4"], cols: ["c1"], rowFiltered: hidden, cell: (r, c) => grid.cell(`A${r + 1}`) };
  applyBorder(grid, view, { tab: "s1", anchor: { row: "r1", col: "c1" }, focus: { row: "r4", col: "c1" } }, "outer");
  const edges = styles(root).map((style) => ["top", "right", "bottom", "left"].filter((side) => style.includes(`border-${side}`)));
  expect(edges).toEqual([["top", "right", "left"], [], ["right", "left"], ["right", "bottom", "left"]]);
});

// Bug: each run of rows between hidden ones was a write of its own, and every write reads the table
// again, so bold on a filtered list of 800 rows took more than a minute.
test("formatting a filtered selection is one write however many rows are hidden between", async () => {
  const { root, inst, grid } = await start([["a"], ["b"], ["c"], ["d"], ["e"], ["f"]], ["r2", "r4"]);
  const sent = jest.spyOn(grid, "dispatch");
  select(inst, [0, 0], [3, 0]);
  command(inst, "bold");
  await settle();
  expect(sent.mock.calls.map(([action]) => action.t)).toEqual(["format"]);
  expect(styles(root).map((style) => style.includes("bold"))).toEqual([true, false, true, false, true, true]);
});

// Bug: text pasted into a filtered list was one write for each run of rows in sight, so 1,600 lines
// took more than a minute.
test("text pasted between hidden rows is one write", async () => {
  const { root, inst, grid } = await start([["a"], ["keep"], ["c"], ["keep"], ["e"]], ["r2", "r4"]);
  const writes = [];
  grid.on("change", ({ source, action }) => source === "api" && writes.push(action.t));
  clip(inst, "paste", { "text/plain": "1\t=1+1\n2\n3" });
  await settle();
  expect(writes).toEqual(["set"]);
  expect(rowsOf(root).map((row) => row[0])).toEqual(["1", "keep", "2", "keep", "3"]);
  expect(grid.cell("B1").content).toEqual({ f: "=1+1" });
});

test("dragging a row's edge sizes the selected rows in sight in one step", async () => {
  const { root, inst } = await start([["a"], ["keep"], ["c"], ["d"]], ["r2"]);
  mouse(header(inst, "data-row", 0), "mousedown");
  mouse(window, "mouseup");
  mouse(header(inst, "data-row", 2), "mousedown", { shiftKey: true });
  mouse(window, "mouseup");
  mouse(header(inst, "data-row-resize", 2), "mousedown", { clientY: 100 });
  mouse(window, "mousemove", { clientY: 130 });
  mouse(window, "mouseup", { clientY: 130 });
  await settle();
  const sized = () => [...root.querySelectorAll("tbody tr")].map((tr) => tr.hasAttribute("style") || tr.hasAttribute("height") || tr.hasAttribute("h"));
  expect(sized()).toEqual([true, false, true, false]);
  command(inst, "undo");
  await settle();
  expect(sized()).toEqual([false, false, false, false]);
});

// Bug: inserting checkboxes wrote FALSE into the empty cells of hidden rows too.
test("checkboxes leave the hidden rows' cells empty", async () => {
  const { inst, grid } = await start([[null], [null], [null]], ["r2"]);
  select(inst, [0, 0], [1, 0]);
  command(inst, "checkbox");
  await settle();
  expect(["A1", "A2", "A3"].map((ref) => grid.cell(ref).content)).toEqual([false, null, false]);
});

// Bug: the rows above the merged cell were overwritten before the paste stopped at it.
test("pasted rows that would land inside a merged cell write nothing", async () => {
  const { root, inst, grid } = await start([["a", null], ["keep", null], ["c", null], ["d", null]], ["r2"]);
  grid.merge("A4:B4");
  const before = rowsOf(root);
  clip(inst, "paste", { "text/plain": "1\t2\n3\t4\n5\t6" });
  await settle();
  expect(rowsOf(root)).toEqual(before);
  expect(inst.chrome.noticeBar.textContent).toContain("This paste would split merged cells. Unmerge them first.");
});

// Bug: a browser's plain text of a web table leaves no gap where a merged heading reaches, so values
// moved a column to the left of their colors.
test("a web table with merged headings pastes each value beside its color", async () => {
  const { root, inst } = await start([[null, null, null], [null, null, null]]);
  clip(inst, "paste", {
    "text/plain": "Region\tSales\nQ1\tQ2",
    "text/html": '<table><tr><th rowspan="2">Region</th><th colspan="2">Sales</th></tr><tr><td> Q1 </td><td style="color:#ff0000">Q2</td></tr></table>',
  });
  await settle();
  expect(rowsOf(root).map(([a, b = "", c = ""]) => [a, b, c])).toEqual([["Region", "Sales", ""], ["", "Q1", "Q2"]]);
  expect(root.querySelectorAll("tbody tr")[1].cells[2].getAttribute("style")).toContain("#ff0000");
});

test("cells are not merged across a hidden row", async () => {
  const { root, inst } = await start([["a"], ["keep"], [null]], ["r2"]);
  select(inst, [0, 0], [1, 0]);
  command(inst, "merge");
  await settle();
  expect(rowsOf(root)).toEqual([["a"], ["keep"], [""]]);
  expect(root.querySelector("td[rowspan]")).toBeNull();
  expect(inst.chrome.noticeBar.textContent).toContain("Can't merge cells across rows your filter hides.");
});

// Bug: the panel sorted every column of the tab, so a table beside the filtered one was scrambled.
test("sorting from the filter panel moves the filter's own columns and the rows in sight, and undoes", async () => {
  const before = [["Name", "n", null, "Budget"], ["Cy", 3, null, "Rent"], ["Bo", 9, null, "Water"], ["Ada", 1, null, "Food"], ["Ben", 2, null, "Total"]];
  const { root, inst } = await start(before);
  const shown = rowsOf(root);
  command(inst, "filter");
  await settle();
  (await import("../../../src/sheet/geometry.js")).setFilteredRows(root.querySelector("table[grid]"), new Set(["r3"]));
  inst.overlays.shadow.querySelector('[data-filter-col="0"]').click();
  await settle();
  inst.chrome.topShadow.querySelector("[data-filter-sort-asc]").click();
  await settle();
  expect(rowsOf(root)).toEqual([["Name", "n", "", "Budget"], ["Ada", "1", "", "Rent"], ["Bo", "9", "", "Water"], ["Ben", "2", "", "Food"], ["Cy", "3", "", "Total"]]);
  command(inst, "undo");
  await settle();
  expect(rowsOf(root)).toEqual(shown);
});

// Bug: a sort of the filter's columns alone left a merged cell where it was and moved the text out of it.
test("sorting from the filter panel refuses to pull a merged cell apart", async () => {
  const { root, inst, grid } = await start([["Name", null, null, "Note"], ["Cy", null, null, "x"], ["Bo", null, null, "y"], ["Ada", null, null, "z"]]);
  grid.merge("A2:B2");
  const before = rowsOf(root);
  command(inst, "filter");
  await settle();
  inst.overlays.shadow.querySelector('[data-filter-col="0"]').click();
  await settle();
  inst.chrome.topShadow.querySelector("[data-filter-sort-asc]").click();
  await settle();
  expect(rowsOf(root)).toEqual(before);
  expect(inst.chrome.noticeBar.textContent).toContain("Sort can't move merged cells. Unmerge them first.");
});

// Bug: the fill read the hidden rows between the ones it filled from, so their values came out below.
test("a fill goes on from the rows in sight, and each formula moves to its own row", async () => {
  const { root, grid } = await start([[10, "=A1*2"], [999, "keep"], [20, "=A3*2"], ["keep", "keep"], [null, null], [null, null]], ["r2", "r4"]);
  const { executeFill } = await import("../../../src/sheet/fill.js");
  const hidden = (r) => r === 1 || r === 3;
  const view = { rows: ["r1", "r2", "r3", "r4", "r5", "r6"], cols: ["c1", "c2"], rowHidden: hidden, cell: (r, c) => grid.cell(`${"AB"[c]}${r + 1}`) };
  executeFill(grid, view, { top: 0, left: 0, bottom: 2, right: 1 }, { top: 3, left: 0, bottom: 5, right: 1 }, { fmtKind: window.Sap.grid.fmtKind, tokenize: window.Sap.grid.tokenize });
  expect(rowsOf(root)).toEqual([["10", "=A1*2"], ["999", "keep"], ["20", "=A3*2"], ["keep", "keep"], ["30", "=A5*2"], ["40", "=A6*2"]]);
});

// Bug: a row a filter hid came into sight when it was frozen, and commands still passed it over.
test("a frozen row is in sight, whatever the filter says", async () => {
  const { root, inst, grid } = await start([["Name"], ["Ada"], ["Ben"]]);
  const { filteredRows, setFilteredRows } = await import("../../../src/sheet/geometry.js");
  grid.freeze({ rows: 2, cols: 0 });
  await settle();
  setFilteredRows(root.querySelector("table[grid]"), new Set(["r2", "r3"]));
  expect([...filteredRows(root.querySelector("table[grid]"))]).toEqual(["r3"]);
});

// Bug: a formula that shows nothing on a row past the last one was refused, after the values were
// written, so every formula of the paste was lost.
test("Google formulas past the last row add it, also when the last one shows nothing", async () => {
  const { root, inst } = await start([[1, null], [2, null]]);
  press(inst, "ArrowRight");
  clip(inst, "paste", {
    "text/plain": "2\n4\n",
    "text/html": '<google-sheets-html-origin><table><tr><td data-sheets-formula="=R[0]C[-1]*2">2</td></tr><tr><td data-sheets-formula="=R[0]C[-1]*2">4</td></tr><tr><td data-sheets-formula="=IF(R[0]C[-1]=&quot;&quot;,&quot;&quot;,1)"></td></tr></table>',
  });
  await settle();
  expect(rowsOf(root).map((row) => row[1])).toEqual(["=A1*2", "=A2*2", '=IF(A3="","",1)']);
});

// Bug: a typed "$15" or a date was not a number to the filter, so every row was hidden.
test("a filter's number condition reads an amount as a cell does", async () => {
  const { root, inst } = await start([["Cost"], [10], [20], [15]]);
  command(inst, "filter");
  await settle();
  inst.overlays.shadow.querySelector('[data-filter-col="0"]').click();
  await settle();
  const panel = inst.chrome.topShadow.querySelector("[data-filter-panel]");
  const condition = panel.querySelector("[data-filter-condition]");
  condition.value = "gte";
  condition.dispatchEvent(new Event("change", { bubbles: true }));
  const arg = panel.querySelector("[data-filter-arg]");
  arg.value = "$15";
  arg.dispatchEvent(new Event("input", { bubbles: true }));
  panel.querySelector("[data-filter-apply]").click();
  await settle();
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  expect([...filteredRows(root.querySelector("table[grid]"))]).toEqual(["r2"]);
});
