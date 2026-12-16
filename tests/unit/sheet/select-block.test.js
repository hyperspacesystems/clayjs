/**
 * @jest-environment node
 */
import { describe, expect, test } from "@jest/globals";
import { dataBlock, selectAll, selectionBox } from "../../../src/sheet/selection.js";

// A view of `rowCount` by `colCount` cells whose filled cells are named "r,c".
function makeView(rowCount, colCount, filled) {
  const rows = Array.from({ length: rowCount }, (_, i) => `r${i}`);
  const cols = Array.from({ length: colCount }, (_, i) => `c${i}`);
  const set = new Set(filled);
  return {
    rows,
    cols,
    frozenRows: 0,
    rowHidden: () => false,
    colHidden: () => false,
    cell: (r, c) => (r < 0 || c < 0 || r >= rowCount || c >= colCount ? null : set.has(`${r},${c}`) ? { content: "x", text: "x", span: null, covered: false } : { content: null, text: "", span: null, covered: false }),
  };
}
const at = (view, r, c) => ({ tab: "s1", anchor: { row: view.rows[r], col: view.cols[c] }, focus: { row: view.rows[r], col: view.cols[c] } });
const block3 = ["1,1", "1,2", "2,1", "2,2", "3,1", "3,2"];

describe("the data block around a cell", () => {
  // Guards: ⌘A takes the table a person is in. Fails if growth stops at the first full
  // row, or if it jumps an empty row into the next table.
  test("grows over touching values and stops at empty rows and columns", () => {
    const view = makeView(8, 6, [...block3, "6,1", "6,2"]);
    expect(dataBlock(view, 2, 1)).toEqual({ top: 1, left: 1, bottom: 3, right: 2 });
    expect(dataBlock(view, 6, 2)).toEqual({ top: 6, left: 1, bottom: 6, right: 2 });
  });
  // Fails if only straight neighbors count: a value touching a corner is part of the block.
  test("a value touching a corner joins the block", () => {
    expect(dataBlock(makeView(5, 5, ["1,1", "2,2", "3,3"]), 2, 2)).toEqual({ top: 1, left: 1, bottom: 3, right: 3 });
  });
  // Guards: ⌘A on a long table answers at once. Fails if each added row rescans the
  // block's columns (about nine million cell reads here instead of about thirty thousand).
  test("a tall block is found in a few passes over its cells", () => {
    const filled = [];
    for (let r = 0; r < 3000; r++) for (let c = 0; c < 3; c++) filled.push(`${r},${c}`);
    const view = makeView(3000, 5, filled);
    const cell = view.cell;
    let reads = 0;
    view.cell = (r, c) => {
      reads++;
      return cell(r, c);
    };
    expect(dataBlock(view, 0, 0)).toEqual({ top: 0, left: 0, bottom: 2999, right: 2 });
    expect(reads).toBeLessThan(100000);
  });
  test("a cell with nothing beside it is its own block", () => {
    expect(dataBlock(makeView(5, 5, ["0,0"]), 3, 3)).toEqual({ top: 3, left: 3, bottom: 3, right: 3 });
  });
});

describe("⌘A", () => {
  // Guards: the first press selects the block, the second the whole tab. Fails if the
  // first press selects everything (today's behavior), or if the second press does nothing.
  test("first the data block, then the whole tab", () => {
    const view = makeView(8, 6, block3);
    const first = selectAll(view, at(view, 2, 2), { block: true });
    expect(selectionBox(view, first)).toMatchObject({ top: 1, left: 1, bottom: 3, right: 2 });
    const second = selectAll(view, first, { block: true });
    expect(selectionBox(view, second)).toMatchObject({ top: 0, left: 0, bottom: 7, right: 5 });
  });
  test("on a cell with no values beside it the first press selects the whole tab", () => {
    const view = makeView(8, 6, block3);
    expect(selectionBox(view, selectAll(view, at(view, 6, 4), { block: true }))).toMatchObject({ top: 0, left: 0, bottom: 7, right: 5 });
  });
  // Guards: the corner button still selects everything at once.
  test("without block it selects the whole tab, as the corner button does", () => {
    const view = makeView(8, 6, block3);
    expect(selectionBox(view, selectAll(view, at(view, 2, 2)))).toMatchObject({ top: 0, left: 0, bottom: 7, right: 5 });
  });
});

// A title merged across A1:D1 above values in A2:C6, on 8 rows and 5 columns.
function mergedTitleView() {
  const cells = { "0,0": { text: "Budget", content: "Budget", span: { rows: 1, cols: 4 } } };
  for (let c = 1; c < 4; c++) cells[`0,${c}`] = { text: "", covered: true };
  for (let r = 1; r <= 5; r++) for (let c = 0; c < 3; c++) cells[`${r},${c}`] = { text: "v", content: "v" };
  return {
    rows: Array.from({ length: 8 }, (_, i) => `r${i}`),
    cols: Array.from({ length: 5 }, (_, i) => `c${i}`),
    cell: (r, c) => cells[`${r},${c}`] ?? { text: "" },
  };
}

describe("⌘A beside a merged title", () => {
  // Guards: the second press selects the whole tab. Fails if the block is compared before it
  // grows to whole merges, so every press returns the same block.
  test("the first press takes the block and the merge, the second the whole tab", () => {
    const view = mergedTitleView();
    const first = selectAll(view, { tab: "s1", anchor: { row: "r3", col: "c1" }, focus: { row: "r3", col: "c1" } }, { block: true });
    expect(selectionBox(view, first)).toMatchObject({ top: 0, left: 0, bottom: 5, right: 3 });
    const second = selectAll(view, first, { block: true });
    expect(selectionBox(view, second)).toMatchObject({ top: 0, left: 0, bottom: 7, right: 4 });
  });
});
