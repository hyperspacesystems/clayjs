/**
 * @jest-environment jsdom
 */
import { describe, expect, test } from "@jest/globals";
import { createOverlays, piecesOf } from "../../../src/sheet/overlays.js";
import { createGeometry } from "../../../src/sheet/geometry.js";

// One frozen row (the head) and one frozen column: cells are 50 by 20 from (100, 200) on
// screen, and the layer starts at (58, 176).
const FROZEN = {
  pinRows: true,
  headRows: 1,
  pinCols: 1,
  origin: { left: 100, top: 200 },
  scrolledBox: (r, c) => ({ left: 100 + c * 50, top: 200 + r * 20, width: 50, height: 20 }),
};
const LAYER = { left: 58, top: 176 };

describe("a span over frozen cells", () => {
  // Guards: each part of a span is drawn in the pane the browser pins with its cells, open
  // along the frozen edge. Fails if a span is one box, which trails a frozen cell on a scroll.
  test("is a piece per pane, each from its pane's own corner", () => {
    expect(piecesOf(FROZEN, LAYER, [0, 0, 2, 2])).toEqual([
      { pane: "corner", box: { left: 0, top: 0, width: 50, height: 20 }, edges: { top: true, right: false, bottom: false, left: true } },
      { pane: "top", box: { left: 92, top: 0, width: 100, height: 20 }, edges: { top: true, right: true, bottom: false, left: false } },
      { pane: "left", box: { left: 0, top: 44, width: 50, height: 40 }, edges: { top: false, right: false, bottom: true, left: true } },
      { pane: "body", box: { left: 92, top: 44, width: 100, height: 40 }, edges: { top: false, right: true, bottom: true, left: false } },
    ]);
  });

  test("is one piece when nothing is pinned", () => {
    const loose = { ...FROZEN, pinRows: false, pinCols: 0 };
    expect(piecesOf(loose, LAYER, [0, 0, 1, 1])).toEqual([
      { pane: "body", box: { left: 42, top: 24, width: 100, height: 40 }, edges: { top: true, right: true, bottom: true, left: true } },
    ]);
  });
});

function makeTable() {
  const table = document.createElement("table");
  const cols = document.createElement("colgroup");
  for (let c = 0; c < 3; c++) {
    const col = document.createElement("col");
    col.style.width = "100px";
    cols.append(col);
  }
  const head = document.createElement("thead");
  const hr = document.createElement("tr");
  for (let c = 0; c < 3; c++) hr.append(document.createElement("td"));
  head.append(hr);
  const body = document.createElement("tbody");
  for (let r = 0; r < 3; r++) {
    const tr = document.createElement("tr");
    tr.setAttribute("data-id", `r${r}`);
    for (let c = 0; c < 3; c++) tr.append(document.createElement("td"));
    body.append(tr);
  }
  table.append(cols, head, body);
  table.getBoundingClientRect = () => ({ top: 100, left: 50, right: 350, bottom: 204, width: 300, height: 104 });
  return table;
}

// The row window pins the head row and the first column, 24 px below and 42 px right of the
// scroll area's edge (under the letters and beside the row numbers).
function makeWin(table) {
  const geometry = createGeometry(table);
  return {
    geometry,
    shown: null,
    frame: (box, head) => (r, c) => ({ left: box.left + geometry.colLeft(c), top: box.top + head + geometry.rowTop(r), width: geometry.colWidth(c), height: geometry.rowHeight(r) }),
    pins: () => ({ rows: true, cols: true, count: 1, top: 124, left: 92, stickTop: 24, stickLeft: 42 }),
  };
}

const select = (r, c, bottom = r, right = c) => ({ top: r, left: c, bottom, right, active: { r, c, rows: 1, cols: 1 } });

// jsdom has no layout, so this checks what the browser's pinning hangs on: which pane holds
// each mark, and that each frozen pane carries its frozen cells' sticky offsets.
test("marks on frozen cells sit in panes pinned where those cells are", () => {
  document.body.innerHTML = '<div id="wb"></div><div id="pin"></div>';
  const workbook = document.getElementById("wb");
  const overlays = createOverlays(workbook, {});
  overlays.root.getBoundingClientRect = () => ({ top: 76, left: 8, right: 400, bottom: 300, width: 392, height: 224 });
  const table = makeTable();
  const win = makeWin(table);
  const view = { rows: ["h", "r0", "r1", "r2"], cols: ["c0", "c1", "c2"] };
  const pane = (name) => overlays.shadow.querySelector(`.sheet-pane[data-pane="${name}"]`);
  const paneOfMark = (el) => el.closest(".sheet-pane")?.getAttribute("data-pane");
  const draw = (box) => overlays.render({ table, win, view, box, pin: document.getElementById("pin") });

  draw(select(0, 0));
  const ring = () => overlays.shadow.querySelectorAll(".sheet-active-ring");
  expect(paneOfMark(ring()[0])).toBe("corner");
  draw(select(0, 1));
  expect(paneOfMark(ring()[0])).toBe("top");
  draw(select(2, 0));
  expect(paneOfMark(ring()[0])).toBe("left");
  draw(select(2, 2));
  expect(paneOfMark(ring()[0])).toBe("body");
  expect(ring()).toHaveLength(1);

  expect([pane("top").style.top, pane("top").style.marginTop]).toEqual(["24px", "24px"]);
  expect([pane("left").style.left, pane("left").style.marginLeft]).toEqual(["42px", "42px"]);
  expect([pane("corner").style.top, pane("corner").style.left]).toEqual(["24px", "42px"]);
  expect(pane("left").style.width).toBe("100px");

  // B1:B3 crosses the frozen row: its fill is a piece in the frozen row's pane, open at the
  // bottom, and one in the rest's, open at the top. The fill handle is on B3, with the rest.
  draw(select(0, 1, 2, 1));
  const fills = ["top", "body"].map((name) => pane(name).querySelector(".sheet-sel-fill"));
  expect(fills.map(paneOfMark)).toEqual(["top", "body"]);
  expect(overlays.shadow.querySelectorAll(".sheet-sel-fill")).toHaveLength(2);
  expect(fills[0].style.borderBottomWidth).toBe("0px");
  expect(fills[0].style.borderTopWidth).toBe("");
  expect(fills[1].style.borderTopWidth).toBe("0px");
  expect(paneOfMark(overlays.fillHandle)).toBe("body");

  // The edit box is never moved to another node (it holds the focused text box): over a
  // frozen cell it sticks where that cell does.
  const slot = overlays.editorSlot;
  const parent = slot.parentElement;
  draw(select(0, 1));
  expect(slot.parentElement).toBe(parent);
  expect([slot.style.position, slot.style.top, slot.style.left]).toEqual(["sticky", "24px", ""]);
  draw(select(2, 2));
  expect(slot.parentElement).toBe(parent);
  expect([slot.style.position, slot.style.top]).toEqual(["", ""]);

  overlays.dispose();
});
