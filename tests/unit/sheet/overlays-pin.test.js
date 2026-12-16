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

test("column letters and row numbers stay pinned to the scroll box while scrolled", () => {
  document.body.innerHTML = '<div id="wb"></div><div id="pin"></div>';
  const workbook = document.getElementById("wb");
  const pin = document.getElementById("pin");
  pin.getBoundingClientRect = () => ({ top: 100, left: 50, right: 450, bottom: 360, width: 400, height: 260 });
  const overlays = createOverlays(workbook, {});
  overlays.root.getBoundingClientRect = () => ({ top: 0, left: 0, right: 400, bottom: 260, width: 400, height: 260 });
  const table = makeTable();
  const view = { rows: ["r0", "r1", "r2"], cols: ["c0", "c1", "c2"] };

  overlays.render({ table, win: null, view, box: null, pin });
  const col = overlays.shadow.querySelector(".sheet-col-hdr");
  const row = overlays.shadow.querySelector(".sheet-row-hdr");
  expect(col.style.top).toBe("100px");
  expect(row.style.left).toBe("50px");

  overlays.render({ table, win: null, view, box: null });
  expect(overlays.shadow.querySelector(".sheet-col-hdr").style.top).toBe("-424px");
  expect(overlays.shadow.querySelector(".sheet-row-hdr").style.left).toBe("-192px");

  overlays.dispose();
});
