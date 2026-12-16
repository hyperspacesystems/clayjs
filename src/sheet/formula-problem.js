// The error card: what a formula's error means in one sentence, and at most one fix. Loaded the
// first time the selection lands on a formula error.

const PLAIN = {
  "#DIV/0!": "This formula divides by zero or by an empty cell.",
  "#NAME?": "This formula uses a function or name Sheet does not know.",
  "#N/A": "A lookup in this formula found no match.",
  "#VALUE!": "This formula uses a value of the wrong kind, such as text where a number goes.",
  "#REF!": "This formula refers to a cell that is gone.",
  "#NUM!": "This formula gives a number that is out of range.",
  "#ERROR!": "Sheet could not read this formula.",
};

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// `result` is the engine's result for the cell, `where(point)` names a { row, col } cell in A1 form,
// `clear` counts the cells holding something in a blocked array's area, and `filled` says whether
// the cell it names holds another array's result.
// Returns { text, action } with action null or { kind: "clear" | "rows" | "cols", label, count },
// or null when the result is no error.
export function problemOf(result, { where = () => "", clear = 0, filled = false } = {}) {
  if (result === null || typeof result !== "object" || typeof result.error !== "string") return null;
  if (result.reason === "spill-blocked") {
    const at = where(result.at);
    if (clear > 0) return { text: `The results need cells that already hold something, such as ${at}.`, action: { kind: "clear", label: `Clear ${count(clear, "cell", "cells")}` } };
    return { text: filled ? `The results need cells another formula's results already fill, such as ${at}.` : `The results need cells that are merged, such as ${at}.`, action: null };
  }
  if (result.reason === "spill-edge") {
    const rows = result.rows > 0;
    const n = rows ? result.rows : result.cols;
    const what = rows ? count(n, "row", "rows") : count(n, "column", "columns");
    return { text: `The results need ${what} more than this tab has.`, action: { kind: rows ? "rows" : "cols", label: `Add ${what}`, count: n } };
  }
  if (result.reason === "circular") return { text: "This formula depends on its own result, directly or through other cells.", action: null };
  if (result.reason === "array-size") return { text: "The results would fill more than 200,000 cells.", action: null };
  if (result.reason === "workbook-size") return { text: "This file's formulas make too many results at once, so this one stopped.", action: null };
  if (result.reason === "regex-repeat") return { text: "This pattern repeats a group that repeats inside it, such as (a+)+, which could freeze the page.", action: null };
  const text = PLAIN[result.error];
  return text === undefined ? null : { text, action: null };
}
