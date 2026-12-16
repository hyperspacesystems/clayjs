import { describe, expect, test } from "@jest/globals";
import { createGeometry, tableMetrics } from "../../../src/sheet/geometry.js";

// Four 100 px columns, one frozen row of 26 px and ten body rows of 26 px, in a scroll area
// whose strips leave the table at (42, 24) before any scrolling. jsdom has no layout, so
// the boxes the browser would give are set here.
function metricsAt({ x = 0, y = 0, pins = null } = {}) {
  let rows = "";
  for (let i = 0; i < 10; i++) rows += `<tr data-id="r${i}"></tr>`;
  document.body.innerHTML = `<table grid><colgroup>${'<col style="width:100px">'.repeat(4)}</colgroup><thead><tr data-id="h"></tr></thead><tbody>${rows}</tbody></table>`;
  const table = document.querySelector("table");
  const box = { left: 42 - x, top: 24 - y, width: 400, height: 286 };
  table.getBoundingClientRect = () => box;
  Object.defineProperty(table.tHead, "offsetHeight", { value: 26 });
  table.tHead.rows[0].getBoundingClientRect = () => ({ left: box.left, top: box.top, width: 400, height: 26 });
  const geometry = createGeometry(table);
  const win = {
    geometry,
    shown: null,
    frame: (tBox, headHeight) => (r, c) => ({ left: tBox.left + geometry.colLeft(c), top: tBox.top + headHeight + geometry.rowTop(r), width: geometry.colWidth(c), height: geometry.rowHeight(r) }),
    cellAt(px, py) {
      const top = box.top + 26;
      if (px < box.left || px >= box.left + geometry.width || py < top || py >= top + geometry.total()) return null;
      return { r: geometry.rowAt(py - top), c: geometry.colAt(px - box.left) };
    },
    ...(pins ? { pins: () => pins } : {}),
  };
  return tableMetrics(table, win);
}
const PINS = { rows: true, cols: true, top: 24, left: 42, height: 26, width: 200, count: 2 };

describe("where cells are with frozen rows and columns", () => {
  // Guards: nothing moves until the table scrolls. Fails if a pin shifts a cell at rest.
  test("before any scrolling every cell is where the table puts it, with nothing hidden", () => {
    const m = metricsAt({ pins: PINS });
    expect(m.cellBox(0, 0)).toEqual({ left: 42, top: 24, width: 100, height: 26, clip: { left: 0, top: 0 } });
    expect(m.cellBox(3, 2)).toEqual({ left: 242, top: 102, width: 100, height: 26, clip: { left: 0, top: 0 } });
  });

  // Guards: the number and letter strips and the selection follow a frozen cell. Fails if a
  // frozen cell's box scrolls away with the table: the strips then label the wrong rows
  // and columns beside the frozen cells (the defect the spike screenshot showed).
  test("a frozen cell stays at its pin while the table scrolls", () => {
    const m = metricsAt({ x: 150, y: 100, pins: PINS });
    expect(m.cellBox(0, 0)).toMatchObject({ left: 42, top: 24 });
    expect(m.cellBox(0, 3)).toMatchObject({ left: 192, top: 24 });
    expect(m.cellBox(6, 1)).toMatchObject({ left: 142, top: 80 });
  });

  // Guards: drawings for scrolled cells are cut where the frozen cells start. Fails if a
  // scrolled cell under a frozen one reports nothing hidden: its outline is then drawn on
  // top of the frozen cell.
  test("a cell that scrolled under the frozen ones says how much they hide", () => {
    const m = metricsAt({ x: 150, y: 100, pins: PINS });
    expect(m.cellBox(6, 3).clip).toEqual({ left: 50, top: 0 });
    expect(m.cellBox(6, 2).clip).toEqual({ left: 100, top: 0 });
    expect(m.cellBox(2, 3).clip).toEqual({ left: 50, top: 26 });
    expect(m.cellBox(6, 1).clip).toEqual({ left: 0, top: 0 });
  });

  // Guards: a click on a frozen cell lands on it. Fails if the point is mapped through the
  // scrolled table: the click then edits the cell that scrolled under the frozen one.
  test("a point over a frozen column or row is the frozen cell, whatever scrolled under it", () => {
    const m = metricsAt({ x: 150, y: 100, pins: PINS });
    expect(m.cellAt(100, 30)).toEqual({ r: 0, c: 0 });
    expect(m.cellAt(150, 110)).toEqual({ r: 7, c: 1 });
    expect(m.cellAt(260, 110)).toEqual({ r: 7, c: 3 });
    expect(m.cellAt(260, 30)).toEqual({ r: 0, c: 3 });
  });

  // Guards: a selection from a frozen cell into scrolled ones keeps its frozen part.
  test("a span from frozen into scrolled cells never shrinks past the frozen edge", () => {
    expect(metricsAt({ x: 150, y: 0, pins: PINS }).spanBox(3, 0, 3, 3)).toMatchObject({ left: 42, width: 250, clip: { left: 0, top: 0 } });
    expect(metricsAt({ x: 380, y: 0, pins: PINS }).spanBox(3, 0, 3, 3)).toMatchObject({ left: 42, width: 200 });
    expect(metricsAt({ x: 150, y: 0, pins: PINS }).spanBox(3, 2, 3, 3)).toMatchObject({ left: 92, width: 200, clip: { left: 150, top: 0 } });
  });

  // Guards: the phone rule. Fails if cells are treated as pinned on an axis that scrolls.
  test("an axis that is not pinned scrolls like any other cell", () => {
    const m = metricsAt({ x: 150, y: 100, pins: { ...PINS, rows: false, cols: false } });
    expect(m.cellBox(0, 0)).toEqual({ left: -108, top: -76, width: 100, height: 26, clip: { left: 0, top: 0 } });
    expect(m.cellAt(150, 110)).toEqual({ r: 7, c: 2 });
  });

  test("a window that reports no pins behaves as before", () => {
    expect(metricsAt({ x: 150, y: 100 }).cellBox(6, 1)).toEqual({ left: -8, top: 80, width: 100, height: 26, clip: { left: 0, top: 0 } });
  });
});
