/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

const BOOK = (cell = "<td></td>") => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Sheet 1</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V">${cell}<td></td></tr>
<tr data-id="r2" data-pos="l"><td></td><td></td></tr>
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
  Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, get: () => adopted, set: (next) => (adopted = next) });
}

async function start(body, language) {
  jest.resetModules();
  window.sessionStorage.clear();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  delete window.clayEditMode;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = body;
  installAdoptedStyleSheets();
  jest.spyOn(window.navigator, "language", "get").mockReturnValue(language);
  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { startShell } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  await import("../../helpers/sheet-parts.js");
  const { startInterface } = await import("../../../src/sheet/interface.js");
  let ui = null;
  const shell = startShell({ windowOptions: { schedule: (fn) => fn() } });
  const books = ownWorkbooks({ onRebuild: () => (shell.restart(), ui?.restart()) });
  await books.ready;
  Sap.mount();
  await turn();
  const root = document.querySelector("[sheet-workbook]");
  ui = startInterface({ shell, platform: "MacIntel" });
  const textarea = ui.of(root).editor.textarea;
  const grid = Sap.grid(root.querySelector("table"));
  return { root, ui, textarea, grid };
}

const press = (field, key, init = {}) => field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init }));
function typeInto(field, text) {
  field.focus();
  field.value = text;
  field.setSelectionRange(text.length, text.length);
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}
const settings = (root) => root.querySelector("script[sheet-settings]")?.textContent ?? null;

// Two tabs: Sheet 1 holds 1.5 in a row Sheet 2 lacks, and its first column is set to show d/m/yyyy.
const TWO_TABS = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Sheet 1</h2><table grid><colgroup><col data-id="c1" data-pos="V" fmt="d/m/yyyy"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td></td><td></td></tr>
<tr data-id="r3" data-pos="l"><td></td><td n v="1.5">1.5</td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Sheet 2</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="2.5">2.5</td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;
function regionRow(ui, root, textarea) {
  const added = new Map();
  window.clay.menu = { addItem: (item) => added.set(item.id, item), removeItem: (id) => added.delete(id) };
  press(textarea, "ArrowRight");
  return () => added.get("sheet.region").stepper;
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
  jest.useRealTimers();
});

// Guards (design 3.12): a German creator's first entry in a new sheet sets the region first, so
// 1,5 reads as one and a half, and the region is its own undo step. Bug: the new file stays United
// States and 1,5 is stored as text.
test("a German creator's first entry sets the region, as its own undo step", async () => {
  const { root, ui, textarea, grid } = await start(BOOK(), "de-DE");
  typeInto(textarea, "1,5");
  press(textarea, "Enter");
  expect(settings(root)).toBe('{"locale":"de"}');
  expect([grid.get("A1"), grid.cell("A1").text]).toEqual([1.5, "1,5"]);
  press(textarea, "z", { metaKey: true });
  expect([grid.get("A1"), settings(root)]).toEqual([null, '{"locale":"de"}']);
  press(textarea, "z", { metaKey: true });
  expect(settings(root)).toBeNull();
  ui.dispose();
});

// Guards: a file someone already wrote in keeps its region. Bug: a German coworker's first edit
// turns an existing United States file German.
// Bug: in a decimal-comma region an arrow after ";", the region's argument separator, moved the
// selection away instead of adding the cell to the formula.
test("in a German file an arrow picks a reference after ; and after a translated function name", async () => {
  const { ui, textarea } = await start(BOOK().replace("<script", '<script type="application/json" sheet-settings="">{"locale":"de"}</script><script'), "en-US");
  typeInto(textarea, "=SUMME(A1;");
  press(textarea, "ArrowDown");
  expect(textarea.value).toBe("=SUMME(A1;A2");
  press(textarea, "Escape");
  typeInto(textarea, "=ZÄHLENWENN(B1:B2;");
  press(textarea, "ArrowRight");
  expect(textarea.value).toBe("=ZÄHLENWENN(B1:B2;B1");
  press(textarea, "Escape");
  ui.dispose();
});

test("a file with content keeps the United States", async () => {
  const { root, ui, textarea, grid } = await start(BOOK("<td>rent</td>"), "de-DE");
  press(textarea, "ArrowDown");
  typeInto(textarea, "2");
  press(textarea, "Enter");
  expect([settings(root), grid.get("A2")]).toEqual([null, 2]);
  ui.dispose();
});

// Guards: ⌘; types today's date in the file's region and the grid reads it as a date under the
// region's code once Enter stores it. Bug: a German file gets 12/15/2026, which it stores as text.
test("⌘; in a German file types a date the file reads", async () => {
  const { root, ui, textarea, grid } = await start(BOOK().replace("<script", '<script type="application/json" sheet-settings="">{"locale":"de"}</script><script'), "en-US");
  press(textarea, ";", { metaKey: true });
  press(textarea, "Enter");
  expect([typeof grid.get("A1"), grid.cell("A1").fmt]).toEqual(["number", "dd.mm.yyyy"]);
  expect(settings(root)).toBe('{"locale":"de"}');
  ui.dispose();
});

// Guards: ⌘; as the first step in a new file types today's date in its creator's region, opening
// the active cell with it or typing into the open editor; Enter stores it. Bug: the text is made in United States order before the
// creator's region is set, so a new British sheet stores 5 March as 3 May.
test.each([["the active cell", []], ["the editor", ["F2"]]])("⌘; in a new British file types today's date day first, into %s", async (_, keys) => {
  jest.useFakeTimers({ now: new Date(2026, 2, 5, 9, 30), doNotFake: ["hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  const { root, ui, textarea, grid } = await start(BOOK(), "en-GB");
  for (const key of keys) press(textarea, key);
  press(textarea, ";", { metaKey: true });
  press(textarea, "Enter");
  expect([settings(root), grid.get("A1"), grid.cell("A1").fmt, grid.cell("A1").text]).toEqual(['{"locale":"en-GB"}', 46086, "dd/mm/yyyy", "05/03/2026"]);
  ui.dispose();
});

// Guards: a region change undoes from any tab. Bug: the undo looked for the first tab's redrawn
// cells on the tab the person was on, found other rows, and said "Can't undo".
test("a region change made on the second tab undoes there", async () => {
  const { root, ui, textarea, grid } = await start(TWO_TABS(), "en-US");
  const inst = ui.of(root);
  const row = regionRow(ui, root, textarea);
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  row().prev();
  expect(grid.region().tag).toBe("pt-BR");
  press(textarea, "z", { metaKey: true });
  expect([grid.region().tag, grid.cell("B2").text]).toEqual(["en-US", "1.5"]);
  ui.dispose();
});

// Guards: pressing the Region row several times is one step, from the region before the first press
// straight to the one shown, and one undo takes it back. Bug: each press was its own step, so a
// column set to d/m/yyyy in the United States became Australia's date preset on the way and came
// out as dd.mm.yyyy in Germany, and getting back took six undos.
test("pressing the Region row several times is one step from the first region", async () => {
  const { root, ui, textarea, grid } = await start(TWO_TABS(), "en-US");
  const row = regionRow(ui, root, textarea);
  const colFmt = () => root.querySelector('section[data-id="s1"] col[data-id="c1"]').getAttribute("fmt");
  for (let n = 0; n < 12 && grid.region().tag !== "de"; n++) row().next();
  expect([grid.region().tag, row().value, colFmt()]).toEqual(["de", "Germany", "d/m/yyyy"]);
  press(textarea, "z", { metaKey: true });
  expect([grid.region().tag, colFmt()]).toEqual(["en-US", "d/m/yyyy"]);
  press(textarea, "z", { metaKey: true });
  expect(grid.region().tag).toBe("en-US");
  ui.dispose();
});
