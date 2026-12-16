import { afterEach, describe, expect, test } from "@jest/globals";
import { createRowWindow } from "../../../src/sheet/row-window.js";

const fakeSheet = () => ({ text: "", writes: 0, replaceSync(text) { this.text = text; this.writes++; } });
const sync = (fn) => fn();
const S = 'section[data-id="s1"]>table[grid]';

// Three 100 px columns (the second hidden when asked), one frozen row, and two groups of rows.
function workbook({ freeze = "", strips = false, hideCol = false } = {}) {
  const rows = (from, count) => Array.from({ length: count }, (_, i) => `<tr data-id="r${from + i}"><td>${from + i}</td></tr>`).join("");
  document.body.innerHTML = `<div class="scroll" style="overflow-y:auto">${strips ? '<div data-clay-ui="sheet-overlays"></div>' : ""}<div sheet-workbook><section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid${freeze ? ` freeze-cols="${freeze}"` : ""}><colgroup><col style="width:100px"><col style="width:100px"${hideCol ? " hidden" : ""}><col style="width:100px"></colgroup><thead><tr data-id="h1"><td>Head</td></tr></thead><tbody>${rows(0, 50)}</tbody><tbody>${rows(50, 50)}</tbody></table></section></div></div>`;
  return document.querySelector("table");
}
const open = (table) => {
  const sheet = fakeSheet();
  const win = createRowWindow(table, { sheet, adopt: () => {}, drop: () => {}, schedule: sync });
  return { sheet, win };
};

describe("the row window's frozen panes and grid lines", () => {
  let made = null;
  afterEach(() => {
    made?.win.dispose();
    made = null;
  });

  // Guards: frozen rows and columns are pinned in edit mode. Fails on today's code, where
  // the window writes no sticky rule and frozen rows scroll away under the overlay layer.
  test("a table with frozen rows and columns gets sticky rules below and beside the strips", () => {
    made = open(workbook({ freeze: "2", strips: true }));
    expect(made.sheet.text).toContain(`${S}>thead>tr>td{position:sticky;top:auto;z-index:3}`);
    expect(made.sheet.text).toContain(`${S}>thead>tr:nth-child(1)>td{top:24px}`);
    expect(made.sheet.text).toContain(`${S}>*>tr>td:nth-child(1){left:42px}`);
    expect(made.sheet.text).toContain(`${S}>*>tr>td:nth-child(2){left:142px}`);
    expect(made.win.pins()).toMatchObject({ rows: true, cols: true, count: 2, width: 200, height: 26 });
  });

  // Fails if the strip sizes are used on a page with no overlay layer: the head would
  // stick 24 px down with scrolled rows showing above it.
  test("with no overlay layer the pins sit at the scroll area's own edge", () => {
    made = open(workbook({ freeze: "1" }));
    expect(made.sheet.text).toContain(`${S}>thead>tr:nth-child(1)>td{top:0px}`);
    expect(made.sheet.text).toContain(`${S}>*>tr>td:nth-child(1){left:0px}`);
  });

  // Fails if a hidden frozen column still takes width in the offsets.
  test("a hidden frozen column counts in nth-child and adds no width", () => {
    made = open(workbook({ freeze: "3", strips: true, hideCol: true }));
    expect(made.sheet.text).toContain(`${S}>*>tr>td:nth-child(2){left:142px}`);
    expect(made.sheet.text).toContain(`${S}>*>tr>td:nth-child(3){left:142px}`);
  });

  // Guards: with separate borders the cells a row lacks still show a grid. Fails if the
  // window writes no background lines: every row then ends at its last cell.
  test("the table's background draws a line per column edge and per shown row", () => {
    made = open(workbook());
    const css = made.sheet.text;
    expect(css).toContain("background-position:99px 0,199px 0,299px 0,0 25px,0 51px");
    expect(css.split("linear-gradient(").length - 1).toBe(3 + 1 + 100);
  });

  // Guards: a freeze change repaints without a scroll. Fails if the pane rules are only
  // written when the window moves.
  test("a change of freeze-cols is picked up by the next refresh", () => {
    const table = workbook();
    made = open(table);
    expect(made.sheet.text).not.toContain("position:sticky;z-index:2");
    table.setAttribute("freeze-cols", "1");
    made.win.refresh();
    expect(made.sheet.text).toContain(`${S}>*>tr>td:nth-child(-n+1){position:sticky;z-index:2}`);
  });
});
