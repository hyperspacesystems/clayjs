import { keysFor } from "./order-keys.js";

// The rows and columns of a new table, from rows of cells. A cell is its text, or { text, marks, props }. The
// first row is the header, unless header is false.
export function gridValue(rows, newId, { header = true } = {}) {
  const places = (count) => keysFor(count);
  const cols = places(Math.max(1, ...rows.map((row) => row.length))).map((pos) => [newId(), { props: { pos } }]);
  const order = places(rows.length);
  const cell = (given = "", tag) => {
    const { text, marks = [], props = {} } = typeof given === "string" ? { text: given } : given;
    return { props: { ...props, tag }, text, marks };
  };
  const lines = rows.map((row, at) => [newId(), { props: { pos: order[at] }, cells: Object.fromEntries(cols.map(([col], n) => [col, cell(row[n], header && at === 0 ? "th" : "td")])) }]);
  return { props: {}, cols: Object.fromEntries(cols), rows: Object.fromEntries(lines) };
}
