/**
 * @jest-environment node
 */
import { describe, expect, test } from "@jest/globals";
import { frozenCount, lineRules, paneRules, pinState } from "../../../src/sheet/panes.js";

const S = 'section[data-id="s1"]>table[grid]';
const table = (value) => ({ getAttribute: (name) => (name === "freeze-cols" ? value : null) });

describe("frozen panes: the generated rules", () => {
  // Guards: frozen rows stay under the letter strip. Fails if a head row sticks at top 0,
  // which hides it behind the strip, or if every head row gets the same top.
  test("each frozen row sticks below the rows before it", () => {
    const css = paneRules(S, { top: 24, left: 42, headHeights: [26, 30], colWidths: [], rows: true, cols: false });
    expect(css).toContain(`${S}>thead>tr>td{position:sticky;top:auto;z-index:3}`);
    expect(css).toContain(`${S}>thead>tr:nth-child(1)>td{top:24px}`);
    expect(css).toContain(`${S}>thead>tr:nth-child(2)>td{top:50px}`);
    expect(css.startsWith("@media screen{")).toBe(true);
  });

  // Guards: frozen columns stick at the sum of the widths before them. Fails if a hidden
  // frozen column (width 0) still adds width, which leaves a gap beside the next column.
  test("each frozen column sticks after the columns before it, a hidden one adding nothing", () => {
    const css = paneRules(S, { top: 24, left: 42, headHeights: [26], colWidths: [190, 0, 110], rows: true, cols: true });
    expect(css).toContain(`${S}>*>tr>td:nth-child(-n+3){position:sticky;z-index:2}`);
    expect(css).toContain(`${S}>*>tr>td:nth-child(1){left:42px}`);
    expect(css).toContain(`${S}>*>tr>td:nth-child(2){left:232px}`);
    expect(css).toContain(`${S}>*>tr>td:nth-child(3){left:232px}`);
    expect(css).toContain(`${S}>thead>tr>td:nth-child(-n+3){z-index:4}`);
  });

  // Guards: scrolled cells do not show through a frozen body cell, and a cell's own fill
  // still wins. Fails if the background rule has specificity, which would beat rule colors.
  test("frozen body cells are opaque through a rule with no specificity", () => {
    const css = paneRules(S, { headHeights: [], colWidths: [100], cols: true });
    expect(css).toContain(`:where(${S}>tbody>tr>td:nth-child(-n+1)){background-color:var(--surface,Canvas)}`);
  });

  // Guards: the phone rule. Fails if an unpinned axis keeps position: sticky from the
  // template's plain rule, or loses its freeze line.
  test("an unpinned axis is static and still shows the freeze line", () => {
    const css = paneRules(S, { top: 24, left: 42, headHeights: [26], colWidths: [190, 110], rows: false, cols: false });
    expect(css).toContain(`${S}>thead>tr>td{position:static;top:auto;z-index:3}`);
    expect(css).not.toContain("position:sticky");
    expect(css).not.toContain("left:");
    expect(css).toContain(`${S}>*>tr>td:nth-child(2){box-shadow:inset -2px 0 0 var(--line-3,GrayText)}`);
  });

  // Guards: the freeze line sits on the last frozen column that is shown. Fails if it is
  // drawn on a hidden column, where nobody sees it.
  test("the freeze line skips hidden columns at the end", () => {
    const css = paneRules(S, { headHeights: [], colWidths: [190, 0], cols: true });
    expect(css).toContain(`${S}>*>tr>td:nth-child(1){box-shadow`);
  });

  test("no frozen rows and no frozen columns write nothing", () => {
    expect(paneRules(S, {})).toBe("");
  });
});

describe("frozen panes: which axes are pinned", () => {
  // Guards: David's answer, frozen panes over half a small screen scroll normally there.
  test("an axis over half the scroll area is not pinned", () => {
    expect(pinState({ headHeights: [26], colWidths: [190, 110], viewHeight: 600, viewWidth: 375 })).toEqual({ rows: true, cols: false, height: 26, width: 300 });
    expect(pinState({ headHeights: [26, 26, 26, 26], colWidths: [100], viewHeight: 180, viewWidth: 900 })).toEqual({ rows: false, cols: true, height: 104, width: 100 });
  });
  test("exactly half still pins, and a scroll area with no size pins", () => {
    expect(pinState({ headHeights: [50], colWidths: [100], viewHeight: 100, viewWidth: 200 })).toMatchObject({ rows: true, cols: true });
    expect(pinState({ headHeights: [50], colWidths: [100] })).toMatchObject({ rows: true, cols: true });
  });
  test("nothing frozen pins nothing", () => {
    expect(pinState({ viewHeight: 600, viewWidth: 800 })).toMatchObject({ rows: false, cols: false });
  });
});

describe("frozen panes: the frozen column count", () => {
  test("reads freeze-cols and never passes the column count", () => {
    expect(frozenCount(table("2"), 8)).toBe(2);
    expect(frozenCount(table("9"), 4)).toBe(4);
    expect(frozenCount(table(null), 4)).toBe(0);
    expect(frozenCount(table("x"), 4)).toBe(0);
    expect(frozenCount(table("-1"), 4)).toBe(0);
  });
});

describe("grid lines for cells a row does not have", () => {
  // Guards: with separate borders a short row keeps its grid. Fails if the lists differ in
  // length, which makes the browser repeat the wrong size for the last layers.
  test("one 1 px layer per column edge and per row edge, in matching lists", () => {
    const css = lineRules(S, { colRights: [100, 250], rowBottoms: [27, 54, 80] });
    const count = (name) => css.split(`${name}:`)[1].split(";")[0].split(",").length;
    expect(css.split("linear-gradient(").length - 1).toBe(5);
    expect(count("background-position")).toBe(5);
    expect(count("background-size")).toBe(5);
    expect(css).toContain("background-position:99px 0,249px 0,0 26px,0 53px,0 79px");
    expect(css).toContain("background-size:1px 100%,1px 100%,100% 1px,100% 1px,100% 1px");
    expect(css).toContain("background-repeat:no-repeat");
  });
  test("an empty table writes nothing", () => {
    expect(lineRules(S, {})).toBe("");
  });
});
