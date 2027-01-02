/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const frame = () => new Promise((resolve) => window.requestAnimationFrame(() => setTimeout(resolve, 0)));

const BOOK = `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="3">3</td><td n v="30">30</td></tr>
<tr data-id="r2" data-pos="l"><td n v="4">4</td><td n v="8">8</td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

const PARTS = {
  menus: () => import("../../../src/sheet/parts/menus.js"),
  toolbar: () => import("../../../src/sheet/parts/toolbar.js"),
  formulaBar: () => import("../../../src/sheet/parts/formula-bar.js"),
  tabs: () => import("../../../src/sheet/parts/tabs.js"),
  status: () => import("../../../src/sheet/parts/status.js"),
};
const NAMES = Object.keys(PARTS);

async function start(parts, body = BOOK) {
  jest.resetModules();
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.__clayMutation?._observer?.disconnect();
  for (const key of ["__clayMutation", "Sap", "sapPlugins", "clayEditMode"]) delete window[key];
  window.clay = { ready: new Promise(() => {}) };
  document.body.innerHTML = body;
  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { startShell, sheetHooks } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  for (const name of parts) await PARTS[name]();
  const { startInterface } = await import("../../../src/sheet/interface.js");
  let ui = null;
  const shell = startShell({ windowOptions: { schedule: (fn) => fn() } });
  const books = ownWorkbooks({ onRebuild: () => (shell.restart(), ui?.restart()) });
  sheetHooks.bookOf = (el) => books.books.get(el) ?? null;
  await books.ready;
  Sap.mount();
  await turn();
  ui = startInterface({ shell, platform: "MacIntel" });
  const inst = ui.of(document.querySelector("[sheet-workbook]"));
  await frame();
  return { inst, ui, chrome: inst.chrome, grid: Sap.grid(document.querySelector("table[grid]")) };
}

const press = (field, key, init = {}) =>
  field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init }));
const type = (field, text) => {
  field.value = text;
  field.setSelectionRange(text.length, text.length);
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
};
const settle = async () => {
  for (let i = 0; i < 4; i++) await turn();
  await frame();
};
const cell = (row, col) => document.querySelector(`tr[data-id="r${row}"]`).cells[col - 1];
const shown = (el) => Boolean(el) && el.style.display !== "none" && !el.hidden;

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  window.Sap?.unmount?.();
  delete window.Sap;
  delete window.clay;
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

const SELECTORS = {
  menus: ["topShadow", "[data-sheet-menubar]"],
  toolbar: ["topShadow", '[role="toolbar"]'],
  formulaBar: ["topShadow", "[data-sheet-name-box]"],
  tabs: ["bottomShadow", '[role="tablist"]'],
  status: ["bottomShadow", "[data-sheet-status]"],
};

// Bug: a phone's edit bar kept a cream line above it on a page with its own colors.
test("the phone's edit bar takes the page's border color", async () => {
  window.clayTheme = { tokens: { border: "#3a4452" } };
  const { chrome } = await start(NAMES);
  delete window.clayTheme;
  chrome.setLayout("narrow");
  chrome.setTouch(true);
  chrome.setEditing(true);
  const bar = chrome.nameBox.parentElement;
  expect(bar.style.position).toBe("fixed");
  expect(bar.style.borderTop).toBe("1px solid #3a4452");
});

// Bug: a missing part still drew an empty bar, or the interface called into it and an edit threw.
test.each([[[]], ...NAMES.map((gone) => [NAMES.filter((name) => name !== gone)])])(
  "with only %j loaded, the grid draws those parts alone, and typing, undo and bold work",
  async (parts) => {
    const errors = [];
    const onError = (event) => errors.push(event.error);
    window.addEventListener("error", onError);
    const { inst, chrome, grid } = await start(parts);
    for (const name of NAMES) {
      const [shadow, selector] = SELECTORS[name];
      expect([name, chrome[shadow].querySelector(selector) !== null]).toEqual([name, parts.includes(name)]);
      expect(chrome.has(name)).toBe(parts.includes(name));
    }

    const field = inst.editor.textarea;
    field.focus();
    type(field, "12");
    press(field, "Enter");
    await settle();
    expect(grid.cell("A1").text).toBe("12");
    press(field, "z", { metaKey: true });
    await settle();
    expect(grid.cell("A1").text).toBe("3");

    press(field, "b", { metaKey: true });
    await settle();
    // The Format menu's check mark reads this, with or without a toolbar to draw it.
    expect(chrome.isOn("bold")).toBe(true);
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
  },
);

// Bug: with no toolbar a sort menu or a filter panel had no button to hang from, and
// `anchor.getBoundingClientRect` threw on null.
test("with no toolbar and no menus, a panel hangs from the active cell", async () => {
  const { chrome, inst } = await start(["tabs", "status"]);
  expect(chrome.getButton("sort")).toBe(cell(1, 1));
  press(inst.editor.textarea, "ArrowDown");
  await settle();
  expect(chrome.getButton("filter")).toBe(cell(2, 1));

  chrome.run("sort");
  await settle();
  expect(chrome.topShadow.querySelector("[data-menu-item]")).not.toBeNull();
});

// Bug: a phone's sheet with no toolbar lost its menus, because only More opens them there.
test("on a phone the menu bar gives way to the toolbar's More, and stays when there is no toolbar", async () => {
  const both = await start(["menus", "toolbar"]);
  both.chrome.setLayout("narrow");
  expect(shown(both.chrome.menubar.parentElement)).toBe(false);

  const alone = await start(["menus"]);
  alone.chrome.setLayout("narrow");
  expect(shown(alone.chrome.menubar.parentElement)).toBe(true);
});

// Bug: More on a phone listed File to Help on a page that left the menus out.
test("on a phone More lists the menus only when the page has them", async () => {
  for (const [parts, expected] of [[["toolbar", "menus"], true], [["toolbar"], false]]) {
    const { chrome } = await start(parts);
    chrome.setLayout("narrow");
    chrome.topShadow.querySelector('[data-command="more"]').click();
    await settle();
    expect(chrome.topShadow.querySelector('[data-menu-item="menu-file"]') !== null).toBe(expected);
  }
});

// Bug: a finger's edit docks in the formula bar, so without one it went into a field that is not on
// the page and nothing the person typed was visible.
test("a touch edit on a phone goes into the cell when there is no formula bar", async () => {
  const { chrome } = await start(["toolbar"]);
  chrome.setLayout("narrow");
  chrome.setTouch(true);
  expect(chrome.docked()).toBe(false);
  expect(chrome.formulaInput.isConnected).toBe(false);

  const full = await start(["toolbar", "formulaBar"]);
  full.chrome.setLayout("narrow");
  full.chrome.setTouch(true);
  expect(full.chrome.docked()).toBe(true);
});

// Bug: the save chip sat in the row of tabs, so a tool without tabs never said a save had failed.
test("the bottom row is gone with nothing in it, and comes back for the live room's chip", async () => {
  const { chrome } = await start(["toolbar"]);
  const row = chrome.roomChipSlot.parentElement.parentElement;
  expect(shown(row)).toBe(false);
  const chip = document.createElement("span");
  chrome.setRoomChip(chip);
  expect(shown(row)).toBe(true);
  chrome.setRoomChip(null);
  expect(shown(row)).toBe(false);
});

// Bug: View listed "Formula bar" with a check mark on a page that has none.
test("View offers the formula bar only when the page has one", async () => {
  for (const parts of [["menus", "formulaBar"], ["menus"]]) {
    const { chrome } = await start(parts);
    chrome.topShadow.querySelector('[data-top-menu="View"]').click();
    await settle();
    press(chrome.topShadow.querySelector('[data-menu-item="show"]') ?? chrome.topShadow, "ArrowRight");
    await settle();
    expect(chrome.topShadow.querySelector('[data-menu-item="show-gridlines"]')).not.toBeNull();
    expect(chrome.topShadow.querySelector('[data-menu-item="show-formula-bar"]') !== null).toBe(parts.includes("formulaBar"));
  }
});

const csvFile = (text, name = "orders.csv") => new File([text], name, { type: "text/csv" });
const texts = (grid, ...cells) => cells.map((at) => grid.cell(at).text);
const onlyGrid = () => {
  const tables = [...document.querySelectorAll("table[grid]")];
  expect(tables).toHaveLength(1);
  return window.Sap.grid(tables[0]);
};

// Bug: a page's Open button had only the import dialog, codes lost their zeros, money lost its
// sign, and the sample stayed as a second tab a page without tabs cannot show.
test("openCsv replaces the table with the file in one undo step, and keeps codes and money", async () => {
  const { ui, inst } = await start(["status"]);
  const csv = "sku,price,day\n00123,\"$1,200.50\",2026-12-22\n00124,$80,2026-12-23\n";
  expect(await ui.openCsv(csvFile(csv), { replace: true, headings: true })).toEqual({ ok: true, rows: 3, columns: 3, delimiter: "," });
  await settle();
  const grid = onlyGrid();
  const table = document.querySelector("table[grid]");
  expect(table.tHead.rows).toHaveLength(1);
  expect(table.tHead.textContent).toContain("sku");
  expect([...table.querySelectorAll("col")].map((col) => col.style.width)).toEqual(["64px", "92px", "100px"]);
  expect(texts(grid, "A1", "A2", "B2", "B3")).toEqual(["sku", "00123", "$1,200.50", "$80"]);
  expect(grid.cell("B2").value).toBe(1200.5);
  expect(grid.size).toEqual({ rows: 3, cols: 3 });

  press(inst.editor.textarea, "z", { metaKey: true });
  await settle();
  expect(texts(onlyGrid(), "A1", "B2")).toEqual(["3", "8"]);
});

// Bug: "$0.0035" became $0.00, "3/4" a date, "+1555..." lost its plus and "12.50" its zero, with no word about it.
test("openCsv keeps each value as the file has it, and a stray fraction does not turn its column into text", async () => {
  const { ui } = await start(["status"]);
  const rows = [
    ["who", "rate", "when", "phone", "price", "qty", "day"],
    ["'t Hart", "$0.0035", "2026-01-05 14:30:15", "+15551234567", "12.50", "1", "2026-01-05"],
    ["Bo", "$0.0125", "2026-01-06 09:00:00", "+15551234568", "3.00", "3/4", "2026-01-06"],
    ...[2, 3, 4, 5, 6].map((n) => ["Cy", "$0.0200", "2026-01-07 09:00:00", "+15551234569", "4.25", String(n), "2026-01-07"]),
  ];
  await ui.openCsv(csvFile(rows.map((row) => row.join(",")).join("\n")), { replace: true, headings: true });
  await settle();
  const grid = onlyGrid();
  expect([1, 2, 3].map((r) => [..."ABCDEFG"].map((c) => grid.cell(c + r).text))).toEqual(rows.slice(0, 3));
  expect([grid.cell("E2").value, grid.cell("F2").value, grid.cell("F3").value]).toEqual([12.5, 1, "3/4"]);
  expect(typeof grid.cell("G2").value).toBe("number");
});

// Bug: a bank writes '=… and '+… so a spreadsheet does not run them; the mark was dropped, and the saved CSV held a live formula.
test("openCsv keeps the ' a file puts before = + - @, in columns of words and of numbers", async () => {
  const { ui } = await start(["status"]);
  const rows = [["note", "phone", "qty"], ["'=1+1", "'+15551234567", "1"], ["''quoted", "'@al", "'-5"], ["plain", "x", "3/4"], ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => ["a", "b", String(n)])];
  await ui.openCsv(csvFile(rows.map((row) => row.join(",")).join("\n")), { replace: true, headings: true });
  await settle();
  expect([1, 2, 3].map((r) => texts(onlyGrid(), "A" + (r + 1), "B" + (r + 1), "C" + (r + 1)))).toEqual(rows.slice(1, 4));
});

// Bug: a blank copy takes its region from the browser at its first write, after the file was read
// for the old region, so 1.5 became the date 01.05. in Germany.
test("in a blank file a German browser reads 1.5 in a comma-separated CSV as written, and 1,5 in its own as a number", async () => {
  jest.spyOn(window.navigator, "language", "get").mockReturnValue("de-DE");
  const blank = BOOK.replace(/<td[^>]*>[^<]*<\/td>/g, "");
  let { ui } = await start(["status"], blank);
  await ui.openCsv(csvFile('price,total\n1.5,"$1,200.50"\n12.10,$80\n'), { replace: true });
  await settle();
  expect(onlyGrid().region().tag).toBe("de");
  expect(texts(onlyGrid(), "A2", "A3", "B2", "B3")).toEqual(["1.5", "12.10", "$1,200.50", "$80"]);

  ({ ui } = await start(["status"], blank));
  await ui.openCsv(csvFile("price;qty\n1,5;2\n2,25;3\n"), { replace: true });
  await settle();
  expect(onlyGrid().cell("A2").value).toBe(1.5);
});

test("openCsv takes pasted text, and adds a tab beside the others unless it replaces them", async () => {
  const { ui } = await start(["tabs"]);
  expect((await ui.openCsv({ name: "pasted.csv", text: "a;b\n1;2" })).ok).toBe(true);
  await settle();
  expect(document.querySelectorAll("table[grid]")).toHaveLength(2);
});

// Bug: a file over the limit, or one that is not a CSV, took the table on the page with it.
test("a refused file says why and changes nothing", async () => {
  const { ui, grid } = await start([]);
  const before = document.querySelector("[sheet-workbook]").innerHTML;
  const big = { name: "big.csv", size: 6 * 1024 * 1024, arrayBuffer: () => Promise.reject(new Error("read")) };
  expect(await ui.openCsv(big, { replace: true })).toMatchObject({ ok: false, reason: "too_many_bytes" });
  expect(await ui.openCsv({ name: "cells.csv", text: ",".repeat(200_001) }, { replace: true })).toMatchObject({ ok: false, reason: "too_many_cells" });
  expect(await ui.openCsv({ name: "open.csv", text: 'a,"b\n1,2' }, { replace: true })).toMatchObject({ ok: false, reason: "parse_error" });
  for (const text of ["", "PK\u0003\0\0excel"]) expect(await ui.openCsv({ name: "a.csv", text }, { replace: true })).toMatchObject({ ok: false, reason: "not_csv" });
  expect(document.querySelector("[sheet-workbook]").innerHTML).toBe(before);
  expect(grid.cell("A1").text).toBe("3");
});

test("run starts a command by its id, and answers false for one that cannot run", async () => {
  const { ui, chrome } = await start([]);
  expect(ui.run("nothing-like-this")).toBe(false);
  expect(ui.run("sort")).toBe(true);
  await settle();
  expect(chrome.topShadow.querySelector("[data-menu-item]")).not.toBeNull();
});
