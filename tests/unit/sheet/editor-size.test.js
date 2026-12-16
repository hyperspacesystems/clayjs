/**
 * @jest-environment node
 */
import { describe, expect, test } from "@jest/globals";
import { editorBox } from "../../../src/sheet/editor-size.js";

describe("the in-cell editor's size", () => {
  // Guards: short text keeps the cell's width. Fails if the editor shrinks under its cell.
  test("never narrower than its cell", () => {
    expect(editorBox({ cellWidth: 100, textWidth: 40, room: 600 })).toEqual({ width: 100, wrap: false });
  });
  // Guards: long text is readable while typing. Fails if the editor stays at the cell's
  // width and scrolls sideways (today's behavior).
  test("as wide as its text, over the cells to its right", () => {
    expect(editorBox({ cellWidth: 100, textWidth: 340, room: 600 })).toEqual({ width: 340, wrap: false });
  });
  // Fails if the editor runs past the scroll area's edge, where its end cannot be seen.
  test("at the scroll area's edge it stops growing and wraps", () => {
    expect(editorBox({ cellWidth: 100, textWidth: 900, room: 600 })).toEqual({ width: 600, wrap: true });
  });
  test("a cell with less room than its own width keeps its width and wraps", () => {
    expect(editorBox({ cellWidth: 100, textWidth: 300, room: 60 })).toEqual({ width: 100, wrap: true });
  });
});