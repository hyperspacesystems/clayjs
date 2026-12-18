/**
 * @jest-environment jsdom
 */
import { expect, test } from "@jest/globals";
import { createOverlays } from "../../../src/sheet/overlays.js";

function makeTable() {
  const table = document.createElement("table");
  const cols = document.createElement("colgroup");
  for (let c = 0; c < 3; c++) {
    const col = document.createElement("col");
    col.style.width = "100px";
    cols.append(col);
  }
  const body = document.createElement("tbody");
  for (let r = 0; r < 3; r++) {
    const tr = document.createElement("tr");
    tr.setAttribute("data-id", `r${r}`);
    for (let c = 0; c < 3; c++) tr.append(document.createElement("td"));
    body.append(tr);
  }
  table.append(cols, body);
  table.getBoundingClientRect = () => ({ top: -400, left: -150, right: 150, bottom: 0, width: 300, height: 400 });
  return table;
}

// The letters and row numbers are pinned by the browser (position: sticky), not moved by
// each redraw, so a fast scroll can't carry them off before the next draw (jsdom has no
// layout, so this checks the structure the sticky rules hang on).
test("column letters and row numbers sit in strips that stick to the scroll area", () => {
  document.body.innerHTML = '<div id="wb"></div><div id="pin"></div>';
  const workbook = document.getElementById("wb");
  const pin = document.getElementById("pin");
  const overlays = createOverlays(workbook, {});
  overlays.root.getBoundingClientRect = () => ({ top: 0, left: 0, right: 400, bottom: 260, width: 400, height: 260 });
  const table = makeTable();
  const view = { rows: ["r0", "r1", "r2"], cols: ["c0", "c1", "c2"] };

  overlays.render({ table, win: null, view, box: null, pin });
  const root = overlays.shadow.querySelector(".sheet-overlays");
  const cols = overlays.shadow.querySelector(".sheet-cols-band");
  const rows = overlays.shadow.querySelector(".sheet-rows-band");
  const col = overlays.shadow.querySelector(".sheet-col-hdr");
  const row = overlays.shadow.querySelector(".sheet-row-hdr");
  expect(root.hasAttribute("data-pin")).toBe(true);
  expect(col.parentElement).toBe(cols);
  expect(row.parentElement).toBe(rows);
  // Each strip starts where the table puts it; the browser holds it at the edge from there.
  expect(cols.style.marginTop).toBe("-424px");
  expect(rows.style.marginLeft).toBe("-192px");
  expect(col.style.top).toBe("0px");
  expect(col.style.left).toBe("-150px");
  expect(row.style.left).toBe("0px");
  expect(row.style.top).toBe("-400px");
  expect(root.style.width).toBe("150px");

  // A sheet the page itself scrolls has no scroll area: the strips scroll with the table.
  overlays.render({ table, win: null, view, box: null });
  expect(root.hasAttribute("data-pin")).toBe(false);
  expect(cols.style.marginTop).toBe("-424px");

  overlays.dispose();
});
