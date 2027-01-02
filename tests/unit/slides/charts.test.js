/**
 * @jest-environment jsdom
 */
// Charts on a slide (src/slides/charts.js and chart-panel.js). A chart is saved as its numbers and as a drawing of
// them, so what can go wrong is that the two say different things: after an edit, after an undo, or after an
// assistant or a coworker changed the numbers in the file.
import { jest } from "@jest/globals";
import { chartFrom, createRedraw, drawingOf, editChart, isDrawn, modelOf, newChart } from "../../../src/slides/charts.js";
import { thingsOut } from "../../../src/slides/clipboard.js";
import { createDeck } from "../../../src/slides/deck.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { codec } from "../../../src/slides/deck-codec.js";
import { emptyTable, pastedTable, rowIds, colsOf } from "../../../src/slides/tables.js";
import { clipboard, fillBrowser, settle, slide, startEditor } from "../../helpers/slides-app.js";

const PLACE = { slide: "s1", obj: "c" };
const cells = (...rows) => pastedTable(rows.map((row) => row.map((text) => ({ text, marks: [], props: {} })))).value;
const SALES = cells(["Season", "2025", "2026"], ["Spring", "24", "31"], ["Summer", "38", "42"]);
// The HTML of a slide with this chart on it.
const withChart = (node) => {
  const doc = codec.read('<main class="deck">' + slide("s1", "a", "") + slide("s2", "b", "") + "</main>").doc;
  codec.apply(doc, { t: "add", ...PLACE, value: { ...node, props: { ...node.props, pos: "a" } } });
  return /<main[^>]*>([\s\S]*)<\/main>/.exec(codec.write(doc, null))[1];
};

beforeAll(fillBrowser);
let app = null;
let deck = null;
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = (slides = withChart(chartFrom(SALES))) => ({ app, deck } = startEditor(slides));
const chart = () => deck.view().slides.s1.objs.c;
const at = (r, c, node = chart()) => ({ row: rowIds(node.grid)[r], col: colsOf(node.grid)[c] });
const field = (r, c) => app.dock.root.querySelector('[data-chart-cell="' + r + "," + c + '"]');
const pageOf = (inner) => {
  const page = document.implementation.createHTMLDocument("");
  page.body.innerHTML = "<div deck>" + inner + "</div>";
  return page;
};
const number = (r, c, del, ins) => (edit) => edit.put({ t: "type", ...PLACE, ...at(r, c), at: 0, del, ins, pre: "", post: "" });
const write = (input, text) => {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

test("a table's first row names the series and its first column the groups, also when the names are years", () => {
  expect(modelOf(chartFrom(SALES))).toMatchObject({ type: "column", categories: ["Spring", "Summer"], series: [{ name: "2025", values: [24, 38] }, { name: "2026", values: [31, 42] }] });
  expect(modelOf(chartFrom(cells(["Rent", "$1,200"], ["Food", "61%"], ["Fun", "a lot"])))).toMatchObject({ categories: ["Food", "Fun"], series: [{ name: "$1,200", values: [61, null] }] });
});

// Bugs they catch: somebody empties the first number of a table with no names, and the line under it becomes the name of the
// column. A coworker in Berlin opens a chart from London, and each tab draws it again as it reads the numbers.
test("the first numbers of a table with no names stay numbers, and another language draws nothing again", () => {
  const { doc } = codec.read('<main class="deck"><section class="slide"><table class="obj"><tr><td>Spring</td><td>3.125</td></tr><tr><td>Summer</td><td>250</td></tr></table></section></main>');
  const [plain] = Object.values(Object.values(doc.slides)[0].objs);
  start(withChart(chartFrom(plain)));
  expect(modelOf(chart())).toMatchObject({ categories: ["Spring", "Summer"], series: [{ name: "", values: [3.125, 250] }] });
  const reads = jest.spyOn(navigator, "language", "get").mockReturnValue("de");
  expect([isDrawn(chart()), modelOf(chart()).series[0].values]).toEqual([true, [3125, 250]]);
  reads.mockRestore();
  editChart(deck, PLACE, number(1, 1, "3.125", ""));
  expect(modelOf(chart())).toMatchObject({ categories: ["Spring", "Summer"], series: [{ name: "", values: [null, 250] }] });
});

test("a new chart is drawn in the colors of the theme, and shows its words and no table", () => {
  const made = newChart("bar");
  expect(isDrawn(made)).toBe(true);
  expect(made.art).toContain('fill="var(--slide-accent)"');
  expect(made.grid.props["@hidden"]).toBe("");
  expect(modelOf(newChart("pie")).series).toHaveLength(1);
});

// Bug it catches: a new chart lies on the words "Add text", or it takes their place and keeps the drawing of another size.
test("a new chart and a new table take the place of an empty box, in one step to undo", async () => {
  const words = '<div class="obj" data-id="empty" data-pos="m" data-kind="box" data-role="body" style="left:10%;top:20%;width:80%;min-height:60%"><p data-id="emptyp" data-pos="a"></p></div>';
  start(slide("s1", "a", words + '<div class="obj" data-id="sum" data-pos="n" data-kind="box" data-role="caption" style="left:10%;top:85%;width:80%;min-height:30%"></div>'));
  const now = () => inOrder(deck.view().slides.s1.objs);
  app.commands.run("chart");
  await settle(5);
  app.frame.topRoot.querySelector('[data-menu-item="chart-bar"]').click();
  const [[, made], ...others] = now();
  expect(made.props).toMatchObject({ "@data-chart": "bar", x: 10, y: 20, w: 80, h: 60 });
  expect([isDrawn(made), others.map(([id]) => id)]).toEqual([true, ["sum"]]);
  app.commands.run("undo");
  expect(now().map(([id]) => id)).toEqual(["empty", "sum"]);
  app.commands.run("table");
  await settle(5);
  app.frame.topRoot.querySelector('[data-size="3x2"]').click();
  expect(now()[0][1].props).toMatchObject({ "@data-kind": "table", x: 10, y: 20, w: 80, "css:min-height": "16%" });
  expect(now()).toHaveLength(2);
  app.commands.run("undo");
  app.stage.focus();
  clipboard("paste", { "text/plain": Array.from({ length: 14 }, (_, at) => "Row " + at + "\t" + at).join("\n") });
  const { props } = now()[0][1];
  expect([props.y, parseFloat(props["css:min-height"]) <= 60, parseFloat(props["css:font-size"]) < 1.8]).toEqual([20, true, true]);
});

test("a number changes the drawing in the same step, and undo takes both back", () => {
  start();
  const before = chart();
  editChart(deck, PLACE, (edit) => edit.put({ t: "type", ...PLACE, ...at(1, 1), at: 0, del: "24", ins: "99", pre: "", post: "" }));
  expect(isDrawn(chart())).toBe(true);
  expect(chart().art).toContain("99");
  deck.undo();
  expect(chart().art).toBe(before.art);
  expect(modelOf(chart())).toEqual(modelOf(before));
});

test("numbers that somebody changed in the file are drawn again when the editor opens it, and no undo takes that back", async () => {
  start(withChart(chartFrom(SALES)).replace(">24<", ">240<"));
  expect(isDrawn(chart())).toBe(false);
  await settle();
  expect(isDrawn(chart())).toBe(true);
  expect(chart().art).toContain("240");
  expect(deck.canUndo()).toBe(false);
});

test("a chart that an assistant wrote with no drawing gets one", async () => {
  const bare = withChart(chartFrom(SALES)).replace(/<svg[\s\S]*<\/svg>/, "").replace(/ data-for="[^"]*"/, "");
  start(bare);
  await settle();
  expect(chart().art).toMatch(/^<svg/);
});

// Bug it catches: every file that is only opened counts as changed, and is saved again.
test("a chart that shows its numbers is left alone", async () => {
  start();
  await settle();
  expect(deck.revision).toBe(0);
});

test("two versions of the editor that draw in another way do not take turns for ever", () => {
  document.body.innerHTML = "<div deck><main class='deck'>" + withChart(chartFrom(SALES)) + "</main></div>";
  deck = createDeck(document.querySelector("[deck]"));
  const redraw = createRedraw(deck);
  let turns = 0;
  for (let round = 0; round < 20; round++) {
    deck.edit({ t: "set", ...PLACE, props: { "@data-for": "another version" } });
    redraw();
    if (isDrawn(chart())) turns += 1;
  }
  expect(turns).toBeGreaterThan(0);
  expect(turns).toBeLessThan(5);
});

test("a chart that is made larger is drawn for its new size", () => {
  start();
  const before = chart().art;
  app.stage.selection.set(["c"]);
  app.stage.commit([{ id: "c", box: { w: 1100 } }], "resize");
  expect(isDrawn(chart())).toBe(true);
  expect(chart().art).not.toBe(before);
  app.commands.run("undo");
  expect(chart().art).toBe(before);
});

test("in the panel, each digit is in the chart at once, and all of them are one step to undo", async () => {
  start();
  app.stage.selection.set(["c"]);
  app.commands.run("open-thing");
  expect(app.commands.isChecked("chart-options")).toBe(true);
  const input = field(1, 1);
  input.focus();
  for (const text of ["2", "25", "250"]) {
    write(input, text);
    expect(modelOf(chart()).series[0].values[0]).toBe(Number(text));
  }
  expect(field(1, 1)).toBe(input);
  app.commands.run("undo");
  expect(modelOf(chart()).series[0].values[0]).toBe(24);
  await settle();
  expect(input.value).toBe("24");
});

// Bug it catches: in Safari the first digit goes before the old number, so 24 becomes 4724.
test("a press in a number chooses all of it, also where the press ends with a caret", () => {
  start();
  app.stage.selection.set(["c"]);
  app.commands.run("open-thing");
  const input = field(1, 1);
  const press = (caret) => {
    input.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    input.focus();
    input.setSelectionRange(...caret);
    // What the browser does at the end of a press, unless it is told not to.
    if (input.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true })) && caret[0] === caret[1]) input.setSelectionRange(...caret);
    return [input.selectionStart, input.selectionEnd];
  };
  expect(press([1, 1])).toEqual([0, 2]);
  expect(press([1, 1])).toEqual([1, 1]);
  input.blur();
  expect(press([0, 1])).toEqual([0, 1]);
});

test("cells pasted into the panel fill the numbers from there on", () => {
  start();
  app.stage.selection.set(["c"]);
  app.commands.run("chart-options");
  const input = field(1, 1);
  input.focus();
  const event = new Event("paste", { bubbles: true, cancelable: true, composed: true });
  event.clipboardData = { files: [], getData: (type) => (type === "text/plain" ? "1\t2\n3\t4\n5\t6" : "") };
  input.dispatchEvent(event);
  expect(modelOf(chart()).series.map(({ values }) => values)).toEqual([[1, 3, 5], [2, 4, 6]]);
  expect(isDrawn(chart())).toBe(true);
});

test("lines pasted into the panel go down the column, one number in each cell", () => {
  start();
  app.stage.selection.set(["c"]);
  app.commands.run("chart-options");
  const input = field(1, 2);
  input.focus();
  const event = new Event("paste", { bubbles: true, cancelable: true, composed: true });
  event.clipboardData = { files: [], getData: (type) => (type === "text/plain" ? "5\n6" : "") };
  input.dispatchEvent(event);
  expect(modelOf(chart()).series.map(({ values }) => values)).toEqual([[24, 38], [5, 6]]);
});

// Safari tells of the Enter that ends a word in Japanese as an Enter of its own.
test("Enter goes to the next number, and not when it ends a word of an input method", () => {
  start();
  app.stage.selection.set(["c"]);
  app.commands.run("chart-options");
  const focused = () => app.dock.root.activeElement?.getAttribute("data-chart-cell") ?? document.activeElement.shadowRoot?.activeElement?.getAttribute("data-chart-cell");
  const input = field(1, 1);
  input.focus();
  const enter = (keyCode) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode, bubbles: true, cancelable: true, composed: true }));
  enter(229);
  expect(focused()).toBe("1,1");
  enter(13);
  expect(focused()).toBe("2,1");
});

// Bug it catches: a second tab or an assistant changed another number, and the page says it can't put both together.
test("numbers of one chart that two tabs changed are both kept, and the drawing shows both", async () => {
  start();
  const base = deck.serialize({ purpose: "save" });
  const other = createDeck(pageOf(base).querySelector("[deck]"));
  editChart(other, PLACE, number(2, 2, "42", "77"));
  editChart(deck, PLACE, number(1, 1, "24", "99"));
  deck.merge({ document: pageOf(other.serialize({ purpose: "save" })), base: pageOf(base) })();
  await settle();
  expect(modelOf(chart()).series.map(({ values }) => values)).toEqual([[99, 38], [31, 77]]);
  expect(isDrawn(chart())).toBe(true);
});

test("a caption somebody wrote under the drawing stays when the chart is drawn again", () => {
  start(withChart(chartFrom(SALES)).replace("</svg>", "</svg><figcaption>Source: Acme</figcaption>"));
  editChart(deck, PLACE, number(1, 1, "24", "99"));
  expect(chart().art).toMatch(/^<svg[^]*99[^]*<\/svg><figcaption>Source: Acme<\/figcaption>$/);
  expect(chart().art.match(/<svg/g)).toHaveLength(1);
  expect(isDrawn(chart())).toBe(true);
});

test("the panel never takes the names or the last numbers away", () => {
  start(withChart(chartFrom(cells(["", "Sales"], ["Spring", "24"], ["Summer", "38"]))));
  app.stage.selection.set(["c"]);
  app.commands.run("chart-options");
  const button = (name) => app.dock.root.querySelector('[data-chart-set="' + name + '"]');
  field(0, 1).focus();
  expect([button("delete-row").isDisabled(), button("delete-column").isDisabled()]).toEqual([true, true]);
  field(1, 1).focus();
  button("delete-row").click();
  expect(modelOf(chart()).categories).toEqual(["Summer"]);
  field(1, 1).focus();
  expect(button("delete-row").isDisabled()).toBe(true);
});

// The drawing is markup, and any page can put markup in a clipboard. A chart that is drawn after it was added is no
// longer what was added, so Undo says that somebody changed it and leaves it there.
test("a chart from another page brings its numbers, and its drawing is made here, in one step to undo", async () => {
  const clip = thingsOut([["c", { ...chartFrom(SALES), art: '<svg onload="steal()"></svg>' }]]);
  ({ app, deck } = startEditor(slide("s1", "a", ""), "", { ready: { charts: null } }));
  app.stage.focus();
  clipboard("paste", { "text/plain": clip.text, "text/html": clip.html });
  await settle(2);
  const [[, node]] = inOrder(deck.view().slides.s1.objs);
  expect(node.art).not.toContain("steal");
  expect(node.art).toBe(drawingOf(node).art);
  expect(modelOf(node).series[1].values).toEqual([31, 42]);
  app.commands.run("undo");
  expect(inOrder(deck.view().slides.s1.objs)).toEqual([]);
});

test("a table with no number in it makes a chart that says so", () => {
  expect(chartFrom(emptyTable(3, 3)).art).toContain("No numbers");
});
