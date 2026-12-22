import { describe, expect, test } from "@jest/globals";
import { alignRules, isLinkFormula, linkOf, linkRules, readRow, rotatedRules, rowLook, spillPlan, spillRules } from "../../../src/sheet/text-spill.js";

const S = 'section[data-id="s1"]>table[grid]';
const cell = (over = {}) => ({ filled: false, covered: false, merged: false, width: 100, spills: false, link: false, over: 0, align: "", ...over });
const text = (over, extra = {}) => cell({ filled: true, spills: true, over, ...extra });

describe("text spill: which cells and how far", () => {
  // Guards: long text shows over the empty cells beside it. Fails if a filled neighbor is
  // run over, which would hide that neighbor's value.
  test("text runs right over empty cells and stops at the first filled one", () => {
    expect(spillPlan([text(250), cell(), cell(), text(0), cell()])).toEqual([{ c: 0, left: 0, right: 200 }]);
  });
  // Fails if the run takes more cells than the text needs, which would hide lines for nothing.
  test("the run stops once the text fits", () => {
    expect(spillPlan([text(60), cell(), cell(), cell()])).toEqual([{ c: 0, left: 0, right: 100 }]);
  });
  // Fails if alignment is ignored: right aligned text would be cut at its start.
  test("right aligned text runs left, centered text both ways", () => {
    expect(spillPlan([cell(), cell(), text(150, { align: "right" })])).toEqual([{ c: 2, left: 200, right: 0 }]);
    expect(spillPlan([cell(), text(300, { align: "center" }), cell()])).toEqual([{ c: 1, left: 100, right: 100 }]);
  });
  // Fails if numbers, merged cells, covered cells or hidden columns take part.
  test("numbers never spill, and a merge, a covered cell or a hidden column ends the run", () => {
    expect(spillPlan([cell({ filled: true, over: 80 }), cell()])).toEqual([]);
    expect(spillPlan([text(250), cell({ merged: true }), cell()])).toEqual([]);
    expect(spillPlan([text(250), cell({ covered: true }), cell()])).toEqual([]);
    expect(spillPlan([text(250), cell({ width: 0 }), cell()])).toEqual([]);
  });
  // Fails if text crosses the freeze line: an opaque frozen cell would cut it in the middle.
  test("nothing spills inside, into or out of the frozen columns", () => {
    expect(spillPlan([text(250), cell(), cell()], 2)).toEqual([]);
    expect(spillPlan([cell(), cell(), text(250, { align: "right" })], 2)).toEqual([]);
    expect(spillPlan([cell(), cell(), text(250), cell()], 2)).toEqual([{ c: 2, left: 0, right: 100 }]);
  });
  test("text with no room beside it writes nothing", () => {
    expect(spillPlan([text(250), text(0)])).toEqual([]);
    expect(spillPlan([text(250)])).toEqual([]);
  });
});

describe("text spill: the rules", () => {
  // Guards: the text is cut exactly where the empty run ends and its backdrop leaves the
  // run's last line. Fails if the cell's size changes (no width or height may appear).
  test("one cell rule and one backdrop rule, sized by the run", () => {
    const css = spillRules(S, "r7", [{ c: 1, left: 0, right: 200 }]);
    expect(css).toBe(
      `${S}>tbody>tr[data-id="r7"]>td:nth-child(2){overflow:visible;text-overflow:clip;position:relative;z-index:1;clip-path:inset(0 -200px 0 0px)}` +
      `${S}>tbody>tr[data-id="r7"]>td:nth-child(2)::before{content:"";position:absolute;z-index:-1;top:0;bottom:0;left:0px;right:-200px;background:linear-gradient(var(--surface,Canvas),var(--surface,Canvas)) left/0px 100% no-repeat,linear-gradient(var(--surface,Canvas),var(--surface,Canvas)) right/200px 100% no-repeat}`,
    );
    expect(css).not.toMatch(/[{;](width|height):/);
  });
  test("a row id with a quote is escaped", () => {
    expect(spillRules(S, 'a"b', [{ c: 0, left: 0, right: 10 }])).toContain('tr[data-id="a\\"b"]');
  });
});

describe("the link look", () => {
  // Guards: www. addresses are links too. Fails if only http and https are taken.
  test("http, https, mailto and www. addresses are links; the rest is not", () => {
    expect(linkOf("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(linkOf(" www.example.com ")).toBe("https://www.example.com");
    expect(linkOf("mailto:ana@example.com")).toBe("mailto:ana@example.com");
    expect(linkOf("http://localhost:3000")).toBe("http://localhost:3000");
    for (const no of ["example.com", "www.", "www.example", "see www.example.com", "javascript:alert(1)", "http://", "", null, 5]) expect(linkOf(no)).toBe(null);
  });
  test("a HYPERLINK formula is a link whatever its text", () => {
    expect(isLinkFormula('=HYPERLINK("https://example.com","Docs")')).toBe(true);
    expect(isLinkFormula("= hyperlink (A1)")).toBe(true);
    expect(isLinkFormula("=SUM(A1:A2)")).toBe(false);
    expect(isLinkFormula(null)).toBe(false);
  });
  test("one rule colors every link cell of a row", () => {
    expect(linkRules(S, "r2", [0, 3])).toBe(`${S}>tbody>tr[data-id="r2"]>td:nth-child(1),${S}>tbody>tr[data-id="r2"]>td:nth-child(4){color:LinkText;text-decoration:underline}`);
    expect(linkRules(S, "r2", [])).toBe("");
  });
});

describe("reading a row from the DOM", () => {
  function row(html, overflow = {}) {
    document.body.innerHTML = `<table><tbody><tr data-id="r1">${html}</tr></tbody></table>`;
    const tr = document.querySelector("tr");
    return [tr, (td) => overflow[td.cellIndex] ?? 0];
  }
  const read = ([tr, measure], widths) => readRow(tr, widths, measure);
  // Bug: "nowrap", which Google writes on every cell it copies, was read as wrapped text, so a pasted
  // long label was cut at its cell's edge.
  test("text told not to wrap spills, and wrapped text does not", () => {
    const [plain, wrapped] = read(row('<td style="white-space:nowrap">a long label</td><td style="white-space:pre-wrap">a long label</td>', { 0: 90, 1: 90 }), [100, 100]);
    expect([plain.spills, wrapped.spills]).toEqual([true, false]);
  });
  // Guards: the writer drops trailing empty cells, so the cells a row lacks count as empty.
  // Fails if a short row gives its last text cell no room to spill.
  test("a row shorter than the table has empty cells to its end", () => {
    const cells = read(row("<td>a long piece of text</td>", { 0: 250 }), [100, 100, 100]);
    expect(cells).toHaveLength(3);
    expect(cells[0]).toMatchObject({ filled: true, spills: true, over: 250 });
    expect(cells[2]).toMatchObject({ filled: false, width: 100 });
    expect(spillPlan(cells)).toEqual([{ c: 0, left: 0, right: 200 }]);
  });
  // Fails if a number, a typed date or a wrapped cell may spill, or if a formula cell reads as empty.
  test("numbers, typed values, wrapped text and formulas are read as such", () => {
    const cells = read(row('<td n>12</td><td t="d">3/4/2026</td><td style="white-space:pre-wrap">wrapped text</td><td f="=A1"></td><td style="text-align:right">right</td>', { 0: 50, 2: 50, 4: 50 }), [100, 100, 100, 100, 100]);
    expect(cells.map((c) => c.spills)).toEqual([false, false, false, true, true]);
    expect(cells[3].filled).toBe(true);
    expect(cells[4]).toMatchObject({ align: "right", over: 50 });
  });
  // Fails if a rotated cell may spill: its text runs down the cell, and a spill would draw it sideways over its neighbors.
  test("a rotated text cell never spills, whichever of the three presets it has", () => {
    const cells = read(row('<td style="writing-mode:sideways-lr">up and away</td><td style="writing-mode:vertical-rl">down</td><td style="writing-mode:vertical-rl;text-orientation:upright">stacked</td><td style="font-size:14pt">plain</td>', { 0: 50, 1: 50, 2: 50, 3: 50 }), [100, 100, 100, 100, 100]);
    expect(cells.map((c) => c.spills)).toEqual([false, false, false, true, false]);
  });
  test("a web address and a HYPERLINK formula are links, and rowLook writes their rule", () => {
    const tr = row('<td>www.example.com</td><td f="=HYPERLINK(&quot;https://example.com&quot;,&quot;Docs&quot;)">Docs</td><td n>5</td>');
    const cells = readRow(tr[0], [100, 100, 100]);
    expect(cells.map((c) => c.link)).toEqual([true, true, false]);
    expect(rowLook(S, "r1", cells)).toContain("td:nth-child(2){color:LinkText;text-decoration:underline}");
  });
});

describe("a spilling cell that is not left aligned", () => {
  const scope = 'section[data-id="s1"]>table[grid]';
  const cell = (over, align) => ({ filled: true, covered: false, merged: false, width: 100, spills: true, link: false, over, align });
  // Guards: right aligned text runs to the left. Fails without the rule: text that does not
  // fit always starts at the cell's left edge, so it runs right, under the next value (seen
  // in Chrome on a static page before the rule existed).
  test("right aligned text is moved back by all the pixels that do not fit, centered text by half", () => {
    expect(alignRules(scope, "r1", [cell(0, ""), cell(80, "right")], [{ c: 1, left: 100, right: 0 }])).toBe(`${scope}>tbody>tr[data-id="r1"]>td:nth-child(2){text-indent:-80px}`);
    expect(alignRules(scope, "r1", [cell(60, "center")], [{ c: 0, left: 0, right: 100 }])).toBe(`${scope}>tbody>tr[data-id="r1"]>td:nth-child(1){text-indent:-30px}`);
  });
  test("left aligned text needs no rule", () => {
    expect(alignRules(scope, "r1", [cell(80, "")], [{ c: 0, left: 0, right: 100 }])).toBe("");
  });
});

// Bug: a rotated cell kept the template's 26px height, which in its turned writing mode is the
// length its text may run, so Chromium cut the word to "H…" and Safari drew it over the rows
// around it. Only a browser shows the row growing; this checks the rules the row window writes.
describe("rotated text", () => {
  test("a rotated cell grows its row unless the row has its own height, and never draws outside its box", () => {
    document.body.innerHTML = `<section data-id="s1"><table grid><tbody>
      <tr data-id="r1"><td style="writing-mode:sideways-lr">Housing</td><td>Plain</td></tr>
      <tr data-id="r2" style="height:80px"><td style="writing-mode:vertical-rl;text-orientation:upright">Food</td><td>Plain</td></tr>
    </tbody></table></section>`;
    const rules = [...rotatedRules(S).matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({ cells: [...document.querySelectorAll(selector)].map((td) => td.textContent), body }));
    expect(rules).toEqual([
      { cells: ["Housing", "Food"], body: "height:auto;padding-top:4px;padding-bottom:4px;text-overflow:clip;clip-path:inset(0)" },
      { cells: ["Food"], body: "height:inherit;padding-top:0;padding-bottom:0" },
    ]);
    document.body.innerHTML = "";
  });
});

describe("text spill and the frozen columns", () => {
  const cell = (over, align = "") => ({ filled: over > 0, covered: false, merged: false, width: 100, spills: over > 0, link: false, over, align });
  // Guards: a frozen cell never spills. Fails if it does: the frozen cell stays pinned, so
  // its spilled text would stay painted over the cells that scroll past it.
  test("a frozen cell does not spill", () => {
    expect(spillPlan([cell(80), cell(0), cell(0)], 1)).toEqual([]);
    expect(spillPlan([cell(80), cell(0), cell(0)], 0)).toEqual([{ c: 0, left: 0, right: 100 }]);
  });
  // Fails if a right aligned cell runs left into a frozen column: the frozen cell is
  // opaque and would cut the text in the middle.
  test("a cell beside the frozen columns does not spill into them", () => {
    expect(spillPlan([cell(0), cell(80, "right"), cell(0)], 1)).toEqual([]);
    expect(spillPlan([cell(0), cell(80), cell(0)], 1)).toEqual([{ c: 1, left: 0, right: 100 }]);
  });
});
