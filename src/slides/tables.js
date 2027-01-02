import { inOrder, own, rowsOf } from "./deck-doc.js";
import { stable, tidy, typing } from "./deck-words.js";
import { gridValue } from "./grid.js";
import { newId, placeAfter, thing } from "./make.js";
import { SLIDE } from "./place.js";

// Tables: new ones, and the edits that give one other rows, columns and words. A cell is named by its row and
// its column, { row, col }, and has no id of its own. A chart has its numbers in a table too.
export const MOST = { rows: 50, cols: 20 };
export const FITS = 30; // rows that a slide has room for, with letters that can still be read
export const CUT = "Some cells were left out. A table can have up to 50 rows and 20 columns.";
export const CUT_NEW = "Some cells were left out. A slide has room for 30 rows and 20 columns. Paste the rest on another slide.";
export const isTable = (node) => Boolean(node?.grid) && node.art === undefined;
export const colsOf = (grid) => inOrder(grid.cols).map(([id]) => id);
export const rowIds = (grid) => rowsOf(grid).map(([id]) => id);
export const cellOf = (node, { row, col }) => own(own(node?.grid?.rows, row)?.cells, col) ?? null;
// Every cell, or those between two: [{ row, col, node }].
export function cellsOf(node, { from = null, to = from } = {}) {
  const [rows, cols] = [rowIds(node.grid), colsOf(node.grid)];
  const part = (list, key) => {
    if (!from) return list;
    const [a, b] = [list.indexOf(from[key]), list.indexOf(to[key])];
    return a < 0 || b < 0 ? [] : list.slice(Math.min(a, b), Math.max(a, b) + 1);
  };
  const across = part(cols, "col");
  return part(rows, "row").flatMap((row) => across.map((col) => ({ row, col, node: cellOf(node, { row, col }) })));
}
// The cell after this one or before it, row by row, or null past the last one.
export function beside(node, { row, col }, by) {
  const all = cellsOf(node);
  return all[all.findIndex((one) => one.row === row && one.col === col) + by] ?? null;
}

// ---- new ones ----

const LETTER = 1.8; // in hundredths of the slide's width, as the page has it for a table
const LINE = 2.05; // how high a row of one line is, in its letters
const SMALLEST = 0.8; // letters that can still be read
const highOf = (count, size) => count * LINE * size * (SLIDE.w / SLIDE.h);
const round = (value) => Math.round(value * 1000) / 1000;

// rows is rows of cells, as grid.js takes them. A long table gets smaller letters, so that it fits the slide, or the room
// { x, y, w, h } that it gets there.
function newTable(rows, { high = null, room = null } = {}) {
  const wide = Math.max(1, ...rows.map((row) => row.length));
  const most = room?.h ?? 88;
  const size = Math.max(SMALLEST, Math.min(LETTER, (LETTER * most) / highOf(rows.length, LETTER)));
  const w = Math.min(88, Math.max(30, wide * 16));
  const h = Math.min(most, high ?? highOf(rows.length, size));
  const place = room ? { x: round(room.x), y: round(room.y), w: round(room.w) } : { x: (100 - w) / 2, y: round((100 - h) / 2), w };
  const props = { ...place, "css:min-height": round(h) + "%", ...(size < LETTER ? { "css:font-size": round(size) + "cqw" } : {}) };
  return { props: { ...thing("table", props), tag: "table" }, grid: gridValue(rows, newId) };
}
export const emptyTable = (cols, rows, room) => newTable(Array.from({ length: rows }, () => Array(cols).fill("")), { high: rows * 8, room });

// ---- numbers in cells ----

// "1,250.5" and "1.250,5" are one number, written in two countries. Most numbers can be read in one way only, and a
// "1.250" is read the way the others in its column are.
const OTHER = { ",": ".", ".": "," };
const GROUPS = { ",": /^\d{1,3}(?:,\d{2,3})*,\d{3}$/, ".": /^\d{1,3}(?:\.\d{2,3})*\.\d{3}$/ };
// "61%", "$40" and "(3)" as their sign and their digits.
function partsOf(text) {
  const bare = text.replace(/[\s\u00a0\u202f'’]|[$€£¥₹]|\b(?:USD|EUR|GBP)\b/g, "").replace(/%$/, "").replace(/^\((.+)\)$/, "-$1").replace(/%$/, "").replace(/^[−–]/, "-");
  const [, sign, digits] = /^([+-]?)([\d.,]+(?:e[+-]?\d+)?)$/i.exec(bare) ?? [];
  return digits ? { sign, digits } : null;
}
// The sign before its decimals, or null when it doesn't tell.
function decimalOf({ digits }) {
  const signs = digits.match(/[.,]/g) ?? [];
  const last = signs.at(-1);
  if (!last) return null;
  if (signs.filter((one) => one === last).length > 1) return OTHER[last];
  return signs.length > 1 || !/^[1-9]\d{0,2}[.,]\d{3}$/.test(digits) ? last : null;
}
function read({ sign, digits }, decimal) {
  const group = OTHER[decimal];
  const [whole, after = "", ...more] = digits.split(decimal);
  if (more.length || after.includes(group) || (whole.includes(group) && !GROUPS[group].test(whole))) return null;
  const plain = whole.replaceAll(group, "") + (after && "." + after);
  return /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(plain) ? Number(sign + plain) : null;
}
// Where nothing in a column tells, "1.250" is what it is in the language of the person who looks.
const ownDecimal = () => (new Intl.NumberFormat(globalThis.navigator?.language || undefined).format(1.5).includes(",") ? "," : ".");
// The cells of one column as numbers, with null for words.
export function numbersIn(texts) {
  const all = texts.map(partsOf);
  const known = all.filter(Boolean);
  const said = new Set(known.filter((one) => decimalOf(one) && read(one, decimalOf(one)) !== null).map(decimalOf));
  const usual = said.size === 1 ? [...said][0] : ownDecimal();
  return all.map((one) => one && read(one, decimalOf(one) ?? usual));
}
export const numberIn = (text) => numbersIn([text])[0];

// A table from cells that somebody pasted: as many as a slide has room for, and numbers at the right. One that is too long
// for the room it could have gets the whole slide, and room in the answer is null.
export function pastedTable(rows, given = null) {
  const taken = rows.slice(0, FITS).map((row) => row.slice(0, MOST.cols));
  const room = given && highOf(taken.length, SMALLEST) <= given.h ? given : null;
  const wide = Math.max(...taken.map((row) => row.length));
  const body = taken.slice(1).map((row) => row.map(({ text }) => text.trim()));
  const counts = Array.from({ length: wide }, (_, at) => body.some((row) => row[at]) && body.every((row) => !row[at] || numberIn(row[at]) !== null));
  const cells = taken.map((row) => row.map((cell, at) => ({ ...cell, props: { ...(counts[at] ? { "@data-align": "end" } : {}), ...cell.props } })));
  return { value: newTable(cells, { room }), room, cut: rows.length > FITS || rows.some((row) => row.length > MOST.cols) };
}

// ---- edits ----

// Several edits that are one step, each on the deck as the ones before it leave it.
export function draft(deck) {
  const doc = { ...deck.view() };
  const actions = [];
  return {
    actions,
    put(...more) {
      for (const action of more) {
        actions.push(action);
        deck.codec.apply(doc, action);
      }
    },
    node: ({ slide, obj }) => own(own(doc.slides, slide)?.objs, obj),
  };
}

const isHeader = (row) => Object.values(row.cells).every(({ props }) => props.tag === "th");
// A cell like another one, with no words in it.
const likeCell = ({ props }, tag = props.tag) => ({ props: { ...props, tag }, text: "", marks: [] });

// A row under or over another one. Answers its id.
export function addRow(edit, place, beside, under = true) {
  const { grid } = edit.node(place);
  const { [beside]: near } = grid.rows;
  const body = near.props.part === "head" && under ? undefined : near.props.part;
  const peers = Object.fromEntries(Object.entries(grid.rows).filter(([, row]) => row.props.part === body));
  const order = inOrder(peers).map(([id]) => id);
  const { pos, moves } = placeAfter(peers, under ? (own(peers, beside) ? beside : null) : (order[order.indexOf(beside) - 1] ?? null));
  // Under the header, a row looks like the one that follows.
  const header = isHeader(near) && under;
  const like = (header && own(grid.rows, rowIds(grid)[rowIds(grid).indexOf(beside) + 1])) || near;
  const plain = header && like === near;
  const cells = Object.fromEntries(Object.entries(like.cells).map(([col, cell]) => [col, plain ? { props: { tag: "td", ...(cell.props["@data-align"] ? { "@data-align": cell.props["@data-align"] } : {}) }, text: "", marks: [] } : likeCell(cell)]));
  const row = newId();
  edit.put(...moves.map(([id, to]) => ({ t: "set", ...place, row: id, props: { pos: to } })), { t: "add", ...place, row, value: { props: { pos, ...(body ? { part: body } : {}) }, cells } });
  return row;
}

const WIDTH = "css:width";
const share = (col) => Number(/^([\d.]+)%$/.exec(col.props[WIDTH] ?? "")?.[1] ?? NaN);
// With widths that are set, the columns share the table's width again, each as before. more is how many equal
// ones come in, and except one that goes.
function widen(edit, place, { more = null, except = null }) {
  const cols = Object.entries(edit.node(place).grid.cols).filter(([id]) => id !== except);
  const known = cols.filter(([id, col]) => id !== more && !Number.isNaN(share(col)));
  if (!known.length) return;
  const all = known.reduce((sum, [, col]) => sum + share(col), 0);
  const each = all / known.length;
  const full = all + (cols.length - known.length) * each;
  for (const [id, col] of cols) edit.put({ t: "set", ...place, col: id, props: { [WIDTH]: round(((Number.isNaN(share(col)) ? each : share(col)) / full) * 100) + "%" } });
}

// A column at the right or the left of another one. Answers its id.
export function addColumn(edit, place, beside, right = true) {
  const { grid } = edit.node(place);
  const order = colsOf(grid);
  const { pos, moves } = placeAfter(grid.cols, right ? beside : (order[order.indexOf(beside) - 1] ?? null));
  const col = newId();
  const cells = Object.fromEntries(Object.entries(grid.rows).map(([row, one]) => [row, likeCell(one.cells[beside])]));
  edit.put(...moves.map(([id, to]) => ({ t: "set", ...place, col: id, props: { pos: to } })), { t: "add", ...place, col, value: { props: { pos }, cells } });
  widen(edit, place, { more: col });
  return col;
}

// Without its last row or column, a table is gone.
export function deleteRows(edit, place, rows) {
  if (rows.length >= Object.keys(edit.node(place).grid.rows).length) return edit.put({ t: "del", ...place });
  for (const row of rows) edit.put({ t: "del", ...place, row });
}
export function deleteColumns(edit, place, cols) {
  if (cols.length >= Object.keys(edit.node(place).grid.cols).length) return edit.put({ t: "del", ...place });
  for (const col of cols) {
    widen(edit, place, { except: col });
    edit.put({ t: "del", ...place, col });
  }
}

export const hasHeader = ({ grid }) => isHeader(rowsOf(grid)[0]?.[1] ?? { cells: { none: { props: {} } } });
export function setHeader(edit, place, on) {
  const [id, row] = rowsOf(edit.node(place).grid)[0];
  for (const col of Object.keys(row.cells)) edit.put({ t: "set", ...place, row: id, col, props: { tag: on ? "th" : "td" } });
}

// The edit for other words in a cell, or nothing when it has them, or holds more than words.
export function wordsInto(node, place, { text, marks = [] }) {
  if (node?.text === undefined || (node.text === text && stable(tidy(node.marks)) === stable(tidy(marks)))) return [];
  return [typing(node.text, 0, node.text.length, text, place, tidy(marks.length ? marks : text ? [[text.length, {}]] : []))];
}

// Cells from a clipboard over the ones from a place on. Rows and columns are added when they do not fit.
// Answers whether some were left out.
export function fillCells(edit, place, { row, col }, rows) {
  const grid = () => edit.node(place).grid;
  const [top, left] = [rowIds(grid()).indexOf(row), colsOf(grid()).indexOf(col)];
  const taken = rows.slice(0, MOST.rows - top).map((line) => line.slice(0, MOST.cols - left));
  while (rowIds(grid()).length < top + taken.length) addRow(edit, place, rowIds(grid()).at(-1));
  while (colsOf(grid()).length < left + Math.max(...taken.map((line) => line.length))) addColumn(edit, place, colsOf(grid()).at(-1));
  const [down, across] = [rowIds(grid()), colsOf(grid())];
  taken.forEach((line, r) => line.forEach((cell, c) => {
    const at = { row: down[top + r], col: across[left + c] };
    edit.put(...wordsInto(cellOf(edit.node(place), at), { ...place, ...at }, cell));
  }));
  return taken.length < rows.length || taken.some((line, at) => line.length < rows[at].length);
}
