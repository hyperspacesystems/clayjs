/**
 * @jest-environment node
 */
import { describe, expect, test } from "@jest/globals";
import { columnValues, suggest } from "../../../src/sheet/autocomplete.js";

// One column of contents, top to bottom: a string is text, a number a number, an object a formula, null empty.
function viewOf(column) {
  return {
    rows: column.map((_, i) => `r${i}`),
    cols: ["c0"],
    cell: (r, c) => (c !== 0 || r < 0 || r >= column.length ? null : { content: column[r], text: column[r] === null ? "" : typeof column[r] === "object" ? "result" : String(column[r]), covered: false }),
  };
}

describe("column autocomplete: the values offered", () => {
  // Guards: values come from the block around the cell only. Fails if the walk crosses an
  // empty cell and offers values from another table further down.
  test("text above and below, nearest first, up to the first empty cell each way", () => {
    const view = viewOf(["Far", null, "Rent", "Food", null, "Fuel", "Food", null, "Other"]);
    expect(columnValues(view, 4, 0)).toEqual(["Food", "Rent", "Fuel"]);
  });
  // Fails if numbers or formula results are offered as text.
  test("numbers and formulas are walked over and never offered", () => {
    expect(columnValues(viewOf(["Rent", 12, { f: "=A1" }, null]), 3, 0)).toEqual(["Rent"]);
  });
  test("the walk stops at the cap", () => {
    expect(columnValues(viewOf(["a", "b", "c", "d", null]), 4, 0, 2)).toEqual(["d", "c"]);
  });
});

describe("column autocomplete: the suggestion", () => {
  // Guards: typing "re" offers "nt" from "Rent", whatever the case. Fails if the match is case sensitive.
  test("the rest of the one value that continues the text", () => {
    expect(suggest("re", ["Rent", "Food"])).toBe("nt");
    expect(suggest("Fo", ["Rent", "Food"])).toBe("od");
  });
  // Fails if the first of several matches is offered: Enter would then store a value the
  // person did not mean.
  test("two different values that continue the text offer nothing", () => {
    expect(suggest("f", ["Food", "Fuel"])).toBe("");
    expect(suggest("fo", ["Food", "Fuel"])).toBe("od");
  });
  // Fails if a formula or a number gets text appended as the person types it.
  test("nothing for a formula, a number, blank text, or a full match", () => {
    expect(suggest("=re", ["=rent"])).toBe("");
    expect(suggest("12", ["125 Main St"])).toBe("");
    expect(suggest(" ", [" x"])).toBe("");
    expect(suggest("Rent", ["Rent"])).toBe("");
    expect(suggest("x", [])).toBe("");
  });
});

describe("a value typed in full", () => {
  // Guards: Enter keeps what the person typed. Fails if a longer value that starts with an
  // exact match is offered over it, so typing "Food" would store "Food delivery".
  test("is kept when a longer value starts with it", () => {
    expect(suggest("Food", ["Food", "Food delivery"])).toBe("");
    expect(suggest("food", ["Food delivery", "FOOD"])).toBe("");
    expect(suggest("Food d", ["Food", "Food delivery"])).toBe("elivery");
  });
});
