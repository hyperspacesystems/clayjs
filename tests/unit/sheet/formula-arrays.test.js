/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

const BOOK = (b1 = "<td></td>", r2 = "<td></td><td></td>") => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td></td>${b1}</tr>
<tr data-id="r2" data-pos="l">${r2}</tr>
<tr data-id="r3" data-pos="t"><td></td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

function installAdoptedStyleSheets() {
  let adopted = [];
  window.CSSStyleSheet = class {
    constructor() {
      this.text = "";
    }
    replaceSync(text) {
      this.text = text;
    }
  };
  Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, get: () => adopted, set: (next) => { adopted = next; } });
}

async function start(body = BOOK()) {
  jest.resetModules();
  window.sessionStorage.clear();
  delete window.Sap;
  delete window.sapPlugins;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = body;
  installAdoptedStyleSheets();
  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { sheetHooks, startShell } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  await import("../../helpers/sheet-parts.js");
  const { startInterface } = await import("../../../src/sheet/interface.js");
  let ui = null;
  const shell = startShell({ windowOptions: { schedule: (fn) => fn() } });
  const books = ownWorkbooks({ onRebuild: () => { shell.restart(); ui?.restart(); } });
  await books.ready;
  sheetHooks.bookOf = (root) => books.books.get(root) ?? null;
  Sap.mount();
  await turn();
  const root = document.querySelector("[sheet-workbook]");
  ui = startInterface({ shell, platform: "MacIntel" });
  return { Sap, ui, inst: ui.of(root) };
}

const tableOf = () => document.querySelector('section[data-id="s1"] table[grid]');
const rows = () => tableOf().querySelectorAll("tbody tr").length;
const shown = (Sap, ref) => Sap.grid(tableOf()).cell(ref).text;
const press = (field, key, init = {}) => field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init }));
function enter(textarea, text) {
  textarea.focus();
  textarea.value = text;
  textarea.setSelectionRange(text.length, text.length);
  textarea.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  press(textarea, "Enter");
}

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

// Bug: an array longer than the tab showed #REF!, where Sheets adds the rows it needs.
test("an array that needs more rows adds them silently, and one undo takes back the formula and the rows", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  enter(textarea, "=SEQUENCE(5)");
  expect(rows()).toBe(5);
  expect([shown(Sap, "A1"), shown(Sap, "A5")]).toEqual(["1", "5"]);

  press(textarea, "z", { metaKey: true });
  expect(rows()).toBe(3);
  expect(shown(Sap, "A1")).toBe("");
  ui.dispose();
});

// Bug: growth on every write grew a tab whenever any edit ran, for an array nobody touched.
test("an array already short when the page opened, or one past the limit, grows nothing", async () => {
  const { Sap, ui, inst } = await start(BOOK('<td f="=SEQUENCE(9)">#REF!</td>'));
  const textarea = inst.editor.textarea;
  enter(textarea, "x");
  expect([rows(), shown(Sap, "A1"), shown(Sap, "B1")]).toEqual([3, "x", "#REF!"]);

  enter(textarea, "=SEQUENCE(20000)");
  expect([rows(), shown(Sap, "A2")]).toEqual([3, "#REF!"]);
  ui.dispose();
});

// Bug: a formula error showed only its code, so nobody knew which cell was in the way or what to do;
// then its fix named one cell and cleared every typed cell in the array's area.
test("the error card says why an array is blocked, says how many cells its fix clears, and clears them in one undo step", async () => {
  const { Sap, ui, inst } = await start(BOOK("<td>x</td>", "<td></td><td>y</td>"));
  const textarea = inst.editor.textarea;
  enter(textarea, "=SEQUENCE(2,2)");
  press(textarea, "ArrowUp");
  const notice = () => inst.chrome.topShadow.querySelector("[data-sheet-notice-action]");
  await turn();
  await turn();
  const bar = notice()?.parentElement;
  expect(bar?.textContent).toContain("Cells the results need already hold something, such as B1.");
  expect(notice().textContent).toBe("Clear 2 cells");

  notice().click();
  expect([shown(Sap, "A1"), shown(Sap, "B1"), shown(Sap, "A2"), shown(Sap, "B2")]).toEqual(["1", "2", "3", "4"]);
  press(textarea, "z", { metaKey: true });
  expect([shown(Sap, "A1"), shown(Sap, "B1"), shown(Sap, "B2")]).toEqual(["#REF!", "x", "y"]);
  ui.dispose();
});

// Bug: with only another array's results in the way, the card offered a fix that cleared nothing.
test("the error card offers no fix when only another array's results are in the way", async () => {
  const { ui, inst } = await start(BOOK('<td f="=SEQUENCE(3)"></td>'));
  const textarea = inst.editor.textarea;
  press(textarea, "ArrowDown");
  enter(textarea, "=SEQUENCE(1,2)");
  press(textarea, "ArrowUp");
  await turn();
  await turn();
  const action = inst.chrome.topShadow.querySelector("[data-sheet-notice-action]");
  expect(action.parentElement.textContent).toContain("Another formula already fills cells the results need, such as B2.");
  expect(action.style.display).toBe("none");
  ui.dispose();
});

test("the error card of an array past the tab's edge adds the rows it names", async () => {
  const { Sap, ui, inst } = await start(BOOK('<td f="=SEQUENCE(5,1,1,1)">#REF!</td>'));
  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  await turn();
  await turn();
  const action = inst.chrome.topShadow.querySelector("[data-sheet-notice-action]");
  expect(action.parentElement.textContent).toContain("The results need 2 rows more than this tab has.");
  expect(action.textContent).toBe("Add 2 rows");
  action.click();
  expect([rows(), shown(Sap, "B5")]).toEqual([5, "5"]);
  ui.dispose();
});

// Guards: the card adds rows only up to the limit an array grows by itself. Bug: "Add 19997 rows"
// inserted every row in one click, so =SEQUENCE(100000) could add 100,000 rows to the page.
test("the error card of an array past the limit an array grows by offers no rows to add", async () => {
  const { ui, inst } = await start(BOOK('<td f="=SEQUENCE(20000)">#REF!</td>'));
  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  await turn();
  await turn();
  const action = inst.chrome.topShadow.querySelector("[data-sheet-notice-action]");
  expect(action.parentElement.textContent).toContain("The results need 19997 rows more than this tab has, more than Sheet adds at once.");
  expect([action.style.display, rows()]).toEqual(["none", 3]);
  ui.dispose();
});

// Two tabs: Inputs!A1 holds 2, and Summary!A1 lists that many numbers on a tab of 2 rows.
const LINKED = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Inputs</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td n v="2">2</td></tr></tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Summary</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td f="=SEQUENCE(Inputs!A1)" n v="1">1</td></tr><tr data-id="r2" data-pos="l"><td spill n v="2">2</td></tr></tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

// Guards: an edit that grows an array on another tab undoes and redoes on both tabs. Bug: the step
// kept the other tab's added rows under the edited tab, so redo set Inputs!A1 again but left Summary
// two rows short, showing #REF!.
test("an edit that grows an array on another tab undoes and redoes both tabs", async () => {
  const { Sap, ui, inst } = await start(LINKED());
  const textarea = inst.editor.textarea;
  const summary = () => document.querySelector('section[data-id="s2"] table[grid]');
  const state = () => [Sap.grid(tableOf()).cell("A1").text, summary().querySelectorAll("tbody tr").length, Sap.grid(summary()).cell("A1").text, Sap.grid(summary()).cell(`A${summary().querySelectorAll("tbody tr").length}`).text];
  enter(textarea, "4");
  expect(state()).toEqual(["4", 4, "1", "4"]);
  press(textarea, "z", { metaKey: true });
  expect(state()).toEqual(["2", 2, "1", "2"]);
  press(textarea, "z", { metaKey: true, shiftKey: true });
  expect(state()).toEqual(["4", 4, "1", "4"]);
  ui.dispose();
});

function clipEvent(type, data = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (kind) => data[kind] ?? "", setData: () => {} } });
  return event;
}

// Bug: a cell an array fills has no content, so copying array results and pasting them gave blanks;
// copied as values, they would block the array when its formula is copied with them.
test("array results copy as their values, and a copy that holds the array's formula fills again where it lands", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf());
  const copy = () => {
    const data = {};
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { setData: (kind, value) => { data[kind] = value; } } });
    textarea.dispatchEvent(event);
    return data;
  };
  const toB1 = () => ["ArrowRight", "ArrowUp", "ArrowUp", "ArrowUp"].forEach((key) => press(textarea, key));
  enter(textarea, "=SEQUENCE(3)");
  press(textarea, "ArrowDown", { shiftKey: true });
  const results = copy();
  toB1();
  textarea.dispatchEvent(clipEvent("paste", results));
  expect([grid.cell("B1").content, grid.cell("B2").content]).toEqual([2, 3]);

  press(textarea, "ArrowLeft");
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  const whole = copy();
  toB1();
  textarea.dispatchEvent(clipEvent("paste", whole));
  expect([grid.cell("B1").content, grid.cell("B2").content, grid.cell("B3").content]).toEqual([{ f: "=SEQUENCE(3)" }, null, null]);
  expect([shown(Sap, "B1"), shown(Sap, "B2"), shown(Sap, "B3")]).toEqual(["1", "2", "3"]);
  ui.dispose();
});

// Guards: a cut of an array's results without its formula cell is refused with a notice, and a cut
// of the whole array still goes on the clipboard. Bug: the cut's paste moved the results as blanks,
// so B1 and B2 lost what they held while A2 and A3 kept showing 2 and 3.
test("a cut of part of an array's results is refused with a notice, and the cells it would land on keep their values", async () => {
  const { Sap, ui, inst } = await start(BOOK("<td>keep1</td>", "<td></td><td>keep2</td>"));
  const textarea = inst.editor.textarea;
  const cut = () => {
    const data = {};
    const event = new Event("cut", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { setData: (kind, value) => { data[kind] = value; } } });
    textarea.dispatchEvent(event);
    return data;
  };
  enter(textarea, "=SEQUENCE(3)");
  press(textarea, "ArrowDown", { shiftKey: true });
  const results = cut();
  expect(inst.chrome.topShadow.querySelector("[data-sheet-notice]")?.textContent).toContain("Can't cut part of an array formula's results.");
  ["ArrowRight", "ArrowUp"].forEach((key) => press(textarea, key));
  textarea.dispatchEvent(clipEvent("paste", results));
  expect([shown(Sap, "A2"), shown(Sap, "A3"), shown(Sap, "B1"), shown(Sap, "B2")]).toEqual(["2", "3", "keep1", "keep2"]);

  press(textarea, "ArrowLeft");
  press(textarea, "ArrowUp");
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(cut()["text/plain"].split(/\r?\n/)).toEqual(["1", "2", "3"]);
  ui.dispose();
});

// Bug: a paste from Google Sheets dropped its formulas, and a formula with a function Sheet lacks
// would have been lost with them.
test("a paste from Google Sheets keeps its formulas, and one with an unknown function shows #NAME? with a notice", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const html = '<google-sheets-html-origin><table><tbody><tr><td>2</td><td data-sheets-formula="=R[0]C[-1]*2">4</td></tr><tr><td data-sheets-formula="=GOOGLEFINANCE(&quot;GOOG&quot;)">100</td><td></td></tr></tbody></table>';
  textarea.dispatchEvent(clipEvent("paste", { "text/html": html, "text/plain": "2\t4\n100\t" }));
  const grid = Sap.grid(tableOf());
  expect([grid.cell("B1").content?.f, shown(Sap, "B1")]).toEqual(["=A1*2", "4"]);
  expect([grid.cell("A2").content?.f, shown(Sap, "A2")]).toEqual(['=GOOGLEFINANCE("GOOG")', "#NAME?"]);
  expect(inst.chrome.topShadow.querySelector("[data-sheet-notice]").textContent).toContain("1 pasted formula uses a function Sheet does not have, so it shows #NAME?.");

  press(textarea, "z", { metaKey: true });
  expect([grid.cell("B1").content, grid.cell("A2").content]).toEqual([null, null]);

  // Bug: a whole column stayed in R1C1 and showed #ERROR!, and a formula the converter cannot read
  // replaced the value Google sent with an error, with no notice.
  const columns = '<google-sheets-html-origin><table><tbody><tr><td data-sheets-formula="=SUM(C[1]:C[1])">0</td><td data-sheets-formula="=SUM(R[1]C:R[2])">7</td></tr></tbody></table>';
  textarea.dispatchEvent(clipEvent("paste", { "text/html": columns, "text/plain": "0\t7" }));
  expect([grid.cell("A1").content?.f, grid.cell("B1").content]).toEqual(["=SUM(B:B)", 7]);
  expect(inst.chrome.topShadow.querySelector("[data-sheet-notice]").textContent).toContain("Sheet could not read 1 formula and pasted its value instead.");
  ui.dispose();
});

// Bug: in a decimal-comma region every pasted Google formula was refused ("write the formula as this
// locale does") or lost, because the converted formula, written with "," and ".", went through the
// region's formula reader; a one-cell formula whose result is blank was dropped in every region; and
// one copied formula pasted over several cells repeated its value instead of its formula.
test("Google Sheets formulas paste in a German file, with a blank result, and from one cell over a larger selection", async () => {
  const { Sap, ui, inst } = await start(BOOK().replace("<script", '<script type="application/json" sheet-settings="">{"locale":"de"}</script><script'));
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf());
  const google = (...cells) => `<google-sheets-html-origin><table><tbody>${cells.map((f) => `<tr><td data-sheets-formula="${f.replace(/"/g, "&quot;")}">x</td></tr>`).join("")}</tbody></table>`;
  grid.setRange("A1", [[2], [4]]);
  press(textarea, "ArrowRight");

  textarea.dispatchEvent(clipEvent("paste", { "text/html": google("=ROUND(R[0]C[-1]*1.5, 2)"), "text/plain": "3" }));
  expect([grid.cell("B1").content?.f, grid.get("B1")]).toEqual(["=ROUND(A1*1.5, 2)", 3]);
  expect(inst.chrome.noticeBar.hidden).toBe(true);

  textarea.dispatchEvent(clipEvent("paste", { "text/html": google("=R[0]C[-1]*2", "=R[0]C[-1]*2+0.5"), "text/plain": "4\n8,5" }));
  expect([grid.cell("B1").content?.f, grid.cell("B2").content?.f, grid.get("B2")]).toEqual(["=A1*2", "=A2*2+0.5", 8.5]);

  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  textarea.dispatchEvent(clipEvent("paste", { "text/html": google('=IF(R[0]C[-1]="","",R[0]C[-1]*2)'), "text/plain": "" }));
  expect(grid.cell("B3").content?.f).toBe('=IF(A3="","",A3*2)');

  press(textarea, "ArrowUp");
  press(textarea, "ArrowUp");
  press(textarea, "ArrowDown", { shiftKey: true });
  textarea.dispatchEvent(clipEvent("paste", { "text/html": google("=R[0]C[-1]*10"), "text/plain": "20" }));
  expect([grid.cell("B1").content?.f, grid.cell("B2").content?.f, grid.get("B2")]).toEqual(["=A1*10", "=A2*10", 40]);
  ui.dispose();
});
