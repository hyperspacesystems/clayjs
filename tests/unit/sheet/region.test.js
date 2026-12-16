/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { expect, jest, test } from "@jest/globals";
import { claimRegion, nowText, tabTable } from "../../../src/sheet/commit.js";
import { applyNumberFormat } from "../../../src/sheet/format-commands.js";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

const BOOK = ({ settings = "", record = '{"rev":1}', cell = "<td></td>" } = {}) => `<main sap plugins="grid"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Sheet1</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V">${cell}<td></td></tr>
<tr data-id="r2" data-pos="l"><td></td><td></td></tr>
</tbody></table></section>
${settings}<script type="application/json" sheet-commit>${record}</script>
</div></main>`;
const GERMAN = '<script type="application/json" sheet-settings="">{"locale":"de"}</script>';

async function setup(body) {
  jest.resetModules();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  delete window.clayEditMode;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = body;
  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  const books = ownWorkbooks({});
  await books.ready;
  Sap.mount();
  await turn();
  const root = document.querySelector("[sheet-workbook]");
  const grid = Sap.grid(tabTable(root, "s1"));
  const view = { rows: ["r1", "r2"], cols: ["c1", "c2"] };
  const sel = { tab: "s1", anchor: { row: "r1", col: "c1" }, focus: { row: "r1", col: "c1" } };
  return { root, grid, view, sel };
}

// Guards: ⌘; and ⌘⇧; type the date and time as a person in the file's region types them. Bug:
// a German file gets 12/15/2026, which its typing reads as text.
test("nowText writes the date and time the region types", () => {
  const at = new Date(2026, 11, 15, 15, 7, 45);
  const region = (dateOrder, dateSep, clock) => ({ dateOrder, dateSep, clock });
  expect(nowText(at, false, region("mdy", "/", 12))).toBe("12/15/2026");
  expect(nowText(at, true, region("mdy", "/", 12))).toBe("3:07:45 PM");
  expect(nowText(at, false, region("dmy", ".", 24))).toBe("15.12.2026");
  expect(nowText(at, true, region("dmy", ".", 24))).toBe("15:07:45");
  expect(nowText(at, false, region("dmy", "/", 12))).toBe("15/12/2026");
});

// Guards: ⌘; in a German file types a date the grid reads as a date in the region's code. Bug:
// the typed date is text, or gets the month-first code.
test("today's date typed in a German file is a date", async () => {
  const { grid } = await setup(BOOK({ settings: GERMAN }));
  grid.set("A2", nowText(new Date(2026, 2, 14), false, grid.region()));
  expect([grid.get("A2"), grid.cell("A2").fmt, grid.cell("A2").text]).toEqual([46095, "dd.mm.yyyy", "14.03.2026"]);
});

// Guards: the Date, Time and Currency presets (keys, toolbar, menu) apply the file's region codes,
// and a code a person wrote is applied as written. Bug: ⌘⇧3 in a German file applies m/d/yyyy and
// the toolbar's currency applies dollars.
test("presets follow the file's region; a written code does not", async () => {
  const { grid, view, sel } = await setup(BOOK({ settings: GERMAN }));
  const fmtAfter = (fmt, options) => {
    applyNumberFormat(grid, view, sel, fmt, options);
    return grid.cell("A1").fmt;
  };
  expect(fmtAfter("m/d/yyyy")).toBe("dd.mm.yyyy");
  expect(fmtAfter("h:mm AM/PM")).toBe("hh:mm");
  expect(fmtAfter("m/d/yyyy h:mm")).toBe("dd.mm.yyyy hh:mm");
  expect(fmtAfter("$#,##0.00")).toBe("€#,##0.00");
  expect(fmtAfter("0.00%")).toBe("0.00%");
  expect(fmtAfter("$#,##0.00", { preset: false })).toBe("$#,##0.00");
});

// Guards (design 3.12): a new file takes its creator's region before the first write, as its own
// step; a file with content, a commit or a region keeps what it has. Bug: a German creator's new
// sheet reads 1,5 as text, or an existing United States file turns German when a German coworker
// edits it.
test("a new file takes the creator's region once", async () => {
  const { root, grid } = await setup(BOOK());
  const changes = [];
  grid.on("change", (event) => changes.push(event));
  expect(claimRegion(root, grid, "en-US")).toBe(false);
  expect(claimRegion(root, grid, "ja")).toBe(false);
  expect(claimRegion(root, grid, "de-CH")).toBe(true);
  expect(root.querySelector("script[sheet-settings]").textContent).toBe('{"locale":"de"}');
  expect(changes.map((event) => event.action)).toEqual([{ v: 1, t: "settings", set: { locale: "de" } }]);
  expect(claimRegion(root, grid, "fr-FR")).toBe(false);
  grid.apply(changes[0].inverse);
  expect(root.querySelector("script[sheet-settings]")).toBeNull();
});

test.each([
  ["a cell with content", BOOK({ cell: "<td>rent</td>" })],
  ["a formula cell", BOOK({ cell: '<td f="=1/0"></td>' })],
  ["a commit", BOOK({ record: '{"v":2,"doc":"d","gen":"1","commit":"c1"}' })],
  ["a region", BOOK({ settings: '<script type="application/json" sheet-settings="">{"locale":"en-GB"}</script>' })],
])("a file with %s keeps its region", async (what, body) => {
  const { root, grid } = await setup(body);
  expect(claimRegion(root, grid, "de")).toBe(false);
  expect(root.querySelector("script[sheet-settings]")?.textContent ?? null).toBe(what === "a region" ? '{"locale":"en-GB"}' : null);
});
