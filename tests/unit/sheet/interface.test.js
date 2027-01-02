/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

// The interface repaints at most once per animation frame; a test reads after the frame ran.
const frame = () =>
  new Promise((resolve) => {
    if (typeof window.requestAnimationFrame !== "function") {
      setTimeout(resolve, 0);
      return;
    }
    window.requestAnimationFrame(() => setTimeout(resolve, 0));
  });

const BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="3">3</td><td n v="30" fmt="0.00 &quot;kg&quot;">30.00 kg</td><td></td></tr>
<tr data-id="r2" data-pos="l"><td n v="4">4</td><td n v="8">8</td><td n v="9">9</td></tr>
<tr data-id="r3" data-pos="t"><td>Note</td><td></td><td></td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Totals</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n f="=Budget!A1*2" v="6">6</td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

const SLICE_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="l"><col data-id="c4" data-pos="l"><col data-id="c5" data-pos="l"><col data-id="c6" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="1">1</td><td n v="2">2</td><td n></td><td n></td><td n></td><td n></td></tr>
<tr data-id="r2" data-pos="l"><td n></td><td n v="3">3</td><td n v="4">4</td><td n></td><td n></td><td n></td></tr>
<tr data-id="r3" data-pos="l"><td n></td><td n v="5">5</td><td n f="=B3*2" v="10">10</td><td n></td><td n></td><td n></td></tr>
<tr data-id="r4" data-pos="l"><td n></td><td n></td><td n></td><td n></td><td n></td><td n></td></tr>
<tr data-id="r5" data-pos="l"><td n></td><td n></td><td n></td><td n></td><td n></td><td n></td></tr>
<tr data-id="r6" data-pos="l"><td n></td><td n></td><td n></td><td n></td><td n></td><td n></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;

function clipEvent(type, data = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const store = { ...data };
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (kind) => store[kind] ?? "",
      setData: (kind, value) => {
        store[kind] = value;
      },
    },
  });
  return event;
}

function selectB2ToC3(textarea) {
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
}

function moveToE5(textarea) {
  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
}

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
  Object.defineProperty(document, "adoptedStyleSheets", {
    configurable: true,
    get: () => adopted,
    set: (next) => {
      adopted = next;
    },
  });
  return () => adopted;
}

async function start(body = BOOK(), interfaceOptions = {}) {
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
  const getAdopted = installAdoptedStyleSheets();

  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { startShell, sheetHooks } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  await import("../../helpers/sheet-parts.js");
  const { startInterface } = await import("../../../src/sheet/interface.js");

  let ui = null;
  const shell = startShell({ windowOptions: { schedule: (fn) => fn() } });
  const books = ownWorkbooks({
    onRebuild: () => {
      shell.restart();
      ui?.restart();
    },
  });
  sheetHooks.bookOf = (el) => books.books.get(el) ?? null;
  await books.ready;
  Sap.mount();
  await turn();

  const root = document.querySelector("[sheet-workbook]");
  const beforeMountHTML = root.outerHTML;
  ui = startInterface({ shell, platform: "MacIntel", ...interfaceOptions });
  const book = books.books.get(root);
  const inst = ui.of(root);
  return { Sap, books, book, root, shell, ui, inst, getAdopted, beforeMountHTML };
}

const tableOf = (id) => document.querySelector(`section[data-id="${id}"] table[grid]`);

function docOf(inner) {
  return new DOMParser().parseFromString(
    `<!doctype html><html><body><main sap plugins="grid"><div items="sheets" sheet-workbook>${inner}</div></main></body></html>`,
    "text/html",
  );
}

function press(field, key, init = {}) {
  field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init }));
}

function pointerEvent(type, init = {}) {
  const Ctor = typeof window.PointerEvent === "function" ? window.PointerEvent : window.Event;
  const event = new Ctor(type, { bubbles: true, cancelable: true, composed: true });
  for (const [key, value] of Object.entries({ pointerType: "touch", isPrimary: true, ...init })) {
    Object.defineProperty(event, key, { configurable: true, get: () => value });
  }
  return event;
}

// A browser sends a tap's compatibility mouse events after the pointer is up.
function clickCell(cell, pointerType) {
  cell.dispatchEvent(pointerEvent("pointerdown", { pointerType, clientX: 10, clientY: 10 }));
  cell.dispatchEvent(pointerEvent("pointerup", { pointerType, clientX: 10, clientY: 10 }));
  cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 10, clientY: 10 }));
  cell.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 10, clientY: 10 }));
  cell.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: 10, clientY: 10 }));
}

function tapMenuItem(item) {
  item.dispatchEvent(pointerEvent("pointerdown", { clientX: 10, clientY: 10 }));
  item.click();
}

const tapCell = (cell) => clickCell(cell, "touch");

function typeInto(field, text) {
  field.focus();
  field.value = text;
  field.setSelectionRange(text.length, text.length);
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

// Keys as a browser delivers them: each goes to the focused element, through open shadow roots, and
// a key the page does not take types its character there.
function typeKeys(text) {
  for (const key of text) {
    let field = document.activeElement;
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
    if (!field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true })) || !("value" in field)) continue;
    const at = field.selectionStart ?? field.value.length;
    field.value = field.value.slice(0, at) + key + field.value.slice(field.selectionEnd ?? at);
    field.setSelectionRange(at + 1, at + 1);
    field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }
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

// Bug: selection highlights, active outlines, tab visibility or editor elements wrote classes, attributes or nodes inside [sheet-workbook].
test("after moves, a cancelled edit, a tab switch and a reference pick, [sheet-workbook]'s innerHTML is unchanged and revision stays 0", async () => {
  const { book, root, ui, inst, beforeMountHTML } = await start();
  expect(book.revision).toBe(0);

  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown", { shiftKey: true });

  // Switch tabs and back.
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]').click();

  // Start formula edit, pick a reference, then cancel with Escape.
  typeInto(textarea, "=SUM(");
  press(textarea, "ArrowDown");
  expect(textarea.value).toBe("=SUM(A2");
  press(textarea, "Escape");

  expect(root.outerHTML).toBe(beforeMountHTML);
  expect(book.revision).toBe(0);

  ui.dispose();
});

// Bug: tabs were shown by toggling hidden/style on section[item] instead of an adopted stylesheet, or listed out of order.
test("the tab strip lists the tabs in page order and switching tabs changes only the adopted stylesheet", async () => {
  const { root, ui, inst } = await start();
  const tabButtons = () => [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')];

  expect(tabButtons().map((b) => b.textContent)).toEqual(["Budget", "Totals"]);
  expect(tabButtons().map((b) => b.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  expect(inst.tabs.sheet.text).toContain('section[item]:not([data-id="s1"]) { display: none }');
  expect(inst.tabs.sheet.text).toContain('h2[bind="name"] { display: none }');

  const beforeSwitch = root.innerHTML;
  tabButtons()[1].click();

  expect(root.innerHTML).toBe(beforeSwitch);
  expect(inst.tabs.sheet.text).toContain('section[item]:not([data-id="s2"]) { display: none }');
  expect(tabButtons().map((b) => b.getAttribute("aria-selected"))).toEqual(["false", "true"]);

  ui.dispose();
});

// Bug: unimplemented toolbar commands (undo, merge on one cell, sort) were clickable without aria-disabled="true".
test("buttons for commands that cannot act or land in later milestones are drawn and disabled with aria-disabled", async () => {
  const { ui, inst } = await start();

  for (const id of ["undo", "redo", "merge"]) {
    const btn = inst.chrome.topShadow.querySelector(`[data-command="${id}"]`);
    expect(btn).not.toBeNull();
    expect(btn.getAttribute("aria-disabled")).toBe("true");
  }
  for (const id of ["number-format", "currency", "bold", "borders", "find", "filter", "checkbox", "chart", "sort"]) {
    const btn = inst.chrome.topShadow.querySelector(`[data-command="${id}"]`);
    expect(btn).not.toBeNull();
    expect(btn.getAttribute("aria-disabled")).toBeNull();
  }
  const addTab = inst.chrome.bottomShadow.querySelector('[data-command="add-tab"]');
  expect(addTab?.getAttribute("aria-disabled")).toBeNull();

  // Chrome mounts outside the scroll box and overlays mount after the workbook, never inside [sheet-workbook].
  const scroller = document.getElementById("scroller");
  expect(scroller.previousElementSibling).toBe(inst.chrome.topHost);
  expect(scroller.nextElementSibling).toBe(inst.chrome.bottomHost);
  expect(inst.overlays.host.parentElement).toBe(scroller);

  ui.dispose();
});

test("the + button makes a tab of 120 rows by 26 columns, room to type around", async () => {
  const { ui, inst } = await start();
  const before = new Set([...document.querySelectorAll("[sheet-workbook] > section")].map((s) => s.getAttribute("data-id")));
  inst.chrome.bottomShadow.querySelector('[data-command="add-tab"]').click();
  await turn();
  const made = [...document.querySelectorAll("[sheet-workbook] > section")].find((s) => !before.has(s.getAttribute("data-id")));
  expect(made).toBeTruthy();
  const table = made.querySelector("table[grid]");
  expect([table.querySelectorAll("tr").length, table.querySelectorAll("col").length]).toEqual([120, 26]);
  ui.dispose();
});

// Bug: after a visitor's "New spreadsheet", "+" failed with "insertSheet is not an action kind":
// the reset wrote a new workbook and the sheet kept the tabs it had built before.
test("after a visitor's New spreadsheet, the + button adds a tab to the new workbook", async () => {
  const { ui } = await start();
  document.head.insertAdjacentHTML("beforeend", '<script type="application/json" clay-new-document="spreadsheet">{}</script>');
  document.addEventListener("clay:newdocument", (event) => {
    event.detail.document.querySelector("[sheet-workbook]").innerHTML =
      '<section item data-id="s1" data-pos="V"><h2 bind="name">Sheet 1</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup><tbody><tr data-id="r1" data-pos="V"></tr></tbody></table></section><script type="application/json" sheet-commit>{"rev":1}</script>';
  }, { once: true });
  const { addVisitorNewDocumentItem } = await import("../../../src/plugins/menu/new-document-item.js");
  const items = new Map();
  addVisitorNewDocumentItem({ addItem: (item) => items.set(item.id, item), removeItem: () => {}, note: () => {} });
  items.get("clay.new").run();
  await turn();
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  const root = document.querySelector("[sheet-workbook]");
  expect([...root.querySelectorAll(":scope > section")].map((s) => s.getAttribute("data-id"))).toEqual(["s1"]);
  ui.of(root).chrome.bottomShadow.querySelector('[data-command="add-tab"]').click();
  await turn();
  expect(root.querySelectorAll(":scope > section").length).toBe(2);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
  window.localStorage.clear();
  ui.dispose();
});

// Bug: restart() after a merge replaced the shown tab's table reset selection to A1 or stayed subscribed only to the dead Grid.
test("restart() after a merge that replaced the shown tab's table keeps the selection by id and subscribes to the new Grid", async () => {
  const { Sap, book, ui, inst } = await start();
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(ui.selection).toEqual({
    tab: "s1",
    anchor: { row: "r2", col: "c2" },
    focus: { row: "r2", col: "c2" },
  });

  const saved = book.serialize({ purpose: "save" });
  const peer = docOf(saved);
  // Insert a new row above r1 in peer's s1 so r2 moves to row index 2 (B3), and replace the table via merge.
  peer.querySelector('section[data-id="s1"] tbody').insertAdjacentHTML(
    "afterbegin",
    '<tr data-id="r0" data-pos="B"><td n v="1">1</td><td n v="2">2</td><td></td></tr>',
  );
  book.merge({ document: peer, base: docOf(saved) })();

  // Selection stays on { row: "r2", col: "c2" }, which is now B3!
  expect(ui.selection).toEqual({
    tab: "s1",
    anchor: { row: "r2", col: "c2" },
    focus: { row: "r2", col: "c2" },
  });
  expect(inst.chrome.nameBox.textContent).toBe("B3");

  // New Grid's change events refresh the formula bar and aria-label.
  Sap.grid(tableOf("s1")).set("B3", "99");
  await frame();
  expect(inst.chrome.formulaInput.value).toBe("99");
  expect(textarea.getAttribute("aria-label")).toBe("B3, 99");

  ui.dispose();
});

// Bug: Delete cleared cells one by one in a loop instead of one grid.clear(area) action, or failed in ready mode.
test("Delete clears the selected cells' content in one Grid action", async () => {
  const { Sap, book, ui, inst } = await start();
  const textarea = inst.editor.textarea;

  // Select A1:B2 (anchor A1, Shift+Right, Shift+Down).
  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:B2");

  const revBefore = book.revision;
  press(textarea, "Delete");

  expect(book.revision).toBe(revBefore + 1);
  expect(Sap.grid(tableOf("s1")).get("A1:B2")).toEqual([
    [null, null],
    [null, null],
  ]);
  expect(Sap.grid(tableOf("s1")).get("C2")).toBe(9);

  ui.dispose();
});

// Bug: the editor textarea lacked aria-label with the cell address and shown value, or failed to announce tab dimensions and moves, or overlays rendered all 500 row numbers instead of windowed rows.
test("the editor's aria-label and polite live region announce tab counts on entry and the active cell's shown value on move, while row numbers render only shown groups", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;

  // Initial entry on Budget tab announces tab name, row/column counts, and A1's value.
  expect(textarea.getAttribute("aria-label")).toBe("Budget, 3 rows, 3 columns, A1, 3");

  // Move right onto B1 (formatted as "30.00 kg").
  press(textarea, "ArrowRight");
  expect(textarea.getAttribute("aria-label")).toBe("B1, 30.00 kg");
  expect(inst.overlays.live.textContent).toBe("B1, 30.00 kg");
  ui.dispose();

  // Verify row numbers only render the row window's shown groups on a 10-group (500-row) table.
  let n = 0;
  const posKey = (k) => String.fromCharCode(97 + Math.floor(k / 26)) + String.fromCharCode(97 + (k % 26));
  const bodies = Array.from({ length: 10 }, () => {
    let rows = "";
    for (let i = 0; i < 50; i++, n++) rows += `<tr data-id="r${n}" data-pos="${posKey(n)}"><td n v="${n}">${n}</td></tr>`;
    return `<tbody>${rows}</tbody>`;
  }).join("");
  const big = await start(`<main sap plugins="grid"><div style="position:relative;overflow:auto"><div items="sheets" sheet-workbook><section item data-id="s1" data-pos="V"><h2 bind="name">Big</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>${bodies}</table></section></div></div></main>`);
  const renderedRows = big.inst.overlays.shadow.querySelectorAll(".sheet-row-hdr").length;
  expect(renderedRows).toBe(100);
  big.ui.dispose();
});

// Bug: a move stepped onto a hidden row, so the person typed into a cell they could not see.
test("a move from a row above a hidden row lands on the next visible row", async () => {
  const { ui, inst } = await start(BOOK().replace('<tr data-id="r2" data-pos="l">', '<tr data-id="r2" data-pos="l" hidden>'));
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowDown");
  expect(ui.selection.anchor).toEqual({ row: "r3", col: "c1" });
  expect(inst.chrome.nameBox.textContent).toBe("A3");

  press(textarea, "ArrowUp");
  expect(ui.selection.anchor).toEqual({ row: "r1", col: "c1" });

  ui.dispose();
});

// Bug: the editor box took the pointer in ready mode, and floated over another tab while the
// person was picking a reference from it.
test("the editor box never takes the pointer in ready mode and parks while another tab is shown", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;

  expect(textarea.style.pointerEvents).toBe("none");
  expect(inst.overlays.editorSlot.style.pointerEvents).not.toBe("none");

  typeInto(textarea, "=SUM(");
  expect(textarea.style.pointerEvents).toBe("auto");

  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  expect(inst.overlays.editorSlot.style.opacity).toBe("0");
  expect(inst.overlays.editorSlot.style.pointerEvents).toBe("none");

  inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]').click();
  expect(inst.overlays.editorSlot.style.opacity).toBe("");

  ui.dispose();
});

// Bug: keyboard moves moved the active cell out of the scroll box and left it invisible.
test("Ctrl+End scrolls the scroll box so the active cell is inside it", async () => {
  let n = 0;
  const posKey = (k) => String.fromCharCode(97 + Math.floor(k / 26)) + String.fromCharCode(97 + (k % 26));
  const bodies = Array.from({ length: 10 }, () => {
    let rows = "";
    for (let i = 0; i < 50; i++, n++) rows += `<tr data-id="r${n}" data-pos="${posKey(n)}"><td n v="${n}">${n}</td></tr>`;
    return `<tbody>${rows}</tbody>`;
  }).join("");
  const { ui, inst } = await start(
    `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook><section item data-id="s1" data-pos="V"><h2 bind="name">Big</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>${bodies}</table></section></div></div></main>`,
  );
  const textarea = inst.editor.textarea;
  const scroller = document.getElementById("scroller");
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 260 });
  scroller.getBoundingClientRect = () => ({ top: 0, left: 0, right: 400, bottom: 260, width: 400, height: 260 });
  const boxOf = (r, c) => ({ top: 24 + r * 20, left: 42 + c * 90, width: 90, height: 20 });
  inst.overlays.cellBox = (table, win, r, c) => boxOf(r, c);

  press(textarea, "End", { metaKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A500");

  const cell = boxOf(499, 0);
  expect(scroller.scrollTop).toBe(cell.top + cell.height - 260);
  expect(cell.top - scroller.scrollTop + cell.height).toBeLessThanOrEqual(260);

  ui.dispose();
});

// Bug: Delete on a sheet whose Grid refuses every write threw GridRefused and showed no notice.
test("Delete on a sheet that needs repair shows the notice and throws nothing", async () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  const { ui, inst } = await start(BOOK().replace("<td>Note</td>", '<td hidden bad>bad</td>'));
  const errors = [];
  const onError = (event) => errors.push(event.error ?? event.reason ?? event);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onError);

  press(inst.editor.textarea, "Delete");

  window.removeEventListener("error", onError);
  window.removeEventListener("unhandledrejection", onError);
  expect(errors).toEqual([]);
  expect(inst.chrome.noticeBar.hidden).toBe(false);

  ui.dispose();
});

// Bug: Escape after a peer merge removed the edited tab showed the tab that no longer exists, so
// every surviving tab and its headers vanished.
test("Escape after a merge removed the edited tab leaves the other tab shown with its headers", async () => {
  const { book, ui, inst } = await start();
  const textarea = inst.editor.textarea;

  typeInto(textarea, "half typed");
  expect(inst.editor.editing).toBe(true);

  const saved = book.serialize({ purpose: "save" });
  const peer = docOf(saved);
  peer.querySelector('section[data-id="s1"]').remove();
  book.merge({ document: peer, base: docOf(saved) })();
  expect(inst.tabs.activeId).toBe("s2");

  press(textarea, "Escape");

  expect(inst.tabs.activeId).toBe("s2");
  expect(inst.overlays.shadow.querySelectorAll(".sheet-col-hdr").length).toBeGreaterThan(0);
  expect(inst.overlays.shadow.querySelectorAll(".sheet-row-hdr").length).toBeGreaterThan(0);

  ui.dispose();
});

// Bug: a scroll repainted the tab strip by rebuilding every button, losing the click a person
// was making while momentum scrolling.
test("a scroll repaints the sheet without replacing the tab buttons", async () => {
  const { ui, inst } = await start();
  const tabButton = inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]');

  inst.chrome.nameBox.textContent = "stale";
  document.getElementById("scroller").dispatchEvent(new Event("scroll", { bubbles: false }));
  await frame();

  expect(inst.chrome.nameBox.textContent).toBe("A1");
  expect(inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]')).toBe(tabButton);
  expect(tabButton.isConnected).toBe(true);

  ui.dispose();
});

// Bug: a page with a sans-serif body font replaced the mono font of the formula bar on focus, so
// formulas and digits stopped lining up.
// Bug: the cell editor wrote in a monospace font while the cell drew its text in the page's sans
// font (or its own font, size and weight), so the text changed shape when editing started.
test("the formula bar keeps its mono font and the cell editor writes in the edited cell's font, size and weight", async () => {
  document.body.style.fontFamily = "Inter, sans-serif";
  const { Sap, ui, inst } = await start();
  const { formulaInput } = inst.chrome;
  const textarea = inst.editor.textarea;
  Sap.grid(tableOf("s1")).format("A1", { style: { "font-family": "Georgia", "font-size": "14pt", "font-weight": "bold" } });

  formulaInput.dispatchEvent(new FocusEvent("focus"));
  expect(formulaInput.style.fontFamily).toContain("ui-monospace");
  press(textarea, "Escape");

  press(textarea, "F2");
  textarea.dispatchEvent(new FocusEvent("focus"));
  expect(inst.editor.editing).toBe(true);
  expect(textarea.style.fontFamily).toBe("Georgia");
  expect(textarea.style.fontSize).toBe("14pt");
  expect(textarea.style.fontWeight).toBe("bold");
  press(textarea, "Escape");

  press(textarea, "ArrowDown");
  press(textarea, "F2");
  textarea.dispatchEvent(new FocusEvent("focus"));
  expect(textarea.style.fontFamily).not.toContain("ui-monospace");
  expect(textarea.style.fontFamily).not.toBe("Georgia");

  ui.dispose();
  document.body.removeAttribute("style");
});

// Bug: the formula bar's text sat low, because its line was 2px taller than its inside, and the cell
// editor's text sat 2px under its top border whatever the cell's height: a textarea does not centre
// its line as an input does, so its line height, padding and borders must add up to its height.
// A one-line text box with a fixed height drifts off centre when the browser changes the font size
// (Safari's minimum font size scales the line height too), so each one takes its height from its line.
test("every one-line text field of the sheet takes its height from its line, so its text stays centred at any font size", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const px = (value) => parseFloat(value) || 0;
  const fit = (el) => {
    const style = getComputedStyle(el);
    const line = style.lineHeight.endsWith("px") ? px(style.lineHeight) : NaN;
    return [el.getAttribute("aria-label"), line + px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth), px(style.height)];
  };
  const oneLine = [inst.chrome.topShadow, inst.chrome.bottomShadow]
    .flatMap((root) => [...root.querySelectorAll("textarea, [contenteditable]")])
    .filter((el) => el !== textarea && (el.rows === 1 || el.getAttribute("contenteditable") === "plaintext-only"));
  expect(oneLine.length).toBeGreaterThan(0);
  for (const el of oneLine) {
    const style = getComputedStyle(el);
    expect([el.getAttribute("aria-label"), style.height, style.blockSize]).toEqual([el.getAttribute("aria-label"), "auto", "auto"]);
  }

  inst.overlays.editorSlot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 26, width: 100, height: 26 });
  press(textarea, "F2");
  expect(inst.editor.editing).toBe(true);
  expect(fit(textarea).slice(1)).toEqual([26, 26]);
  press(textarea, "Escape");
  ui.dispose();
});

// Bug: the sheet called preventDefault on browser shortcuts it does not own.
test("browser shortcuts typed into the editor are not prevented", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;

  const save = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, composed: true, cancelable: true });
  textarea.dispatchEvent(save);
  expect(save.defaultPrevented).toBe(false);

  typeInto(textarea, "=A1+B1");
  const print = new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, composed: true, cancelable: true });
  textarea.dispatchEvent(print);
  expect(print.defaultPrevented).toBe(false);
  expect(textarea.value).toBe("=A1+B1");

  ui.dispose();
});

// Bug: copy, paste, undo or redo lost a formula, or a paste was not one undoable action.
test("copy B2:C3, paste at E5, then undo empties it and redo pastes it again", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  selectB2ToC3(textarea);
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  expect(copy.defaultPrevented).toBe(true);
  expect(copy.clipboardData.getData("text/html")).toContain('data-sheet-origin="1,1"');

  moveToE5(textarea);
  const paste = clipEvent("paste", { "text/html": copy.clipboardData.getData("text/html"), "text/plain": copy.clipboardData.getData("text/plain") });
  textarea.dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);

  expect(grid.get("E5")).toBe(3);
  expect(grid.get("E6")).toBe(5);
  expect(grid.input("F6")).toBe("=E6*2");
  expect(grid.get("F6")).toBe(10);

  press(textarea, "z", { metaKey: true });
  expect(grid.cell("E5").content).toBeNull();
  expect(grid.cell("F6").content).toBeNull();

  press(textarea, "Z", { metaKey: true, shiftKey: true });
  expect(grid.get("E5")).toBe(3);
  expect(grid.input("F6")).toBe("=E6*2");
  expect(grid.get("F6")).toBe(10);

  ui.dispose();
});

// Bug: the sheet undid a cell while the person was undoing typing inside the editor.
// Bug (David, 2026-12-18): once the typing was undone, ⌘Z did nothing more until the person
// left the cell; typing over a cell could not be undone back to the cell's old value.
test("Ctrl+Z in edit mode undoes the typing, then gives the cell back, then the sheet's steps", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const first = grid.input("A1");

  typeInto(textarea, "42");
  press(textarea, "Enter");
  expect(grid.get("A1")).toBe(42);

  press(textarea, "ArrowUp");
  typeInto(textarea, "99");
  expect(inst.editor.editing).toBe(true);

  const undoKey = () => {
    const ev = new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, composed: true, cancelable: true });
    textarea.dispatchEvent(ev);
    return ev;
  };
  expect(undoKey().defaultPrevented).toBe(true);
  expect(inst.editor.editing).toBe(false);
  expect(grid.get("A1")).toBe(42);
  expect(inst.chrome.formulaInput.value).toBe("42");

  undoKey();
  expect(grid.input("A1")).toBe(first);

  ui.dispose();
});

// Bug: a paste while the person was editing a cell wrote the block into the Grid.
test("a paste in edit mode does nothing to the Grid", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  typeInto(textarea, "hello");
  expect(inst.editor.editing).toBe(true);
  const html = '<table data-sheet-origin="0,0"><tr><td data-content="42">42</td></tr></table>';
  const paste = clipEvent("paste", { "text/html": html });
  textarea.dispatchEvent(paste);

  expect(paste.defaultPrevented).toBe(false);
  expect(grid.cell("A1").content).not.toBe(42);

  press(textarea, "Escape");
  ui.dispose();
});

// Bug: cut emptied the cells at once, so a cut never pasted lost them, and its paste wrote copies
// that no formula followed.
test("cut marks the cells and leaves them, the paste moves them in one step, and one undo puts them back", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  selectB2ToC3(textarea);
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);

  expect(cut.defaultPrevented).toBe(true);
  expect(cut.clipboardData.getData("text/plain")).toContain("3");
  expect(grid.get("B2")).toBe(3);
  expect(inst.overlays.shadow.querySelector("[data-cut-mark]")).not.toBeNull();

  moveToE5(textarea);
  textarea.dispatchEvent(clipEvent("paste", { "text/html": cut.clipboardData.getData("text/html"), "text/plain": cut.clipboardData.getData("text/plain") }));
  expect(grid.cell("B2").content).toBeNull();
  expect(grid.cell("C3").content).toBeNull();
  expect(grid.get("E5:F6")).toEqual([
    [3, 4],
    [5, 10],
  ]);
  expect(grid.input("F6")).toBe("=E6*2");
  expect(inst.overlays.shadow.querySelector("[data-cut-mark]")).toBeNull();

  press(textarea, "z", { metaKey: true });
  expect(grid.get("B2")).toBe(3);
  expect(grid.input("C3")).toBe("=B3*2");
  expect(grid.cell("E5").content).toBeNull();

  ui.dispose();
});

// Bug: a cut holding a merged cell was refused, or the paste left the page's merge boxes where the
// merge was, so the selection and drawing still showed it at its old place.
test("a cut holding a whole merged cell pastes it merged, and one undo puts it back", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  grid.merge("B2:C2");
  const events = [];
  grid.on("change", (event) => events.push(event));

  selectB2ToC3(textarea);
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  for (const key of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowDown"]) press(textarea, key);
  textarea.dispatchEvent(clipEvent("paste", { "text/html": cut.clipboardData.getData("text/html"), "text/plain": cut.clipboardData.getData("text/plain") }));
  expect([grid.cell("E5").span, grid.cell("F5").covered, grid.cell("B2").span, events.at(-1)?.structure]).toEqual([{ rows: 1, cols: 2 }, true, null, true]);

  press(textarea, "z", { metaKey: true });
  expect([grid.cell("B2").span, grid.cell("E5").span]).toEqual([{ rows: 1, cols: 2 }, null]);

  ui.dispose();
});

// Bug: undo of a cut pasted on another tab stayed on that tab while the cells went back to the
// first tab, out of sight.
test("undo of a cut pasted on another tab shows the cells back on their tab, and redo shows them where they went", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  press(textarea, "ArrowDown");
  press(textarea, "ArrowRight", { shiftKey: true });
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  textarea.dispatchEvent(clipEvent("paste", { "text/html": cut.clipboardData.getData("text/html"), "text/plain": cut.clipboardData.getData("text/plain") }));
  expect(Sap.grid(tableOf("s2")).get("A1:B1")).toEqual([[4, 8]]);

  press(textarea, "z", { metaKey: true });
  expect(Sap.grid(tableOf("s1")).get("A2:B2")).toEqual([[4, 8]]);
  expect(inst.tabs.activeId).toBe("s1");
  expect(inst.selection).toEqual({ tab: "s1", anchor: { row: "r2", col: "c1" }, focus: { row: "r2", col: "c2" } });

  press(textarea, "z", { metaKey: true, shiftKey: true });
  expect(inst.tabs.activeId).toBe("s2");
  expect(inst.selection).toEqual({ tab: "s2", anchor: { row: "r1", col: "c1" }, focus: { row: "r1", col: "c2" } });

  ui.dispose();
});

// Bug: a cut stayed armed after Escape, so a later paste emptied cells the person meant to keep.
test("Escape ends the cut mark, and a later paste of that cut is a copy that leaves the cells", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  selectB2ToC3(textarea);
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  press(textarea, "Escape");
  expect(inst.overlays.shadow.querySelector("[data-cut-mark]")).toBeNull();

  moveToE5(textarea);
  textarea.dispatchEvent(clipEvent("paste", { "text/html": cut.clipboardData.getData("text/html"), "text/plain": cut.clipboardData.getData("text/plain") }));
  expect(grid.get("B2")).toBe(3);
  expect(grid.input("C3")).toBe("=B3*2");
  expect(grid.get("E5")).toBe(3);
  expect(grid.input("F6")).toBe("=E6*2");

  ui.dispose();
});

// Bug: a cut and paste moved the values but left the block's checkboxes on the cells it left.
test("a cut and paste carries the checkboxes inside the block to where it lands", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  grid.dispatch({ v: 1, t: "rules", sheet: "s1", set: [{ id: "k_cb", pos: "V", kind: "check", range: "B2:C3" }], remove: [] });
  expect(grid.rules().find((rule) => rule.id === "k_cb")?.range).toBe("B2:C3");

  selectB2ToC3(textarea);
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  moveToE5(textarea);
  textarea.dispatchEvent(clipEvent("paste", { "text/html": cut.clipboardData.getData("text/html"), "text/plain": cut.clipboardData.getData("text/plain") }));

  expect(grid.rules().find((rule) => rule.id === "k_cb")?.range).toBe("E5:F6");
  ui.dispose();
});

// Bug: values-only pasted a formula instead of its result.
test("Ctrl+Shift+V pastes values only", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  selectB2ToC3(textarea);
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);

  moveToE5(textarea);
  const vKey = new KeyboardEvent("keydown", { key: "V", metaKey: true, shiftKey: true, bubbles: true, composed: true, cancelable: true });
  textarea.dispatchEvent(vKey);
  expect(vKey.defaultPrevented).toBe(false);
  const paste = clipEvent("paste", { "text/html": copy.clipboardData.getData("text/html") });
  textarea.dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);

  expect(grid.get("F6")).toBe(10);
  expect(grid.input("F6")).not.toBe("=E6*2");

  ui.dispose();
});

// Bug: the page's undo plugin recorded the sheet's own Grid writes.
test("a commit adds nothing to the page undo history", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  window.clayEditMode = true;
  await import("../../../src/lib/mutation.js");
  const { undo, ready } = await import("../../../src/plugins/undo.js");
  window.clay.undo = undo;
  await ready;
  await turn();

  typeInto(inst.editor.textarea, "42");
  press(inst.editor.textarea, "Enter");
  await turn();
  undo.flush();

  expect(undo.history).toEqual([]);
  undo.stop();
  ui.dispose();
});

// Bug: the toolbar's undo button stayed disabled after a change the sheet could undo.
test("the toolbar's undo button turns enabled after a commit and undoes that commit", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const button = () => inst.chrome.topShadow.querySelector('[data-command="undo"]');
  expect(button().getAttribute("aria-disabled")).toBe("true");

  typeInto(inst.editor.textarea, "42");
  press(inst.editor.textarea, "Enter");
  await frame();

  expect(button().getAttribute("aria-disabled")).not.toBe("true");

  button().click();
  await frame();

  expect(Sap.grid(tableOf("s1")).get("A1")).toBe(1);

  ui.dispose();
});

// Bug: a foreign table pasted by its HTML, so a colspan moved every value left and a cell's line break
// ran its words together.
test("a foreign table pastes the clipboard's plain text, so spans and line breaks keep their cells", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const html = '<table><tr><td colspan="2">Q1</td><td>Total</td></tr><tr><td>Line 1<br>Line 2</td><td>10</td><td>20</td></tr></table>';
  const text = 'Q1\t\tTotal\r\n"Line 1\nLine 2"\t10\t20';

  const paste = clipEvent("paste", { "text/html": html, "text/plain": text });
  textarea.dispatchEvent(paste);

  expect(paste.defaultPrevented).toBe(true);
  expect(grid.get("A1")).toBe("Q1");
  expect(grid.cell("B1").content).toBeNull();
  expect(grid.get("C1")).toBe("Total");
  expect(grid.get("A2")).toBe("Line 1\nLine 2");
  expect(grid.get("B2")).toBe(10);
  expect(grid.get("C2")).toBe(20);

  ui.dispose();
});

// Bug: pasting a copied row into a larger selected block filled only its first row.
test("a copied block pastes repeated down a larger selection with each copy's formulas moved", async () => {
  const body = `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">S</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="1">1</td><td n f="=A1*2" v="2">2</td></tr>
<tr data-id="r2" data-pos="l"><td n></td><td n></td></tr>
<tr data-id="r3" data-pos="l"><td n></td><td n></td></tr>
<tr data-id="r4" data-pos="l"><td n></td><td n></td></tr>
<tr data-id="r5" data-pos="l"><td n></td><td n></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;
  const { Sap, ui, inst } = await start(body);
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const nameBox = inst.chrome.nameBox;

  nameBox.focus();
  nameBox.value = "A1:B1";
  press(nameBox, "Enter");
  await turn();
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);

  nameBox.focus();
  nameBox.value = "A3:B5";
  press(nameBox, "Enter");
  await turn();
  const paste = clipEvent("paste", { "text/html": copy.clipboardData.getData("text/html"), "text/plain": copy.clipboardData.getData("text/plain") });
  textarea.dispatchEvent(paste);

  expect(grid.get("A3:A5")).toEqual([[1], [1], [1]]);
  expect(grid.input("B3")).toBe("=A3*2");
  expect(grid.input("B4")).toBe("=A4*2");
  expect(grid.input("B5")).toBe("=A5*2");

  ui.dispose();
});

// Bug: pasting cells copied from another app dropped their bold and colors, or undid them separately.
test("pasting a styled foreign table keeps its bold and color and one undo removes both", async () => {
  const body = `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">S</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n></td><td n></td></tr>
<tr data-id="r2" data-pos="l"><td n></td><td n></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;
  const { Sap, ui, inst } = await start(body);
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const html = '<table><tr><td style="font-weight:bold;color:#cc0000">Rent</td><td>5</td></tr></table>';
  const paste = clipEvent("paste", { "text/html": html, "text/plain": "Rent\t5" });
  textarea.dispatchEvent(paste);

  expect(grid.get("A1")).toBe("Rent");
  expect(grid.get("B1")).toBe(5);
  expect(grid.cell("A1").style).toContain("font-weight:bold");
  expect(grid.cell("A1").style).toContain("color:#cc0000");

  press(textarea, "z", { metaKey: true });
  expect(grid.cell("A1").content).toBeNull();
  expect(grid.cell("A1").style).toBeNull();
  expect(grid.cell("B1").content).toBeNull();

  ui.dispose();
});

// Bug: a cut cell's formula moved by the distance to where it was pasted.
test("cut then paste keeps the formula's references", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  expect(grid.input("C3")).toBe("=B3*2");

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("C3");

  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  expect(cut.clipboardData.getData("text/html")).toContain("data-sheet-cut");
  expect(grid.input("C3")).toBe("=B3*2");

  for (let i = 0; i < 3; i++) press(textarea, "ArrowRight");
  for (let i = 0; i < 3; i++) press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("F6");

  const paste = clipEvent("paste", { "text/html": cut.clipboardData.getData("text/html"), "text/plain": cut.clipboardData.getData("text/plain") });
  textarea.dispatchEvent(paste);

  expect(grid.input("F6")).toBe("=B3*2");
  expect(grid.get("F6")).toBe(10);
  expect(grid.cell("C3").content).toBeNull();

  ui.dispose();
});

// Bug: a cut event with no clipboard to write to cleared the selected cells anyway.
test("a cut that cannot write the clipboard leaves the cells as they were", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  selectB2ToC3(textarea);

  const cut = new Event("cut", { bubbles: true, cancelable: true });
  textarea.dispatchEvent(cut);

  expect(cut.defaultPrevented).toBe(false);
  expect(grid.get("B2")).toBe(3);
  expect(grid.cell("C3").content).toEqual({ f: "=B3*2" });
  expect(grid.get("C3")).toBe(10);

  ui.dispose();
});

// Bug: a ready-mode textarea never cancelled beforecopy or beforecut, so the browser's menu Copy and
// Cut and Safari's Cmd+C and Cmd+X did nothing.
test("beforecopy and beforecut are cancelled in ready mode and left alone while editing", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  for (const type of ["beforecopy", "beforecut"]) {
    const ready = new Event(type, { bubbles: true, cancelable: true });
    textarea.dispatchEvent(ready);
    expect(ready.defaultPrevented).toBe(true);
  }

  typeInto(textarea, "42");
  expect(inst.editor.editing).toBe(true);
  for (const type of ["beforecopy", "beforecut"]) {
    const editing = new Event(type, { bubbles: true, cancelable: true });
    textarea.dispatchEvent(editing);
    expect(editing.defaultPrevented).toBe(false);
  }

  press(textarea, "Escape");
  ui.dispose();
});

// Bug: plain text starting with an unclosed quote threw an uncaught DelimitedError and pasted nothing.
test("plain text starting with an unclosed quote pastes as that text and throws nothing", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const errors = [];
  const onError = (event) => errors.push(event.error ?? event.reason ?? event);
  window.addEventListener("error", onError);

  const paste = clipEvent("paste", { "text/plain": '"TBD' });
  textarea.dispatchEvent(paste);

  window.removeEventListener("error", onError);
  expect(errors).toEqual([]);
  expect(paste.defaultPrevented).toBe(true);
  expect(grid.get("A1")).toBe('"TBD');
  expect(inst.chrome.noticeBar.hidden).toBe(true);

  ui.dispose();
});

// Bug: plain text read as quoted CSV dropped the quotes a person had typed.
test("plain text that looks like quoted csv keeps its quotes", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  textarea.dispatchEvent(clipEvent("paste", { "text/plain": '"Best" coffee' }));

  expect(grid.get("A1")).toBe('"Best" coffee');

  ui.dispose();
});

// Bug: one value pasted over two percent cells stored a different value than the same paste onto one.
test("one value pasted over a percent selection stores what the same paste onto one cell stores", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  grid.format("A1:B2", { fmt: "0%" });

  textarea.dispatchEvent(clipEvent("paste", { "text/plain": "5" }));
  const single = grid.get("A1");
  expect(single).not.toBeNull();

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown", { shiftKey: true });
  textarea.dispatchEvent(clipEvent("paste", { "text/plain": "5" }));

  expect(grid.get("B1")).toBe(single);
  expect(grid.get("B2")).toBe(single);

  ui.dispose();
});

// Bug: values-only stayed armed after Cmd+Shift+V with no paste came, so the next Cmd+V pasted values.
test("values only switches off on a later key, so the next paste keeps the formula", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  selectB2ToC3(textarea);
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);

  moveToE5(textarea);
  press(textarea, "V", { metaKey: true, shiftKey: true });
  press(textarea, "v", { metaKey: true });
  textarea.dispatchEvent(clipEvent("paste", { "text/html": copy.clipboardData.getData("text/html"), "text/plain": copy.clipboardData.getData("text/plain") }));

  expect(grid.input("F6")).toBe("=E6*2");
  expect(grid.get("F6")).toBe(10);

  ui.dispose();
});

// Bug: ⌘⇧V did nothing in Safari, which sends no paste event for it: the sheet only waited for one.
test("⌘⇧V with no paste event reads the clipboard and pastes values only, and says what to do when the browser refuses", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  selectB2ToC3(textarea);
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  let reads = 0;
  let deny = false;
  const item = { types: ["text/html", "text/plain"], getType: async (type) => ({ text: async () => copy.clipboardData.getData(type) }) };
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: {
      read: async () => {
        reads += 1;
        if (deny) throw new Error("NotAllowedError");
        return [item];
      },
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

  moveToE5(textarea);
  press(textarea, "V", { metaKey: true, shiftKey: true });
  await settle();
  expect(reads).toBe(1);
  expect(grid.get("F6")).toBe(10);
  expect(grid.input("F6")).not.toBe("=E6*2");

  press(textarea, "V", { metaKey: true, shiftKey: true });
  textarea.dispatchEvent(clipEvent("paste", { "text/html": copy.clipboardData.getData("text/html") }));
  await settle();
  expect(reads).toBe(1);

  deny = true;
  press(textarea, "V", { metaKey: true, shiftKey: true });
  await settle();
  expect(reads).toBe(2);
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Paste special");

  delete window.navigator.clipboard;
  ui.dispose();
});

// Bug: one value pasted over a selection that holds a merge was refused, so nothing was written.
test("one value over a selection that holds a merge fills every uncovered cell without a notice", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  grid.merge("B2:C3");

  for (let i = 0; i < 3; i++) press(textarea, "ArrowDown", { shiftKey: true });
  for (let i = 0; i < 3; i++) press(textarea, "ArrowRight", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:D4");

  const paste = clipEvent("paste", { "text/plain": "7" });
  textarea.dispatchEvent(paste);

  expect(inst.chrome.noticeBar.hidden).toBe(true);
  for (const ref of ["A1", "A2", "A3", "A4", "B1", "B2", "C1", "D1", "D2", "D3", "D4", "B4", "C4"]) expect(grid.get(ref)).toBe(7);
  for (const ref of ["C2", "B3", "C3"]) expect(grid.cell(ref).content).toBeNull();

  ui.dispose();
});

// Bug: a refused undo left the toolbar's undo button enabled with nothing left to undo.
test("a refused undo shows the notice and leaves the toolbar's undo button disabled", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const button = () => inst.chrome.topShadow.querySelector('[data-command="undo"]');

  typeInto(textarea, "42");
  press(textarea, "Enter");
  await frame();
  expect(button().getAttribute("aria-disabled")).not.toBe("true");

  const grid = Sap.grid(tableOf("s1"));
  grid.apply = () => {
    throw Object.assign(new Error("the sheet has 1 issue(s) to repair first"), { name: "GridRefused" });
  };
  press(textarea, "z", { metaKey: true });
  await frame();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(button().getAttribute("aria-disabled")).toBe("true");

  ui.dispose();
});

// Bug: a redo that found changed cells showed the undo wording.
test("a redo that finds changed cells says that step was not redone", async () => {
  const { book, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  typeInto(textarea, "42");
  press(textarea, "Enter");
  press(textarea, "z", { metaKey: true });
  await frame();

  const saved = book.serialize({ purpose: "save" });
  const peer = docOf(saved);
  const first = peer.querySelector('section[data-id="s1"] tr[data-id="r1"] td');
  first.setAttribute("v", "99");
  first.textContent = "99";
  book.merge({ document: peer, base: docOf(saved) })();
  await frame();

  press(inst.editor.textarea, "Z", { metaKey: true, shiftKey: true });

  expect(inst.chrome.noticeBar.textContent).toContain("Can't redo: those cells changed after this step.");

  ui.dispose();
});

// Bug: formatting, merge, row-header insert, column-header resize drag or tab add/rename wrote outside the Grid or failed to walk back one step per undo on that tab.
test("slice: format B2:C3 bold, currency, outer border and merge, insert row above 2, drag col B width, add and rename a tab, then Ctrl+Z walks back each step on Budget", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));

  selectB2ToC3(textarea);
  expect(inst.chrome.nameBox.textContent).toBe("B2:C3");

  press(textarea, "b", { metaKey: true });
  await turn();
  expect(grid().cell("B2").style).toContain("font-weight:bold");
  expect(grid().cell("C3").style).toContain("font-weight:bold");

  inst.chrome.topShadow.querySelector('[data-command="number-format"]').click();
  inst.chrome.topShadow.querySelector('[data-menu-item="currency"]').click();
  expect(grid().cell("B2").fmt).toBe("$#,##0.00");
  expect(grid().cell("B2").text).toBe("$3.00");

  // Custom format... opens the dialog on the active cell's code, and Apply writes the typed code.
  inst.chrome.topShadow.querySelector('[data-command="number-format"]').click();
  inst.chrome.topShadow.querySelector('[data-menu-item="custom-format"]').click();
  const customInput = inst.chrome.topShadow.querySelector("[data-custom-format-input]");
  expect(customInput.value).toBe("$#,##0.00");
  customInput.value = "0.0";
  customInput.dispatchEvent(new Event("input", { bubbles: true }));
  customInput.closest('[role="dialog"]').querySelector('button[type="submit"]').click();
  expect(grid().cell("C3").fmt).toBe("0.0");
  press(textarea, "z", { metaKey: true });
  expect(grid().cell("B2").text).toBe("$3.00");

  inst.chrome.topShadow.querySelector('[data-command="borders"]').click();
  inst.chrome.topShadow.querySelector('[data-menu-item="outer"]').click();
  expect(grid().cell("B2").style).toContain("border-top:1px solid #5F6368");
  expect(grid().cell("B2").style).toContain("border-left:1px solid #5F6368");
  expect(grid().cell("C3").style).toContain("border-bottom:1px solid #5F6368");
  expect(grid().cell("C3").style).toContain("border-right:1px solid #5F6368");

  inst.chrome.topShadow.querySelector('[data-command="merge"]').click();
  const keepDialog = inst.chrome.topShadow.querySelector('[role="dialog"]');
  expect(keepDialog).not.toBeNull();
  keepDialog.querySelector('button[type="submit"]').click();
  expect(grid().cell("B2").span).toEqual({ rows: 2, cols: 2 });
  expect(grid().get("B2")).toBe(3);

  const row2Hdr = inst.overlays.shadow.querySelector('[data-row="1"]');
  row2Hdr.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 60 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="insert-above"]').click();
  expect(grid().size.rows).toBe(7);
  expect(inst.chrome.nameBox.textContent).toBe("A2:F2");
  expect(grid().cell("B3").span).toEqual({ rows: 2, cols: 2 });

  const colBGrip = inst.overlays.shadow.querySelector('[data-col-resize="1"]');
  colBGrip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 200 }));
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 260 }));
  expect(inst.overlays.resizeGuide.hidden).toBe(false);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 260 }));
  expect(inst.overlays.resizeGuide.hidden).toBe(true);
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style")).toBe("width:160px");

  inst.chrome.bottomShadow.querySelector('[data-command="add-tab"]').click();
  const tabBtns = () => [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')];
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Sheet 1"]);
  const addedId = inst.tabs.activeId;
  expect(addedId).not.toBe("s1");
  expect(Sap.grid(tableOf(addedId)).size).toEqual({ rows: 120, cols: 26 });

  tabBtns()[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  const renameInput = inst.chrome.bottomShadow.querySelector("[data-tab-rename]");
  expect(renameInput).not.toBeNull();
  renameInput.value = "Notes";
  press(renameInput, "Enter");
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Notes"]);

  tabBtns()[0].click();
  expect(inst.tabs.activeId).toBe("s1");

  // Ctrl+Z walks back the tab steps first, each shown on its own tab: the rename, then the add.
  press(textarea, "z", { metaKey: true });
  expect(inst.tabs.activeId).toBe(addedId);
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Sheet 1"]);
  press(textarea, "z", { metaKey: true });
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget"]);
  expect(inst.tabs.activeId).toBe("s1");
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style")).toBe("width:160px");

  // 1) Undo column B width drag
  press(textarea, "z", { metaKey: true });
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style")).toBeNull();

  // 2) Undo insert row above 2
  press(textarea, "z", { metaKey: true });
  expect(grid().size.rows).toBe(6);
  expect(grid().cell("B2").span).toEqual({ rows: 2, cols: 2 });

  // 3) Undo merge (single grouped entry)
  press(textarea, "z", { metaKey: true });
  expect(grid().cell("B2").span).toBeNull();
  expect(grid().get("B2:C3")).toEqual([
    [3, 4],
    [5, 10],
  ]);
  expect(grid().input("C3")).toBe("=B3*2");
  expect(grid().cell("B2").style).toContain("border-top:1px solid #5F6368");

  // 4) Undo outer border
  press(textarea, "z", { metaKey: true });
  expect(grid().cell("B2").style).toBe("font-weight:bold");

  // 5) Undo currency format
  press(textarea, "z", { metaKey: true });
  expect(grid().cell("B2").fmt).toBeNull();
  expect(grid().cell("B2").text).toBe("3");

  // 6) Undo bold
  press(textarea, "z", { metaKey: true });
  expect(grid().cell("B2").style).toBeNull();
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget"]);

  ui.dispose();
});

// Bug: inserting rows or columns dropped neighbour formats or failed to move the selection onto the new rows/columns, or Ctrl+Alt+=/Ctrl+Alt+- ignored whole-axis selection.
test("header menus, Shift+F10 and Ctrl+Alt+=/Ctrl+Alt+- insert with neighbour formats, move selection onto inserted axes, and delete selected rows and columns", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  inst.overlays.shadow.querySelector('[data-col="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  inst.chrome.topShadow.querySelector('[data-command="currency"]').click();
  await turn();
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("fmt")).toBe("$#,##0.00");

  inst.overlays.shadow.querySelector('[data-col="2"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  expect(inst.chrome.nameBox.textContent).toBe("B1:C6");

  press(textarea, "F10", { shiftKey: true });
  const insertLeft = inst.chrome.topShadow.querySelector('[data-menu-item="insert-left"]');
  expect(insertLeft?.textContent).toContain("Insert 2 left");
  insertLeft.click();

  expect(grid.size.cols).toBe(8);
  expect(inst.chrome.nameBox.textContent).toBe("B1:C6");
  const allCols = [...tableOf("s1").querySelectorAll("colgroup > col")];
  expect(allCols[1].getAttribute("fmt")).toBe("$#,##0.00");
  expect(allCols[2].getAttribute("fmt")).toBe("$#,##0.00");

  press(textarea, "-", { ctrlKey: true, altKey: true });
  expect(grid.size.cols).toBe(6);

  // Two columns selected: Ctrl+Alt+= inserts two and Ctrl+Alt+- takes both away again.
  inst.overlays.shadow.querySelector('[data-col="0"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  inst.overlays.shadow.querySelector('[data-col="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  expect(inst.chrome.nameBox.textContent).toBe("A1:B6");
  press(textarea, "=", { ctrlKey: true, altKey: true });
  expect(grid.size.cols).toBe(8);
  expect(inst.chrome.nameBox.textContent).toBe("A1:B6");
  press(textarea, "-", { ctrlKey: true, altKey: true });
  expect(grid.size.cols).toBe(6);

  press(textarea, "ArrowDown");
  press(textarea, " ", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A2:F2");
  inst.overlays.shadow.querySelector('[data-row="2"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  expect(inst.chrome.nameBox.textContent).toBe("A2:F3");
  press(textarea, "=", { ctrlKey: true, altKey: true });
  expect(grid.size.rows).toBe(8);
  expect(inst.chrome.nameBox.textContent).toBe("A2:F3");

  tableOf("s1").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 35 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-rows"]').click();
  expect(grid.size.rows).toBe(6);

  ui.dispose();
});

// Bug: dragging a selected column or row header resized only one track or ignored the 8px/12px floor, or double-clicking the grip ignored the injected measureText and 600px bound.
test("header drag resizes all selected columns or rows with 8px/12px floors, and double-clicking a column grip fits to measured visible text plus its cell padding and border up to 600px", async () => {
  const { Sap, shell, ui, inst } = await start(SLICE_BOOK(), {
    measureText: (text) => text.length * 10,
  });
  const grid = Sap.grid(tableOf("s1"));
  grid.set("B2", "abcdefghij");
  grid.set("C2", "x".repeat(70));
  await frame();

  inst.overlays.shadow.querySelector('[data-col-resize="1"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await turn();
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style")).toBe("width:102px");

  inst.overlays.shadow.querySelector('[data-col-resize="2"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  expect(tableOf("s1").querySelector('col[data-id="c3"]').getAttribute("style")).toBe("width:600px");

  inst.overlays.shadow.querySelector('[data-col-resize="3"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  expect(tableOf("s1").querySelector('col[data-id="c4"]').getAttribute("style")).toBeNull();

  inst.overlays.shadow.querySelector('[data-col="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  inst.overlays.shadow.querySelector('[data-col="2"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  inst.overlays.shadow.querySelector('[data-col-resize="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 200 }));
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: -500 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: -500 }));
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style")).toBe("width:8px");
  expect(tableOf("s1").querySelector('col[data-id="c3"]').getAttribute("style")).toBe("width:8px");

  inst.overlays.shadow.querySelector('[data-row-resize="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientY: 60 }));
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: 80 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientY: 80 }));
  expect(tableOf("s1").querySelector('tr[data-id="r2"]').getAttribute("style")).toBe("height:46px");
  expect(shell.windowOf(tableOf("s1")).geometry.rowHeight(1)).toBe(46);

  inst.overlays.shadow.querySelector('[data-row-resize="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientY: 60 }));
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: -500 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientY: -500 }));
  expect(tableOf("s1").querySelector('tr[data-id="r2"]').getAttribute("style")).toBe("height:12px");

  ui.dispose();
});

// Bug: freezing rows reset frozen columns (or vice versa), or a freeze cutting a merge threw instead of showing sapjs's merge_cut notice.
// Bug: double-clicking a column edge measured every value with the table's font and a fixed 12px, ignoring the cell's padding and border.
test("fitting a column measures each cell with its own padding and border", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK(), {
    measureText: (text) => text.length * 7,
  });
  const grid = Sap.grid(tableOf("s1"));
  grid.set("B2", "Corner Market");
  await frame();
  const td = tableOf("s1").tBodies[0].rows[1].children[1];
  td.style.paddingLeft = "8px";
  td.style.paddingRight = "8px";
  td.style.borderRight = "1px solid #000";

  inst.overlays.shadow.querySelector('[data-col-resize="1"]').dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
  );
  await turn();
  const width = Number.parseFloat(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style").slice(6));
  expect(width).toBeGreaterThanOrEqual(13 * 7 + 17);
  ui.dispose();
});

test("freezing rows and columns preserves the other axis count, unfreezes cleanly, and shows sapjs's notice when a freeze cuts a merge", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");

  inst.overlays.shadow.querySelector('[data-row="1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 60 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="freeze-rows"]').click();
  expect(table.tHead?.rows.length).toBe(2);

  inst.overlays.shadow.querySelector('[data-col="2"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 10 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="freeze-cols"]').click();
  expect(table.getAttribute("freeze-cols")).toBe("3");
  expect(table.tHead?.rows.length).toBe(2);

  inst.overlays.shadow.querySelector('[data-row="0"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 30 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="unfreeze-rows"]').click();
  expect(table.tHead).toBeNull();
  expect(table.getAttribute("freeze-cols")).toBe("3");

  Sap.grid(table).merge("B2:B3");
  await frame();
  inst.overlays.shadow.querySelector('[data-row="1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 60 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="freeze-rows"]').click();
  expect(table.tHead).toBeNull();
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("cut a merge");

  ui.dispose();
});

// Bug: paint format copied only some properties, kept the target's own ones, took two undos, stayed
// on after one paste, ignored Escape, or waited for a drag on touch.
test("paint format puts the active cell's style and number format on the next range dragged or tapped, in one undo, then turns off", async () => {
  const { Sap, ui, inst } = await start();
  const grid = () => Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;
  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  const down = (el) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
  grid().format("B1", { style: { "font-weight": "bold", "background-color": "#d9a445" }, border: { preset: "all", line: "2px solid #4a90e2" } });
  grid().format("C2:C3", { style: { "font-style": "italic" } });
  const source = grid().cell("B1").style;
  expect(source).toBe("font-weight:bold;background-color:#d9a445;border:2px solid #4a90e2");

  press(textarea, "ArrowRight");
  await frame();
  const paint = inst.chrome.topShadow.querySelector('[data-command="paint-format"]');
  paint.click();
  expect(paint.getAttribute("aria-pressed")).toBe("true");
  down(rows()[1].children[2]);
  rows()[2].children[2].dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await turn();
  expect(inst.chrome.nameBox.value).toBe("C2:C3");
  expect([grid().cell("C2").style, grid().cell("C3").style]).toEqual([source, source]);
  expect(grid().cell("C2").fmt).toBe('0.00 "kg"');
  expect(paint.getAttribute("aria-pressed")).toBe("false");

  press(textarea, "z", { metaKey: true });
  expect([grid().cell("C2").style, grid().cell("C3").style]).toEqual(["font-style:italic", "font-style:italic"]);
  expect(grid().cell("C2").fmt ?? null).toBeNull();

  paint.click();
  expect(paint.getAttribute("aria-pressed")).toBe("true");
  press(textarea, "Escape");
  expect(paint.getAttribute("aria-pressed")).toBe("false");
  down(rows()[2].children[0]);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await turn();
  expect(grid().cell("A3").style ?? "").toBe("");

  down(rows()[0].children[1]);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  paint.click();
  tapCell(rows()[2].children[0]);
  await turn();
  expect(grid().cell("A3").style).toBe(source);
  expect(paint.getAttribute("aria-pressed")).toBe("false");

  ui.dispose();
});

// Bug: a double-click on paint format still turned it off after one paint, so painting several
// ranges took a press before each.
test("a double-click on paint format keeps it on through several paints until Escape or another press", async () => {
  const { Sap, ui, inst } = await start();
  const grid = () => Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;
  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  const paintAt = async (el) => {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await turn();
  };
  grid().format("B1", { style: { "font-weight": "bold" } });
  press(textarea, "ArrowRight");
  await frame();
  const paint = inst.chrome.topShadow.querySelector('[data-command="paint-format"]');
  const click = (detail) => paint.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));

  click(1);
  click(2);
  expect(paint.getAttribute("aria-pressed")).toBe("true");
  await paintAt(rows()[1].children[0]);
  expect(paint.getAttribute("aria-pressed")).toBe("true");
  await paintAt(rows()[2].children[0]);
  expect([grid().cell("A2").style, grid().cell("A3").style]).toEqual(["font-weight:bold", "font-weight:bold"]);
  expect(paint.getAttribute("aria-pressed")).toBe("true");
  press(textarea, "Escape");
  expect(paint.getAttribute("aria-pressed")).toBe("false");

  click(1);
  click(2);
  expect(paint.getAttribute("aria-pressed")).toBe("true");
  click(1);
  expect(paint.getAttribute("aria-pressed")).toBe("false");

  ui.dispose();
});

// Bug: Custom... wrote something other than the typed color as #rrggbb, Apply took a bad code, the
// Recent row kept palette colors or lost a custom one, or a border preset ignored the chosen weight
// and color.
test("Custom... applies a typed color and keeps it in the Recent row, and border presets draw the chosen weight and color", async () => {
  window.localStorage.clear();
  const { Sap, book, ui, inst } = await start();
  const grid = () => Sap.grid(tableOf("s1"));
  const top = inst.chrome.topShadow;
  const recent = () => JSON.parse(window.localStorage.getItem("clay-sheet-recent-colors") ?? "[]");
  const swatchesIn = (label) => [...top.querySelectorAll(`[aria-label="${label}"] [data-swatch]`)].map((el) => el.getAttribute("data-swatch"));

  top.querySelector('[data-command="text-color"]').click();
  await turn();
  expect(top.querySelector('[aria-label="Recent colors"]')).toBeNull();
  top.querySelector('[data-menu-item="custom-color"]').click();
  const hex = top.querySelector("[data-custom-color-hex]");
  const apply = hex.closest('[role="dialog"]').querySelector('button[type="submit"]');
  hex.value = "#12345";
  hex.dispatchEvent(new Event("input", { bubbles: true }));
  expect(apply.getAttribute("aria-disabled")).toBe("true");
  // Enter in the field submits the form without the button.
  apply.closest("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  expect(hex.isConnected).toBe(true);
  expect(grid().cell("A1").style ?? "").toBe("");
  hex.value = "4A90E2";
  hex.dispatchEvent(new Event("input", { bubbles: true }));
  expect(apply.getAttribute("aria-disabled")).toBeNull();
  expect(top.querySelector("[data-custom-color-picker]").value).toBe("#4a90e2");
  apply.click();
  expect(grid().cell("A1").style).toBe("color:#4a90e2");
  expect(recent()).toEqual(["#4a90e2"]);

  top.querySelector('[data-command="fill-color"]').click();
  expect(swatchesIn("Recent colors")).toEqual(["#4a90e2"]);
  top.querySelector('[data-swatch="#D9A445"]').click();
  expect(grid().cell("A1").style).toBe("color:#4a90e2;background-color:#d9a445");
  expect(recent()).toEqual(["#4a90e2"]);

  top.querySelector('[data-command="borders"]').click();
  expect(top.querySelector('[data-menu-item="border-thin"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[data-menu-item="border-thick"]').click();
  expect(top.querySelector('[data-menu-item="border-thick"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[aria-label="Recent colors"] [data-swatch="#4a90e2"]').click();
  expect(top.querySelector('[aria-label="Border color"] [aria-checked="true"]')).toBeNull();
  expect(top.querySelector('[aria-label="Recent colors"] [data-swatch="#4a90e2"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[data-menu-item="outer"]').click();
  expect(grid().cell("A1").style).toBe("color:#4a90e2;background-color:#d9a445;border:3px solid #4a90e2");

  top.querySelector('[data-command="borders"]').click();
  top.querySelector('[data-menu-item="border-medium"]').click();
  top.querySelector('[aria-label="Border color"] [data-swatch="#1D5B79"]').click();
  top.querySelector('[data-menu-item="bottom"]').click();
  expect(grid().cell("A1").style).toContain("border-bottom:2px solid #1D5B79");
  expect(recent()).toEqual(["#4a90e2"]);

  // The room codec's strict read takes the new lines as they are.
  const codec = Sap.grid.roomCodec;
  expect(codec.write(codec.read(book.serialize({ purpose: "recovery" })).doc)).toContain("border-bottom:2px solid #1D5B79");

  ui.dispose();
});

// Bug: a mouse drag did not move a tab, moved it one place off, moved it when it was dropped where it
// started, left the drop mark showing, or a touch drag moved a tab instead of leaving the strip to
// its long press.
test("dragging a tab with a mouse moves it to the gap it is dropped in, and touch never drags", async () => {
  const { ui, inst } = await start();
  const bottom = inst.chrome.bottomShadow;
  bottom.querySelector('[data-command="add-tab"]').click();
  await turn();
  const names = () => [...bottom.querySelectorAll('[role="tab"]')].map((b) => b.textContent);
  expect(names()).toEqual(["Budget", "Totals", "Sheet 1"]);
  // Tabs 80px wide at 0, 100 and 200: the gaps are split at x = 40, 140 and 240.
  const tab = (name) => {
    const btns = [...bottom.querySelectorAll('[role="tab"]')];
    btns.forEach((b, i) => {
      b.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 80, width: 80, top: 0, bottom: 28, height: 28 });
    });
    return btns.find((b) => b.textContent === name);
  };
  const mark = () => bottom.querySelector("[data-tab-drop]");
  const drag = (btn, x0, x1, pointerType = "mouse") => {
    btn.dispatchEvent(pointerEvent("pointerdown", { pointerType, pointerId: 7, button: 0, clientX: x0 }));
    btn.dispatchEvent(pointerEvent("pointermove", { pointerType, pointerId: 7, clientX: x1 }));
    const shown = mark() !== null && !mark().hidden;
    btn.dispatchEvent(pointerEvent("pointerup", { pointerType, pointerId: 7, clientX: x1 }));
    return shown;
  };

  expect(drag(tab("Budget"), 20, 250)).toBe(true);
  await turn();
  expect(names()).toEqual(["Totals", "Sheet 1", "Budget"]);
  expect(mark()?.hidden ?? true).toBe(true);

  expect(drag(tab("Budget"), 210, 120)).toBe(true);
  await turn();
  expect(names()).toEqual(["Totals", "Budget", "Sheet 1"]);

  expect(drag(tab("Budget"), 110, 135)).toBe(true);
  await turn();
  expect(names()).toEqual(["Totals", "Budget", "Sheet 1"]);
  expect(mark().hidden).toBe(true);
  // The drop where it started added no step, so ⌘Z takes back the drag before it.
  press(inst.editor.textarea, "z", { metaKey: true });
  await turn();
  expect(names()).toEqual(["Totals", "Sheet 1", "Budget"]);
  press(inst.editor.textarea, "z", { metaKey: true, shiftKey: true });
  await turn();
  expect(names()).toEqual(["Totals", "Budget", "Sheet 1"]);

  expect(drag(tab("Sheet 1"), 220, 10, "touch")).toBe(false);
  await turn();
  expect(names()).toEqual(["Totals", "Budget", "Sheet 1"]);

  ui.dispose();
});

// Bug: duplicating a tab failed on matching record ids or placed it at the end, name_taken closed the rename input, or deleting tabs skipped confirmation or failed on last_sheet.
test("tabs duplicate with preserved record ids right after the source tab, move left/right, keep rename open on name_taken, and confirm delete while showing last_sheet on the final tab", async () => {
  const { Sap, ui, inst } = await start();
  const tabBtns = () => [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')];

  tabBtns()[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 400 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="duplicate-tab"]').click();

  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Copy of Budget", "Totals"]);
  const copyId = inst.tabs.list()[1].id;
  expect([...tableOf(copyId).querySelectorAll("tbody tr")].map((tr) => tr.getAttribute("data-id"))).toEqual(["r1", "r2", "r3"]);
  expect(Sap.grid(tableOf(copyId)).cell("B1").text).toBe("30.00 kg");

  tabBtns()[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 400 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="move-tab-right"]').click();
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Totals", "Copy of Budget"]);

  tabBtns()[2].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 400 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="move-tab-left"]').click();
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Copy of Budget", "Totals"]);

  tabBtns()[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  const renameInput = inst.chrome.bottomShadow.querySelector("[data-tab-rename]");
  renameInput.value = "Totals";
  press(renameInput, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.bottomShadow.querySelector("[data-tab-rename]")).toBe(renameInput);

  press(renameInput, "Escape");
  expect(inst.chrome.bottomShadow.querySelector("[data-tab-rename]")).toBeNull();
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget", "Copy of Budget", "Totals"]);

  for (const idx of [1, 1]) {
    tabBtns()[idx].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 400 }));
    inst.chrome.topShadow.querySelector('[data-menu-item="delete-tab"]').click();
    const dlg = inst.chrome.topShadow.querySelector('[role="dialog"]');
    expect(dlg).not.toBeNull();
    dlg.querySelector('button[type="submit"]').click();
  }
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget"]);

  tabBtns()[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 400 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-tab"]').click();
  const lastDlg = inst.chrome.topShadow.querySelector('[role="dialog"]');
  expect(lastDlg?.textContent).toContain("Budget");
  lastDlg.querySelector('button[type="submit"]').click();
  expect(tabBtns().map((b) => b.textContent)).toEqual(["Budget"]);
  expect(inst.chrome.noticeBar.hidden).toBe(false);

  ui.dispose();
});

const THREE_TABS = (looks = {}) =>
  BOOK()
    .replace('<section item data-id="s1" data-pos="V">', `<section item data-id="s1" data-pos="V"${looks.s1 ?? ""}>`)
    .replace('<section item data-id="s2" data-pos="l">', `<section item data-id="s2" data-pos="l"${looks.s2 ?? ""}>`)
    .replace(
      "<script type=\"application/json\" sheet-commit>",
      `<section item data-id="s3" data-pos="t"${looks.s3 ?? ""}><h2 bind="name">Notes</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td>x</td></tr></tbody></table></section>
<script type="application/json" sheet-commit>`,
    );

const tabMenu = (inst, idx) =>
  [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')][idx].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 400 }));
const stripNames = (inst) => [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')].map((b) => b.textContent);

// Bug: the tab menu's color row wrote the palette's upper-case code (refused) or nothing, the strip drew no color bar, or Reset color left the color.
test("the tab menu colors a tab, the strip shows the color as a bar, and Reset color clears it", async () => {
  const { root, ui, inst } = await start();
  const top = inst.chrome.topShadow;
  tabMenu(inst, 1);
  await turn();
  const swatch = top.querySelector('[aria-label="Tab color"] [data-swatch]');
  const hex = swatch.getAttribute("data-swatch").toLowerCase();
  swatch.click();
  expect(root.querySelector('section[data-id="s2"]').getAttribute("tab-color")).toBe(hex);
  expect(inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"] [data-tab-color]')?.getAttribute("data-tab-color")).toBe(hex);
  expect(inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"] [data-tab-color]')).toBeNull();

  tabMenu(inst, 1);
  top.querySelector('[data-menu-item="tab-color-reset"]').click();
  expect(root.querySelector('section[data-id="s2"]').hasAttribute("tab-color")).toBe(false);
  expect(inst.chrome.bottomShadow.querySelector("[data-tab-color]")).toBeNull();

  ui.dispose();
});

// Bug: Hide left the tab in the strip or on screen, undo did not bring it back and show it, Hidden tabs did not list it or Show did not bring it back, Hide stayed on for the only shown tab, or last_visible showed the engine's words.
test("Hide takes a tab off the strip and shows the next one, Hidden tabs shows it again, and the last shown tab stays", async () => {
  const { root, ui, inst } = await start();
  const top = inst.chrome.topShadow;
  const hiddenBtn = inst.chrome.bottomShadow.querySelector("[data-hidden-tabs]");
  expect(hiddenBtn.hidden).toBe(true);

  tabMenu(inst, 0);
  await turn();
  top.querySelector('[data-menu-item="hide-tab"]').click();
  expect(root.querySelector('section[data-id="s1"]').hasAttribute("tab-hidden")).toBe(true);
  expect(stripNames(inst)).toEqual(["Totals"]);
  expect(inst.tabs.activeId).toBe("s2");
  expect(hiddenBtn.hidden).toBe(false);
  expect(hiddenBtn.textContent).toBe("1 hidden");
  press(inst.editor.textarea, "z", { metaKey: true });
  expect(root.querySelector('section[data-id="s1"]').hasAttribute("tab-hidden")).toBe(false);
  expect(stripNames(inst)).toEqual(["Budget", "Totals"]);
  expect(inst.tabs.activeId).toBe("s1");
  press(inst.editor.textarea, "z", { metaKey: true, shiftKey: true });
  expect(stripNames(inst)).toEqual(["Totals"]);
  expect(inst.tabs.activeId).toBe("s2");

  tabMenu(inst, 0);
  expect(top.querySelector('[data-menu-item="hide-tab"]').getAttribute("aria-disabled")).toBe("true");
  top.querySelector('[data-menu-item="delete-tab"]').click();
  top.querySelector('[role="dialog"] button[type="submit"]').click();
  expect(inst.tabs.list().map((tab) => tab.id)).toEqual(["s1", "s2"]);
  expect(inst.chrome.noticeBar.textContent).toContain("Show another tab first. One tab must stay visible.");

  hiddenBtn.click();
  await turn();
  top.querySelector('[data-menu-item="show-hidden-tab"]').click();
  expect(root.querySelector('section[data-id="s1"]').hasAttribute("tab-hidden")).toBe(false);
  expect(stripNames(inst)).toEqual(["Budget", "Totals"]);
  expect(inst.tabs.activeId).toBe("s1");
  expect(hiddenBtn.hidden).toBe(true);

  ui.dispose();
});

// Bug: ⌥↑ or Move right counted hidden tabs, so ⌥↑ stayed on its tab (the hidden one sends it back) or the move put the tab beside a hidden one where the strip shows no change.
test("⌥↓, ⌥↑ and Move right skip a hidden tab", async () => {
  const { root, ui, inst } = await start(THREE_TABS({ s2: ' tab-hidden=""' }));
  expect(stripNames(inst)).toEqual(["Budget", "Notes"]);
  press(inst.editor.textarea, "ArrowDown", { altKey: true });
  expect(inst.tabs.activeId).toBe("s3");
  press(inst.editor.textarea, "ArrowUp", { altKey: true });
  expect(inst.tabs.activeId).toBe("s1");

  tabMenu(inst, 0);
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="move-tab-right"]').click();
  expect(stripNames(inst)).toEqual(["Notes", "Budget"]);
  expect([...root.querySelectorAll("section[item]")].map((s) => s.getAttribute("data-id"))).toEqual(["s2", "s3", "s1"]);

  ui.dispose();
});

// Bug: with every tab hidden (a merge of two hides), the strip was empty or the page showed a hidden tab other than the first.
test("when every tab is hidden the strip and the page show the first tab, whose menu offers Show", async () => {
  const { ui, inst } = await start(THREE_TABS({ s1: ' tab-hidden=""', s2: ' tab-hidden=""', s3: ' tab-hidden=""' }));
  expect(stripNames(inst)).toEqual(["Budget"]);
  expect(inst.tabs.activeId).toBe("s1");
  expect(inst.chrome.bottomShadow.querySelector("[data-hidden-tabs]").textContent).toBe("2 hidden");
  tabMenu(inst, 0);
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="hide-tab"]')).toBeNull();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="show-tab"]')).not.toBeNull();

  ui.dispose();
});

// The toolbar's menus load format-commands.js on the first click.
async function openToolMenu(inst, id) {
  inst.chrome.topShadow.querySelector(`[data-command="${id}"]`).click();
  for (let i = 0; i < 20 && !inst.chrome.topShadow.querySelector('[role="menu"]'); i++) await turn();
  return inst.chrome.topShadow.querySelector('[role="menu"]');
}

// Bug: Font size or Font wrote nothing or a spelling the engine drops, the toolbar did not show the active cell's size and font, or a font was not listed in its own font.
test("Font size and Font write the cell's size and font, each font is listed in its own font, and the toolbar shows them", async () => {
  const { Sap, ui, inst } = await start();
  const top = inst.chrome.topShadow;
  const cmd = (id) => top.querySelector(`[data-command="${id}"]`);
  const grid = () => Sap.grid(tableOf("s1"));
  expect(cmd("font-size").textContent).toBe("10");
  expect(cmd("font-family").textContent).toBe("Default");

  const sizes = await openToolMenu(inst, "font-size");
  expect(sizes.querySelector('[data-menu-item="font-size-10"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[data-menu-item="font-size-14"]').click();
  expect(grid().cell("A1").style).toContain("font-size:14pt");
  expect(cmd("font-size").textContent).toBe("14");

  const fonts = await openToolMenu(inst, "font-family");
  const georgia = fonts.querySelector('[data-menu-item="font-Georgia"]');
  const label = [...georgia.querySelectorAll("span")].filter((span) => span.textContent === "Georgia").at(-1);
  expect(label.style.getPropertyValue("font-family")).toBe("Georgia");
  georgia.click();
  expect(grid().cell("A1").style).toContain("font-family:Georgia");
  expect(cmd("font-family").textContent).toBe("Georgia");

  ui.dispose();
});

// Bug: the Align menu lost Top, Middle and Bottom, a rotation preset left the other preset's text-orientation behind, None kept the rotation, or Clear formatting kept the new looks.
test("Align sets the vertical place, Text rotation writes each preset whole, and Clear formatting removes both", async () => {
  const { Sap, ui, inst } = await start();
  const top = inst.chrome.topShadow;
  const grid = () => Sap.grid(tableOf("s1"));
  const vocab = Sap.grid.vocabulary;

  const align = await openToolMenu(inst, "align");
  expect(align.querySelector('[data-menu-item="middle"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[data-menu-item="top"]').click();
  expect(grid().cell("A1").style).toContain("vertical-align:top");

  await openToolMenu(inst, "rotate");
  top.querySelector('[data-menu-item="rotate-stacked"]').click();
  expect(grid().cell("A1").style).toContain("writing-mode:vertical-rl");
  expect(grid().cell("A1").style).toContain("text-orientation:upright");
  const rotate = await openToolMenu(inst, "rotate");
  expect(rotate.querySelector('[data-menu-item="rotate-stacked"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[data-menu-item="rotate-up"]').click();
  expect(grid().cell("A1").style).toContain(`writing-mode:${vocab.rotations.up["writing-mode"]}`);
  expect(grid().cell("A1").style).not.toContain("text-orientation");
  await openToolMenu(inst, "rotate");
  top.querySelector('[data-menu-item="rotate-none"]').click();
  expect(grid().cell("A1").style).not.toContain("writing-mode");

  await openToolMenu(inst, "rotate");
  top.querySelector('[data-menu-item="rotate-down"]').click();
  press(inst.editor.textarea, "\\", { metaKey: true });
  expect(grid().cell("A1").style ?? "").not.toMatch(/writing-mode|vertical-align/);

  ui.dispose();
});

// Bug: toolbar aria-pressed, number-format label or merge/unmerge label did not track the active cell, or commands stayed enabled while editing.
test("toolbar tracks active-cell pressed states, format label and Merge/Unmerge state, disables all commands while editing, and Ctrl+\\ clears formatting", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const cmd = (id) => inst.chrome.topShadow.querySelector(`[data-command="${id}"]`);

  expect(cmd("number-format").textContent).toBe("Automatic");
  expect(cmd("merge").getAttribute("aria-disabled")).toBe("true");

  press(textarea, "ArrowRight");
  expect(cmd("number-format").textContent).toBe("Custom");

  press(textarea, "b", { metaKey: true });
  await turn();
  press(textarea, "i", { metaKey: true });
  press(textarea, "X", { metaKey: true, shiftKey: true });
  cmd("wrap").click();
  expect(cmd("bold").getAttribute("aria-pressed")).toBe("true");
  expect(cmd("italic").getAttribute("aria-pressed")).toBe("true");
  expect(cmd("strikethrough").getAttribute("aria-pressed")).toBe("true");
  expect(cmd("wrap").getAttribute("aria-pressed")).toBe("true");

  cmd("currency").click();
  expect(cmd("number-format").textContent).toBe("Currency");

  press(textarea, "\\", { metaKey: true });
  expect(cmd("bold").getAttribute("aria-pressed")).toBe("false");
  expect(cmd("italic").getAttribute("aria-pressed")).toBe("false");
  expect(cmd("strikethrough").getAttribute("aria-pressed")).toBe("false");
  expect(cmd("wrap").getAttribute("aria-pressed")).toBe("false");
  expect(cmd("number-format").textContent).toBe("Automatic");

  press(textarea, "ArrowRight", { shiftKey: true });
  expect(cmd("merge").getAttribute("aria-disabled")).toBeNull();
  expect(cmd("merge").getAttribute("aria-label")).toBe("Merge cells");
  expect(cmd("merge").getAttribute("aria-pressed")).toBe("false");
  cmd("merge").click();
  expect(cmd("merge").getAttribute("aria-label")).toBe("Unmerge cells");
  expect(cmd("merge").getAttribute("aria-pressed")).toBe("true");

  typeInto(textarea, "editing");
  expect(inst.editor.editing).toBe(true);
  for (const id of ["bold", "number-format", "merge"]) {
    expect(cmd(id).getAttribute("aria-disabled")).toBe("true");
  }
  expect(inst.chrome.bottomShadow.querySelector('[data-command="add-tab"]').getAttribute("aria-disabled")).toBe("true");

  press(textarea, "Escape");
  ui.dispose();
});

const TITLE_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"><col data-id="c4" data-pos="x"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td colspan="3">Budget 2026</td><td hidden></td><td hidden></td><td></td></tr>
<tr data-id="r2" data-pos="l"><td>Rent</td><td n v="10">10</td><td n v="20">20</td><td n v="30">30</td></tr>
<tr data-id="r3" data-pos="t"><td>Food</td><td n v="1">1</td><td n v="2">2</td><td n v="3">3</td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Totals</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td n v="7">7</td><td></td></tr></tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;

const NO_POS_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1"><h2 bind="name">One</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td n v="1">1</td><td></td></tr></tbody></table></section>
<section item data-id="s2"><h2 bind="name">Two</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td n v="2">2</td><td></td></tr></tbody></table></section>
<section item data-id="s3"><h2 bind="name">Three</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td n v="3">3</td><td></td></tr></tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;

const colIds = () => [...tableOf("s1").querySelectorAll("colgroup > col")].map((c) => c.getAttribute("data-id"));
const tabLabels = (inst) => [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')].map((b) => b.textContent);
const openTabMenu = (inst, index) =>
  inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')[index].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40 + index * 40, clientY: 400 }),
  );

// Bug: a header click under a merge grew the selection through the merge, so the menu, Delete and Bold acted on A:C.
test("a column header click under a merged title selects only that column for its menu, Delete columns and Bold", async () => {
  const { Sap, ui, inst } = await start(TITLE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;
  expect(grid().cell("A1").span).toEqual({ rows: 1, cols: 3 });

  inst.overlays.shadow.querySelector('[data-col="2"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(inst.chrome.nameBox.textContent).toBe("C1:C3");

  press(textarea, "b", { metaKey: true });
  await turn();
  expect(grid().cell("A2").style).toBeNull();
  expect(grid().cell("B2").style).toBeNull();
  expect(grid().cell("C2").style).toContain("font-weight:bold");
  press(textarea, "b", { metaKey: true });

  press(textarea, "Delete");
  expect(grid().get("C2")).toBeNull();
  expect(grid().get("C3")).toBeNull();
  expect(grid().get("A2")).toBe("Rent");
  expect(grid().get("B2")).toBe(10);
  expect(grid().cell("A1").span).toEqual({ rows: 1, cols: 3 });

  inst.overlays.shadow.querySelector('[data-col="2"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 10 }));
  expect(inst.chrome.nameBox.textContent).toBe("C1:C3");
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="insert-left"]').textContent).toContain("Insert 1 left");
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-cols"]').click();

  expect(colIds()).toEqual(["c1", "c2", "c4"]);
  expect(grid().get("A2")).toBe("Rent");
  expect(grid().get("B2")).toBe(10);

  ui.dispose();
});

// Bug: a header menu left open while the Grid gained a column deleted the column that moved into its old index.
test("a column header menu closes when the Grid gains a column outside the interface", async () => {
  const { Sap, ui, inst } = await start(TITLE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));

  inst.overlays.shadow.querySelector('[data-col="3"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 10 }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).not.toBeNull();

  grid().insertCols("A", 1);
  await frame();

  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).toBeNull();
  expect(colIds()).toHaveLength(5);
  expect(colIds()).toContain("c4");

  // The same menu also closes on a tab switch and on a restart.
  inst.overlays.shadow.querySelector('[data-col="1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 10 }));
  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).not.toBeNull();
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).toBeNull();

  inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]').click();
  inst.overlays.shadow.querySelector('[data-col="1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 10 }));
  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).not.toBeNull();
  ui.restart();
  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).toBeNull();

  ui.dispose();
});

// Bug: a merge dialog left open while the Grid changed underneath merged stale coordinates over a coworker's cells.
test("the merge dialog closes when the Grid changes outside the interface", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));

  selectB2ToC3(inst.editor.textarea);
  inst.chrome.topShadow.querySelector('[data-command="merge"]').click();
  await turn();
  expect(inst.chrome.topShadow.querySelector('[role="dialog"]')).not.toBeNull();

  grid().set("A1", "peer");
  expect(inst.chrome.topShadow.querySelector('[role="dialog"]')).toBeNull();

  ui.dispose();
});

// A double-click on a tab you are not on switches to it and opens its rename field, as in Google Sheets. Fails if the
// tab strip rebuilt by the first click drops the rename the second click starts.
test("double-clicking a tab that is not active switches to it and opens its rename field", async () => {
  const { ui, inst } = await start();
  const tabBtn = (id) => inst.chrome.bottomShadow.querySelector(`[data-tab-id="${id}"]`);
  const other = inst.tabs.list().find((t) => t.id !== inst.tabs.activeId).id;
  tabBtn(other).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  tabBtn(other).click();
  tabBtn(other).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  tabBtn(other).click();
  tabBtn(other).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await turn();
  await turn();
  expect(inst.tabs.activeId).toBe(other);
  const input = inst.chrome.bottomShadow.querySelector("[data-tab-rename]");
  expect(input).not.toBeNull();
  ui.dispose();
});

// Bug: the rename input ignored blur, so clicking away left the input with no tab button and the typed name lost.
test("a tab rename commits on blur and on a cell click, and never opens over a cell edit that cannot commit", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const renameInput = () => inst.chrome.bottomShadow.querySelector("[data-tab-rename]");
  const tabBtn = (id) => inst.chrome.bottomShadow.querySelector(`[data-tab-id="${id}"]`);

  tabBtn("s1").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await turn();
  renameInput().value = "Q1";
  renameInput().dispatchEvent(new FocusEvent("blur"));
  expect(renameInput()).toBeNull();
  expect(tabLabels(inst)).toEqual(["Q1", "Totals"]);

  tabBtn("s1").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  renameInput().value = "Q1 budget";
  tableOf("s1").querySelector("tbody tr td").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(renameInput()).toBeNull();
  expect(tabLabels(inst)).toEqual(["Q1 budget", "Totals"]);

  ui.dispose();

  jest.spyOn(console, "warn").mockImplementation(() => {});
  const broken = await start(BOOK().replace("<td>Note</td>", '<td hidden bad>bad</td>'));
  const brokenTextarea = broken.inst.editor.textarea;
  typeInto(brokenTextarea, "9");
  press(brokenTextarea, "Enter");
  expect(broken.inst.editor.editing).toBe(true);
  broken.inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await turn();
  expect(broken.inst.chrome.bottomShadow.querySelector("[data-tab-rename]")).toBeNull();

  broken.ui.dispose();
});

// Bug: right-clicking a cell inside a whole-column selection opened the cell menu, whose Delete row removed row 1.
test("a cell context menu inside a whole-column selection opens the column menu, and otherwise acts on the clicked row and column", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  const firstCell = () => cells()[0].children[0].textContent;
  expect(firstCell()).toBe("1");

  inst.overlays.shadow.querySelector('[data-col="2"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(inst.chrome.nameBox.textContent).toBe("C1:C6");
  cells()[5].children[2].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="delete-row"]')).toBeNull();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="delete-cols"]')).not.toBeNull();
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-cols"]').click();
  expect(grid().size.rows).toBe(6);
  expect(grid().size.cols).toBe(5);
  expect(firstCell()).toBe("1");

  // A range whose top row is row 1, right-clicked on row 3: the cell menu acts on the clicked row.
  const colB = () => cells().map((tr) => tr.children[1].textContent);
  expect(colB()).toEqual(["2", "3", "5", "", "", ""]);
  cells()[0].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  cells()[2].children[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  expect(inst.chrome.nameBox.textContent).toBe("A1:C3");
  cells()[2].children[2].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-row"]').click();
  expect(grid().size.rows).toBe(5);
  expect(colB()).toEqual(["2", "3", "", "", ""]);
  expect(firstCell()).toBe("1");

  ui.dispose();
});

// Bug: a header right-click while picking a reference on another tab committed the edit and deleted a row on the edited tab.
test("a header menu and resize drag do nothing while picking a reference on another tab", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const budget = () => Sap.grid(tableOf("s1"));
  const totals = () => Sap.grid(tableOf("s2"));

  typeInto(textarea, "=SUM(");
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  expect(inst.tabs.activeId).toBe("s2");
  expect(inst.editor.editing).toBe(true);

  inst.overlays.shadow.querySelector('[data-row="0"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 60 }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[role="menu"]')).toBeNull();
  inst.overlays.shadow.querySelector('[data-col-resize="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 200 }));
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 260 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 260 }));
  await turn();

  expect(inst.editor.editing).toBe(true);
  expect(inst.tabs.activeId).toBe("s2");
  expect(budget().input("A1")).toBe("3");
  expect(budget().size).toEqual({ rows: 3, cols: 3 });
  expect(totals().size).toEqual({ rows: 1, cols: 2 });
  expect(tableOf("s1").querySelector('col[data-id="c2"]').getAttribute("style")).toBeNull();
  expect(tableOf("s2").querySelector('col[data-id="c2"]').getAttribute("style")).toBeNull();
  expect(budget().get("A2")).toBe(4);

  press(textarea, "Escape");
  ui.dispose();
});

// Bug: the merge dialog drew raw radios on the page, so a page stylesheet hid them and Enter on a choice did nothing.
test("the merge dialog's choices are shadow-root controls that Enter picks under a page stylesheet hiding inputs", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const style = document.createElement("style");
  style.textContent = "input { display: none }";
  document.head.append(style);

  selectB2ToC3(inst.editor.textarea);
  inst.chrome.topShadow.querySelector('[data-command="merge"]').click();
  await turn();
  const dialog = inst.chrome.topShadow.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();

  const choices = [...dialog.querySelectorAll('[role="radio"]')];
  expect(choices).toHaveLength(4);
  expect(choices.map((c) => c.localName)).toEqual(["button", "button", "button", "button"]);
  expect(choices[0].getRootNode()).not.toBe(document);
  expect(choices[0].getAttribute("aria-checked")).toBe("true");

  press(choices[1], "Enter");
  expect(inst.chrome.topShadow.querySelector('[role="dialog"]')).toBeNull();
  expect(grid().cell("B2").span).toEqual({ rows: 2, cols: 2 });
  expect(grid().get("B2")).toBe(4);

  ui.dispose();
});

// Bug: Shift+F10 or the ContextMenu key on a focused tab button opened nothing, so keyboard users could not reach tab actions.
test("Shift+F10 and the ContextMenu key on a focused tab button open that tab's menu", async () => {
  const { ui, inst } = await start();
  const tabBtn = (id) => inst.chrome.bottomShadow.querySelector(`[data-tab-id="${id}"]`);

  tabBtn("s2").dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="duplicate-tab"]')).not.toBeNull();
  expect(inst.chrome.topShadow.querySelector('[role="menu"]').getAttribute("aria-label")).toContain("Totals");
  inst.menu.close();

  tabBtn("s1").dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }));
  expect(inst.chrome.topShadow.querySelector('[role="menu"]').getAttribute("aria-label")).toContain("Budget");

  ui.dispose();
});

// Bug: tabs authored without data-pos kept an empty order key, so a duplicate landed last and a move left did nothing.
test("duplicating the first tab places the copy second and moving the second tab left makes it first when tabs have no data-pos", async () => {
  const first = await start(NO_POS_BOOK());
  expect(tabLabels(first.inst)).toEqual(["One", "Two", "Three"]);
  openTabMenu(first.inst, 0);
  await turn();
  first.inst.chrome.topShadow.querySelector('[data-menu-item="duplicate-tab"]').click();
  expect(tabLabels(first.inst)).toEqual(["One", "Copy of One", "Two", "Three"]);
  first.ui.dispose();

  const second = await start(NO_POS_BOOK());
  openTabMenu(second.inst, 1);
  await turn();
  second.inst.chrome.topShadow.querySelector('[data-menu-item="move-tab-left"]').click();
  expect(tabLabels(second.inst)).toEqual(["Two", "One", "Three"]);
  second.ui.dispose();
});

// Bug: the toolbar scanned every selected cell on every repaint, so Select All on a big sheet cost one grid.cell call per cell.
test("a repaint with 200 rows and 26 columns selected asks the Grid for fewer than 100 cells", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  const block = Array.from({ length: 200 }, (_, r) => Array.from({ length: 26 }, (_, c) => r * 26 + c));
  grid.setRange("A1", block, { grow: true });
  await frame();

  press(inst.editor.textarea, "a", { metaKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:Z200");

  const spy = jest.spyOn(grid, "cell");
  window.dispatchEvent(new Event("resize"));
  await frame();

  expect(spy.mock.calls.length).toBeLessThan(100);
  ui.dispose();
}, 90000);

const MERGED_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td rowspan="2">Title</td><td n v="1">1</td></tr>
<tr data-id="r2" data-pos="l"><td hidden></td><td n v="2">2</td></tr>
<tr data-id="r3" data-pos="t"><td>a</td><td n v="3">3</td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;

// Bug: a selection rebuilt after an undo anchored on the covered half of a vertical merge, so typing into it was refused.
test("typing into the selection an undo leaves beside a vertical merge commits without a covered-position notice", async () => {
  const { Sap, ui, inst } = await start(MERGED_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  expect(grid().cell("A1").span).toEqual({ rows: 2, cols: 1 });

  cells()[1].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  cells()[2].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  expect(inst.chrome.nameBox.textContent).toBe("A1:B3");

  press(textarea, "b", { metaKey: true });
  await turn();
  press(textarea, "z", { metaKey: true });
  expect(inst.chrome.noticeBar.hidden).toBe(true);

  typeInto(textarea, "hello");
  press(textarea, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  expect(grid().get("A1:B3").flat()).toContain("hello");

  ui.dispose();
});

const C8B_SLICE_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"><col data-id="c4" data-pos="x"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td></td><td></td><td></td><td></td></tr>
<tr data-id="r2" data-pos="l"><td></td><td n v="1">1</td><td n f="=B2*2" v="2">2</td><td></td></tr>
<tr data-id="r3" data-pos="t"><td></td><td n v="2">2</td><td></td><td></td></tr>
<tr data-id="r4" data-pos="v"><td></td><td></td><td></td><td></td></tr>
<tr data-id="r5" data-pos="x"><td></td><td></td><td></td><td></td></tr>
<tr data-id="r6" data-pos="z"><td></td><td></td><td></td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;

function readBlobText(blob) {
  if (typeof blob.text === "function") return blob.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

// Bug: fill-handle drag or double-click missed series/formula shifting, find missed evaluated matches, status bar miscalculated aggregates, CSV import evaluated formulas, or multi-cell writes split across undo steps.
test("c8b slice: drag fill B2:B3 to B6, double-click fill C2 formulas, find '4', check status bar on B2:B6, import and export CSV, and undo each write in one step", async () => {
  const { Sap, ui, inst } = await start(C8B_SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const budget = () => Sap.grid(tableOf("s1"));
  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];

  // Select B2:B3 and drag the fill handle down to B6 -> 3, 4, 5.
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.value).toBe("B2:B3");

  const fillHandle = inst.overlays.shadow.querySelector("[data-fill-handle]");
  const fillPreview = () => inst.overlays.shadow.querySelector("[data-fill-preview]");
  expect(fillHandle.hidden).toBe(false);

  fillHandle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 70 }));
  await turn();
  rows()[5].children[1].dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 152, clientY: 160 }));
  expect(fillPreview()).not.toBeNull();
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 152, clientY: 160 }));
  await turn();

  expect(fillPreview()).toBeNull();
  expect(budget().get("B2:B6")).toEqual([[1], [2], [3], [4], [5]]);
  expect(inst.chrome.nameBox.value).toBe("B2:B6");

  // Select C2 (=B2*2) and double-click its fill handle -> C3:C6 hold =B3*2 .. =B6*2.
  rows()[1].children[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("C2");
  fillHandle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await turn();

  expect([3, 4, 5, 6].map((r) => budget().input(`C${r}`))).toEqual(["=B3*2", "=B4*2", "=B5*2", "=B6*2"]);
  expect(budget().get("C2:C6")).toEqual([[2], [4], [6], [8], [10]]);

  // Cmd+F "4" finds C3 (shown 4) then Enter steps to B5 (4), Escape closes and returns focus.
  press(textarea, "f", { metaKey: true });
  await turn();
  const findBar = inst.chrome.topShadow.querySelector("[data-sheet-find]");
  const findInput = findBar.querySelector("[data-find-input]");
  const findCount = findBar.querySelector("[data-find-count]");
  expect(findBar.hidden).toBe(false);

  typeInto(findInput, "4");
  expect(findCount.textContent).toBe("1 of 2");
  expect(inst.chrome.nameBox.value).toBe("C3");
  press(findInput, "Enter");
  expect(findCount.textContent).toBe("2 of 2");
  expect(inst.chrome.nameBox.value).toBe("B5");
  press(findInput, "Escape");
  expect(findBar.hidden).toBe(true);

  // Select B2:B6 -> status bar shows "Sum 15 · Average 3 · Count 5".
  rows()[1].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[5].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("B2:B6");
  expect(inst.chrome.statusText.textContent).toBe("Sum 15 · Average 3 · Count 5");

  // Import a CSV into a new tab through the preview dialog.
  inst.chrome.topShadow.querySelector('[data-top-menu="File"]').click();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="import-delimited"]').click();
  const fileInput = inst.chrome.topShadow.querySelector("[data-csv-file-input]");
  expect(fileInput).not.toBeNull();
  const csvFile = new File(["Item,Qty\nApples,12\nPears,=1+1"], "Inventory.csv", { type: "text/csv" });
  Object.defineProperty(fileInput, "files", { configurable: true, value: [csvFile] });
  fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  await turn();
  await turn();

  const importDlg = inst.chrome.topShadow.querySelector('[role="dialog"]');
  expect(importDlg).not.toBeNull();
  importDlg.querySelector('button[type="submit"]').click();

  expect(tabLabels(inst)).toEqual(["Budget", "Inventory"]);
  const invId = inst.tabs.activeId;
  const invGrid = () => Sap.grid(tableOf(invId));
  expect(invGrid().get("A1:B3")).toEqual([
    ["Item", "Qty"],
    ["Apples", 12],
    ["Pears", "=1+1"],
  ]);

  // Export that tab as CSV, text written as it is (as Google Sheets writes it), and revoke the Blob URL.
  const prevCreateObj = window.URL.createObjectURL;
  const prevRevokeObj = window.URL.revokeObjectURL;
  let exportedBlob = null;
  let downloadName = "";
  window.URL.createObjectURL = jest.fn((b) => {
    exportedBlob = b;
    return "blob:https://example.com/inventory";
  });
  window.URL.revokeObjectURL = jest.fn();
  const clickSpy = jest.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    downloadName = this.download;
  });

  try {
    // Safari aborts the download when the Blob URL is revoked before WebKit reads the Blob.
    const scheduled = [];
    const timerSpy = jest.spyOn(globalThis, "setTimeout").mockImplementation((fn, ms) => {
      scheduled.push({ fn, ms });
      return 0;
    });
    inst.chrome.topShadow.querySelector('[data-top-menu="File"]').click();
    inst.chrome.topShadow.querySelector('[data-menu-item="export-csv"]').click();
    timerSpy.mockRestore();
    expect(downloadName).toBe("Inventory.csv");
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();
    const revoke = scheduled.find((t) => t.ms === 40000);
    expect(revoke).toBeTruthy();
    revoke.fn();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith("blob:https://example.com/inventory");
    const exportedText = await readBlobText(exportedBlob);
    expect(exportedText.split("\r\n").slice(0, 3)).toEqual(["Item,Qty", "Apples,12", "Pears,=1+1"]);
  } finally {
    clickSpy.mockRestore();
    window.URL.createObjectURL = prevCreateObj;
    window.URL.revokeObjectURL = prevRevokeObj;
  }

  // Each write (CSV import into the new Inventory tab, autofill C3:C6 on Budget, drag fill B4:B6 on Budget) is one undo step.
  press(textarea, "z", { metaKey: true });
  expect(tabLabels(inst)).toEqual(["Budget"]);
  expect(tableOf(invId)).toBeNull();

  inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]').click();
  press(textarea, "z", { metaKey: true });
  expect(budget().get("C2:C6")).toEqual([[2], [null], [null], [null], [null]]);

  press(textarea, "z", { metaKey: true });
  expect(budget().get("B2:B6")).toEqual([[1], [2], [null], [null], [null]]);

  ui.dispose();
});

// Bug: Ctrl+D/Ctrl+R stepped numbers as a series instead of copying with shifted formulas, Ctrl+Enter wrote only the active cell, fill handle stayed visible while editing or on whole-axis selection, or cutting a merge threw instead of showing sapjs's notice.
test("Ctrl+D, Ctrl+R, context-menu Fill and Ctrl+Enter each write shifted formulas in one undo step, hide the fill handle on whole-axis or edit states, and show sapjs's notice when fill cuts a merge", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));
  const fillHandle = inst.overlays.shadow.querySelector("[data-fill-handle]");

  grid().set("A2", 10);
  grid().set("A3", 20);
  grid().set("A4", 30);
  grid().set("B2", "=A2+1");
  grid().set("C2", 7);
  await frame();

  // Select B2:C4 and press Cmd+D -> plain copy (7 stays 7, no series) with formulas shifted per row, 1 undo step.
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.value).toBe("B2:C4");

  press(textarea, "d", { metaKey: true });
  await turn();
  expect([2, 3, 4].map((r) => grid().input(`B${r}`))).toEqual(["=A2+1", "=A3+1", "=A4+1"]);
  expect(grid().get("B2:C4")).toEqual([
    [11, 7],
    [21, 7],
    [31, 7],
  ]);
  press(textarea, "z", { metaKey: true });
  expect(grid().get("B3:C4")).toEqual([
    [5, 10],
    [null, null],
  ]);

  // Select B2:D2 and press Cmd+R -> shifts formula horizontally in 1 undo step.
  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  rows()[1].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[1].children[3].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("B2:D2");
  press(textarea, "r", { metaKey: true });
  expect(["B2", "C2", "D2"].map((ref) => grid().input(ref))).toEqual(["=A2+1", "=B2+1", "=C2+1"]);
  press(textarea, "z", { metaKey: true });
  expect(grid().get("C2:D2")).toEqual([[7, null]]);

  // Cell context menu exposes Fill down and Fill right.
  rows()[1].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[2].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  rows()[2].children[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="fill-right"]')).not.toBeNull();
  inst.chrome.topShadow.querySelector('[data-menu-item="fill-down"]').click();
  expect(grid().input("B3")).toBe("=A3+1");
  press(textarea, "z", { metaKey: true });

  // Select B2:C3, start editing "=A2*10", verify fill handle hides while editing, and press Cmd+Enter -> 1 undo step.
  rows()[1].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[2].children[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(fillHandle.hidden).toBe(false);

  typeInto(textarea, "=A2*10");
  expect(fillHandle.hidden).toBe(true);
  press(textarea, "Enter", { metaKey: true });
  expect(grid().input("B2")).toBe("=A2*10");
  expect(grid().input("C2")).toBe("=B2*10");
  expect(grid().input("B3")).toBe("=A3*10");
  expect(grid().input("C3")).toBe("=B3*10");
  expect(grid().get("B2:C3")).toEqual([
    [100, 1000],
    [200, 2000],
  ]);

  press(textarea, "z", { metaKey: true });
  expect(grid().input("B2")).toBe("=A2+1");
  expect(grid().get("C2")).toBe(7);

  // Fill handle hides on whole-column selection.
  inst.overlays.shadow.querySelector('[data-col="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(fillHandle.hidden).toBe(true);

  // Dragging fill into a partial merge is refused with sapjs's covered-cell notice.
  grid().merge("B4:C4");
  await frame();
  rows()[2].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("B3");
  fillHandle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 90 }));
  rows()[3].children[1].dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 150, clientY: 120 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 150, clientY: 120 }));
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain(
    "Fill can't cover only part of a merged cell. Unmerge it, or fill a range that holds all of it.",
  );

  ui.dispose();
});

// Bug: the status bar's Sum and Average used the active cell's format instead of the numbers' format.
test("status bar formats Sum and Average with the first number cell's format", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  grid.set("A1", "Amount");
  grid.set("A2", 5);
  grid.set("A3", 7.5);
  grid.format("A2", { fmt: "$#,##0.00" });
  grid.format("A3", { fmt: "$#,##0.00" });
  await frame();

  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  await frame();
  expect(inst.chrome.nameBox.value).toBe("A1:A3");
  expect(inst.chrome.statusText.textContent).toBe("Sum $12.50 · Average $6.25 · Count 2");

  ui.dispose();
});

// Bug: status bar formatted sums as dates when the active cell had a date format, failed to count text-only selections, showed aggregates on single cells or merges, or scanned over 100,000 cells.
test("status bar formats numeric aggregates in the active cell's number format, shows Count on text-only selections, and stays blank on single cells, single merges, or >100,000 cells", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  // Single cell shows nothing.
  expect(inst.chrome.statusText.textContent).toBe("");

  // Currency active cell formats Sum and Average as currency.
  grid.format("B2", { fmt: "$#,##0.00" });
  await frame();
  selectB2ToC3(textarea);
  expect(inst.chrome.statusText.textContent).toBe("Sum $22.00 · Average $5.50 · Count 4");

  // Date active cell falls back to automatic number formatting for Sum and Average.
  grid.format("B2", { fmt: "m/d/yyyy" });
  await frame();
  expect(inst.chrome.statusText.textContent).toBe("Sum 22 · Average 5.5 · Count 4");

  // Single merged range shows nothing.
  grid.merge("B2:C3", { keep: "top-left" });
  await frame();
  expect(inst.chrome.statusText.textContent).toBe("");

  // Text-only multi-cell selection shows "Count N", and empty selection shows "".
  grid.set("D1", "Alpha");
  grid.set("E1", "Beta");
  await frame();
  const rows = [...tableOf("s1").querySelectorAll("tbody tr")];
  rows[0].children[3].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows[0].children[5].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.statusText.textContent).toBe("Count 2");

  rows[5].children[3].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows[5].children[5].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.statusText.textContent).toBe("");

  // Selection over 100,000 cells (1001 rows x 100 cols = 100,100 cells) shows nothing without scanning cells.
  grid.insertRows(6, 995, "after");
  grid.insertCols("F", 94, "after");
  await frame();
  const cellSpy = jest.spyOn(grid, "cell");
  press(textarea, "a", { metaKey: true });
  expect(inst.chrome.nameBox.value).toBe("A1:CV1001");
  expect(inst.chrome.statusText.textContent).toBe("");
  expect(cellSpy.mock.calls.length).toBeLessThan(200);

  ui.dispose();
}, 30000);

// Bug: nameBox stayed a static label or Ctrl+J failed to focus it, Enter failed to switch tabs or select ranges, or Escape lost the current coordinate.
test("Cmd+J focuses the name box input, Enter navigates to cells, ranges and other tabs, Escape restores the coordinate, and invalid refs show a notice", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const nameBox = inst.chrome.nameBox;

  expect(nameBox.localName).toBe("input");
  press(textarea, "j", { metaKey: true });
  expect(inst.chrome.topShadow.activeElement).toBe(nameBox);

  nameBox.value = "C2";
  press(nameBox, "Enter");
  await turn();
  expect(ui.selection).toEqual({
    tab: "s1",
    anchor: { row: "r2", col: "c3" },
    focus: { row: "r2", col: "c3" },
  });
  expect(nameBox.value).toBe("C2");

  nameBox.focus();
  nameBox.value = "Totals!A1:B1";
  press(nameBox, "Enter");
  expect(inst.tabs.activeId).toBe("s2");
  expect(nameBox.value).toBe("A1:B1");

  nameBox.focus();
  nameBox.value = "typed-draft";
  press(nameBox, "Escape");
  expect(nameBox.value).toBe("A1:B1");
  expect(inst.chrome.noticeBar.hidden).toBe(true);

  nameBox.focus();
  nameBox.value = "Missing!A1";
  press(nameBox, "Enter");
  expect(inst.tabs.activeId).toBe("s2");
  expect(inst.chrome.noticeBar.hidden).toBe(false);

  ui.dispose();
});

// Bug: the first name box jump after the page loaded waited for find.js to load, and the keys typed
// meanwhile went into the name box and were lost: Enter on C3, then 1234 at once, saved 34.
test("keys typed right after a name box jump land in the cell it names, in order, while find.js still loads", async () => {
  let release = () => {};
  const loaded = new Promise((resolve) => {
    release = resolve;
  });
  const { Sap, ui, inst } = await start(BOOK(), { loaders: { find: () => loaded.then(() => import("../../../src/sheet/find.js")) } });
  press(inst.editor.textarea, "j", { metaKey: true });
  const nameBox = inst.chrome.nameBox;
  nameBox.value = "C3";
  press(nameBox, "Enter");
  typeKeys("12");
  release();
  await turn();
  await turn();
  typeKeys("34");
  press(inst.editor.textarea, "Enter");
  expect(Sap.grid(tableOf("s1")).get("C3")).toBe(1234);
  ui.dispose();
});

// Bug: a place past the tab's last row showed a notice and left the focus in the name box, so the
// next keys typed into the name box instead of a cell.
// Bug: a place past the tab's last row or column went to the last one, so a person who typed G40
// to paste into empty space pasted over the last rows instead. The tab grows to hold the place.
test("a name box place past the last row or column grows the tab to hold it, in its own undo step, and the next keys type into that cell", async () => {
  const { Sap, ui, inst } = await start();
  const grid = () => Sap.grid(tableOf("s1"));
  const nameBox = inst.chrome.nameBox;
  const jump = async (place) => {
    press(inst.editor.textarea, "j", { metaKey: true });
    nameBox.value = place;
    press(nameBox, "Enter");
    await turn();
  };

  await jump("B9");
  expect(grid().size).toEqual({ rows: 9, cols: 3 });
  expect(nameBox.value).toBe("B9");
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  typeKeys("7");
  press(inst.editor.textarea, "Enter");
  expect(grid().get("B9")).toBe(7);
  press(inst.editor.textarea, "z", { metaKey: true });
  expect(grid().get("B9")).toBeNull();
  expect(grid().size.rows).toBe(9);
  press(inst.editor.textarea, "z", { metaKey: true });
  expect(grid().size.rows).toBe(3);

  await jump("B2:E4");
  expect(grid().size).toEqual({ rows: 4, cols: 5 });
  expect(nameBox.value).toBe("B2:E4");

  await jump("A20000");
  expect(grid().size).toEqual({ rows: 4, cols: 5 });
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  ui.dispose();
});

// Bug: link chip opened javascript:/data: schemes, failed on HYPERLINK literals or mailto:, left >60-char URLs untruncated, or wrote <a> nodes into [sheet-workbook]; Cmd+click on a link cell opened the link instead of adding a range.
test("link chip opens only http, https and mailto URLs or HYPERLINK string literals, truncates the chip text to 60 chars, never writes links into [sheet-workbook], and Cmd+click on a link cell adds a range", async () => {
  const { Sap, root, ui, inst } = await start(SLICE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  const openSpy = jest.spyOn(window, "open").mockImplementation(() => null);

  const longHttps = "https://example.com/documentation/spreadsheets/reference/functions/lookup-and-index";
  grid.set("A1", longHttps);
  grid.set("A2", "mailto:team@example.com");
  grid.set("A3", '=HYPERLINK("http://example.org/guide", "Guide")');
  grid.set("B1", "javascript:alert(1)");
  grid.set("B2", '=HYPERLINK("javascript:alert(1)", "Click")');
  grid.set("B3", "data:text/html,<script>alert(1)</script>");
  await frame();

  const chip = inst.overlays.shadow.querySelector("[data-sheet-link-chip]");
  const chipUrl = chip.querySelector("[data-link-url]");
  const chipOpen = chip.querySelector("[data-link-open]");
  const rows = [...tableOf("s1").querySelectorAll("tbody tr")];

  // Active cell A1: >60-char https URL shows truncated 60-char chip label and safe Open link, with zero <a> inside [sheet-workbook].
  expect(chip.hidden).toBe(false);
  expect(chipUrl.textContent).toHaveLength(60);
  expect(chipOpen.getAttribute("href")).toBe(longHttps);
  expect(chipOpen.getAttribute("target")).toBe("_blank");
  expect(chipOpen.getAttribute("rel")).toBe("noopener noreferrer");
  expect(root.querySelectorAll("a")).toHaveLength(0);

  // Cmd+click on A2 (mailto:) and A3 (HYPERLINK string literal) adds each as a range, as on any
  // cell, and opens nothing: the chip shows the active cell's link and its Open opens it.
  rows[1].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, metaKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(chip.hidden).toBe(false);
  expect(chipUrl.textContent).toBe("mailto:team@example.com");
  expect(chipOpen.getAttribute("href")).toBe("mailto:team@example.com");

  rows[2].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, metaKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(chip.hidden).toBe(false);
  expect(chipUrl.textContent).toBe("http://example.org/guide");
  await frame();
  expect(inst.overlays.shadow.querySelectorAll(".sheet-sel-fill[data-more]").length).toBe(2);
  expect(openSpy).not.toHaveBeenCalled();

  // Unsafe schemes (javascript:, HYPERLINK("javascript:..."), data:) never show the chip and never open on Cmd+click.
  openSpy.mockClear();
  for (const r of [0, 1, 2]) {
    rows[r].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, metaKey: true }));
    expect(chip.hidden).toBe(true);
  }
  expect(openSpy).not.toHaveBeenCalled();

  ui.dispose();
});

// Bug: a link whose address a formula builds, such as an order number added to a page's address, had
// nothing to open. An unsafe one still has nothing. ⌘K would write today's address over the formula.
test("the link chip opens the address a formula builds, and ⌘K leaves its formula alone", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  grid.set("B1", "A7");
  grid.set("A1", '=IF(B1="","",HYPERLINK("https://example.com/"&B1,"Open"))');
  await frame();
  const chip = inst.overlays.shadow.querySelector("[data-sheet-link-chip]");
  const href = () => (chip.hidden ? null : chip.querySelector("[data-link-open]").getAttribute("href"));
  expect(href()).toBe("https://example.com/A7");
  grid.set("B1", "B8");
  await frame();
  expect(href()).toBe("https://example.com/B8");

  press(inst.editor.textarea, "k", { metaKey: true });
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-link-url]")).toBe(null);
  expect(inst.chrome.noticeBar.textContent).toContain("This link comes from a formula. Edit the formula to change it.");

  grid.set("A1", '=HYPERLINK("https://example.com/","Home")');
  press(inst.editor.textarea, "k", { metaKey: true });
  await turn();
  await turn();
  const form = inst.chrome.topShadow;
  expect([form.querySelector("[data-link-url]").value, form.querySelector("[data-link-text]").value]).toEqual(["https://example.com/", "Home"]);
  press(form.querySelector("[data-link-url]"), "Escape");

  grid.set("A1", '=HYPERLINK("java"&"script:alert(1)","Open")');
  await frame();
  expect(href()).toBe(null);
  ui.dispose();
});

// Bug: the chip sat at the active cell's left edge, so for a link cell near the right of the window
// its Open button was past the edge of the screen.
test("the link chip stays inside the scroll box for a link cell near its right edge", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const scroller = document.getElementById("scroller");
  // The active cell starts near the scroll box's right edge: the box ends 100 px in, and the chip is 200 px wide.
  scroller.getBoundingClientRect = () => ({ left: -500, top: 0, right: 100, bottom: 400, width: 600, height: 400 });
  const chip = inst.overlays.shadow.querySelector("[data-sheet-link-chip]");
  Object.defineProperty(chip, "offsetWidth", { configurable: true, get: () => 200 });
  Sap.grid(tableOf("s1")).set("A1", "https://example.com/");
  await frame();
  expect(chip.hidden).toBe(false);
  expect(parseFloat(chip.style.marginLeft) + 200).toBeLessThanOrEqual(100 - 8 - inst.overlays.root.getBoundingClientRect().left);
  ui.dispose();
});


// Bug: one failed lazy import() left the cached promise rejected for the life of the page, so the tool stayed dead forever.
test("lazyModule resets its cache on a failed load, reports the failure once, and succeeds on the next try", async () => {
  const { lazyModule } = await import("../../../src/appkit/lazy.js");
  const failures = [];
  let attempt = 0;
  const tool = lazyModule(
    () => {
      attempt += 1;
      return attempt === 1 ? Promise.reject(new Error("offline")) : Promise.resolve({ ready: true });
    },
    () => failures.push("notice"),
  );

  expect(await tool.load()).toBeNull();
  expect(failures).toEqual(["notice"]);
  expect(tool.peek()).toBeNull();

  expect(await tool.load()).toEqual({ ready: true });
  expect(tool.peek()).toEqual({ ready: true });
  expect(await tool.load()).toEqual({ ready: true });
  expect(failures).toEqual(["notice"]);
});

// Bug: a formatting key pressed before its module arrived applied to whatever cell was selected when the module landed.
test("a lazy formatting shortcut that lands after the selection moved drops the action instead of bolding the new cell", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.value).toBe("A1:A2");

  press(textarea, "b", { metaKey: true });
  press(textarea, "ArrowRight");
  await turn();

  expect(grid.cell("A1").style ?? null).toBeNull();
  expect(grid.cell("B1").style ?? null).toBeNull();

  press(textarea, "b", { metaKey: true });
  expect(grid.cell("B1").style).toContain("font-weight:bold");

  ui.dispose();
});

// Bug: two Import clicks before the CSV module arrived opened the menu and immediately closed it again.
test("clicking File twice before the CSV module arrives leaves the menu open once", async () => {
  const { ui, inst } = await start();
  const importBtn = inst.chrome.topShadow.querySelector('[data-top-menu="File"]');

  importBtn.click();
  importBtn.click();
  await turn();

  expect(inst.chrome.topShadow.querySelector('[data-menu-item="import-delimited"]')).not.toBeNull();
  importBtn.click();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="import-delimited"]')).toBeNull();

  ui.dispose();
});

// Bug: with a cell open, the File menu held only Print, so an import or a download looked missing.
// Print once went to window.print() alone, which Safari puts off for ever on a page with a live connection.
test("File holds the imports and downloads while a cell is open, a download saves that cell first, and Print prints", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const item = (id) => inst.chrome.topShadow.querySelector(`[data-menu-item="${id}"]`);
  const create = window.URL.createObjectURL;
  let blob = null;
  window.URL.createObjectURL = (made) => { blob = made; return "blob:https://example.com/one"; };
  // jsdom has none, and the download calls it 40 seconds later.
  window.URL.revokeObjectURL = () => {};
  const click = jest.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    press(textarea, "F2");
    typeInto(textarea, "typed just now");
    expect(inst.editor.editing).toBe(true);
    inst.chrome.topShadow.querySelector('[data-top-menu="File"]').click();
    await turn();
    await turn();
    expect(["import-delimited", "export-csv", "print"].map((id) => item(id) !== null)).toEqual([true, true, true]);
    item("export-csv").click();
    await turn();
    expect(inst.editor.editing).toBe(false);
    expect(Sap.grid(tableOf("s1")).get("A1")).toBe("typed just now");
    expect((await readBlobText(blob)).startsWith("typed just now")).toBe(true);
    const print = (document.execCommand = jest.fn(() => true));
    // Bug it catches: New, Duplicate and Download copy are only under the gear, and people look in File.
    const made = jest.fn();
    const { menu } = window.clay;
    window.clay.menu = { ...menu, fileItems: () => [{ id: "clay.new", label: "New workbook", run: made }] };
    inst.chrome.topShadow.querySelector('[data-top-menu="File"]').click();
    await turn();
    await turn();
    const rows = [...item("clay.new").parentElement.children].map((el) => el.getAttribute("data-menu-item") ?? el.getAttribute("role"));
    expect(rows.slice(0, 3)).toEqual(["clay.new", "separator", "import-delimited"]);
    item("clay.new").click();
    expect(made).toHaveBeenCalledTimes(1);
    window.clay.menu = menu;
    inst.chrome.topShadow.querySelector('[data-top-menu="File"]').click();
    await turn();
    await turn();
    item("print").click();
    expect(print.mock.calls).toEqual([["print"]]);
  } finally {
    delete document.execCommand;
    click.mockRestore();
    window.URL.createObjectURL = create;
  }
  ui.dispose();
});

const FIND_EDIT_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td></td><td></td></tr>
<tr data-id="r2" data-pos="l"><td></td><td></td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Totals</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td>match</td><td></td></tr>
<tr data-id="r2" data-pos="l"><td></td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></div></main>`;

// Bug: clicking a Find match while editing left the editor bound to the old tab and the old cell.
test("stepping Find while editing commits the edit into the cell being edited before the jump", async () => {
  const { Sap, ui, inst } = await start(FIND_EDIT_BOOK());
  const textarea = inst.editor.textarea;
  const budget = Sap.grid(tableOf("s1"));

  press(textarea, "f", { metaKey: true });
  await turn();
  const findBar = inst.chrome.topShadow.querySelector("[data-sheet-find]");
  const findInput = findBar.querySelector("[data-find-input]");
  typeInto(findInput, "match");
  expect(inst.tabs.activeId).toBe("s2");

  inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]').click();
  expect(inst.tabs.activeId).toBe("s1");
  typeInto(textarea, "draft");
  expect(inst.editor.editing).toBe(true);

  findBar.querySelector("[data-find-next]").click();
  expect(budget.get("A1")).toBe("draft");
  expect(inst.editor.editing).toBe(false);
  expect(inst.tabs.activeId).toBe("s2");

  ui.dispose();
});

// Bug: the status bar rounded a sum to 12 significant digits, showing cents that were never in the cells.
test("the status bar keeps every cent of a sum past 12 significant digits", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  grid.set("A1", 10000000000.12);
  grid.set("A2", 0.05);
  grid.format("A1:A2", { fmt: "$#,##0.00" });
  await frame();

  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  rows()[0].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[1].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

  expect(inst.chrome.nameBox.value).toBe("A1:A2");
  expect(inst.chrome.statusText.textContent).toContain("Sum $10,000,000,000.17");

  ui.dispose();
});

// Bug: delegating the tab long-press cancel to pointerout cancelled the press when the finger crossed onto the tab's label.
test("a touch long-press on a tab that slides onto its own label still opens the tab menu", async () => {
  const { ui, inst } = await start();
  const tabBtn = inst.chrome.bottomShadow.querySelector('[role="tab"]');
  const label = tabBtn.querySelector("span");

  tabBtn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 12, clientY: 400 }));
  tabBtn.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, cancelable: true, relatedTarget: label }));
  await new Promise((resolve) => setTimeout(resolve, 480));
  await turn();

  expect(inst.chrome.topShadow.querySelector('[data-menu-item="rename-tab"]')).not.toBeNull();

  ui.dispose();
});

// Bug: the name box kept the old coordinate when toolbar Undo moved the selection while the box had focus.
test("the name box follows the selection after a toolbar Undo while it has focus", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.value).toBe("B2");
  typeInto(textarea, "5");
  press(textarea, "Enter");
  expect(grid.get("B2")).toBe(5);
  await frame();
  expect(inst.chrome.nameBox.value).toBe("B3");

  inst.chrome.nameBox.focus();
  inst.chrome.topShadow.querySelector('[data-command="undo"]').click();
  expect(grid.get("B2")).toBe(8);
  expect(inst.chrome.nameBox.value).toBe("B2");

  ui.dispose();
});

// Bug: lazy command and fill modules either loaded eagerly at boot or swallowed the first shortcut key that triggered import().
test("pressing a lazy fill or formatting shortcut as the first action loads its module on demand and applies the key once loaded", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.value).toBe("A1:A2");
  expect(grid.get("A1:A2")).toEqual([[3], [4]]);

  // First Cmd+D triggers import("./fill.js") asynchronously, then applies Fill Down once loaded.
  press(textarea, "d", { metaKey: true });
  expect(grid.get("A2")).toBe(4);
  await turn();
  expect(grid.get("A2")).toBe(3);

  // First Cmd+I triggers import("./format-commands.js") asynchronously, then applies Italic once loaded.
  press(textarea, "i", { metaKey: true });
  expect(grid.cell("A1").style).toBeNull();
  await turn();
  expect(grid.cell("A1").style).toContain("font-style:italic");

  ui.dispose();
});

const C8C_SLICE_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Data</h2><table grid><colgroup><col data-id="c1" data-pos="F"><col data-id="c2" data-pos="P"><col data-id="c3" data-pos="Z"></colgroup>
<thead><tr data-id="r1" data-pos="F"><td>Item</td><td>Val</td><td>Echo</td></tr></thead>
<tbody>
<tr data-id="r2" data-pos="J"><td>first</td><td n v="30">30</td><td n f="=B2" v="30">30</td></tr>
<tr data-id="r3" data-pos="P"><td>second</td><td>apple</td><td>tag-apple</td></tr>
<tr data-id="r4" data-pos="V"><td>third</td><td n v="10">10</td><td>tag-10</td></tr>
<tr data-id="r5" data-pos="b"><td>fourth</td><td></td><td>tag-empty</td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

// Bug: Sort sheet moved frozen header rows or left other columns and row formulas behind, Ctrl+Z failed to restore the order in one step, or Sort range touched rows and columns outside the selection.
test("c8c slice: Sort sheet A to Z on column B keeps frozen row 1, moves all columns and shifts =B2 with its row, Ctrl+Z restores the order, and Sort range Z to A on A2:B3 moves only A2:B3", async () => {
  const { Sap, ui, inst } = await start(C8C_SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));
  expect(grid().issues).toEqual([]);

  // Right-click column B's header and choose "Sort sheet A to Z".
  inst.overlays.shadow
    .querySelector('[data-col="1"]')
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 10 }));
  await turn();
  const sortSheetAsc = inst.chrome.topShadow.querySelector('[data-menu-item="sort-sheet-asc"]');
  expect(sortSheetAsc?.textContent).toContain("Sort sheet A to Z");
  sortSheetAsc.click();

  // Frozen row 1 stays; B2:B5 come out 10, 30, "apple", empty; cols A and C move with their rows; =B2 moved to C3 as =B3 = 30.
  expect(tableOf("s1").tHead?.rows.length).toBe(1);
  expect(grid().get("A1:C5")).toEqual([
    ["Item", "Val", "Echo"],
    ["third", 10, "tag-10"],
    ["first", 30, 30],
    ["second", "apple", "tag-apple"],
    ["fourth", null, "tag-empty"],
  ]);
  expect(grid().input("C3")).toBe("=B3");
  expect(grid().get("C3")).toBe(30);

  // Cmd+Z puts the original row order and =B2 back in one undo step.
  press(textarea, "z", { metaKey: true });
  expect(grid().get("A1:C5")).toEqual([
    ["Item", "Val", "Echo"],
    ["first", 30, 30],
    ["second", "apple", "tag-apple"],
    ["third", 10, "tag-10"],
    ["fourth", null, "tag-empty"],
  ]);
  expect(grid().input("C2")).toBe("=B2");

  // Select A2:B3 with active cell B2 (mousedown B2, shift+mousedown A3) and "Sort range Z to A" from the cell menu.
  const bodyRows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  bodyRows()[0].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  bodyRows()[1].children[0].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("A2:B3");

  bodyRows()[0].children[0].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 60 }),
  );
  await turn();
  const sortRangeDesc = inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-desc"]');
  expect(sortRangeDesc?.textContent).toContain("Sort range Z to A");
  sortRangeDesc.click();

  // Only A2:B3 moved ("apple" before 30 in Z to A); rows 4:5 and column C stayed in their rows.
  expect(grid().get("A1:C5")).toEqual([
    ["Item", "Val", "Echo"],
    ["second", "apple", "apple"],
    ["first", 30, "tag-apple"],
    ["third", 10, "tag-10"],
    ["fourth", null, "tag-empty"],
  ]);
  expect(grid().input("C2")).toBe("=B2");

  press(textarea, "z", { metaKey: true });
  expect(grid().get("A2:C3")).toEqual([
    ["first", 30, 30],
    ["second", "apple", "tag-apple"],
  ]);

  ui.dispose();
});

const UNFROZEN_SORT_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Plain</h2><table grid><colgroup><col data-id="c1" data-pos="F"><col data-id="c2" data-pos="P"><col data-id="c3" data-pos="Z"></colgroup>
<tbody>
<tr data-id="r1" data-pos="F"><td>k2</td><td n v="20">20</td><td>x</td></tr>
<tr data-id="r2" data-pos="P"><td>k1</td><td n v="5">5</td><td>y</td></tr>
<tr data-id="r3" data-pos="Z"><td>k3</td><td n v="15">15</td><td>z</td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

// Bug: column header menu showed Sort range when the full sheet was selected or omitted it for one column, 1-row selections left Sort range enabled, or Sort sheet skipped row 1 when nothing was frozen.
test("column and cell menus disable Sort range on one row, offer Sort range on partial-sheet column selections, sort every row when none are frozen, and send cols null on full-width ranges", async () => {
  const { Sap, ui, inst } = await start(UNFROZEN_SORT_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];

  // Single-row selection (A1:C1): cell menu shows Sort range items disabled.
  rows()[0].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[0].children[2].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("A1:C1");

  rows()[0].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 40 }),
  );
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]')?.getAttribute("aria-disabled")).toBe(
    "true",
  );
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-desc"]')?.getAttribute("aria-disabled")).toBe(
    "true",
  );
  inst.menu.close();

  // Single-column header menu on B: offers Sort sheet, not Sort range.
  inst.overlays.shadow
    .querySelector('[data-col="1"]')
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 10 }));
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="sort-sheet-asc"]')).not.toBeNull();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]')).toBeNull();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-desc"]')).toBeNull();
  inst.menu.close();

  // Cell menu range sort on B1:B3 sorts that column alone.
  rows()[0].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[2].children[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  rows()[1].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 40 }),
  );
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]').click();
  expect(grid().get("A1:C3")).toEqual([
    ["k2", 5, "x"],
    ["k1", 15, "y"],
    ["k3", 20, "z"],
  ]);

  // Select all columns A:C via headers: full-sheet whole-column menu omits Sort range, and Sort sheet Z to A sorts every row including row 1.
  inst.overlays.shadow
    .querySelector('[data-col="0"]')
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  inst.overlays.shadow
    .querySelector('[data-col="2"]')
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  inst.overlays.shadow
    .querySelector('[data-col="1"]')
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 10 }));
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]')).toBeNull();
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-sheet-desc"]').click();

  expect(grid().get("A1:C3")).toEqual([
    ["k3", 20, "z"],
    ["k1", 15, "y"],
    ["k2", 5, "x"],
  ]);

  // Full-width cell selection A2:C3 sends cols: null to grid.apply and keeps A2:C3 selected.
  rows()[1].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  rows()[2].children[2].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("A2:C3");

  const dispatchSpy = jest.spyOn(grid(), "dispatch");
  rows()[1].children[0].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 70 }),
  );
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-desc"]').click();

  expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ v: 1, t: "sort", sheet: "s1", cols: null }));
  expect(inst.chrome.nameBox.value).toBe("A2:C3");
  expect(grid().get("A1:C3")).toEqual([
    ["k3", 20, "z"],
    ["k2", 5, "x"],
    ["k1", 15, "y"],
  ]);

  ui.dispose();
});

// Bug: sorting across a vertical merge, a covered cell, a cut horizontal merge, or a frozen row threw GridRefused or altered cells instead of showing the notice.
test("a refused sort over a merge or a frozen row shows sapjs's notice and leaves the sheet unchanged", async () => {
  const { Sap, ui, inst } = await start(C8C_SLICE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const bodyRows = () => [...tableOf("s1").querySelectorAll("tbody tr")];

  // Vertical merge A3:A4 refused on whole-width Sort sheet A to Z (would split r3 and r4 around r2).
  grid().merge("A3:A4");
  await frame();
  const snapMerged = grid().get("A1:C5");

  inst.overlays.shadow
    .querySelector('[data-col="1"]')
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 10 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-sheet-asc"]').click();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("merge");
  expect(grid().get("A1:C5")).toEqual(snapMerged);
  expect(grid().cell("A3").span).toEqual({ rows: 2, cols: 1 });
  expect(inst.chrome.topShadow.querySelector('[data-command="undo"]').getAttribute("aria-disabled")).toBe("true");

  // Partial-width Sort range over A2:B4 (contains covered cell A4) shows notice and changes nothing.
  inst.chrome.hideNotice();
  bodyRows()[0].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  bodyRows()[2].children[0].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  bodyRows()[1].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 80 }),
  );
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]').click();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(grid().get("A1:C5")).toEqual(snapMerged);

  // Horizontal merge A2:B2 refused when sorting whole column A alone via Sort range.
  grid().unmerge("A3");
  grid().merge("A2:B2");
  await frame();
  inst.chrome.hideNotice();
  const snapHoriz = grid().get("A1:C5");

  bodyRows()[0].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  bodyRows()[3].children[0].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  bodyRows()[1].children[0].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }),
  );
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-desc"]').click();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(grid().cell("A2").span).toEqual({ rows: 1, cols: 2 });
  expect(grid().get("A1:C5")).toEqual(snapHoriz);

  // Full-width Sort range A1:C3 that includes frozen row 1 is refused by sapjs with its frozen-row notice.
  grid().unmerge("A2");
  await frame();
  inst.chrome.hideNotice();
  const snapUnmerged = grid().get("A1:C5");
  const allRows = () => [...tableOf("s1").querySelectorAll("tr")];
  allRows()[0].children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  allRows()[2].children[2].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("A1:C3");

  allRows()[1].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 50 }),
  );
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]').click();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("frozen row");
  expect(grid().get("A1:C5")).toEqual(snapUnmerged);

  ui.dispose();
});

// Bug: a partial-width Sort range on a column selection moved frozen header row 1 into the data (sapjs checks frozen rows only on whole-width sorts).
test("Sort range on a column selection leaves frozen rows in place, and a cell range over a frozen row is refused", async () => {
  const { Sap, ui, inst } = await start(C8C_SLICE_BOOK());
  const grid = () => Sap.grid(tableOf("s1"));
  const sliceRows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  sliceRows()[0].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  sliceRows()[2].children[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  sliceRows()[1].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 50 }),
  );
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]').click();
  expect(grid().get("B1")).toBe("Val");
  expect([grid().get("B2"), grid().get("B3"), grid().get("B4")]).toEqual([10, 30, "apple"]);
  expect(grid().get("A1")).toBe("Item");

  inst.chrome.hideNotice();
  const before = grid().get("A1:C5");
  const allRows = () => [...tableOf("s1").querySelectorAll("tr")];
  allRows()[0].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  allRows()[2].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.value).toBe("B1:B3");
  allRows()[1].children[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 50 }));
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]').click();
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("frozen row");
  expect(grid().get("A1:C5")).toEqual(before);
  ui.dispose();
});

// Bug: pressing Undo after a later foreign edit in the sorted rows moved the edited row back instead of showing the changed-since notice.
test("undoing a sort after a later edit in the sorted rows shows the changed-since notice and moves nothing", async () => {
  const { Sap, ui, inst } = await start(C8C_SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));

  inst.overlays.shadow
    .querySelector('[data-col="1"]')
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 140, clientY: 10 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="sort-sheet-asc"]').click();

  expect(grid().get("B2:B5")).toEqual([[10], [30], ["apple"], [null]]);

  // Later foreign edit in one of the sorted rows.
  grid().set("A3", "edited-later");
  await frame();

  press(textarea, "z", { metaKey: true });

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Can't undo: those cells changed after this step.");
  expect(grid().get("A2:B5")).toEqual([
    ["third", 10],
    ["edited-later", 30],
    ["second", "apple"],
    ["fourth", null],
  ]);

  ui.dispose();
});

const C11A_FIND_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Produce</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td>apple</td><td n v="10">10</td></tr>
<tr data-id="r2" data-pos="l"><td>red apple</td><td>pear</td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Backup</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td>apple</td><td n v="20">20</td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

// Bug: Ctrl+H / Cmd+Shift+H or toolbar Find failed to open the replace row, Ctrl+F showed the replace row, Replace all edited inactive tabs or split undo steps, or Ctrl+/ and the cell menu failed to open Keyboard shortcuts with platform keys and Go to.
test("c11a find-replace and shortcuts: Ctrl+H / Cmd+Shift+H / toolbar Find show replace while Ctrl+F hides it, Replace all updates the active tab in one undo step, and Ctrl+/ / cell menu open Keyboard shortcuts", async () => {
  const { Sap, ui, inst } = await start(C11A_FIND_BOOK(), { platform: "Win32" });
  const textarea = inst.editor.textarea;
  const s1 = Sap.grid(tableOf("s1"));
  const s2 = Sap.grid(tableOf("s2"));

  // Ctrl+F opens find without replace row; Ctrl+H opens find with replace row.
  press(textarea, "f", { ctrlKey: true });
  await turn();
  const findBar = inst.chrome.topShadow.querySelector("[data-sheet-find]");
  expect(findBar.hidden).toBe(false);
  expect(findBar.querySelector("[data-find-replace-row]").hidden).toBe(true);
  press(findBar.querySelector("[data-find-input]"), "Escape");
  expect(findBar.hidden).toBe(true);

  press(textarea, "h", { ctrlKey: true });
  await turn();
  expect(findBar.hidden).toBe(false);
  expect(findBar.querySelector("[data-find-replace-row]").hidden).toBe(false);

  findBar.querySelector("[data-find-tab]").click();
  typeInto(findBar.querySelector("[data-find-input]"), "apple");
  expect(findBar.querySelector("[data-find-count]").textContent).toBe("1 of 2");
  expect(findBar.querySelector("[data-find-replace-all]").textContent).toBe("Replace all (2)");

  typeInto(findBar.querySelector("[data-replace-input]"), "pear");
  findBar.querySelector("[data-find-replace-all]").click();

  expect(s1.get("A1")).toBe("pear");
  expect(s1.get("A2")).toBe("red pear");
  expect(s2.get("A1")).toBe("apple");
  expect(inst.chrome.noticeBar.textContent).toContain("Replaced 2 cells.");

  // Close find, then one Ctrl+Z restores both cells on s1.
  press(findBar.querySelector("[data-find-input]"), "Escape");
  press(textarea, "z", { ctrlKey: true });
  expect(s1.get("A1")).toBe("apple");
  expect(s1.get("A2")).toBe("red apple");

  // Toolbar "Find and replace" button also opens with replace row shown.
  inst.chrome.topShadow.querySelector('[data-command="find"]').click();
  expect(findBar.hidden).toBe(false);
  expect(findBar.querySelector("[data-find-replace-row]").hidden).toBe(false);
  press(findBar.querySelector("[data-find-input]"), "Escape");

  // Ctrl+/ opens Keyboard shortcuts on Windows with all 5 groups and Ctrl+J for Go to.
  press(textarea, "/", { ctrlKey: true });
  await turn();
  const winDlg = inst.chrome.topShadow.querySelector("[data-sheet-shortcuts]");
  expect(winDlg).not.toBeNull();
  const groups = [...winDlg.querySelectorAll("[data-shortcut-group]")].map((g) => g.getAttribute("data-shortcut-group"));
  expect(groups).toEqual(["Move and select", "Edit", "Format", "Rows and columns", "Find and tools"]);
  expect(winDlg.textContent).toContain("Ctrl+J");
  expect(winDlg.textContent).toContain("Ctrl+H");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(inst.chrome.topShadow.querySelector("[data-sheet-shortcuts]")).toBeNull();
  ui.dispose();

  // macOS: Cmd+H is left to the OS, Cmd+Shift+H opens Find & Replace, and cell menu's last item opens Keyboard shortcuts with ⌘/⇧/⌥.
  const macRun = await start(C11A_FIND_BOOK(), { platform: "MacIntel" });
  const macArea = macRun.inst.editor.textarea;
  press(macArea, "h", { metaKey: true });
  await turn();
  expect(macRun.inst.chrome.topShadow.querySelector("[data-sheet-find]")).toBeNull();

  press(macArea, "H", { metaKey: true, shiftKey: true });
  await turn();
  const macFind = macRun.inst.chrome.topShadow.querySelector("[data-sheet-find]");
  expect(macFind.hidden).toBe(false);
  expect(macFind.querySelector("[data-find-replace-row]").hidden).toBe(false);
  press(macFind.querySelector("[data-find-input]"), "Escape");

  tableOf("s1")
    .querySelector("tbody tr td")
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
  await turn();
  const menuItems = [...macRun.inst.chrome.topShadow.querySelectorAll("[data-menu-item]")];
  expect(menuItems.at(-1).getAttribute("data-menu-item")).toBe("shortcuts");
  menuItems.at(-1).click();
  await turn();

  const macDlg = macRun.inst.chrome.topShadow.querySelector("[data-sheet-shortcuts]");
  expect(macDlg).not.toBeNull();
  expect(macDlg.textContent).toContain("⌘J");
  expect(macDlg.textContent).toContain("⌘⇧H");
  expect(macDlg.textContent).toContain("⌘/");
  macRun.ui.dispose();
});

// Bug: Paste special failed to transpose formulas and values, paste values only, or paste format only in one undo step, or missed the foreign-table and clipboard-denied notices.
test("c11a paste special: Transposed writes B1 into D2 and shifts formulas, Values only strips formulas, Format only copies fmt+style or warns on foreign tables, and refused clipboard shows notice", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  grid.setRange("A1", [
    [10, 20],
    [30, "=A2+B1"],
  ]);
  grid.format("A1", { fmt: "$#,##0.00", style: { "font-weight": "bold" } });
  await frame();

  // Select A1:B2 and copy.
  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.value).toBe("A1:B2");
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  let clipHtml = copy.clipboardData.getData("text/html");
  let clipText = copy.clipboardData.getData("text/plain");

  let denyClipboard = false;
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: {
      read: async () => {
        if (denyClipboard) throw new Error("NotAllowedError");
        return [
          {
            types: ["text/html", "text/plain"],
            getType: async (type) => new Blob([type === "text/html" ? clipHtml : clipText], { type }),
          },
        ];
      },
    },
  });

  const openPasteSpecialSubmenu = async (rowIdx, colIdx) => {
    const td = tableOf("s1").querySelectorAll("tbody tr")[rowIdx].children[colIdx];
    td.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    td.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 60 }));
    await turn();
    inst.chrome.topShadow.querySelector('[data-menu-item="paste-special"]').click();
    return inst.chrome.topShadow.querySelector('[data-submenu="paste-special"]');
  };

  const waitPaste = async () => {
    for (let i = 0; i < 4; i++) await turn();
  };

  try {
    // 1. Transposed at D1 (row 0, col 3): writes B1 (20) into D2, A2 (30) into E1, and moves B2 (=A2+B1) to E2 as =E1+D2 (50) in one undo step.
    const sub1 = await openPasteSpecialSubmenu(0, 3);
    expect(sub1).not.toBeNull();
    sub1.querySelector('[data-menu-item="paste-transpose"]').click();
    await waitPaste();

    expect(grid.get("D1")).toBe(10);
    expect(grid.cell("D1").text).toBe("$10.00");
    expect(grid.cell("D1").style).toContain("font-weight:bold");
    expect(grid.get("E1")).toBe(30);
    expect(grid.get("D2")).toBe(20);
    expect(grid.input("E2")).toBe("=E1+D2");
    expect(grid.get("E2")).toBe(50);

    press(textarea, "z", { metaKey: true });
    expect(grid.get("D1:E2")).toEqual([
      [null, null],
      [null, null],
    ]);

    // 2. Values only at D4 (row 3, col 3) from B2 (=A2+B1 = 50): pastes plain number 50 in one undo step.
    const tdB2 = tableOf("s1").querySelectorAll("tbody tr")[1].children[1];
    tdB2.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const copyB2 = clipEvent("copy");
    textarea.dispatchEvent(copyB2);
    clipHtml = copyB2.clipboardData.getData("text/html");
    clipText = copyB2.clipboardData.getData("text/plain");

    const sub2 = await openPasteSpecialSubmenu(3, 3);
    sub2.querySelector('[data-menu-item="paste-values"]').click();
    await waitPaste();
    expect(grid.get("D4")).toBe(50);
    expect(grid.input("D4")).toBe("50");
    press(textarea, "z", { metaKey: true });
    expect(grid.cell("D4").content).toBeNull();

    // 3. Format only at F1 (row 0, col 5) holding 99: copies A1's $#,##0.00 + bold without touching 99, in one undo step.
    grid.set("F1", 99);
    await frame();
    clipHtml = copy.clipboardData.getData("text/html");
    clipText = copy.clipboardData.getData("text/plain");

    const sub3 = await openPasteSpecialSubmenu(0, 5);
    sub3.querySelector('[data-menu-item="paste-format"]').click();
    await waitPaste();
    expect(grid.get("F1")).toBe(99);
    expect(grid.cell("F1").text).toBe("$99.00");
    expect(grid.cell("F1").style).toContain("font-weight:bold");

    press(textarea, "z", { metaKey: true });
    expect(grid.get("F1")).toBe(99);
    expect(grid.cell("F1").text).toBe("99");
    expect(grid.cell("F1").style).toBeNull();

    // 3b. One copied cell over F1:F3 formats the whole range in one Grid step: a step per cell froze large ranges.
    clipHtml = '<table data-sheet-origin="0,0"><tbody><tr><td data-content="10" data-value="10" data-fmt="$#,##0.00" data-style="font-weight:bold">$10.00</td></tr></tbody></table>';
    clipText = "$10.00";
    const f1 = tableOf("s1").querySelectorAll("tbody tr")[0].children[5];
    f1.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    press(textarea, "ArrowDown", { shiftKey: true });
    press(textarea, "ArrowDown", { shiftKey: true });
    expect(inst.chrome.nameBox.value).toBe("F1:F3");
    f1.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 60 }));
    await turn();
    inst.chrome.topShadow.querySelector('[data-menu-item="paste-special"]').click();
    let steps = 0;
    const offSteps = grid.on("change", () => steps++);
    inst.chrome.topShadow.querySelector('[data-submenu="paste-special"] [data-menu-item="paste-format"]').click();
    await waitPaste();
    offSteps();
    expect(grid.cell("F3").style).toContain("font-weight:bold");
    expect(steps).toBe(1);
    press(textarea, "z", { metaKey: true });
    expect(grid.cell("F3").style).toBeNull();

    // 3c. Format only of A1:B2 at F1, the last column, formats F1:F2 and never grows the sheet.
    clipHtml = copy.clipboardData.getData("text/html");
    clipText = copy.clipboardData.getData("text/plain");
    const colsBefore = grid.size.cols;
    const sub3c = await openPasteSpecialSubmenu(0, 5);
    sub3c.querySelector('[data-menu-item="paste-format"]').click();
    await waitPaste();
    expect(grid.cell("F1").style).toContain("font-weight:bold");
    expect(grid.size.cols).toBe(colsBefore);
    press(textarea, "z", { metaKey: true });

    // 4. Format only on a foreign table shows the exact foreign-table notice.
    clipHtml = "<table><tr><td>7</td></tr></table>";
    clipText = "7";
    const sub4 = await openPasteSpecialSubmenu(0, 5);
    sub4.querySelector('[data-menu-item="paste-format"]').click();
    await waitPaste();
    expect(inst.chrome.noticeBar.hidden).toBe(false);
    expect(inst.chrome.noticeBar.textContent).toContain("Format only works with cells copied from a sheet.");

    // 5. Browser refuses clipboard.read(): shows the exact clipboard-denied notice.
    denyClipboard = true;
    const sub5 = await openPasteSpecialSubmenu(0, 5);
    sub5.querySelector('[data-menu-item="paste-values"]').click();
    await waitPaste();
    expect(inst.chrome.noticeBar.hidden).toBe(false);
    expect(inst.chrome.noticeBar.textContent).toContain(
      "Your browser didn't let the sheet read the clipboard. Press ⌘V to paste, or ⌘⇧V for values only.",
    );
  } finally {
    delete window.navigator.clipboard;
    ui.dispose();
  }
});

// Bug: function-help loaded before the first = was typed, or failed to drive completion and argument hints in the cell editor and formula bar.
test("c11a function help loads lazily on the first = in the editor or formula bar, inserts SUM( on Tab without committing on Enter, and bolds the active argument in =PMT(5%,", async () => {
  const fnHelpLoader = jest.fn(() => import("../../../src/sheet/function-help.js"));
  const { Sap, ui, inst } = await start(SLICE_BOOK(), { loaders: { functionHelp: fnHelpLoader } });
  const textarea = inst.editor.textarea;
  const formulaInput = inst.chrome.formulaInput;
  const grid = Sap.grid(tableOf("s1"));

  // Typing plain text never imports function-help.js.
  press(textarea, "ArrowDown");
  typeInto(textarea, "notes");
  press(textarea, "Enter");
  await turn();
  expect(grid.get("A2")).toBe("notes");
  expect(fnHelpLoader).not.toHaveBeenCalled();

  // First = in cell editor loads function-help.js and shows completions for =su.
  typeInto(textarea, "=su");
  await turn();
  await turn();
  expect(fnHelpLoader).toHaveBeenCalledTimes(1);

  const compList = inst.chrome.topShadow.querySelector("[data-function-completions]");
  expect(compList).not.toBeNull();
  expect(compList.hidden).toBe(false);
  expect([...compList.querySelectorAll("[data-completion-item]")].map((el) => el.getAttribute("data-completion-item"))).toEqual([
    "SUM",
    "SUMIF",
    "SUMIFS",
    "SUBSTITUTE",
    "SUBTOTAL",
    "SUMPRODUCT",
  ]);

  // SUM is first; move down and back up, then Tab inserts SUM( and switches to argument hint.
  press(textarea, "ArrowDown");
  press(textarea, "ArrowUp");
  press(textarea, "Tab");
  expect(textarea.value).toBe("=SUM(");
  expect(compList.hidden).toBe(true);
  const hintCard = inst.chrome.topShadow.querySelector("[data-function-hint]");
  expect(hintCard.hidden).toBe(false);

  // Enter while completions show inserts NAME( and does NOT commit the cell.
  typeInto(textarea, "=su");
  expect(compList.hidden).toBe(false);
  press(textarea, "Enter");
  expect(inst.editor.editing).toBe(true);
  expect(textarea.value).toBe("=SUM(");

  // Escape while completions show closes only the list; second Escape cancels edit.
  typeInto(textarea, "=su");
  expect(compList.hidden).toBe(false);
  press(textarea, "Escape");
  expect(compList.hidden).toBe(true);
  expect(inst.editor.editing).toBe(true);
  press(textarea, "Escape");
  expect(inst.editor.editing).toBe(false);

  // Formula bar: typing =PMT(5%, highlights the 2nd argument ("periods") in bold.
  typeInto(formulaInput, "=PMT(5%,");
  expect(hintCard.hidden).toBe(false);
  expect(hintCard.querySelector("[data-function-signature]").textContent).toBe(
    "PMT(rate, periods, present_value, [future_value], [end_or_beginning])",
  );
  expect(hintCard.querySelector("[data-active-arg]").textContent).toBe("periods");

  ui.dispose();
});

// Bug: a failed lazy load for shortcuts swallowed the error without the Bevel notice, function help showed a notice per keystroke offline, or either stayed broken on retry.
test("a failed shortcuts load shows the Bevel notice, a failed function help load stays quiet, and both recover on the next try", async () => {
  let shortcutsCalls = 0;
  let fnHelpCalls = 0;
  const { ui, inst } = await start(SLICE_BOOK(), {
    loaders: {
      shortcuts: () => {
        shortcutsCalls += 1;
        return shortcutsCalls === 1 ? Promise.reject(new Error("offline")) : import("../../../src/sheet/shortcuts.js");
      },
      functionHelp: () => {
        fnHelpCalls += 1;
        return fnHelpCalls === 1 ? Promise.reject(new Error("offline")) : import("../../../src/sheet/function-help.js");
      },
    },
  });
  const textarea = inst.editor.textarea;

  press(textarea, "/", { metaKey: true });
  await turn();
  await turn();
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("That tool could not load. Check your connection and try again.");

  press(textarea, "/", { metaKey: true });
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-sheet-shortcuts]")).not.toBeNull();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

  // Function help is never asked for, so its failed load shows no notice (one per keystroke offline).
  const notices = jest.spyOn(inst.chrome, "showNotice");
  typeInto(textarea, "=su");
  await turn();
  await turn();
  expect(fnHelpCalls).toBe(1);
  expect(notices).not.toHaveBeenCalled();

  press(textarea, "Escape");
  typeInto(textarea, "=su");
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-function-completions]")?.hidden).toBe(false);

  ui.dispose();
});

// Bug: the phone layout kept the desktop tool order, the 88px format label and a wrapping toolbar, or leaked the $% label back to a wide sheet.
test("a phone-width sheet shows Undo, Bold, $%, Filter, Row + and More in one row", async () => {
  const { ui, inst } = await start();
  const toolbar = () => inst.chrome.topShadow.querySelector('[role="toolbar"]');
  const shown = () =>
    [...toolbar().querySelectorAll("[data-command]")]
      .filter((btn) => !btn.hidden)
      .sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0))
      .map((btn) => btn.getAttribute("data-command"));

  inst.chrome.setLayout("narrow");
  expect(shown()).toEqual(["undo", "bold", "number-format", "filter", "insert-row", "more"]);
  expect(toolbar().querySelector('[data-command="number-format"]').textContent).toBe("$%");

  inst.chrome.setLayout("wide");
  expect(toolbar().querySelector('[data-command="number-format"]').textContent).toBe("Automatic");
  // A wide toolbar folds tools into More only when they overflow, and jsdom has no layout, so none do.
  expect(toolbar().querySelector('[data-command="more"]').hidden).toBe(true);
  expect(toolbar().querySelector('[data-command="insert-row"]').hidden).toBe(true);

  ui.dispose();
});

// Bug: on a phone the status text took most of the bottom bar and left one clipped tab name.
test("a phone-width sheet's status shows only the sum, with the full text as its title", async () => {
  const { ui, inst } = await start();
  const status = inst.chrome.statusText;
  const text = "Sum 7 · Average 3.5 · Count 2";
  press(inst.editor.textarea, "ArrowDown", { shiftKey: true });
  expect(status.textContent).toBe(text);

  inst.chrome.setLayout("narrow");
  expect(status.textContent).toBe("Sum 7");
  expect(status.getAttribute("title")).toBe(text);

  inst.chrome.setLayout("wide");
  expect(status.textContent).toBe(text);
  expect(status.hasAttribute("title")).toBe(false);

  ui.dispose();
});

test("a page's [clay-menubar-slot] holds the menu bar, and a page without one gets it above the toolbar", async () => {
  const names = ["File", "Edit", "View", "Insert", "Format", "Data", "Help"];
  const menusIn = (shadow) => [...shadow.querySelectorAll("[data-top-menu]")].map((btn) => btn.getAttribute("data-top-menu"));

  const slotted = await start(`<header><div clay-menubar-slot></div></header>${BOOK()}`);
  const host = document.querySelector("[clay-menubar-slot] > [data-clay-ui]");
  expect(menusIn(host.shadowRoot)).toEqual(names);
  expect(menusIn(slotted.inst.chrome.topShadow)).toEqual([]);
  slotted.ui.dispose();
  expect(document.querySelector("[clay-menubar-slot]").children).toHaveLength(0);

  const plain = await start();
  expect(menusIn(plain.inst.chrome.topShadow)).toEqual(names);
  plain.ui.dispose();
});

// Bug: a person who knows Google Sheets looks for Bold under Format and for gridlines under View, and found neither.
test("the menu bar's Format, Text, Bold bolds the selection, and View, Show, Gridlines hides gridlines in this browser only", async () => {
  window.localStorage.clear();
  let { Sap, ui, inst, root, getAdopted } = await start();
  const item = () => (id) => inst.chrome.topShadow.querySelector(`[data-menu-item="${id}"]`);
  const openTop = async (name) => {
    inst.chrome.topShadow.querySelector(`[data-top-menu="${name}"]`).click();
    await turn();
    await turn();
  };
  const gridlinesOff = () => getAdopted().some((sheet) => sheet.text.includes("border-right-color: transparent"));

  await openTop("Format");
  item()("format-text").click();
  await turn();
  item()("bold").click();
  await turn();
  await turn();
  expect(Sap.grid(tableOf("s1")).cell("A1").style).toContain("font-weight:bold");
  expect(inst.chrome.topShadow.querySelector('[data-command="bold"]').getAttribute("aria-pressed")).toBe("true");

  const saved = root.outerHTML;
  await openTop("View");
  item()("show").click();
  await turn();
  expect(item()("show-gridlines").getAttribute("aria-checked")).toBe("true");
  item()("show-gridlines").click();
  await turn();
  expect(gridlinesOff()).toBe(true);
  expect(root.outerHTML).toBe(saved);

  // The choice is this browser's, so it holds after the page opens again.
  ui.dispose();
  ({ ui, inst, getAdopted } = await start());
  expect(gridlinesOff()).toBe(true);
  await openTop("View");
  item()("show").click();
  await turn();
  item()("show-gridlines").click();
  await turn();
  expect(gridlinesOff()).toBe(false);

  window.localStorage.clear();
  ui.dispose();
});

// Bug: the phone and compact layouts hid tools with no way to reach them.
test("tools that do not fit are reachable from More, and a phone's More opens the menus", async () => {
  const { ui, inst } = await start();
  inst.chrome.setLayout("narrow");

  const moreBtn = inst.chrome.topShadow.querySelector('[data-command="more"]');
  expect(moreBtn.hidden).toBe(false);
  moreBtn.click();
  await turn();
  await turn();

  const ids = [...inst.chrome.topShadow.querySelectorAll("[data-menu-item]")].map((el) => el.getAttribute("data-menu-item"));
  expect(ids).toEqual(expect.arrayContaining(["redo", "italic", "sort", "checkbox", "chart", "find", "menu-file", "menu-format", "menu-help"]));
  expect(ids).not.toContain("bold");
  expect(inst.chrome.getButton("find")).toBe(moreBtn);
  expect(inst.chrome.getButton("bold")).toBe(inst.chrome.topShadow.querySelector('[data-command="bold"]'));

  // A menu's name in More opens that menu.
  inst.chrome.topShadow.querySelector('[data-menu-item="menu-insert"]').click();
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="insert-rows"]')).not.toBeNull();

  // The screen turning (a layout switch) closes the menu rather than leaving it at its old place.
  inst.chrome.setLayout("wide");
  await turn();
  expect(inst.chrome.topShadow.querySelectorAll('[role="menu"]').length).toBe(0);
  expect(inst.chrome.topShadow.querySelector('[data-toolbar-group="data"]').hidden).toBe(false);
  expect(inst.chrome.getButton("find")).toBe(inst.chrome.topShadow.querySelector('[data-command="find"]'));

  // While editing nothing in More can run, so More is disabled instead of stealing the focus.
  inst.chrome.setLayout("narrow");
  press(inst.editor.textarea, "Enter");
  expect(inst.editor.editing).toBe(true);
  expect(moreBtn.getAttribute("aria-disabled")).toBe("true");
  press(inst.editor.textarea, "Escape");
  expect(moreBtn.getAttribute("aria-disabled")).not.toBe("true");

  ui.dispose();
});

// Bug: a phone toolbar button with no command behind it.
test("Row + inserts a row below the selection", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  inst.chrome.setLayout("narrow");

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.value).toBe("B2");

  inst.chrome.topShadow.querySelector('[data-command="insert-row"]').click();
  await turn();
  await turn();

  expect(tableOf("s1").querySelectorAll("tbody tr").length).toBe(4);
  expect(Sap.grid(tableOf("s1")).get("B2")).toBe(8);
  expect(inst.chrome.nameBox.value).toBe("B3");

  // With a whole column selected, Row + still adds a row, never a column.
  press(textarea, " ", { metaKey: true });
  inst.chrome.topShadow.querySelector('[data-command="insert-row"]').click();
  await turn();
  await turn();
  expect(tableOf("s1").querySelectorAll("tbody tr").length).toBe(5);
  expect(tableOf("s1").querySelectorAll("colgroup col").length).toBe(3);

  ui.dispose();
});

// Bug: the phone formula bar stayed in the top toolbar while editing (the keyboard covers it and the user cannot see what they type), or the dock outlived the edit.
test("on a phone the formula bar hides while reading and docks with quick keys while editing", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const bar = inst.chrome.formulaInput.parentElement;
  const quickKeys = inst.chrome.topShadow.querySelector("[data-sheet-quick-keys]");

  inst.chrome.setLayout("narrow");
  inst.chrome.setTouch(true);
  expect(bar.hidden).toBe(true);
  expect(quickKeys.hidden).toBe(true);

  press(textarea, "Enter");
  expect(inst.editor.editing).toBe(true);
  expect(bar.hidden).toBe(false);
  expect(bar.style.position).toBe("fixed");
  expect(quickKeys.hidden).toBe(false);

  press(inst.editor.formulaInput, "Escape");
  expect(inst.editor.editing).toBe(false);
  expect(bar.hidden).toBe(true);
  // With the bar hidden, the status line names the cell and what it holds.
  expect(inst.chrome.statusText.textContent).toBe("A1 · 3");

  // A phone-width sheet used with a mouse keeps its formula bar and name box (Go to).
  inst.chrome.setTouch(false);
  expect(bar.hidden).toBe(false);
  press(textarea, "Enter");
  expect(inst.editor.editing).toBe(true);
  expect(bar.style.position).not.toBe("fixed");
  expect(quickKeys.hidden).toBe(true);
  press(textarea, "Escape");
  expect(quickKeys.hidden).toBe(true);

  ui.dispose();
});

// Bug: a quick key changed the field but not the editor's text (so the commit lost it), or typed at the end instead of the caret.
test("quick keys type into the edit at the caret", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const input = inst.chrome.formulaInput;
  const plus = [...inst.chrome.topShadow.querySelectorAll("[aria-label]")].find(
    (btn) => btn.getAttribute("aria-label") === "Type +",
  );
  inst.chrome.setLayout("narrow");
  inst.chrome.setTouch(true);

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.value).toBe("C3");

  press(textarea, "Enter");
  expect(inst.editor.editing).toBe(true);
  expect(inst.chrome.topShadow.activeElement).toBe(input);

  const type = (text, caret = text.length) => {
    input.value = text;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  };

  type("=2");
  plus.click();
  expect(input.value).toBe("=2+");
  type(`${input.value}3`);
  inst.chrome.topShadow.querySelector('[aria-label="Commit edit"]').click();
  expect(Sap.grid(tableOf("s1")).get("C3")).toBe(5);

  press(textarea, "ArrowUp");
  press(textarea, "Enter");
  type("=23", 2);
  plus.click();
  expect(input.value).toBe("=2+3");
  press(input, "Escape");

  ui.dispose();
});

// Bug: every tap raised the phone keyboard at once, or tapping the selected cell never edited.
test("a tap selects without editing; a second tap on the same cell edits", async () => {
  const { ui, inst } = await start();
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  inst.chrome.setLayout("narrow");

  inst.chrome.setTouch(true);

  // A1 is selected at load: a first tap on it only reads it.
  tapCell(cells()[0].children[0]);
  expect(inst.editor.editing).toBe(false);

  tapCell(cells()[1].children[1]);
  expect(inst.chrome.nameBox.value).toBe("B2");
  expect(inst.editor.editing).toBe(false);

  tapCell(cells()[1].children[1]);
  expect(inst.editor.editing).toBe(true);
  expect(inst.chrome.topShadow.activeElement).toBe(inst.chrome.formulaInput);
  press(inst.chrome.formulaInput, "Escape");
  expect(inst.editor.editing).toBe(false);

  // A long press, then a tap that closes its menu: the closing tap does not edit.
  const b2 = cells()[1].children[1];
  b2.dispatchEvent(pointerEvent("pointerdown", { clientX: 10, clientY: 10 }));
  await new Promise((resolve) => setTimeout(resolve, 450));
  await turn();
  await turn();
  tapCell(b2);
  expect(inst.editor.editing).toBe(false);

  ui.dispose();
});

// Bug: the touch tap path changed desktop behavior and started an edit on a mouse click.
test("a mouse click on the selected cell does not start an edit", async () => {
  const { ui, inst } = await start();
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];

  clickCell(cells()[1].children[1], "mouse");
  clickCell(cells()[1].children[1], "mouse");

  expect(inst.chrome.nameBox.value).toBe("B2");
  expect(inst.editor.editing).toBe(false);

  ui.dispose();
});

// Bug: touch had no cell menu, or Android's own contextmenu during a long press opened a second one.
test("a long press opens the cell menu once, with Cut, Copy and Paste first", async () => {
  const { ui, inst } = await start();
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  const c3 = cells()[2].children[2];

  c3.dispatchEvent(pointerEvent("pointerdown", { clientX: 40, clientY: 60 }));
  window.dispatchEvent(pointerEvent("pointermove", { clientX: 60, clientY: 60 }));
  await new Promise((resolve) => setTimeout(resolve, 470));
  await turn();
  expect(inst.chrome.topShadow.querySelectorAll('[role="menu"]').length).toBe(0);

  c3.dispatchEvent(pointerEvent("pointerdown", { clientX: 40, clientY: 60 }));
  await new Promise((resolve) => setTimeout(resolve, 450));
  await turn();
  c3.dispatchEvent(pointerEvent("contextmenu", { clientX: 40, clientY: 60 }));
  await turn();
  await turn();

  expect(inst.chrome.topShadow.querySelectorAll('[role="menu"]').length).toBe(1);
  const ids = [...inst.chrome.topShadow.querySelectorAll("[data-menu-item]")].map((el) => el.getAttribute("data-menu-item"));
  expect(ids.slice(0, 3)).toEqual(["cut", "copy", "paste"]);
  expect(inst.chrome.nameBox.value).toBe("C3");

  // Lifting the finger sends the tap's mouse events to whatever is under it, the cell or a menu
  // item that opened there: the menu must stay open (iOS) and the item must not run.
  const rowsBefore = cells().length;
  const under = inst.chrome.topShadow.querySelector('[data-menu-item="delete-row"]');
  c3.dispatchEvent(pointerEvent("pointerup", { clientX: 40, clientY: 60 }));
  c3.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, composed: true, button: 0, clientX: 40, clientY: 60 }));
  under.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, composed: true, button: 0, clientX: 40, clientY: 60 }));
  under.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX: 40, clientY: 60 }));
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelectorAll('[role="menu"]').length).toBe(1);
  expect(cells().length).toBe(rowsBefore);

  ui.dispose();
});

// Bug: the desktop cell menu only offered Cut, Copy and Paste on touch screens.
test("a desktop right-click cell menu offers Cut, Copy and Paste with the Mac shortcuts", async () => {
  const { ui, inst } = await start();
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  cells()[1].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 40 }),
  );
  await turn();
  const ids = [...inst.chrome.topShadow.querySelectorAll("[data-menu-item]")].map((el) => el.getAttribute("data-menu-item"));
  expect(ids.slice(0, 3)).toEqual(["cut", "copy", "paste"]);
  expect(
    inst.chrome.topShadow.querySelector('[data-menu-item="copy"] [data-menu-detail]')?.textContent,
  ).toBe("⌘C");
  ui.dispose();
});

// Bug: the touch cell menu could not copy or paste through the async clipboard.
test("the touch menu's Copy and Paste use the async clipboard", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  const grid = () => Sap.grid(tableOf("s1"));
  const longPress = async (td) => {
    td.dispatchEvent(pointerEvent("pointerdown", { clientX: 10, clientY: 10 }));
    await new Promise((resolve) => setTimeout(resolve, 450));
    await turn();
    await turn();
  };

  selectB2ToC3(textarea);
  const copyEvent = clipEvent("copy");
  textarea.dispatchEvent(copyEvent);
  const expected = copyEvent.clipboardData.getData("text/plain");
  expect(expected).toContain("3\t4");

  const written = [];
  const clipboard = {
    writeText: jest.fn(async (text) => {
      written.push(text);
    }),
    readText: jest.fn(async () => "7\t8"),
  };
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: clipboard });

  await longPress(cells()[1].children[1]);
  tapMenuItem(inst.chrome.topShadow.querySelector('[data-menu-item="copy"]'));
  await turn();
  expect(written).toEqual([expected]);

  tapCell(cells()[4].children[4]);
  await longPress(cells()[4].children[4]);
  tapMenuItem(inst.chrome.topShadow.querySelector('[data-menu-item="paste"]'));
  await turn();
  expect(grid().get("E5")).toBe(7);
  expect(grid().get("F5")).toBe(8);

  clipboard.readText.mockImplementation(async () => {
    throw new Error("denied");
  });
  tapCell(cells()[5].children[5]);
  await longPress(cells()[5].children[5]);
  tapMenuItem(inst.chrome.topShadow.querySelector('[data-menu-item="paste"]'));
  await turn();
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("didn't let the sheet read the clipboard");
  expect(grid().get("F6")).toBeNull();

  delete window.navigator.clipboard;
  ui.dispose();
});

// Bug: the 7px fill handle was the only thing a finger could grab, and the mouse lost it to the round handles.
test("after a touch the selection shows two round handles and no fill handle; a mouse press brings the fill handle back", async () => {
  const { ui, inst } = await start();
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  const handle = (corner) => inst.overlays.shadow.querySelector(`[data-touch-handle="${corner}"]`);
  const fillHandle = () => inst.overlays.shadow.querySelector("[data-fill-handle]");

  tapCell(cells()[1].children[1]);
  expect(handle("start").hidden).toBe(false);
  expect(handle("end").hidden).toBe(false);
  expect(fillHandle().hidden).toBe(true);

  clickCell(cells()[2].children[2], "mouse");
  expect(fillHandle().hidden).toBe(false);
  expect(handle("start").hidden).toBe(true);
  expect(handle("end").hidden).toBe(true);

  ui.dispose();
});

// Bug: the round handles were decoration that could not stretch a selection.
test("dragging the end handle stretches the selection", async () => {
  const { ui, inst } = await start();
  const cells = () => [...tableOf("s1").querySelectorAll("tbody tr")];

  tapCell(cells()[1].children[1]);
  inst.overlays.cellAtPoint = () => ({ r: 2, c: 2 });

  const endHandle = inst.overlays.shadow.querySelector('[data-touch-handle="end"]');
  endHandle.dispatchEvent(pointerEvent("pointerdown", { pointerId: 7, clientX: 10, clientY: 10 }));
  window.dispatchEvent(pointerEvent("pointermove", { pointerId: 7, clientX: 20, clientY: 20 }));
  expect(inst.chrome.nameBox.value).toBe("B2:C3");

  window.dispatchEvent(pointerEvent("pointerup", { pointerId: 7 }));
  expect(inst.chrome.nameBox.value).toBe("B2:C3");

  ui.dispose();
});

async function openFilterPanel(inst, col) {
  inst.overlays.shadow.querySelector(`[data-filter-col="${col}"]`).click();
  await turn();
  await turn();
  return inst.chrome.topShadow.querySelector("[data-filter-panel]");
}

const toolbarFilter = (inst) => inst.chrome.topShadow.querySelector('[data-command="filter"]');

// Bug: rows filtered on screen still took part in moves, counts and copy, or the filter wrote into the document.
test("a filtered row is skipped by moves, counts and copy, and the document is untouched", async () => {
  const { Sap, shell, ui, inst } = await start(SLICE_BOOK());
  const { setFilteredRows } = await import("../../../src/sheet/geometry.js");
  const table = tableOf("s1");
  const root = document.querySelector("[sheet-workbook]");
  const before = root.innerHTML;

  setFilteredRows(table, new Set(["r2"]));
  shell.windowOf(table).refresh();
  await turn();

  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("B3");

  press(textarea, "ArrowUp", { shiftKey: true });
  press(textarea, "ArrowRight", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B1:C3");
  expect(inst.chrome.statusText.textContent).toContain("Count 3");

  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  const copied = copy.clipboardData.getData("text/plain");
  expect(copied.split("\r\n")).toHaveLength(2);
  expect(copied).not.toContain("3");
  expect(copied).not.toContain("4");

  expect(root.innerHTML).toBe(before);
  expect(Sap.grid(table).get("B2")).toBe(3);

  press(textarea, "Delete");
  expect(Sap.grid(table).get("B2")).toBe(3);
  expect(Sap.grid(table).get("B1") ?? "").toBe("");
  ui.dispose();
});

// Bug: the filter could not be turned on or off.
test("Filter turns on for the table around the active cell and shows a button on each heading cell", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("B2");

  toolbarFilter(inst).click();
  await turn();
  await turn();

  const buttons = () => [...inst.overlays.shadow.querySelectorAll("[data-filter-col]")];
  expect(buttons().map((el) => el.getAttribute("data-filter-col"))).toEqual(["0", "1", "2"]);
  expect(toolbarFilter(inst).getAttribute("aria-pressed")).toBe("true");

  toolbarFilter(inst).click();
  await turn();
  await turn();
  expect(buttons()).toHaveLength(0);
  expect(toolbarFilter(inst).getAttribute("aria-pressed")).toBe("false");
  expect(filteredRows(tableOf("s1")).size).toBe(0);

  ui.dispose();
});

// Bug: a formula copied from below a filtered row pasted pointing one row down.
test("a formula copied across a filtered row keeps its own row when pasted", async () => {
  const { Sap, shell, ui, inst } = await start(SLICE_BOOK());
  const { setFilteredRows } = await import("../../../src/sheet/geometry.js");
  const table = tableOf("s1");
  setFilteredRows(table, new Set(["r2"]));
  shell.windowOf(table).refresh();
  await turn();

  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowRight", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B1:C3");

  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  const html = copy.clipboardData.getData("text/html");
  const text = copy.clipboardData.getData("text/plain");

  clickCell([...table.querySelectorAll("tbody tr")][0].children[4], "mouse");
  await turn();
  expect(inst.chrome.nameBox.textContent).toBe("E1");
  textarea.dispatchEvent(clipEvent("paste", { "text/html": html, "text/plain": text }));
  await turn();

  const grid = Sap.grid(table);
  expect(grid.input("E1")).toBe("2");
  expect(grid.input("E2")).toBe("");
  expect(grid.input("E3")).toBe("5");
  expect(grid.input("F3")).toBe("=E3*2");
  ui.dispose();
});

// Bug: a co-editor's change replaced the tab's table and every filtered row reappeared while the button stayed on.
test("a peer's edit keeps this viewer's filter", async () => {
  const { book, ui, inst, getAdopted } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="3"] input').click();
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  await turn();
  expect(filteredRows(tableOf("s1")).has("r2")).toBe(true);

  const saved = book.serialize({ purpose: "save" });
  const peer = docOf(saved);
  const td = peer.querySelector('section[data-id="s1"] tr[data-id="r5"] td');
  td.setAttribute("v", "77");
  td.textContent = "77";
  const before = tableOf("s1");
  book.merge({ document: peer, base: docOf(saved) })();
  await frame();
  await turn();

  const after = tableOf("s1");
  expect(after).not.toBe(before);
  expect(filteredRows(after).has("r2")).toBe(true);
  expect(inst.overlays.shadow.querySelector('[data-filter-col="1"]').getAttribute("data-active")).toBe("true");
  expect(getAdopted().map((sheet) => sheet.text).join("\n")).toContain('tr[data-id="r2"]');
  ui.dispose();
});

// Bug: Ctrl+Enter overwrote rows this viewer cannot see.
test("Ctrl+Enter leaves a filtered row alone", async () => {
  const { Sap, shell, ui, inst } = await start(SLICE_BOOK());
  const { setFilteredRows } = await import("../../../src/sheet/geometry.js");
  const table = tableOf("s1");
  setFilteredRows(table, new Set(["r2"]));
  shell.windowOf(table).refresh();
  await turn();

  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B1:B3");

  typeInto(textarea, "x");
  press(textarea, "Enter", { metaKey: true });
  await turn();
  await turn();

  const grid = Sap.grid(table);
  expect(grid.get("B1")).toBe("x");
  expect(grid.get("B2")).toBe(3);
  expect(grid.get("B3")).toBe("x");
  ui.dispose();
});

// Bug: a keyboard user could not open a column's filter panel.
test("Alt+ArrowDown on a heading cell opens that column's filter panel", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  press(textarea, "ArrowUp");
  expect(inst.chrome.nameBox.textContent).toBe("B1");
  press(textarea, "ArrowDown", { altKey: true });
  await turn();
  await turn();

  const panel = inst.chrome.topShadow.querySelector("[data-filter-panel]");
  expect(panel).not.toBeNull();
  expect(panel.getAttribute("aria-label")).toMatch(/^Filter column B$/);
  ui.dispose();
});

// Bug: Tab always jumped back to the panel's first control.
test("Tab moves through the filter panel and wraps at its ends", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  const controls = () => [...panel.querySelectorAll("button, input, select")];
  const root = panel.getRootNode();
  expect(controls().length).toBeGreaterThan(2);

  controls()[1].focus();
  expect(root.activeElement).toBe(controls()[1]);
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true, cancelable: true }));
  expect(root.activeElement).not.toBe(controls()[0]);

  controls()[0].focus();
  panel.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, composed: true, cancelable: true }),
  );
  expect(root.activeElement).toBe(controls()[controls().length - 1]);
  ui.dispose();
});

// Bug: the second press on a column's filter button reopened the panel instead of closing it.
test("pressing a column's filter button twice closes its panel", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  expect(await openFilterPanel(inst, 1)).not.toBeNull();
  inst.overlays.shadow.querySelector('[data-filter-col="1"]').click();
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-filter-panel]")).toBeNull();
  ui.dispose();
});

// Bug: rows stayed hidden with no button left to show them after their column was deleted.
test("deleting the filtered column shows its rows again", async () => {
  const { ui, inst, getAdopted } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="3"] input').click();
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  await turn();
  expect(filteredRows(tableOf("s1")).has("r2")).toBe(true);

  inst.overlays.shadow
    .querySelector('[data-col="1"]')
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 10 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-cols"]').click();
  await turn();
  await turn();

  expect(filteredRows(tableOf("s1")).size).toBe(0);
  expect(getAdopted().map((sheet) => sheet.text).join("\n")).not.toContain('tr[data-id="r2"]');
  ui.dispose();
});

// Bug: rows stayed hidden with no way to show them after the heading row was deleted.
test("a structure change that deletes the heading row turns the filter off", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="3"] input').click();
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  expect(filteredRows(tableOf("s1")).has("r2")).toBe(true);

  inst.overlays.shadow.querySelector('[data-row="0"]').dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 30 }),
  );
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="delete-rows"]').click();
  await turn();
  await turn();

  expect(inst.overlays.shadow.querySelectorAll("[data-filter-col]")).toHaveLength(0);
  expect(filteredRows(tableOf("s1")).size).toBe(0);
  ui.dispose();
});

// Bug: Apply did nothing, or wrote the filter into the document.
test("Apply in the panel hides the unchecked value's rows on this screen only, and Select all shows them again", async () => {
  const { ui, inst, root, getAdopted } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const before = root.innerHTML;
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  press(textarea, "ArrowUp");
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B1:B3");
  expect(inst.chrome.statusText.textContent).toContain("Count 3");

  let panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="3"] input').click();
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  await turn();

  expect(inst.chrome.statusText.textContent).toContain("Count 2");
  expect(filteredRows(tableOf("s1")).has("r2")).toBe(true);
  const rules = getAdopted().map((sheet) => sheet.text).join("\n");
  expect(rules).toContain('tr[data-id="r2"]');
  expect(inst.overlays.shadow.querySelector('[data-filter-col="1"]').getAttribute("data-active")).toBe("true");
  expect(root.innerHTML).toBe(before);

  panel = await openFilterPanel(inst, 1);
  panel.querySelector("[data-filter-all]").click();
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  await turn();

  expect(filteredRows(tableOf("s1")).size).toBe(0);
  expect(inst.overlays.shadow.querySelector('[data-filter-col="1"]').getAttribute("data-active")).toBe("false");
  ui.dispose();
});

// Bug: Cancel applied the changes.
test("Cancel and Escape change nothing", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  let panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="3"] input').click();
  panel.querySelector("[data-filter-cancel]").click();
  await turn();
  expect(filteredRows(tableOf("s1")).size).toBe(0);

  panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="3"] input').click();
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
  await turn();
  panel = inst.chrome.topShadow.querySelector("[data-filter-panel]");
  expect(panel).toBeNull();
  expect(filteredRows(tableOf("s1")).size).toBe(0);

  ui.dispose();
});

// Bug: number conditions compared text.
test("the condition Greater than 3 keeps only rows above 3", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const { filteredRows } = await import("../../../src/sheet/geometry.js");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  const condition = panel.querySelector("[data-filter-condition]");
  condition.value = "gt";
  condition.dispatchEvent(new Event("change", { bubbles: true }));
  panel.querySelector("[data-filter-arg]").value = "3";
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  await turn();

  const filtered = filteredRows(tableOf("s1"));
  expect(filtered.has("r2")).toBe(true);
  expect(filtered.has("r3")).toBe(false);
  ui.dispose();
});

// Bug: the heading row was sorted into the data, or the sort skipped history.
test("Sort A to Z from the panel sorts the rows under the heading, keeps the heading, and undo puts them back", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  grid.set("B2", 9);
  grid.set("B3", 5);
  await turn();

  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("B2");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  panel.querySelector("[data-filter-sort-asc]").click();
  await turn();
  await turn();

  expect(grid.get("A1")).toBe(1);
  expect(grid.get("B2")).toBe(5);
  expect(grid.get("B3")).toBe(9);

  press(inst.editor.textarea, "z", { metaKey: true });
  await turn();
  expect(grid.get("B2")).toBe(9);
  expect(grid.get("B3")).toBe(5);
  ui.dispose();
});

// Bug: a click on a checkbox cell selected it but never ticked it, or the tick was not one undo step.
test("a click on a checkbox cell turns TRUE to FALSE and one undo puts TRUE back", async () => {
  const { Sap, book, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "B1:B3" }] });
  grid.set("B2", "TRUE");
  const rev = book.revision;

  clickCell(table.rows[1].cells[1], "mouse");
  await frame();
  expect(String(grid.get("B2")).toUpperCase()).toBe("FALSE");
  expect(book.revision).toBe(rev + 1);

  press(inst.editor.textarea, "z", { metaKey: true });
  expect(String(grid.get("B2")).toUpperCase()).toBe("TRUE");

  ui.dispose();
});

// Bug: Space over a checkbox selection typed a space instead of ticking every covered box in one
// action, or it swallowed Space on a cell no check rule covers.
test("Space over a mixed checkbox selection sets them all in one undo step and still types where no check rule covers", async () => {
  const { Sap, book, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "B2:B3" }] });
  grid.set("B2", "TRUE");
  const textarea = inst.editor.textarea;
  const rev = book.revision;

  // A1 has no check rule, so Space is not the sheet's to take.
  const plain = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  textarea.dispatchEvent(plain);
  expect(plain.defaultPrevented).toBe(false);
  expect(book.revision).toBe(rev);

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B2:B3");

  const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  textarea.dispatchEvent(space);
  expect(space.defaultPrevented).toBe(true);
  expect(book.revision).toBe(rev + 1);
  expect(String(grid.get("B2")).toUpperCase()).toBe("TRUE");
  expect(String(grid.get("B3")).toUpperCase()).toBe("TRUE");

  // Every one is ticked, so the next Space clears them all.
  press(textarea, " ");
  expect(String(grid.get("B2")).toUpperCase()).toBe("FALSE");
  expect(String(grid.get("B3")).toUpperCase()).toBe("FALSE");

  press(textarea, "z", { metaKey: true });
  expect(String(grid.get("B3")).toUpperCase()).toBe("TRUE");

  ui.dispose();
});

// Bug: a closed dropdown saved a typed value it does not hold, or it also refused one an open
// dropdown must keep, or a formula.
test("a closed dropdown refuses a typed value outside its items and an open one keeps it", async () => {
  const { Sap, book, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  const rule = { id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Yes", "No"] };
  grid.setRules({ set: [rule] });
  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.textContent).toBe("C1");
  const rev = book.revision;

  typeInto(textarea, "Maybe");
  press(textarea, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Pick one of the dropdown's items.");
  expect(grid.get("C1")).toBeNull();
  expect(book.revision).toBe(rev);
  // The editor stays open on the refused text, as it does for any other refusal.
  expect(inst.editor.editing).toBe(true);
  expect(textarea.value).toBe("Maybe");

  press(textarea, "Escape");
  typeInto(textarea, "=1+1");
  press(textarea, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  expect(inst.editor.editing).toBe(false);
  expect(grid.get("C1")).toBe(2);

  press(textarea, "ArrowUp");
  expect(inst.chrome.nameBox.textContent).toBe("C1");
  grid.setRules({ set: [{ ...rule, open: true }] });
  typeInto(textarea, "Maybe");
  press(textarea, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  expect(grid.get("C1")).toBe("Maybe");

  ui.dispose();
});

// Bug: a closed dropdown accepted a typed value in another case and stored the typed spelling.
test("a closed dropdown stores the matching item's spelling", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Food", "Drink"] }] });
  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.textContent).toBe("C1");

  typeInto(textarea, "food");
  press(textarea, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  expect(inst.editor.editing).toBe(false);
  expect(grid.get("C1")).toBe("Food");
  ui.dispose();
});

// Bug: duplicating a tab wrote a table without its <template rules>, so the copy lost its rules.
test("a duplicated tab keeps its rules", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  const rule = { id: "k1", pos: "V", kind: "list", range: "B2:B3", items: ["Yes", "No"] };
  grid.setRules({ set: [rule] });

  const tabBtns = [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')];
  tabBtns[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 400 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="duplicate-tab"]').click();

  const copy = inst.tabs.list()[1];
  expect(copy.name).toBe("Copy of Budget");
  expect(Sap.grid(tableOf(copy.id)).rules()).toEqual([rule]);
  expect(tableOf(copy.id).querySelector("template[rules]")).not.toBeNull();

  ui.dispose();
});

// Bug: the shell never loaded rules.js, so a tab's saved rules painted nothing for editors or readers.
test("the shell paints a tab's rules into an adopted sheet and empties it when the rules go", async () => {
  const { Sap, shell, getAdopted, ui } = await start();
  const grid = Sap.grid(tableOf("s1"));

  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "B2:B3" }] });
  shell.restart();
  await turn();

  const adopted = getAdopted();
  const painted = adopted.at(-1);
  expect(painted.text).not.toContain('tr[data-id="r2"]>td:nth-child(2)');
  expect(painted.text).toContain('tr[data-id="r3"]>td:nth-child(2)');

  grid.setRules({ remove: ["k1"] });
  await frame();
  await turn();
  expect(adopted.at(-1)).toBe(painted);
  expect(painted.text).toBe("");

  ui.dispose();
});

// Bug: Insert checkbox overwrote filled cells, left empty cells blank, or added a duplicate rule instead of removing an exact-range check rule.
test("Insert checkbox adds a check rule and fills empty cells with FALSE, undoes in one step, and pressing it again over the same range removes the rule", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B1:C3");

  const checkBtn = inst.chrome.topShadow.querySelector('[data-command="checkbox"]');
  checkBtn.click();
  await turn();
  await turn();

  expect(grid.rules()).toEqual([
    { id: expect.stringMatching(/^k/), pos: "V", kind: "check", range: "B1:C3" },
  ]);
  expect(grid.get("B1")).toBe(30);
  expect(grid.get("B2")).toBe(8);
  expect(grid.get("C2")).toBe(9);
  expect(String(grid.get("C1")).toUpperCase()).toBe("FALSE");
  expect(String(grid.get("B3")).toUpperCase()).toBe("FALSE");
  expect(String(grid.get("C3")).toUpperCase()).toBe("FALSE");

  press(textarea, "z", { metaKey: true });
  expect(grid.rules()).toEqual([]);
  expect(grid.get("C1")).toBeNull();
  expect(grid.get("B3")).toBeNull();

  press(textarea, "Z", { metaKey: true, shiftKey: true });
  expect(grid.rules()).toHaveLength(1);
  expect(String(grid.get("C1")).toUpperCase()).toBe("FALSE");

  checkBtn.click();
  await turn();
  await turn();
  expect(grid.rules()).toEqual([]);
  expect(String(grid.get("C1")).toUpperCase()).toBe("FALSE");
  expect(grid.get("B1")).toBe(30);

  ui.dispose();
});

// Bug: Alt+ArrowDown on a dropdown cell failed to open the pick list or Enter failed to commit the chosen item into the cell.
test("Alt+ArrowDown and chevron clicks on a dropdown cell open the pick list and Enter writes the item", async () => {
  const { Sap, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Low", "Medium", "High"] }] });
  grid.set("C1", "Low");
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.textContent).toBe("C1");

  press(textarea, "ArrowDown", { altKey: true });
  await turn();
  await turn();

  const list = inst.chrome.topShadow.querySelector("[data-pick-list]");
  expect(list).not.toBeNull();
  expect(list.querySelector('[data-pick-item="Low"]').getAttribute("data-current")).toBe("true");
  expect(list.querySelector('[data-pick-item="Low"]').getAttribute("aria-selected")).toBe("true");

  press(textarea, "h");
  expect(list.querySelector('[data-pick-item="High"]').getAttribute("aria-selected")).toBe("true");
  press(textarea, "ArrowUp");
  expect(list.querySelector('[data-pick-item="Medium"]').getAttribute("aria-selected")).toBe("true");
  press(textarea, "Enter");

  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).toBeNull();
  expect(grid.get("C1")).toBe("Medium");

  press(textarea, "z", { metaKey: true });
  expect(grid.get("C1")).toBe("Low");

  // Click in the right 20 px of C2 (col C spans 200..300) opens the pick list; Escape closes without writing.
  table.rows[1].cells[2].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 292, clientY: 36 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).not.toBeNull();
  press(textarea, "Escape");
  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).toBeNull();
  expect(grid.get("C2")).toBe(9);

  ui.dispose();
});

// Bug: the dropdown panel dropped items or wrote open: false instead of open: true when checked.
test("the dropdown panel writes items and open over the selection and removes an existing dropdown", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("B2:B3");

  inst.chrome.topShadow.querySelector('[data-top-menu="Insert"]').click();
  await turn();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="dropdown"]').click();
  await turn();
  await turn();

  let panel = inst.chrome.topShadow.querySelector("[data-dropdown-panel]");
  expect(panel).not.toBeNull();
  expect(panel.querySelector("[data-dropdown-range]").textContent).toBe("B2:B3");
  expect(panel.querySelector("[data-dropdown-remove]")).toBeNull();

  const itemsField = panel.querySelector("[data-dropdown-items]");
  itemsField.value = "Todo\nDoing\nDone\n";
  panel.querySelector("[data-dropdown-open]").click();
  panel.querySelector("[data-dropdown-done]").click();

  expect(inst.chrome.topShadow.querySelector("[data-dropdown-panel]")).toBeNull();
  expect(grid.rules()).toEqual([
    {
      id: expect.stringMatching(/^k/),
      pos: "V",
      kind: "list",
      range: "B2:B3",
      items: ["Todo", "Doing", "Done"],
      open: true,
    },
  ]);

  // Reopen from the cell context menu over B2:B3 and remove it.
  tableOf("s1")
    .rows[1].cells[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 40 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="dropdown"]').click();
  await turn();

  panel = inst.chrome.topShadow.querySelector("[data-dropdown-panel]");
  expect(panel.querySelector("[data-dropdown-items]").value).toBe("Todo\nDoing\nDone");
  expect(panel.querySelector("[data-dropdown-open]").checked).toBe(true);
  panel.querySelector("[data-dropdown-remove]").click();
  expect(grid.rules()).toEqual([]);

  // Selecting a whole column shows an open-ended column range in the panel.
  inst.overlays.shadow
    .querySelector('[data-col="2"]')
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  inst.chrome.topShadow.querySelector('[data-top-menu="Insert"]').click();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="dropdown"]').click();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-dropdown-range]").textContent).toBe("C:C");

  ui.dispose();
});

// Bug: the conditional formatting panel wrote an invalid style string, dropped the compared value, or left deleted rules in the sheet.
test("the conditional formatting panel adds a when rule with the chosen test, value and style, and deleting it removes it", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:B2");

  inst.chrome.topShadow.querySelector('[data-top-menu="Format"]').click();
  await turn();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="conditional-format"]').click();
  await turn();
  await turn();

  const panel = inst.chrome.topShadow.querySelector("[data-conditional-panel]");
  expect(panel).not.toBeNull();
  panel.querySelector("[data-cond-add]").click();

  expect(panel.querySelector("[data-cond-range]").value).toBe("A1:B2");
  const testSelect = panel.querySelector("[data-cond-test]");
  testSelect.value = "gt";
  testSelect.dispatchEvent(new Event("change", { bubbles: true }));
  panel.querySelector("[data-cond-a]").value = "5";
  panel.querySelector('[data-cond-fill="#f0e4cc"]').click();
  panel.querySelector('[data-cond-color="#7a2a1f"]').click();
  panel.querySelector("[data-cond-bold]").click();
  panel.querySelector("[data-cond-done]").click();

  expect(grid.rules()).toEqual([
    {
      id: expect.stringMatching(/^k/),
      pos: "V",
      kind: "when",
      range: "A1:B2",
      test: "gt",
      a: "5",
      style: "font-weight:bold;color:#7a2a1f;background-color:#f0e4cc",
    },
  ]);
  expect(panel.querySelector("[data-cond-summary]")?.textContent).toBe("Greater than 5");

  const ruleId = grid.rules()[0].id;
  panel.querySelector(`[data-cond-delete="${ruleId}"]`).click();
  expect(grid.rules()).toEqual([]);

  ui.dispose();
});

// Bug: the panel had no "Custom formula is", so a rule such as =$B2>100 could come only from the
// file's HTML; or the panel saved a formula that does not parse, which paints nothing.
test("the conditional formatting panel's Custom formula is saves a formula rule and refuses one that does not parse", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  inst.chrome.topShadow.querySelector('[data-top-menu="Format"]').click();
  await turn();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="conditional-format"]').click();
  await turn();
  await turn();
  const panel = inst.chrome.topShadow.querySelector("[data-conditional-panel]");
  panel.querySelector("[data-cond-add]").click();
  panel.querySelector("[data-cond-range]").value = "A1:C3";
  const testSelect = panel.querySelector("[data-cond-test]");
  testSelect.value = "formula";
  testSelect.dispatchEvent(new Event("change", { bubbles: true }));
  const formula = panel.querySelector("[data-cond-formula-input]");
  expect([formula.hidden, formula.placeholder, panel.querySelector("[data-cond-a]").hidden]).toEqual([false, "=$B2>100", true]);

  formula.value = "=$B1>";
  panel.querySelector("[data-cond-done]").click();
  expect(grid.rules()).toEqual([]);
  expect(inst.chrome.noticeBar.textContent).toContain("That formula has a mistake.");
  expect(formula.getAttribute("aria-invalid")).toBe("true");
  formula.value = "$B1>2";
  formula.dispatchEvent(new Event("input", { bubbles: true }));
  expect(formula.hasAttribute("aria-invalid")).toBe(false);
  panel.querySelector("[data-cond-done]").click();
  expect(grid.rules()).toEqual([{ id: expect.stringMatching(/^k/), pos: "V", kind: "when", range: "A1:C3", test: "formula", f: "=$B1>2", style: "background-color:#dcebe7" }]);
  expect(panel.querySelector("[data-cond-formula]").textContent).toBe("=$B1>2");
  ui.dispose();
});

test("a conditional formatting panel notice goes when the person cancels or closes the panel, and another notice stays", async () => {
  const { ui, inst } = await start();
  const open = async () => {
    inst.chrome.topShadow.querySelector('[data-top-menu="Format"]').click();
    await turn();
    await turn();
    inst.chrome.topShadow.querySelector('[data-menu-item="conditional-format"]').click();
    await turn();
    await turn();
    const panel = inst.chrome.topShadow.querySelector("[data-conditional-panel]");
    panel.querySelector("[data-cond-add]").click();
    panel.querySelector("[data-cond-range]").value = "A1:C3";
    const testSelect = panel.querySelector("[data-cond-test]");
    testSelect.value = "formula";
    testSelect.dispatchEvent(new Event("change", { bubbles: true }));
    panel.querySelector("[data-cond-formula-input]").value = "=$B1>";
    panel.querySelector("[data-cond-done]").click();
    expect(inst.chrome.noticeBar.textContent).toContain("That formula has a mistake.");
    return panel;
  };

  (await open()).querySelector("[data-cond-cancel]").click();
  expect(inst.chrome.noticeBar.textContent).not.toContain("That formula has a mistake.");

  await open();
  inst.chrome.showNotice("Something else happened.");
  inst.chrome.topShadow.querySelector("[data-conditional-panel] [data-cond-cancel]").click();
  expect(inst.chrome.noticeBar.textContent).toContain("Something else happened.");
  ui.dispose();
});

// Bug: interface.js imported or loaded rule-panels.js at start-up before any rule command ran.
test("rule-panels.js is loaded only when one of the rule commands runs", async () => {
  let ruleLoads = 0;
  const { Sap, ui, inst } = await start(BOOK(), {
    loaders: {
      rules: () => {
        ruleLoads += 1;
        return import("../../../src/sheet/rule-panels.js");
      },
    },
  });
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s1"]').click();
  typeInto(textarea, "12");
  press(textarea, "Escape");
  clickCell(tableOf("s1").rows[0].cells[0], "mouse");
  await turn();
  expect(ruleLoads).toBe(0);

  inst.chrome.topShadow.querySelector('[data-command="checkbox"]').click();
  await turn();
  await turn();
  expect(ruleLoads).toBe(1);
  expect(Sap.grid(tableOf("s1")).rules()).toHaveLength(1);

  ui.dispose();
});

// Bug: a tick stored the plain text "TRUE", so =COUNTIF(...,TRUE) counted nothing and the formula
// bar showed 'TRUE on a ticked cell.
test("a ticked checkbox stores a boolean, saves a td without a text flag, and COUNTIF counts it", async () => {
  const { Sap, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "B2:B3" }] });
  grid.set("B2", null);
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("B2");
  press(textarea, " ");
  expect(grid.get("B2")).toBe(true);
  expect(table.querySelector('tr[data-id="r2"] td:nth-child(2)').hasAttribute("t")).toBe(false);

  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, " ");
  expect(grid.get("B3")).toBe(true);

  grid.set("A1", "=COUNTIF(B2:B3,TRUE)");
  expect(grid.get("A1")).toBe(2);
  ui.dispose();
});

// Bug: a right click, a drag or the second press of a double click ticked a checkbox cell.
test("only a plain click or a tap ticks a checkbox cell", async () => {
  const { Sap, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "B2:B3" }] });
  grid.set("B2", true);
  const cell = table.rows[1].cells[1];

  cell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  await turn();
  expect(grid.get("B2")).toBe(true);

  cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 10, clientY: 10 }));
  const other = table.rows[2].cells[1];
  other.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
  other.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 60, clientY: 60 }));
  await turn();
  expect(grid.get("B2")).toBe(true);

  clickCell(cell, "mouse");
  await frame();
  expect(grid.get("B2")).toBe(false);

  tapCell(cell);
  await frame();
  expect(grid.get("B2")).toBe(true);
  ui.dispose();
});

// Bug: Space over a column that crosses a merged heading row failed on the merge's covered cell.
test("Space over a column crossing a merged heading row ticks the others and shows no notice", async () => {
  const { Sap, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.merge("B1:C1");
  grid.set("C2", null);
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "C:C" }] });

  inst.overlays.shadow
    .querySelector('[data-col="2"]')
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await turn();

  press(inst.editor.textarea, " ");
  await turn();
  expect(grid.get("C2")).toBe(true);
  expect(grid.get("C3")).toBe(true);
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  ui.dispose();
});

// Bug: opening Dropdown from one cell of C1:C3 added a second rule over that one cell.
test("the Dropdown panel edits the rule the active cell sits in", async () => {
  const { Sap, ui, inst } = await start();
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const rule = { id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Low", "High"] };
  grid.setRules({ set: [rule] });
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("C2");

  table.rows[1].cells[2].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 220, clientY: 60 }));
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="dropdown"]').click();
  await turn();

  const panel = inst.chrome.topShadow.querySelector("[data-dropdown-panel]");
  expect(panel.querySelector("[data-dropdown-range]").textContent).toBe("C1:C3");
  expect(panel.querySelector("[data-dropdown-items]").value).toBe("Low\nHigh");
  panel.querySelector("[data-dropdown-items]").value = "Low\nMiddle\nHigh";
  panel.querySelector("[data-dropdown-done]").click();
  await turn();

  expect(grid.rules()).toEqual([
    { id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Low", "Middle", "High"] },
  ]);

  typeInto(textarea, "Middle");
  press(textarea, "Enter");
  expect(inst.chrome.noticeBar.hidden).toBe(true);
  expect(grid.get("C2")).toBe("Middle");
  ui.dispose();
});

// Bug: Insert checkbox over one cell of an existing checkbox range added a second rule instead of
// removing the one it covers.
test("Insert checkbox over one cell of a checkbox range removes that rule and keeps the values", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "check", range: "B2:B3" }] });
  grid.set("B3", true);
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("B2");

  inst.chrome.topShadow.querySelector('[data-command="checkbox"]').click();
  await turn();
  await turn();
  expect(grid.rules()).toEqual([]);
  expect(grid.get("B3")).toBe(true);
  expect(grid.get("B2")).toBe(8);
  ui.dispose();
});

// Bug: a file's formula rule opened as "Is not empty" and saving replaced the person's formula, or
// the panel gave no way to see and change the formula.
test("the Conditional formatting panel lists a formula rule, Edit shows its formula, and Delete removes it", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  const rule = { id: "k1", pos: "V", kind: "when", range: "A1", test: "formula", f: "=A1>0", style: "color:#7a2a1f" };
  grid.setRules({ set: [rule] });

  const openList = async () => {
    inst.chrome.topShadow.querySelector('[data-top-menu="Format"]').click();
    await turn();
    inst.chrome.topShadow.querySelector('[data-menu-item="conditional-format"]').click();
    await turn();
    await turn();
    return inst.chrome.topShadow.querySelector("[data-conditional-panel]");
  };

  let panel = await openList();
  expect(panel.querySelector("[data-cond-summary]").textContent).toBe("Custom formula");
  expect(panel.querySelector("[data-cond-formula]").textContent).toBe("=A1>0");
  panel.querySelector('[data-cond-edit="k1"]').click();
  const formula = panel.querySelector("[data-cond-formula-input]");
  expect([panel.querySelector("[data-cond-test]").value, formula.hidden, formula.value, panel.querySelector("[data-cond-a]").hidden]).toEqual(["formula", false, "=A1>0", true]);
  panel.querySelector("[data-cond-done]").click();
  expect(grid.rules()).toEqual([rule]);

  panel.querySelector("[data-cond-close]").click();
  expect(grid.rules()).toEqual([rule]);

  panel = await openList();
  panel.querySelector('[data-cond-delete="k1"]').click();
  expect(grid.rules()).toEqual([]);
  ui.dispose();
});

// Bug: ⌥↓ on a dropdown cell changed tabs instead of opening its list, or ⌥↓ and ⌥↑ on any other
// cell did not change tabs.
test("⌥↓ opens a dropdown cell's list, and on any other cell ⌥↓ and ⌥↑ go to the next and previous tab", async () => {
  const { Sap, ui, inst } = await start();
  Sap.grid(tableOf("s1")).setRules({ set: [{ id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Low", "High"] }] });
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowDown", { altKey: true });
  expect(inst.tabs.activeId).toBe("s2");
  press(textarea, "ArrowUp", { altKey: true });
  expect(inst.tabs.activeId).toBe("s1");
  expect(inst.chrome.nameBox.textContent).toBe("A1");

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown", { altKey: true });
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).not.toBeNull();
  expect(inst.tabs.activeId).toBe("s1");

  ui.dispose();
});

// Bug: Space in the pick list typed a space, and Tab walked into the options instead of closing.
test("in the pick list Space writes the focused option and Tab closes it", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "list", range: "C1:C3", items: ["Low", "Medium", "High"] }] });
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.textContent).toBe("C1");
  press(textarea, "ArrowDown", { altKey: true });
  await turn();
  let list = inst.chrome.topShadow.querySelector("[data-pick-list]");
  expect(list).not.toBeNull();

  press(list.querySelectorAll("[data-pick-item]")[0], "ArrowDown");
  press(list.querySelectorAll("[data-pick-item]")[0], " ");
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).toBeNull();
  expect(grid.get("C1")).toBe("Medium");

  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.textContent).toBe("C2");
  press(textarea, "ArrowDown", { altKey: true });
  await turn();
  list = inst.chrome.topShadow.querySelector("[data-pick-list]");
  expect(list).not.toBeNull();
  press(list, "Tab");
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).toBeNull();
  const root = textarea.getRootNode();
  expect((root.activeElement ?? document.activeElement) === textarea).toBe(true);
  ui.dispose();
});

// Bug: Done in the Dropdown panel wrote an empty rule and showed the engine's own error text.
test("the Dropdown panel refuses an empty item list with a plain message", async () => {
  const { Sap, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));

  inst.chrome.topShadow.querySelector('[data-top-menu="Insert"]').click();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="dropdown"]').click();
  await turn();
  const panel = inst.chrome.topShadow.querySelector("[data-dropdown-panel]");
  panel.querySelector("[data-dropdown-items]").value = "";
  panel.querySelector("[data-dropdown-done]").click();
  await turn();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Add at least one item.");
  expect(grid.rules()).toEqual([]);
  expect(inst.chrome.topShadow.querySelector("[data-dropdown-panel]")).not.toBeNull();
  ui.dispose();
});

// Bug: Done in the Conditional formatting panel wrote a rule with no style and showed the engine's
// own error text.
test("the Conditional formatting panel refuses a test with no value with a plain message", async () => {
  const { Sap, book, ui, inst } = await start();
  const grid = Sap.grid(tableOf("s1"));

  inst.chrome.topShadow.querySelector('[data-top-menu="Format"]').click();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="conditional-format"]').click();
  await turn();
  await turn();
  const panel = inst.chrome.topShadow.querySelector("[data-conditional-panel]");
  panel.querySelector("[data-cond-add]").click();

  const testSelect = panel.querySelector("[data-cond-test]");
  testSelect.value = "gt";
  testSelect.dispatchEvent(new Event("change", { bubbles: true }));
  const rev = book.revision;
  panel.querySelector("[data-cond-done]").click();
  await turn();

  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Enter a value.");
  expect(grid.rules()).toEqual([]);
  expect(book.revision).toBe(rev);
  ui.dispose();
});

// Bug: an item added on the tab a dropdown reads left the red underline stuck on the dropdown tab.
test("adding an item on the source tab clears the red underline on the dropdown tab", async () => {
  const { Sap, book, getAdopted, ui } = await start();
  const main = Sap.grid(tableOf("s1"));
  const lists = Sap.grid(tableOf("s2"));
  main.set("A1", "Blue");
  lists.set("A1", "Red");
  const before = new Set(getAdopted());
  main.setRules({ set: [{ id: "k1", pos: "V", kind: "list", range: "A1", source: "Totals!A1:A1" }] });
  await turn();
  await turn();

  const mainSheet = getAdopted().find((sheet) => !before.has(sheet));
  expect(mainSheet).toBeDefined();
  expect(mainSheet.text).toContain("box-shadow:inset 0 -2px 0");

  lists.set("A1", "Blue");
  await turn();
  await turn();

  expect(mainSheet.text).not.toContain("box-shadow:inset 0 -2px 0");
  ui.dispose();
});

// A file's own `<template rules>` reaches the panel unchecked: sapjs reads a rule's style as text.
const FILE_RULE_BOOK = () => `<main sap plugins="grid"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td>1</td></tr></tbody>
<template rules><rule data-id="k1" data-pos="V" kind="when" range="A1" test="filled" style="background-color:url(x.png);color:#7a2a1f"></rule></template>
</table></section>
<script type="application/json" sheet-commit">{"rev":1}</script>
</div></main>`;

// Bug: a rule style holding url(...) reached the list's badge and the badge fetched it.
test("the conditional formatting badge carries no url from a rule's style", async () => {
  const { Sap, ui, inst } = await start(FILE_RULE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  expect(grid.rules()).toHaveLength(1);

  inst.chrome.topShadow.querySelector('[data-top-menu="Format"]').click();
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="conditional-format"]').click();
  await turn();
  await turn();
  const panel = inst.chrome.topShadow.querySelector("[data-conditional-panel]");
  const badge = panel.querySelector('[data-cond-rule="k1"] > span');
  expect(badge).not.toBeNull();
  expect(badge.getAttribute("style")).not.toContain("url(");
  expect(badge.style.backgroundColor).toBe("");
  expect(badge.style.color).not.toBe("");
  ui.dispose();
});

// Bug: Alt+ArrowDown on a filtered header cell under a whole-column dropdown opened the cell's
// pick list instead of the column's Filter panel.
test("Alt+ArrowDown on a filtered header cell of a whole-column dropdown opens the filter", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  grid.setRules({ set: [{ id: "k1", pos: "V", kind: "list", range: "B:B", items: ["2", "3"] }] });
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.textContent).toBe("B1");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  press(textarea, "ArrowDown", { altKey: true });
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-pick-list]")).toBeNull();
  expect(inst.chrome.topShadow.querySelector("[data-filter-panel]")).not.toBeNull();
  ui.dispose();
});

// Bug: Insert chart wrote the wrong range or source, ordered its pos before an existing rule, or took more than one undo step.
test("Insert chart over A1:B4 writes one chart rule at D1:I15 with type column, opens the panel, and one undo removes it", async () => {
  const { Sap, book, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:B4");

  const chartBtn = inst.chrome.topShadow.querySelector('[data-command="chart"]');
  typeInto(textarea, "editing");
  expect(chartBtn.getAttribute("aria-disabled")).toBe("true");
  press(textarea, "Escape");
  expect(chartBtn.getAttribute("aria-disabled")).toBeNull();

  const rev = book.revision;
  chartBtn.click();
  await turn();
  await turn();

  expect(book.revision).toBe(rev + 1);
  expect(grid.rules()).toEqual([
    {
      id: expect.stringMatching(/^k/),
      pos: "V",
      kind: "chart",
      range: "D1:I15",
      source: "A1:B4",
      type: "column",
    },
  ]);
  expect(table.parentElement.querySelectorAll(":scope > figure[chart]")).toHaveLength(1);
  expect(inst.overlays.chartRing.hidden).toBe(false);
  expect(inst.overlays.chartHandle.hidden).toBe(false);
  expect(inst.chrome.topShadow.querySelector("[data-chart-panel]")).not.toBeNull();

  press(inst.chrome.topShadow.querySelector("[data-chart-panel]"), "Escape");
  expect(inst.chrome.topShadow.querySelector("[data-chart-panel]")).toBeNull();

  press(textarea, "z", { metaKey: true });
  expect(grid.rules()).toEqual([]);
  expect(table.parentElement.querySelectorAll(":scope > figure[chart]")).toHaveLength(0);
  expect(inst.overlays.chartRing.hidden).toBe(true);

  // Whole-column selection writes open-ended columns, and a new chart's pos comes after existing rules.
  grid.setRules({ set: [{ id: "k0", pos: "t", kind: "check", range: "F1" }] });
  inst.overlays.shadow
    .querySelector('[data-col="0"]')
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  inst.overlays.shadow
    .querySelector('[data-col="2"]')
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

  inst.chrome.topShadow.querySelector('[data-command="chart"]').click();
  await turn();
  await turn();
  await turn();

  const charts = grid.rules().filter((r) => r.kind === "chart");
  expect(charts).toHaveLength(1);
  expect(charts[0].source).toBe("A:C");
  expect(charts[0].pos > "t").toBe(true);

  ui.dispose();
});

// Bug: pressing inside a chart selected the cell under it instead of the chart, or Delete cleared cells instead of removing the chart rule.
test("a press inside a chart's box selects the chart rather than the cell under it, Escape clears it, and Delete removes the rule", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const textarea = inst.editor.textarea;

  grid.setRules({
    set: [{ id: "c1", pos: "V", kind: "chart", range: "B2:D6", source: "A1:B3", type: "column" }],
  });
  await turn();
  await turn();

  expect(inst.chrome.nameBox.textContent).toBe("A1");
  expect(inst.overlays.chartRing.hidden).toBe(true);

  // Cell B2 spans x: 100..200, y: 26..52, inside B2:D6.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 150, clientY: 40 }));

  expect(inst.chrome.nameBox.textContent).toBe("A1");
  expect(inst.overlays.chartRing.hidden).toBe(false);
  expect(inst.overlays.chartHandle.hidden).toBe(false);

  press(textarea, "Escape");
  expect(inst.overlays.chartRing.hidden).toBe(true);

  // Select chart again, then press on A1 outside the chart clears it.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 150, clientY: 40 }));
  expect(inst.overlays.chartRing.hidden).toBe(false);

  table.rows[0].cells[0].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: 10 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 20, clientY: 10 }));
  expect(inst.overlays.chartRing.hidden).toBe(true);

  // Select chart and press Delete: removes the chart rule in one undo step without clearing A1.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 150, clientY: 40 }));
  press(textarea, "Delete");

  expect(grid.rules()).toEqual([]);
  expect(grid.get("A1")).toBe(1);
  expect(inst.overlays.chartRing.hidden).toBe(true);

  press(textarea, "z", { metaKey: true });
  expect(grid.rules()).toHaveLength(1);

  // Right-click on the chart offers Edit chart… and Delete chart.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 150, clientY: 40 }),
  );
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="edit-chart"]')?.textContent).toBe("Edit chart…");
  const delItem = inst.chrome.topShadow.querySelector('[data-menu-item="delete-chart"]');
  expect(delItem?.textContent).toBe("Delete chart");
  delItem.click();
  expect(grid.rules()).toEqual([]);

  ui.dispose();
});

// Bug: dragging a chart failed to snap by whole cells, ignored the 4 px slop threshold, or failed to enforce the 2x4 resize floor.
test("dragging a chart by two columns writes a range moved by two columns, while a 2 px drag writes nothing", async () => {
  const { Sap, book, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const textarea = inst.editor.textarea;

  grid.setRules({
    set: [{ id: "c1", pos: "V", kind: "chart", range: "B2:D6", source: "A1:B3", type: "column" }],
  });
  await turn();
  await turn();

  const rev = book.revision;

  // A 2 px drag is under the 4 px threshold and writes nothing.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 152, clientY: 40 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 152, clientY: 40 }));
  expect(book.revision).toBe(rev);
  expect(grid.rules()[0].range).toBe("B2:D6");

  // Drag right by two columns (200 px, COL_DEFAULT = 100): B2:D6 -> D2:F6.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 350, clientY: 40 }));
  expect(inst.overlays.chartRing.style.left).toBe("300px");
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 350, clientY: 40 }));

  expect(book.revision).toBe(rev + 1);
  expect(grid.rules()[0].range).toBe("D2:F6");

  // Escape during a drag cancels without writing.
  table.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 350, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 150, clientY: 40 }));
  press(textarea, "Escape");
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 150, clientY: 40 }));
  expect(grid.rules()[0].range).toBe("D2:F6");

  // Dragging the corner handle shrinks no smaller than 2 columns by 4 rows (D2:E5).
  inst.overlays.chartHandle.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 600, clientY: 156 }),
  );
  window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 310, clientY: 30 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 310, clientY: 30 }));
  expect(grid.rules()[0].range).toBe("D2:E5");

  ui.dispose();
});

// Bug: the chart panel replaced id, pos or range on Done, kept stacked on a line chart, or wrote an unreadable data range without a notice.
test("the chart panel's Done writes type and title while keeping id, pos and range, and refuses an unreadable data range with the notice", async () => {
  const { Sap, book, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const textarea = inst.editor.textarea;

  grid.setRules({
    set: [{ id: "k9", pos: "l", kind: "chart", range: "D1:I15", source: "A1:B3", type: "column", stacked: true }],
  });
  await turn();
  await turn();

  // Select chart and press Enter to open the chart panel.
  table.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 350, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 350, clientY: 40 }));
  press(textarea, "Enter");
  await turn();
  await turn();

  const panel = inst.chrome.topShadow.querySelector("[data-chart-panel]");
  expect(panel).not.toBeNull();
  const typeSelect = panel.querySelector("[data-chart-type]");
  const sourceInput = panel.querySelector("[data-chart-source]");
  const titleInput = panel.querySelector("[data-chart-title]");
  const stackedInput = panel.querySelector("[data-chart-stacked]");
  expect(stackedInput.closest("label").hidden).toBe(false);

  const rev = book.revision;
  sourceInput.value = "nonsense!!";
  panel.querySelector("[data-chart-done]").click();
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Enter a data range, like A1:C10.");
  expect(book.revision).toBe(rev);
  expect(grid.rules()[0].source).toBe("A1:B3");
  expect(inst.chrome.topShadow.querySelector("[data-chart-panel]")).toBe(panel);

  sourceInput.value = "A1:C3";
  typeSelect.value = "line";
  typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
  expect(stackedInput.closest("label").hidden).toBe(true);
  titleInput.value = "Sales";

  // Tab stays trapped inside the panel.
  const doneBtn = panel.querySelector("[data-chart-done]");
  doneBtn.focus();
  press(doneBtn, "Tab");
  expect(inst.chrome.topShadow.activeElement).toBe(typeSelect);

  doneBtn.click();
  expect(inst.chrome.topShadow.querySelector("[data-chart-panel]")).toBeNull();
  expect(book.revision).toBe(rev + 1);
  expect(grid.rules()).toEqual([
    {
      id: "k9",
      pos: "l",
      kind: "chart",
      range: "D1:I15",
      source: "A1:C3",
      type: "line",
      title: "Sales",
    },
  ]);

  ui.dispose();
});

// Bug: Done rebuilt the chart rule from the fields it knew and dropped the axis titles, data labels, legend and series colors, an option the panel shows was not written, or a pie got one color row per series instead of one per slice.
test("the chart panel keeps a chart's options when only the title changes, and writes each option it shows", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const rule = { id: "k9", pos: "l", kind: "chart", range: "D1:I15", source: "A1:C3", type: "column", "x-title": "Month", "y-title": "Dollars", labels: true, legend: "top", colors: "#4a90e2,#e94e77" };
  grid.setRules({ set: [rule] });
  await turn();
  await turn();
  const openPanel = async () => {
    table.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 350, clientY: 40 }));
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 350, clientY: 40 }));
    press(inst.editor.textarea, "Enter");
    await turn();
    await turn();
    return inst.chrome.topShadow.querySelector("[data-chart-panel]");
  };

  let panel = await openPanel();
  expect(panel.querySelector("[data-chart-x-title]").value).toBe("Month");
  expect(panel.querySelector("[data-chart-legend]").value).toBe("top");
  panel.querySelector("[data-chart-title]").value = "Sales";
  panel.querySelector("[data-chart-done]").click();
  expect(grid.rules()).toEqual([{ ...rule, title: "Sales" }]);

  panel = await openPanel();
  expect([...panel.querySelectorAll("[data-chart-color]")].map((chip) => chip.getAttribute("data-chart-color"))).toEqual(["#4a90e2", "#e94e77"]);
  panel.querySelector("[data-chart-y-title]").value = "";
  panel.querySelector("[data-chart-labels]").click();
  panel.querySelector("[data-chart-legend]").value = "none";
  panel.querySelectorAll("[data-chart-colors] button")[1].click();
  panel.querySelector('[data-menu-item="reset"]').click();
  panel.querySelector("[data-chart-done]").click();
  expect(grid.rules()).toEqual([{ id: "k9", pos: "l", kind: "chart", range: "D1:I15", source: "A1:C3", type: "column", title: "Sales", "x-title": "Month", legend: "none", colors: "#4a90e2" }]);

  // A pie colors its slices, so its color rows are the slices, not the two series.
  panel = await openPanel();
  const typeSelect = panel.querySelector("[data-chart-type]");
  typeSelect.value = "pie";
  typeSelect.dispatchEvent(new Event("change"));
  expect([...panel.querySelectorAll("[data-chart-colors] button")].map((btn) => btn.textContent)).toEqual(["1", "Slice 2", "Slice 3"]);

  ui.dispose();
});

// Bug: interface.js imported or loaded chart-panel.js before Insert chart or the chart panel ran.
test("chart-panel.js is loaded only when Insert chart or the chart panel runs", async () => {
  let chartPanelLoads = 0;
  const { Sap, ui, inst } = await start(SLICE_BOOK(), {
    loaders: {
      chartPanel: () => {
        chartPanelLoads += 1;
        return import("../../../src/sheet/chart-panel.js");
      },
    },
  });
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowRight");
  typeInto(textarea, "12");
  press(textarea, "Escape");
  clickCell(table.rows[0].cells[0], "mouse");
  grid.setRules({
    set: [{ id: "c1", pos: "V", kind: "chart", range: "B2:D6", source: "A1:B3", type: "column" }],
  });
  await turn();
  await turn();

  // Selecting and deleting a chart on the sheet still does not load chart-panel.js.
  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 150, clientY: 40 }));
  press(textarea, "Delete");
  await turn();
  expect(chartPanelLoads).toBe(0);

  inst.chrome.topShadow.querySelector('[data-command="chart"]').click();
  await turn();
  await turn();
  expect(chartPanelLoads).toBe(1);
  expect(grid.rules()).toHaveLength(1);

  ui.dispose();
});

// Bug: a filter hid rows but left them in the chart, and turning the filter off left them out
// of the chart until the next edit.
test("filtering a row redraws the chart at once, and clearing the filter brings the row back", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "c1", pos: "V", kind: "chart", range: "A1:B3", source: "A1:C4", type: "column" }] });
  await turn();
  await turn();

  const figure = table.parentElement.querySelector(":scope > figure[chart]");
  expect(figure).not.toBeNull();
  const desc = () => figure.querySelector("svg > desc").textContent;
  expect(desc()).toContain("10");

  const textarea = inst.editor.textarea;
  press(textarea, "ArrowRight");
  press(textarea, "ArrowDown");
  toolbarFilter(inst).click();
  await turn();
  await turn();

  const panel = await openFilterPanel(inst, 1);
  panel.querySelector('[data-filter-value="5"] input').click();
  panel.querySelector("[data-filter-apply]").click();
  await turn();
  expect(desc()).not.toContain("10");

  const again = await openFilterPanel(inst, 1);
  again.querySelector("[data-filter-all]").click();
  again.querySelector("[data-filter-apply]").click();
  await turn();
  expect(desc()).toContain("10");
  ui.dispose();
});

// Bug: with a chart selected, Cut wiped the unmarked cells under it and a typed letter opened
// an editor over them.
test("a selected chart leaves the cells alone: Cut takes nothing and a typed letter opens no editor", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "c1", pos: "V", kind: "chart", range: "B2:D6", source: "A1:B3", type: "column" }] });
  await turn();
  await turn();

  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 40 }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 150, clientY: 40 }));
  expect(inst.overlays.chartRing.hidden).toBe(false);

  const textarea = inst.editor.textarea;
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  expect(cut.defaultPrevented).toBe(true);
  expect(cut.clipboardData.getData("text/plain")).toBe("");
  expect(grid.get("A1")).toBe(1);

  press(textarea, "a");
  expect(inst.editor.editing).toBe(false);
  expect(grid.get("A1")).toBe(1);

  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  expect(copy.defaultPrevented).toBe(true);
  expect(copy.clipboardData.getData("text/plain")).toBe("");
  ui.dispose();
});

// Bug: Insert chart after Cmd+A or a whole-row selection put the box past the sheet's last
// column, off screen, and a whole-row selection read every column to the sheet's end.
test("Insert chart puts the box beside the data, and a whole-row selection reads whole rows", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  const charts = () => grid.rules().filter((rule) => rule.kind === "chart");

  press(inst.editor.textarea, "a", { metaKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:C3");
  press(inst.editor.textarea, "a", { metaKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:F6");
  inst.chrome.topShadow.querySelector('[data-command="chart"]').click();
  await turn();
  await turn();
  expect(charts()[0].range).toBe("E1:J15");
  press(inst.chrome.topShadow.querySelector("[data-chart-panel]"), "Escape");

  const header = (row) => inst.overlays.shadow.querySelector(`[data-row="${row}"]`);
  header(0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  header(2).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, shiftKey: true }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(inst.chrome.nameBox.textContent).toBe("A1:F3");

  inst.chrome.topShadow.querySelector('[data-command="chart"]').click();
  await turn();
  await turn();
  expect(charts()[1].source).toBe("1:3");
  expect(charts()[1].range).toBe("E1:J15");
  ui.dispose();
});

// Bug: pressing Enter in the Chart panel's Title did nothing, so the typed title was lost.
test("Enter in the chart panel's Title applies it", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const table = tableOf("s1");
  const grid = Sap.grid(table);
  grid.setRules({ set: [{ id: "c1", pos: "V", kind: "chart", range: "B2:D6", source: "A1:B3", type: "column" }] });
  await turn();
  await turn();

  table.rows[1].cells[1].dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: 150, clientY: 40 }),
  );
  await turn();
  await turn();
  const panel = inst.chrome.topShadow.querySelector("[data-chart-panel]");
  expect(panel).not.toBeNull();

  const title = panel.querySelector("[data-chart-title]");
  typeInto(title, "Revenue");
  press(title, "Enter");
  await turn();
  await turn();
  expect(grid.rules()[0].title).toBe("Revenue");
  ui.dispose();
});

// Bug: a keyboard user could not reach the chart over the active cell.
test("Shift+F10 over a chart's box opens that chart's menu", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const grid = Sap.grid(tableOf("s1"));
  grid.setRules({ set: [{ id: "c1", pos: "V", kind: "chart", range: "A1:B3", source: "A1:B3", type: "column" }] });
  await turn();
  await turn();

  press(inst.editor.textarea, "F10", { shiftKey: true });
  await turn();
  const menu = inst.chrome.topShadow.querySelector('[data-menu-item="edit-chart"]');
  expect(menu).not.toBeNull();
  expect(inst.overlays.chartRing.hidden).toBe(false);
  ui.dispose();
});

// Bug (X2 round 1 #5): reveal() jumped to another tab without settling an open cell editor,
// discarding uncommitted text on the original tab.
test("reveal commits an open cell edit before switching tabs", async () => {
  const { Sap, ui, inst } = await start(BOOK());
  const s1 = tableOf("s1");
  const grid1 = Sap.grid(s1);
  // Start editing A1 on s1 without committing.
  press(inst.editor.textarea, "Enter");
  inst.editor.textarea.value = "CommittedBeforeReveal";
  inst.editor.textarea.dispatchEvent(new Event("input", { bubbles: true }));

  // Jump to a cell on s2 via reveal().
  expect(inst.reveal("s2/r1/c1")).toBe(true);
  await turn();

  expect(grid1.get("A1")).toBe("CommittedBeforeReveal");
  ui.dispose();
});

// Bug (X2 round 1 #11): a foreign change left the open filter panel targeting a stale column index.
test("onForeignChange closes an open filter panel on the affected tab", async () => {
  const { Sap, ui, inst } = await start(BOOK());
  inst.chrome.topShadow.querySelector('[data-command="filter"]')?.click();
  await turn();
  const filterBtn = inst.overlays.shadow.querySelector('[data-filter-col="0"]');
  expect(filterBtn).not.toBeNull();
  filterBtn.click();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-filter-panel]")).not.toBeNull();
  // Simulate a foreign structural change (peer inserts a column before A).
  Sap.grid(tableOf("s1")).insertCols("A", 1);
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-filter-panel]")).toBeNull();
  ui.dispose();
});

// Bug: inserting a whole row from its row number menu selected it with the focus on the last
// column, and the reveal scrolled the view to that column.
test("inserting whole rows from the row number menu does not scroll the view", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const scroller = document.getElementById("scroller");
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 260 });
  const writes = [];
  let top = 0;
  let left = 0;
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (v) => {
      writes.push(["top", v]);
      top = v;
    },
  });
  Object.defineProperty(scroller, "scrollLeft", {
    configurable: true,
    get: () => left,
    set: (v) => {
      writes.push(["left", v]);
      left = v;
    },
  });

  inst.overlays.shadow.querySelector('[data-row="0"]').dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 30 }),
  );
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="insert-above"]').click();
  expect(inst.chrome.nameBox.textContent).toBe("A1:F1");
  expect(writes).toEqual([]);

  const rows = () => [...tableOf("s1").querySelectorAll("tbody tr")];
  rows()[1].children[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  writes.length = 0;
  rows()[1].children[1].dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 40 }),
  );
  await turn();
  inst.chrome.topShadow.querySelector('[data-menu-item="insert-row-above"]').click();
  expect(writes.some(([axis]) => axis === "left")).toBe(true);
  ui.dispose();
});

// Bug: an entry started by typing kept an arrow key inside the text, so the next typing joined one cell.
test("typing 120, pressing Right, typing 98 and pressing Right commits each entry into its own cell", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;

  typeInto(textarea, "120");
  press(textarea, "ArrowRight");
  typeInto(textarea, "98");
  press(textarea, "ArrowRight");

  const grid = Sap.grid(tableOf("s1"));
  expect(grid.get("A1")).toBe(120);
  expect(grid.get("B1")).toBe(98);
  expect(ui.selection.anchor).toEqual({ row: "r1", col: "c3" });
  expect(inst.editor.editing).toBe(false);

  ui.dispose();
});

// Bug: an edit opened with Enter or F2 let an arrow key commit and close it instead of moving the caret.
test("an edit opened with F2 keeps the editor open when an arrow key is pressed", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  Sap.grid(tableOf("s1")).set("A1", "abc");
  press(textarea, "ArrowRight");
  press(textarea, "ArrowLeft");
  expect(ui.selection.anchor).toEqual({ row: "r1", col: "c1" });

  press(textarea, "F2");
  expect(inst.editor.editing).toBe(true);
  press(textarea, "ArrowLeft");
  expect(inst.editor.editing).toBe(true);

  press(textarea, "Escape");
  ui.dispose();
});

// Bug: Enter on the last row had nowhere to go, so the next entry overwrote the last one.
test("Enter on the last row adds a row so the next entry lands in the row below", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const rows = () => tableOf("s1").querySelectorAll("tbody tr").length;
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.value).toBe("A3");

  typeInto(textarea, "x");
  press(textarea, "Enter");
  expect(rows()).toBe(4);
  expect(Sap.grid(tableOf("s1")).get("A3")).toBe("x");
  expect(inst.chrome.nameBox.value).toBe("A4");

  typeInto(textarea, "y");
  press(textarea, "Enter");
  expect(Sap.grid(tableOf("s1")).get("A3")).toBe("x");
  expect(Sap.grid(tableOf("s1")).get("A4")).toBe("y");

  ui.dispose();
});

// Bug: Tab on the last column had nowhere to go, so the next entry overwrote the last cell.
test("Tab on the last column adds a column so the next entry lands in the column beside it", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const cols = () => tableOf("s2").querySelectorAll("colgroup col").length;
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.value).toBe("B1");
  expect(cols()).toBe(2);

  typeInto(textarea, "x");
  press(textarea, "Tab");
  expect(cols()).toBe(3);
  expect(inst.chrome.nameBox.value).toBe("C1");

  ui.dispose();
});

// Bug: the row Enter added past the end took the formats of the row above into its empty cells,
// so a total typed under a date showed as a date (=A1+A2 showed 1/6/1900), and the column Tab
// added took the percent format of the column beside it.
test("a row or column added by typing past the end has no formats in its empty cells", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  typeInto(textarea, "3/4/2026");
  press(textarea, "Enter");
  expect(grid().cell("A3").fmt).toBe("m/d/yyyy");
  expect(grid().size.rows).toBe(4);
  expect(grid().cell("A4").fmt).toBeNull();
  typeInto(textarea, "=A1+A2");
  press(textarea, "Enter");
  expect(grid().cell("A4").text).toBe("7");

  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  press(textarea, "ArrowRight");
  typeInto(textarea, "5%");
  press(textarea, "Tab");
  const totals = Sap.grid(tableOf("s2"));
  expect(totals.cell("B1").fmt).toBe("0%");
  expect(totals.size.cols).toBe(3);
  expect(totals.cell("C1").fmt).toBeNull();

  ui.dispose();
});

// Bug: an arrow that commits a typed entry on the last row added a row, as Enter does.
test("ArrowDown committing a typed entry on the last row does not add a row", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const rows = () => tableOf("s1").querySelectorAll("tbody tr").length;
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");

  typeInto(textarea, "x");
  press(textarea, "ArrowDown");
  expect(rows()).toBe(3);
  expect(Sap.grid(tableOf("s1")).get("A3")).toBe("x");

  ui.dispose();
});

// Bug: Row + inserted the new row above the selection, so adding the next item left a blank line above the last one.
test("Row + with a cell selected inserts the new row below it and selects the new row", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const rows = () => tableOf("s1").querySelectorAll("tbody tr").length;
  inst.chrome.setLayout("narrow");
  press(textarea, "ArrowDown");
  expect(inst.chrome.nameBox.value).toBe("A2");

  inst.chrome.topShadow.querySelector('[data-command="insert-row"]').click();
  await turn();
  await turn();

  expect(rows()).toBe(4);
  expect(Sap.grid(tableOf("s1")).get("A2")).toBe(4);
  expect(Sap.grid(tableOf("s1")).get("A3")).toBeNull();
  expect(Sap.grid(tableOf("s1")).get("A4")).toBe("Note");
  expect(inst.chrome.nameBox.value).toBe("A3");

  ui.dispose();
});

// Bug: Enter after a run of Tabs moved to the next row of the last column instead of the column where the run started.
test("Enter after a run of Tabs returns to the column the run started in", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));

  typeInto(textarea, "a");
  press(textarea, "Tab");
  typeInto(textarea, "b");
  press(textarea, "Tab");
  typeInto(textarea, "c");
  press(textarea, "Enter");

  expect(grid().get("A1")).toBe("a");
  expect(grid().get("B1")).toBe("b");
  expect(grid().get("C1")).toBe("c");
  expect(inst.chrome.nameBox.value).toBe("A2");

  typeInto(textarea, "d");
  press(textarea, "Enter");
  expect(inst.chrome.nameBox.value).toBe("A3");

  ui.dispose();
});

// Bug: a Tab run broken by moving to another cell still pulled Enter back to the column the run started in.
test("a Tab run broken by selecting another cell does not pull Enter back to its start column", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  for (let i = 0; i < 4; i += 1) press(textarea, "ArrowDown");
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.value).toBe("B5");

  typeInto(textarea, "x");
  press(textarea, "Tab");
  expect(inst.chrome.nameBox.value).toBe("C5");

  press(textarea, "ArrowRight");
  press(textarea, "ArrowRight");
  expect(inst.chrome.nameBox.value).toBe("E5");

  typeInto(textarea, "y");
  press(textarea, "Enter");
  expect(inst.chrome.nameBox.value).toBe("E6");

  ui.dispose();
});

// Bug: the toolbar's Sort button was always disabled unless the page supplied its own sort command.
test("the toolbar Sort button opens a sort menu whose range sort orders the selected rows by column A", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));
  grid().set("A1", "c");
  grid().set("B1", 3);
  grid().set("A2", "a");
  grid().set("B2", 1);
  grid().set("A3", "b");
  grid().set("B3", 2);

  press(textarea, "ArrowRight", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe("A1:B3");

  const btn = inst.chrome.topShadow.querySelector('[data-command="sort"]');
  expect(btn.getAttribute("aria-disabled")).toBeNull();
  btn.click();
  await turn();

  const ids = [...inst.chrome.topShadow.querySelectorAll("[data-menu-item]")].map((el) => el.getAttribute("data-menu-item"));
  expect(ids).toEqual(["sort-range-asc", "sort-range-desc", "sort-sheet-asc", "sort-sheet-desc"]);

  inst.chrome.topShadow.querySelector('[data-menu-item="sort-range-asc"]').click();
  expect(grid().get("A1:B3")).toEqual([
    ["a", 1],
    ["b", 2],
    ["c", 3],
  ]);

  ui.dispose();
});

// Bug: a page's own sort command was ignored once the toolbar button had a built-in sort menu.
test("a page sort command runs instead of the built-in sort menu", async () => {
  let ran = 0;
  const { ui, inst } = await start(BOOK(), { commands: { sort: () => (ran += 1) } });

  const btn = inst.chrome.topShadow.querySelector('[data-command="sort"]');
  expect(btn.getAttribute("aria-disabled")).toBeNull();
  btn.click();
  await turn();

  expect(ran).toBe(1);
  expect(inst.chrome.topShadow.querySelectorAll("[data-menu-item]").length).toBe(0);

  ui.dispose();
});

// Bug: typing in an open editor was not unsaved work, so a hidden tab reloaded for a code change
// (code-notice) and closed the editor with the typing in it, and closing the page did not warn.
test("an open editor whose text differs from its cell is unsaved work until Enter or Escape", async () => {
  const { ui, inst } = await start();
  const { hasUnsavedState } = await import("../../../src/lib/unsaved-state.js");
  const textarea = inst.editor.textarea;

  press(textarea, "Enter");
  expect(inst.editor.editing).toBe(true);
  expect(hasUnsavedState()).toBe(false);
  press(textarea, "Escape");

  typeInto(textarea, "12");
  expect(hasUnsavedState()).toBe(true);
  press(textarea, "Escape");
  expect(inst.editor.editing).toBe(false);
  expect(hasUnsavedState()).toBe(false);

  typeInto(textarea, "12");
  press(textarea, "Enter");
  expect(inst.editor.editing).toBe(false);
  expect(hasUnsavedState()).toBe(false);

  ui.dispose();
});

// Bug: Hyperclay Desktop's Quit and a mode switch flush the page, and a cell typed but not entered answered
// "blocked", so the person could not quit or switch mode without pressing Enter first.
test("a flush enters the open editor's text as Enter does, as one undo step", async () => {
  const { Sap, ui, inst } = await start();
  const { flushUnsaved, hasUnsavedState } = await import("../../../src/lib/unsaved-state.js");
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));
  const before = grid().get("A1");

  typeInto(textarea, "12");
  await expect(flushUnsaved()).resolves.toEqual({ ok: true, pending: [] });
  expect([inst.editor.editing, grid().get("A1"), hasUnsavedState()]).toEqual([false, 12, false]);
  press(textarea, "z", { metaKey: true });
  expect(grid().get("A1")).toBe(before);

  typeInto(textarea, "=1+");
  press(textarea, "Enter");
  const entered = grid().input("A1");
  press(textarea, "z", { metaKey: true });
  typeInto(textarea, "=1+");
  await flushUnsaved();
  expect([inst.editor.editing, grid().input("A1")]).toEqual([false, entered]);

  ui.dispose();
});

// Bug: Cmd+Z right after a tab change skipped the tab change and undid an older cell edit.
test("Cmd+Z right after a tab rename undoes the rename on that tab, and the next Cmd+Z undoes the edit", async () => {
  const { Sap, ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = () => Sap.grid(tableOf("s1"));
  typeInto(textarea, "x");
  press(textarea, "Enter");
  expect(grid().get("A1")).toBe("x");

  const tabBtns = () => [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')];
  tabBtns()[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await turn();
  await turn();
  const renameInput = inst.chrome.bottomShadow.querySelector("[data-tab-rename]");
  renameInput.value = "Renamed";
  press(renameInput, "Enter");
  await turn();
  await turn();
  expect(inst.tabs.list()[1].name).toBe("Renamed");

  tabBtns()[0].click();
  press(textarea, "z", { metaKey: true });
  expect(grid().get("A1")).toBe("x");
  expect(inst.tabs.list()[1].name).toBe("Totals");
  expect(inst.tabs.activeId).toBe("s2");

  press(textarea, "z", { metaKey: true });
  expect(grid().get("A1")).toBe(3);
  expect(inst.tabs.activeId).toBe("s1");

  ui.dispose();
});

// Guards: column autocomplete is wired to the real editor. Fails if the listener is not
// attached, reads the wrong cells, or leaves the suggestion unselected: the person would
// then have to delete it by hand to type something else.
test("typing in a column of text adds the one value that continues it, selected after the caret", async () => {
  const book = SLICE_BOOK()
    .replace('<td n v="1">1</td>', "<td>Rent</td>")
    .replace('<tr data-id="r2" data-pos="l"><td n></td>', '<tr data-id="r2" data-pos="l"><td>Food</td>')
    .replace('<tr data-id="r3" data-pos="l"><td n></td>', '<tr data-id="r3" data-pos="l"><td>Fuel</td>');
  const { ui, inst } = await start(book);
  const table = tableOf("s1");
  const textarea = inst.editor.textarea;
  const typeChar = (text) => {
    textarea.value = text;
    textarea.setSelectionRange(text.length, text.length);
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text.slice(-1) }));
  };

  table.querySelector('tr[data-id="r4"]').children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

  // The first character only starts the lazy module loading.
  typeChar("f");
  expect(textarea.value).toBe("f");
  await turn();
  await turn();

  // Food and Fuel both continue "f": nothing is offered.
  typeChar("f");
  expect(textarea.value).toBe("f");

  typeChar("fo");
  expect(textarea.value).toBe("food");
  expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([2, 4]);
  expect(inst.editor.buffer).toBe("food");

  // Typing on replaces the selected rest, and a deletion is never completed again.
  textarea.value = "fo";
  textarea.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" }));
  expect(textarea.value).toBe("fo");

  ui.dispose();
});

// Several ranges (F22). A ⌘-click on a cell, as a Mac sends it.
function modClickCell(cell) {
  cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1, metaKey: true }));
  cell.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0, detail: 1, metaKey: true }));
}
const cellOf = (tab, r, c) => tableOf(tab).querySelectorAll("tbody tr")[r].children[c];

// Bug: a format over two ⌘-click ranges wrote only the active one, or made one undo step per
// range, so ⌘Z left the first range bold.
test("⌘-click adds a range; bold and Delete reach every range in one undo step each", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  modClickCell(cellOf("s1", 2, 2));
  await frame();
  expect(inst.chrome.nameBox.textContent).toBe("C3");
  expect(inst.overlays.shadow.querySelectorAll(".sheet-sel-fill[data-more]").length).toBe(1);

  press(textarea, "b", { metaKey: true });
  await turn();
  expect(grid.cell("A1").style).toContain("font-weight:bold");
  expect(grid.cell("C3").style).toContain("font-weight:bold");
  expect(grid.cell("B3").style ?? "").not.toContain("font-weight:bold");

  press(textarea, "z", { metaKey: true });
  expect(grid.cell("A1").style ?? "").not.toContain("font-weight:bold");
  expect(grid.cell("C3").style ?? "").not.toContain("font-weight:bold");

  // An undo selects the box around the cells it changed, so select the two ranges again.
  clickCell(cellOf("s1", 0, 0), "mouse");
  modClickCell(cellOf("s1", 2, 2));
  press(textarea, "Delete");
  expect(grid.cell("A1").content).toBeNull();
  expect(grid.cell("C3").content).toBeNull();
  expect(grid.get("B3")).toBe(5);
  press(textarea, "z", { metaKey: true });
  expect(grid.get("A1")).toBe(1);
  expect(grid.input("C3")).toBe("=B3*2");

  press(textarea, "ArrowDown");
  await frame();
  expect(inst.overlays.shadow.querySelectorAll(".sheet-sel-fill[data-more]").length).toBe(0);
  ui.dispose();
});

// Bug: a cut, fill or paste over two ranges acted on the active range only, so the other
// range was silently left out.
test("cut, fill down and paste refuse several ranges with one plain message", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const notices = jest.spyOn(inst.chrome, "showNotice");

  modClickCell(cellOf("s1", 1, 1));
  const cut = clipEvent("cut");
  textarea.dispatchEvent(cut);
  expect(grid.get("A1")).toBe(1);
  expect(grid.get("B2")).toBe(3);

  press(textarea, "d", { metaKey: true });
  await turn();
  const paste = clipEvent("paste", { "text/plain": "9" });
  textarea.dispatchEvent(paste);
  await turn();
  expect(grid.get("B2")).toBe(3);
  expect(notices.mock.calls.map((call) => call[0])).toEqual([
    "Select one range to do that.",
    "Select one range to do that.",
    "Select one range to do that.",
  ]);
  ui.dispose();
});

// Bug: a copy of two ranges in the same rows copied only the active range, or two ranges that
// share neither rows nor columns were joined into a block nobody selected.
test("copy joins ranges that share their rows and refuses ranges that share nothing", async () => {
  const { ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;

  press(textarea, "ArrowDown", { shiftKey: true });
  modClickCell(cellOf("s1", 0, 2));
  press(textarea, "ArrowDown", { shiftKey: true });
  const copy = clipEvent("copy");
  textarea.dispatchEvent(copy);
  expect(copy.defaultPrevented).toBe(true);
  expect(copy.clipboardData.getData("text/plain")).toBe("1\t\r\n\t4");
  expect(copy.clipboardData.getData("text/html")).toContain('data-sheet-col="2"');

  modClickCell(cellOf("s1", 4, 4));
  const notices = jest.spyOn(inst.chrome, "showNotice");
  const refused = clipEvent("copy");
  textarea.dispatchEvent(refused);
  expect(refused.clipboardData.getData("text/plain")).toBe("");
  expect(notices).toHaveBeenCalledWith("Select one range to do that.");
  ui.dispose();
});

// Bug: ⌘; wrote the date as text the grid could not sort or format, ⌘⇧; wrote nothing, ⌘; stored
// the date at once instead of opening the cell with it typed in (Google Sheets), or ⌘; while
// editing replaced the cell instead of typing at the caret.
test("⌘; and ⌘⇧; type today's date and the time into the cell, Enter stores real values, and ⌘; types at the caret while editing", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  const now = new Date();
  const today = `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}`;

  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  const before = grid.input("A4");
  press(textarea, ";", { metaKey: true });
  expect(inst.editor.editing).toBe(true);
  expect(textarea.value).toBe(today);
  expect(grid.input("A4")).toBe(before);
  press(textarea, "Enter");
  expect(grid.input("A4")).toBe(today);
  expect(typeof grid.get("A4")).toBe("number");
  expect(grid.cell("A4").effectiveFmt).toBe("m/d/yyyy");

  press(textarea, ":", { metaKey: true, shiftKey: true, code: "Semicolon" });
  press(textarea, "Enter");
  expect(typeof grid.get("A5")).toBe("number");
  expect(grid.cell("A5").text).toMatch(/^\d{1,2}:\d{2}:\d{2} [AP]M$/);

  typeInto(textarea, "Due ");
  press(textarea, ";", { metaKey: true });
  press(textarea, "Enter");
  expect(grid.input("A6")).toBe(`Due ${today}`);
  ui.dispose();
});

// Bug: ⌘K's form stored the typed address as plain text, so the cell had no link, or it let a
// javascript: address through.
test("⌘K stores =HYPERLINK with the typed address and text, and refuses an address that cannot open", async () => {
  const { Sap, ui, inst } = await start(BOOK());
  const textarea = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));

  press(textarea, "ArrowDown");
  press(textarea, "ArrowDown");
  press(textarea, "k", { metaKey: true });
  await turn();
  await turn();
  const root = inst.chrome.topShadow;
  const text = root.querySelector("[data-link-text]");
  const url = root.querySelector("[data-link-url]");
  expect(text.value).toBe("Note");
  url.value = "javascript:alert(1)";
  const form = text.closest("form");
  form.requestSubmit();
  expect(root.querySelector("[data-link-message]").textContent).toBe("Type a web address or an email link.");
  expect(grid.input("A3")).toBe("Note");

  url.value = "example.com/a?b=\"c\"";
  form.requestSubmit();
  expect(grid.input("A3")).toBe('=HYPERLINK("https://example.com/a?b=""c""","Note")');
  expect(grid.cell("A3").text).toBe("Note");
  ui.dispose();
});

// Bug: print put every tab on paper, or the rule that hides the other tabs stayed after
// printing and hid them on screen in a later print preview.
test("print shows the shown tab only, and afterprint takes the rule away", async () => {
  const { ui, inst, getAdopted } = await start(BOOK());
  inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')[1].click();
  await frame();
  const before = getAdopted().length;

  window.dispatchEvent(new Event("beforeprint"));
  const added = getAdopted().slice(before);
  expect(added.map((sheet) => sheet.text)).toContain('@media print{[sheet-workbook]>section[item]:not([data-id="s2"]){display:none!important}}');

  window.dispatchEvent(new Event("afterprint"));
  expect(getAdopted().some((sheet) => sheet.text.startsWith("@media print{[sheet-workbook]"))).toBe(false);
  ui.dispose();
});


const B2_APPLE_BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">One</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td>apple</td><td>kiwi</td></tr>
<tr data-id="r2" data-pos="l"><td>kiwi</td><td></td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Two</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td>kiwi</td><td>apple</td></tr>
<tr data-id="r2" data-pos="l"><td>apple</td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;
const isBold = (grid, ref) => /font-weight:\s*bold/.test(grid.cell(ref).style ?? "");

// Bug: with ranges that overlap, each range read the active cell's style again after an earlier
// range had already flipped it, so ⌘B left the shared cells unbolded.
test("⌘B over overlapping ranges bolds every cell, the shared ones included", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const ta = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  press(ta, "ArrowRight", { shiftKey: true });
  press(ta, "ArrowRight", { shiftKey: true });
  press(ta, "ArrowDown", { shiftKey: true });
  press(ta, "ArrowDown", { shiftKey: true });
  modClickCell(cellOf("s1", 1, 1));
  await frame();
  press(ta, "b", { metaKey: true });
  await turn();
  expect([isBold(grid, "A1"), isBold(grid, "B2"), isBold(grid, "C3")]).toEqual([true, true, true]);
  ui.dispose();
});

// Bug: with "This tab only" ticked, a tab switch kept the old tab's count and matches, and Enter
// jumped back to the old tab.
test("This tab only searches the newly shown tab after a tab switch", async () => {
  const { ui, inst } = await start(B2_APPLE_BOOK());
  press(inst.editor.textarea, "h", { metaKey: true, shiftKey: true });
  await turn();
  await turn();
  const root = inst.chrome.topShadow;
  root.querySelector("[data-find-tab]").click();
  typeInto(root.querySelector("[data-find-input]"), "apple");
  expect(root.querySelector("[data-find-replace-all]").textContent).toContain("(1)");
  inst.chrome.bottomShadow.querySelector('[data-tab-id="s2"]').click();
  await frame();
  expect(root.querySelector("[data-find-replace-all]").textContent).toContain("(2)");
  press(root.querySelector("[data-find-input]"), "Enter");
  await frame();
  expect(inst.chrome.bottomShadow.querySelector('[aria-selected="true"]')?.getAttribute("data-tab-id")).toBe("s2");
  ui.dispose();
});

// Replace all now covers every tab by default, so one ⌘Z has to put back every tab it changed.
test("Replace all over several tabs names the tabs and one undo puts every tab back", async () => {
  const { Sap, ui, inst } = await start(B2_APPLE_BOOK());
  const g1 = Sap.grid(tableOf("s1"));
  const g2 = Sap.grid(tableOf("s2"));
  press(inst.editor.textarea, "h", { metaKey: true, shiftKey: true });
  await turn();
  await turn();
  const root = inst.chrome.topShadow;
  typeInto(root.querySelector("[data-find-input]"), "apple");
  typeInto(root.querySelector("[data-replace-input]"), "pear");
  root.querySelector("[data-find-replace-all]").click();
  expect(inst.chrome.noticeBar.hidden).toBe(false);
  expect(inst.chrome.noticeBar.textContent).toContain("Replaced 3 cells on 2 tabs.");
  expect([g1.input("A1"), g2.input("B1"), g2.input("A2")]).toEqual(["pear", "pear", "pear"]);
  inst.editor.textarea.focus();
  press(inst.editor.textarea, "z", { metaKey: true });
  expect([g1.input("A1"), g2.input("B1"), g2.input("A2")]).toEqual(["apple", "apple", "apple"]);
  ui.dispose();
});

// Bug: ⌘K on a number cell left the Text box empty, so Apply replaced the number with the address.
test("⌘K on a number cell keeps the number as the link's text", async () => {
  const { Sap, ui, inst } = await start(BOOK());
  const grid = Sap.grid(tableOf("s1"));
  press(inst.editor.textarea, "k", { metaKey: true });
  await turn();
  await turn();
  const root = inst.chrome.topShadow;
  expect(root.querySelector("[data-link-text]").value).toBe("3");
  root.querySelector("[data-link-url]").value = "example.com/inv/3";
  root.querySelector("[data-link-text]").closest("form").requestSubmit();
  expect(grid.input("A1")).toBe('=HYPERLINK("https://example.com/inv/3","3")');
  ui.dispose();
});

// Bug: ⌘K on a Plain text cell stored the HYPERLINK formula as text.
test("⌘K on a Plain text cell explains why and writes nothing", async () => {
  const { Sap, ui, inst } = await start(BOOK());
  const ta = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  grid.format("A3", { fmt: "@" });
  press(ta, "ArrowDown");
  press(ta, "ArrowDown");
  press(ta, "k", { metaKey: true });
  await turn();
  await turn();
  expect(inst.chrome.topShadow.querySelector("[data-link-url]")).toBeNull();
  expect(inst.chrome.noticeBar.textContent).toContain("formatted as Plain text");
  expect(grid.input("A3")).toBe("Note");
  ui.dispose();
});

// Bug: with ranges that overlap, More decimals added two places to the shared cells.
test("More decimals over overlapping ranges adds one place to the shared cells", async () => {
  const { Sap, ui, inst } = await start(SLICE_BOOK());
  const ta = inst.editor.textarea;
  const grid = Sap.grid(tableOf("s1"));
  press(ta, "ArrowRight", { shiftKey: true });
  press(ta, "ArrowDown", { shiftKey: true });
  modClickCell(cellOf("s1", 1, 1));
  await frame();
  inst.chrome.topShadow.querySelector('[data-command="decimals-more"]').click();
  await turn();
  await turn();
  expect([grid.cell("A1").text, grid.cell("B2").text]).toEqual(["1.0", "3.0"]);
  ui.dispose();
});


// Bug: a mouse press on a tab released off the strip left the drag half started, so a later
// release over the strip moved that tab; and a mouse hold opened the tab menu under the drag.
test("a tab press released off the strip moves nothing later, and a mouse hold opens no tab menu", async () => {
  const { ui, inst } = await start();
  const bottom = inst.chrome.bottomShadow;
  const names = () => [...bottom.querySelectorAll('[role="tab"]')].map((b) => b.textContent);
  const btns = [...bottom.querySelectorAll('[role="tab"]')];
  btns.forEach((b, i) => {
    b.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 80, width: 80, top: 0, bottom: 28, height: 28 });
  });
  const [budget, totals] = btns;
  budget.dispatchEvent(pointerEvent("pointerdown", { pointerType: "mouse", pointerId: 3, button: 0, clientX: 20 }));
  await new Promise((resolve) => setTimeout(resolve, 470));
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="duplicate-tab"]')).toBeNull();
  document.body.dispatchEvent(pointerEvent("pointerup", { pointerType: "mouse", pointerId: 3, clientX: 20 }));
  totals.dispatchEvent(pointerEvent("pointermove", { pointerType: "mouse", pointerId: 3, clientX: 190 }));
  expect(bottom.querySelector("[data-tab-drop]")?.hidden ?? true).toBe(true);
  totals.dispatchEvent(pointerEvent("pointerup", { pointerType: "mouse", pointerId: 3, clientX: 190 }));
  await turn();
  expect(names()).toEqual(["Budget", "Totals"]);
  ui.dispose();
});

// Bug: the borders menu opened on "Thin line", so Enter picked a weight instead of drawing; ArrowUp
// from the first border color jumped to a preset; and once another color was picked, nothing led
// back to the default gray.
test("the borders menu opens on its first preset, steps out of the color grid to the weights, and has a Default color", async () => {
  const { Sap, ui, inst } = await start();
  const top = inst.chrome.topShadow;
  top.querySelector('[data-command="borders"]').click();
  await turn();
  const first = top.querySelector("[data-menu-item]");
  expect(top.activeElement).toBe(first);
  const grid = top.querySelector('[aria-label="Border color"]');
  const firstSwatch = grid.querySelector("[data-swatch]");
  const key = (k) => top.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, composed: true, cancelable: true }));
  for (let i = 0; i < 30 && top.activeElement !== firstSwatch; i++) key("ArrowDown");
  expect(top.activeElement).toBe(firstSwatch);
  firstSwatch.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, composed: true, cancelable: true }));
  expect(top.activeElement.getAttribute("data-menu-item")).toBe("border-thick");

  top.querySelector('[aria-label="Border color"] [data-swatch="#1D5B79"]').click();
  expect(top.querySelector('[data-menu-item="border-default-color"]').getAttribute("aria-checked")).toBe("false");
  top.querySelector('[data-menu-item="border-default-color"]').click();
  expect(top.querySelector('[data-menu-item="border-default-color"]').getAttribute("aria-checked")).toBe("true");
  top.querySelector('[data-menu-item="outer"]').click();
  expect(Sap.grid(tableOf("s1")).cell("A1").style).toBe("border:1px solid #5F6368");
  ui.dispose();
});


// Bug: Find, Replace and the name box went into a hidden tab, and the page then jumped to another
// tab's A1; cancelling a tab rename hid the "N hidden" button.
test("Find and the name box stay out of hidden tabs, and a cancelled rename keeps the hidden tabs button", async () => {
  const { ui, inst } = await start();
  const top = inst.chrome.topShadow;
  tabMenu(inst, 1);
  await turn();
  top.querySelector('[data-menu-item="hide-tab"]').click();
  expect(stripNames(inst)).toEqual(["Budget"]);
  expect(inst.tabs.activeId).toBe("s1");

  press(inst.editor.textarea, "f", { metaKey: true });
  await turn();
  await turn();
  typeInto(top.querySelector("[data-find-input]"), "6");
  press(top.querySelector("[data-find-input]"), "Enter");
  await frame();
  expect(inst.tabs.activeId).toBe("s1");
  expect(top.querySelector("[data-find-count]").textContent).not.toContain("of 1");

  const nameBox = inst.chrome.nameBox;
  nameBox.focus();
  nameBox.value = "Totals!A1";
  press(nameBox, "Enter");
  expect(inst.tabs.activeId).toBe("s1");
  expect(inst.chrome.noticeBar.textContent).toContain('"Totals" is hidden');

  const hiddenBtn = inst.chrome.bottomShadow.querySelector("[data-hidden-tabs]");
  expect(hiddenBtn.hidden).toBe(false);
  inst.chrome.bottomShadow.querySelector('[role="tab"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  press(inst.chrome.bottomShadow.querySelector("[data-tab-rename]"), "Escape");
  expect(inst.chrome.bottomShadow.querySelector("[data-hidden-tabs]").hidden).toBe(false);
  expect(inst.chrome.bottomShadow.querySelector("[data-hidden-tabs]").textContent).toBe("1 hidden");
  ui.dispose();
});


// Bug: in a file set to another region, Currency is stored as that region's code (€#,##0.00) and the
// toolbar called it Custom.
test("in a German file the toolbar names the Currency preset", async () => {
  const { ui, inst } = await start();
  const cmd = (id) => inst.chrome.topShadow.querySelector(`[data-command="${id}"]`);
  const grid = window.Sap.grid(tableOf("s1"));
  grid.setRegion("de");
  expect(grid.region().codes.currency).not.toBe("$#,##0.00");
  cmd("currency").click();
  await turn();
  expect(grid.cell("A1").effectiveFmt).toBe(grid.region().codes.currency);
  expect(cmd("number-format").textContent).toBe("Currency");
  ui.dispose();
});


// Bug: no control changed a file's region (Google Sheets' Locale), a step was not one undo step, the
// row kept showing a region an undo had put back, or the row stayed in the gear menu after dispose.
// Also: a single row's or column's header menu said "Delete rows" or "Delete columns".
test("the gear menu's Region row steps the region in one undo step, and header menus name the span they delete", async () => {
  const { ui, inst } = await start();
  const added = new Map();
  window.clay.menu = { addItem: (item) => added.set(item.id, item), removeItem: (id) => added.delete(id) };
  press(inst.editor.textarea, "ArrowRight");
  const row = () => added.get("sheet.region");
  const grid = window.Sap.grid(tableOf("s1"));
  expect(row().stepper.value).toBe("United States");

  row().stepper.next();
  expect(grid.region().tag).toBe("en-GB");
  expect(row().stepper.value).toBe("United Kingdom");
  press(inst.editor.textarea, "z", { metaKey: true });
  expect(grid.region().tag).toBe("en-US");
  expect(row().stepper.value).toBe("United States");
  row().stepper.prev();
  expect(grid.region().tag).toBe("pt-BR");
  expect(row().stepper.value).toBe("Brazil");

  inst.overlays.shadow.querySelector('[data-row="1"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 60 }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="delete-rows"]').textContent).toContain("Delete row 2");
  press(inst.chrome.topShadow.activeElement ?? inst.editor.textarea, "Escape");

  ui.dispose();
  expect(added.has("sheet.region")).toBe(false);
});


// Bug: Shift+Down from a whole row lost the whole-row selection, so the row menu offered one row;
// undoing "add tab" showed the first tab instead of the one the person was on.
test("Shift+arrow keeps whole rows whole, and undoing an added tab goes back to the tab you were on", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  press(textarea, " ", { shiftKey: true });
  const rowOne = inst.chrome.nameBox.textContent;
  expect(rowOne).toMatch(/^A1:[A-Z]+1$/);
  press(textarea, "ArrowDown", { shiftKey: true });
  expect(inst.chrome.nameBox.textContent).toBe(rowOne.replace(/1$/, "2"));
  inst.overlays.shadow.querySelector('[data-row="0"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 40 }));
  await turn();
  expect(inst.chrome.topShadow.querySelector('[data-menu-item="delete-rows"]').textContent).toContain("Delete rows 1 to 2");
  press(inst.chrome.topShadow.activeElement ?? textarea, "Escape");

  [...inst.chrome.bottomShadow.querySelectorAll('[role="tab"]')][1].click();
  expect(inst.tabs.activeId).toBe("s2");
  inst.chrome.bottomShadow.querySelector('[data-command="add-tab"]').click();
  expect(inst.tabs.activeId).not.toBe("s2");
  press(textarea, "z", { metaKey: true });
  expect(inst.tabs.list().map((t) => t.id)).toEqual(["s1", "s2"]);
  expect(inst.tabs.activeId).toBe("s2");
  ui.dispose();
});

// Bug: column autocomplete listened only to the in-cell editor, so on a phone, where editing
// happens in the formula bar, typing never offered the rest of a value.
test("typing in the formula bar adds the one value of the column that continues it", async () => {
  const book = SLICE_BOOK()
    .replace('<td n v="1">1</td>', "<td>Rent</td>")
    .replace('<tr data-id="r2" data-pos="l"><td n></td>', '<tr data-id="r2" data-pos="l"><td>Food</td>');
  const { ui, inst } = await start(book);
  const field = inst.chrome.formulaInput;
  const typeChar = (text) => {
    field.value = text;
    field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text.slice(-1) }));
  };
  tableOf("s1").querySelector('tr[data-id="r3"]').children[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  field.focus();
  typeChar("f");
  await turn();
  await turn();
  typeChar("fo");
  expect(field.value).toBe("food");
  expect([field.selectionStart, field.selectionEnd]).toEqual([2, 4]);
  expect(inst.editor.buffer).toBe("food");
  ui.dispose();
});

// Bugs from the recheck pass: after a reload the gear menu had no Region row until a cell was
// clicked (the menu loaded after the sheet's first redraw); after a region step, Escape left focus
// on the gear button, so ⌘Z did nothing; Enter on the last row added its new row as its own undo
// step, so the first ⌘Z removed only the blank row and the typed value stayed.
test("the Region row appears when the menu loads late, a region step hands focus back to the sheet, and Enter's added row undoes with the entry", async () => {
  const { ui, inst } = await start();
  const textarea = inst.editor.textarea;
  const grid = window.Sap.grid(tableOf("s1"));
  const added = new Map();
  const button = document.createElement("button");
  document.body.append(button);
  window.clay.menu = { addItem: (item) => added.set(item.id, item), removeItem: (id) => added.delete(id), button };
  expect(added.has("sheet.region")).toBe(false);
  document.dispatchEvent(new CustomEvent("clay:plugin-ready", { detail: { plugin: "menu" } }));
  expect(added.get("sheet.region").stepper.value).toBe("United States");

  button.setAttribute("aria-expanded", "true");
  added.get("sheet.region").stepper.next();
  expect(grid.region().tag).toBe("en-GB");
  button.focus();
  button.setAttribute("aria-expanded", "false");
  await turn();
  expect(textarea.getRootNode().activeElement).toBe(textarea);
  press(textarea, "z", { metaKey: true });
  expect(grid.region().tag).toBe("en-US");

  const rows = grid.size.rows;
  for (let i = 0; i < rows; i++) press(textarea, "ArrowDown");
  typeInto(textarea, "last");
  press(textarea, "Enter");
  expect(grid.size.rows).toBe(rows + 1);
  expect(grid.input(`A${rows}`)).toBe("last");
  press(textarea, "z", { metaKey: true });
  expect(grid.size.rows).toBe(rows);
  expect(grid.input(`A${rows}`)).not.toBe("last");
  button.remove();
  ui.dispose();
});
