/**
 * @jest-environment jsdom
 */
// Tables on a slide (src/slides/tables.js, and what view.js, text.js and stage.js do with their cells). What a
// person can lose here: words that go to another cell than the caret is in, a table that comes apart when a row
// is added, and the numbers of a spreadsheet that arrive as one line.
import { jest } from "@jest/globals";
import { inOrder, rowsOf } from "../../../src/slides/deck-doc.js";
import { codec } from "../../../src/slides/deck-codec.js";
import { FITS, MOST, cellOf, colsOf, numberIn, numbersIn, pastedTable, rowIds } from "../../../src/slides/tables.js";
import { clipboard, fillBrowser, press, settle, slide, startEditor, type } from "../../helpers/slides-app.js";

const cell = (words, tag = "td") => "<" + tag + ">" + words + "</" + tag + ">";
const TABLE = '<table class="obj" data-id="t" data-pos="a" data-kind="table" style="left:10%;top:10%;width:60%;min-height:30%"><colgroup><col data-id="c1" data-pos="a" style="width:25%"><col data-id="c2" data-pos="b" style="width:75%"></colgroup><tbody><tr data-id="r1" data-pos="a">' + cell("Season", "th") + cell("Sales", "th") + '</tr><tr data-id="r2" data-pos="b">' + cell("Spring") + cell("24") + '</tr><tr data-id="r3" data-pos="c">' + cell("Summer") + cell("38") + "</tr></tbody></table>";

beforeAll(fillBrowser);
let app = null;
let deck = null;
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = (things = TABLE) => ({ app, deck } = startEditor(slide("s1", "a", things) + slide("s2", "b", "")));
const table = (id = "t") => deck.view().slides.s1.objs[id];
const words = (node = table()) => rowIds(node.grid).map((row) => colsOf(node.grid).map((col) => cellOf(node, { row, col }).text));
const tags = (node = table()) => rowsOf(node.grid).map(([, row]) => [...new Set(Object.values(row.cells).map(({ props }) => props.tag))].join());
const open = (row, col, to = "all") => {
  app.stage.selection.set(["t"]);
  app.stage.openCell({ obj: "t", row, col }, to);
};
const two = (from, to) => app.typing.setCells({ from: { row: from[0], col: from[1] }, to: { row: to[0], col: to[1] } });
const inUse = () => [app.typing.place?.row, app.typing.place?.col];
const el = (row, col) => app.view.elementOf({ slide: "s1", obj: "t", row, col });
// A place in the table, for what asks where a press is.
const point = (type, target, more = {}) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: 300 * app.stage.scale, clientY: 150 * app.stage.scale, ...more });
  target.dispatchEvent(event);
  return event;
};
const pressIn = (target, more = {}) => {
  const down = point("pointerdown", target, { buttons: 1, ...more });
  point("mousedown", target, { buttons: 1, ...more });
  return down;
};
const backspace = () => document.activeElement.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
// What a coworker did meanwhile, as it arrives.
function coworker(...actions) {
  const pageOf = (inner) => {
    const page = document.implementation.createHTMLDocument("");
    page.body.innerHTML = "<div deck>" + inner + "</div>";
    return page;
  };
  const now = deck.serialize({ purpose: "save" });
  const { doc } = codec.read(now);
  for (const action of actions) codec.apply(doc, action);
  deck.merge({ document: pageOf(codec.write(doc, null)), base: pageOf(now) })();
}
const ROW = (row) => ({ slide: "s1", obj: "t", row });

test("a size from the Table menu makes a table with the caret in its first cell", async () => {
  start("");
  app.commands.run("table");
  await settle(20);
  app.frame.topRoot.querySelector('[data-size="3x2"]').click();
  type("Name");
  const [[id, node]] = inOrder(deck.view().slides.s1.objs);
  expect(words(node)).toEqual([["Name", "", ""], ["", "", ""]]);
  expect(tags(node)).toEqual(["th", "td"]);
  expect(app.stage.selection.ids()).toEqual([id]);
  expect(app.stage.elementOf(id).rows[1].cells[0].innerHTML).toBe("<br>");
  expect(deck.serialize({ purpose: "save" })).not.toContain("<br>");
});

test("Tab goes from cell to cell and makes a row after the last one, and Shift Tab goes back", () => {
  start();
  open("r3", "c1");
  press("Tab");
  expect(inUse()).toEqual(["r3", "c2"]);
  press("Tab");
  type("Autumn");
  expect(words()).toEqual([["Season", "Sales"], ["Spring", "24"], ["Summer", "38"], ["Autumn", ""]]);
  press("Tab", { shiftKey: true });
  expect(inUse()).toEqual(["r3", "c2"]);
});

// Bug it catches: a coworker's letter in one cell draws the whole table again, and the caret in another is gone.
test("another person's edit in the same table leaves the cell somebody types in as it is", () => {
  start();
  open("r2", "c1", "end");
  const el = document.activeElement;
  type("!");
  deck.edit({ t: "set", slide: "s1", obj: "t", row: "r3", col: "c2", props: { "css:background": "#ff0000" } });
  deck.edit({ t: "add", slide: "s1", obj: "t", row: "r9", value: { props: { pos: "d" }, cells: { c1: { props: { tag: "td" }, text: "Winter", marks: [] }, c2: { props: { tag: "td" }, text: "", marks: [] } } } });
  expect(document.activeElement).toBe(el);
  expect(el.isConnected).toBe(true);
  type("?");
  expect(words().map(([name]) => name)).toEqual(["Season", "Spring!?", "Summer", "Winter"]);
});

test("rows and columns come in beside the cell in use, and look like what is there", () => {
  start();
  open("r1", "c1");
  app.commands.run("row-below");
  expect(tags()).toEqual(["th", "td", "td", "td"]);
  app.commands.run("column-right");
  expect(words()[0]).toEqual(["Season", "", "Sales"]);
  const shares = inOrder(table().grid.cols).map(([, col]) => parseFloat(col.props["css:width"]));
  expect(shares.reduce((a, b) => a + b)).toBeCloseTo(100, 1);
  expect(shares[2] / shares[0]).toBeCloseTo(3, 1);
  expect(Math.min(...shares)).toBeGreaterThan(10);
  app.commands.run("delete-column");
  expect(words()[0]).toEqual(["", "Sales"]);
});

test("a table without its last row is gone, and undo brings it back with its words", () => {
  start();
  open("r1", "c1");
  two(["r1", "c1"], ["r3", "c1"]);
  app.commands.run("delete-row");
  expect(table()).toBeUndefined();
  expect(app.typing.place).toBeNull();
  app.commands.run("undo");
  expect(words()[2]).toEqual(["Summer", "38"]);
});

test("with several cells chosen, Bold, a fill, Delete and Copy are for those", () => {
  start();
  open("r2", "c1");
  two(["r2", "c1"], ["r3", "c2"]);
  app.commands.run("bold");
  app.look.setFill("#D9A445");
  const cells = Object.values(table().grid.rows).flatMap((row) => Object.values(row.cells));
  expect(cells.map(({ marks }) => marks[0]?.[1].b)).toEqual([undefined, undefined, "", "", "", ""]);
  expect(cells.map(({ props }) => props["css:background"])).toEqual([undefined, undefined, "#D9A445", "#D9A445", "#D9A445", "#D9A445"]);
  expect(clipboard("copy").data["text/plain"]).toBe("Spring\t24\nSummer\t38");
  document.activeElement.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
  expect(words()).toEqual([["Season", "Sales"], ["", ""], ["", ""]]);
  app.commands.run("undo");
  expect(words()[1]).toEqual(["Spring", "24"]);
});

test("with the whole table chosen, a text color is for every word, also one that had its own", () => {
  start();
  deck.edit({ t: "set", slide: "s1", obj: "t", row: "r2", col: "c1", props: { "css:color": "#A83A2C" } });
  app.stage.selection.set(["t"]);
  app.look.setWords("color", "#1D5B79");
  expect(table().props["css:color"]).toBe("#1D5B79");
  expect(cellOf(table(), { row: "r2", col: "c1" }).props["css:color"]).toBeUndefined();
  expect(app.look.read().color).toBe("#1D5B79");
});

// Bug it catches: a long table takes the place of the empty box under the title, is too long for it with the smallest
// letters too, and its last rows are below the slide.
test("a pasted table takes the place of an empty box only when it fits in there", () => {
  for (const [rows, fits] of [[8, true], [FITS, false]]) {
    start("");
    app.commands.run("new-slide");
    app.stage.focus();
    clipboard("paste", { "text/plain": Array.from({ length: rows }, (_, at) => "Row " + at + "\t" + at).join("\n") });
    const things = Object.values(deck.view().slides[app.stage.now].objs);
    const { y, "css:min-height": high } = things.find(({ grid }) => grid).props;
    expect([y + parseFloat(high) <= 95, things.some(({ props }) => props["@data-role"] === "body")]).toEqual([true, !fits]);
    app.dispose();
    app = null;
  }
});

test("cells from a spreadsheet become a table, with its numbers at the right", () => {
  start("");
  app.stage.focus();
  const { event } = clipboard("paste", { "text/plain": "Season\tSales\nSpring\t1,250\nSummer\t$980\n" });
  expect(event.defaultPrevented).toBe(true);
  const [[, node]] = inOrder(deck.view().slides.s1.objs);
  expect(words(node)).toEqual([["Season", "Sales"], ["Spring", "1,250"], ["Summer", "$980"]]);
  expect(Object.values(node.grid.rows).map((row) => Object.values(row.cells).map(({ props }) => props["@data-align"]))).toEqual([[undefined, "end"], [undefined, "end"], [undefined, "end"]]);
});

// Bug it catches: the costs in the columns that a page hides are on the slide of somebody who copied its prices.
test("cells that a page hides do not come along", () => {
  start("");
  app.stage.focus();
  const line = (name, cost, price) => "<tr><td>" + name + '</td><td hidden>' + cost + '</td><td style="display:none">' + cost + "</td><td>" + price + "</td></tr>";
  clipboard("paste", { "text/html": "<table>" + line("Rye", "2", "9") + "<tr hidden><td>Old</td></tr>" + line("Oat", "3", "8") + "</table>" });
  const [[, node]] = inOrder(deck.view().slides.s1.objs);
  expect(words(node)).toEqual([["Rye", "9"], ["Oat", "8"]]);
});

test("cells pasted into a cell fill the table from there on, and it grows", () => {
  start();
  open("r3", "c2");
  clipboard("paste", { "text/plain": "1\t2\n3\t4" });
  expect(words()).toEqual([["Season", "Sales", ""], ["Spring", "24", ""], ["Summer", "1", "2"], ["", "3", "4"]]);
  app.commands.run("undo");
  expect(words()).toEqual([["Season", "Sales"], ["Spring", "24"], ["Summer", "38"]]);
});

test("a whole sheet is cut to what a slide can show, and the person knows", () => {
  const rows = Array.from({ length: FITS + 9 }, () => Array(MOST.cols + 1).fill("7"));
  const { value, cut } = pastedTable(rows.map((row) => row.map((text) => ({ text, marks: [], props: {} }))));
  expect([rowIds(value.grid).length, colsOf(value.grid).length, cut]).toEqual([FITS, MOST.cols, true]);
  // All of it is on the slide.
  expect(value.props.y + parseFloat(value.props["css:min-height"])).toBeLessThanOrEqual(100);
  expect(FITS * 2.05 * parseFloat(value.props["css:font-size"]) * (16 / 9)).toBeLessThanOrEqual(parseFloat(value.props["css:min-height"]) + 0.1);
  start("");
  app.stage.focus();
  clipboard("paste", { "text/plain": rows.map((row) => row.join("\t")).join("\n") });
  expect(app.frame.notice.el.hidden).toBe(false);
});

test("a table goes out as cells and comes back as the same table", () => {
  start();
  app.stage.selection.set(["t"]);
  app.stage.focus();
  const { data } = clipboard("copy");
  expect(data["text/plain"]).toBe("Season\tSales\nSpring\t24\nSummer\t38");
  app.stage.show("s2");
  app.stage.focus();
  clipboard("paste", data);
  const [[, node]] = inOrder(deck.view().slides.s2.objs);
  expect(words(node)).toEqual(words());
  expect(node.props.w).toBe(60);
});

test.each([
  ["1,250", 1250], ["1,250,000.5", 1250000.5], ["12,5", 12.5], ["1.250,75", 1250.75], ["61%", 61], ["$40", 40], ["€ 3.50", 3.5], ["(3)", -3], ["−7", -7], ["0", 0],
  ["", null], ["Spring", null], ["2026-01-05", null], ["3 apples", null], ["-", null],
  ["0,125", 0.125], ["1.250.000", 1250000], ["12,50,000", 1250000], ["(5%)", -5], ["1,250.000,5", null], ["12.5.2026", null], ["1,2,3", null],
])("%j in a cell is the number %p", (text, number) => expect(numberIn(text)).toBe(number));

// Bugs they catch: a German's 1.250 is charted as one and a quarter. Somebody in London has 250 and 3.125 kilos, and the
// chart says 3,125.
test.each([
  ["en-GB", ["3.125", "250"], [3.125, 250]], ["en-GB", ["1,250", "980"], [1250, 980]], ["en-GB", ["1.250", "12,5"], [1250, 12.5]], ["en-GB", ["1,250", "0,5"], [1.25, 0.5]],
  ["de-DE", ["1.250", "980"], [1250, 980]], ["de-DE", ["1.250"], [1250]], ["de-DE", ["1.250", "3.5"], [1.25, 3.5]],
])("for a person who reads %s, %j in one column are %j", (language, texts, numbers) => {
  const reads = jest.spyOn(navigator, "language", "get").mockReturnValue(language);
  expect(numbersIn(texts)).toEqual(numbers);
  reads.mockRestore();
});

// ---- with the mouse ----

// Bug it catches: every press in an open table throws, and the caret stays where it was.
test("a press in another cell goes there, one with Shift chooses up to it, and one in the cell in use selects words", () => {
  start();
  open("r2", "c1");
  pressIn(el("r3", "c2"));
  expect(inUse()).toEqual(["r3", "c2"]);
  const shifted = pressIn(el("r2", "c1"), { shiftKey: true });
  expect([shifted.defaultPrevented, app.typing.ranges().length]).toEqual([true, 4]);
  pressIn(el("r3", "c2"));
  expect(app.typing.cells).toBeNull();
  expect(pressIn(el("r3", "c2"), { shiftKey: true }).defaultPrevented).toBe(false);
  expect(app.typing.cells).toBeNull();
  pressIn(app.stage.root.querySelector("section"), { clientX: 1200 * app.stage.scale, clientY: 700 * app.stage.scale });
  expect(app.typing.place).toBeNull();
});

test("a drag from one cell to another chooses those between, and back in the first it is words again", () => {
  start();
  open("r1", "c1");
  const { elementFromPoint } = document;
  try {
    pressIn(el("r2", "c1"));
    document.elementFromPoint = () => el("r3", "c2");
    point("pointermove", window, { buttons: 1 });
    expect(app.typing.ranges().map(({ node }) => node.text)).toEqual(["Spring", "24", "Summer", "38"]);
    document.elementFromPoint = () => el("r2", "c1");
    point("pointermove", window, { buttons: 1 });
    expect(app.typing.cells).toBeNull();
    point("pointerup", window);
    document.elementFromPoint = () => el("r3", "c2");
    point("pointermove", window);
    expect(app.typing.cells).toBeNull();
  } finally {
    document.elementFromPoint = elementFromPoint;
  }
});

// Bug it catches: the menu of the right button has Delete row in gray, or takes another row than the one under it.
test("the other button's menu is for the cell under it, or for the cells that are chosen", () => {
  start();
  app.stage.selection.set(["t"]);
  const menuAt = (target) => {
    pressIn(target, { button: 2, buttons: 2 });
    point("contextmenu", target, { button: 2 });
  };
  menuAt(el("r2", "c2"));
  expect(app.commands.can("delete-row")).toBe(true);
  app.commands.run("delete-row");
  expect(words()).toEqual([["Season", "Sales"], ["Summer", "38"]]);
  app.commands.run("undo");
  open("r1", "c1");
  two(["r2", "c1"], ["r3", "c1"]);
  menuAt(el("r3", "c1"));
  app.commands.run("delete-row");
  expect(words()).toEqual([["Season", "Sales"]]);
});

// ---- when the cell in use goes away ----

// Bug it catches: after Delete row the keys go to the whole table, and the next Backspace takes it away.
test("after Delete row the caret is in the row that took its place", () => {
  start();
  open("r2", "c2");
  app.commands.run("delete-row");
  expect(inUse()).toEqual(["r3", "c2"]);
  type("!");
  app.commands.run("delete-row");
  expect(inUse()).toEqual(["r1", "c2"]);
  expect(words()).toEqual([["Season", "Sales"]]);
});

test("when a coworker deletes the row in use, the next keys change nothing", () => {
  start();
  open("r2", "c2");
  coworker({ t: "del", ...ROW("r2") });
  expect([app.typing.place, app.stage.selection.ids()]).toEqual([null, []]);
  press("Backspace");
  press("x");
  expect(words()).toEqual([["Season", "Sales"], ["Summer", "38"]]);
});

test("turning the header row on or off leaves the caret where it is", () => {
  start();
  open("r1", "c2", "end");
  app.commands.run("header-row");
  expect(tags()[0]).toBe("td");
  expect(document.activeElement).toBe(el("r1", "c2"));
  type("!");
  expect(words()[0]).toEqual(["Season", "Sales!"]);
  coworker({ t: "set", ...ROW("r1"), col: "c1", props: { tag: "th" } }, { t: "set", ...ROW("r1"), col: "c2", props: { tag: "th" } });
  type("?");
  expect(words()[0]).toEqual(["Season", "Sales!?"]);
});

test("Delete in the Edit menu is for the chosen cells, and never for the table around the caret", () => {
  start();
  open("r2", "c1", "end");
  expect(app.commands.can("delete-thing")).toBe(false);
  two(["r2", "c1"], ["r2", "c2"]);
  app.commands.run("delete-thing");
  expect(words()).toEqual([["Season", "Sales"], ["", ""], ["Summer", "38"]]);
  app.stage.leaveText();
  app.commands.run("delete-thing");
  expect(table()).toBeUndefined();
});

// Bug it catches: in Safari the Delete key does nothing to chosen cells. With the caret at the end of its cell the browser
// has nothing to delete there, and tells the page nothing.
test("the Delete key is for the chosen cells, also when the browser does nothing with it", () => {
  start();
  open("r2", "c2", "end");
  expect(press("Delete").defaultPrevented).toBe(false);
  for (const key of ["Delete", "Backspace"]) {
    two(["r2", "c1"], ["r3", "c2"]);
    expect(press(key).defaultPrevented).toBe(true);
    expect(words()).toEqual([["Season", "Sales"], ["", ""], ["", ""]]);
    app.commands.run("undo");
    expect(words()[1]).toEqual(["Spring", "24"]);
  }
});

test("undo brings the words of chosen cells back, also when a coworker deleted one of the rows", () => {
  start();
  open("r2", "c1");
  two(["r2", "c1"], ["r3", "c2"]);
  backspace();
  coworker({ t: "del", ...ROW("r2") });
  app.commands.run("undo");
  expect(words()).toEqual([["Season", "Sales"], ["Summer", "38"]]);
});

// ---- the clipboard ----

// Bug it catches: a loose <td> is dropped where the words are read, and letters go with it.
test("words copied from a cell come out whole, with their bold", () => {
  start();
  open("r2", "c1");
  const at = (n) => ({ ...ROW("r2"), col: "c1", at: n });
  app.view.select({ anchor: at(1), focus: at(4) });
  app.commands.run("bold");
  app.view.select({ anchor: at(0), focus: at(6) });
  const { data } = clipboard("copy");
  open("r3", "c2");
  clipboard("paste", data);
  const { text, marks } = cellOf(table(), { row: "r3", col: "c2" });
  expect(text).toBe("Spring");
  expect(marks).toEqual(cellOf(table(), { row: "r2", col: "c1" }).marks);
});

test("lines with no tab in them stay in one cell, and are words on the slide", () => {
  start();
  open("r3", "c1");
  clipboard("paste", { "text/plain": "One\nTwo" });
  expect(words()).toEqual([["Season", "Sales"], ["Spring", "24"], ["One\u2028Two", "38"]]);
  app.stage.show("s2");
  app.stage.focus();
  clipboard("paste", { "text/plain": "One\nTwo" });
  expect(inOrder(deck.view().slides.s2.objs).map(([, { props }]) => props["@data-kind"])).toEqual(["box"]);
});

test("a whole table copied from a slide fills the cells of another one", () => {
  start();
  app.stage.selection.set(["t"]);
  app.stage.focus();
  const { data } = clipboard("copy");
  open("r3", "c1");
  clipboard("paste", data);
  expect(words()).toEqual([["Season", "Sales"], ["Spring", "24"], ["Season", "Sales"], ["Spring", "24"], ["Summer", "38"]]);
});

test("a cell of a page that reaches over others comes apart, with its words in the first one", () => {
  start("");
  app.stage.focus();
  clipboard("paste", { "text/plain": "x", "text/html": "<table><tr><td colspan=2>Both</td><td rowspan=2>Tall</td></tr><tr><td>a</td><td>b</td></tr></table>" });
  const [[, node]] = inOrder(deck.view().slides.s1.objs);
  expect(words(node)).toEqual([["Both", "", "Tall"], ["a", "b", ""]]);
});

// Safari gives Copy and Cut only to a page that asks for them where nothing is selected.
test("with cells chosen the page asks for Copy, and an input method writes in one cell only", () => {
  start();
  open("r2", "c1");
  const asks = () => !document.activeElement.dispatchEvent(new Event("beforecopy", { bubbles: true, cancelable: true }));
  expect(asks()).toBe(false);
  two(["r2", "c1"], ["r3", "c2"]);
  expect(asks()).toBe(true);
  document.activeElement.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  expect(app.typing.cells).toBeNull();
});

// Bug it catches: the page gives every cell a border, so taking the value away changes nothing.
test("No border takes the lines of a table away, and a color brings them back", () => {
  start();
  app.stage.selection.set(["t"]);
  app.look.setBorder(null);
  const borders = () => new Set(Object.values(table().grid.rows).flatMap((row) => Object.values(row.cells).map(({ props }) => props["css:border"])));
  expect([...borders()]).toEqual(["none"]);
  app.look.setBorder({ color: "#1D5B79" });
  expect([...borders()]).toEqual(["0.25cqw solid #1D5B79"]);
});
