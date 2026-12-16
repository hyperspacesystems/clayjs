/**
 * @jest-environment node
 */
import { describe, expect, test } from "@jest/globals";
import { centredLine, editorBox, fitEditor } from "../../../src/sheet/editor-size.js";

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

// Bug: the editor's text sat 2px under its top border whatever its cell's height, so it jumped
// when editing started in a taller row.
test("centredLine centres the editor's line in its cell's inside height", () => {
  const field = (fontSize) => ({ ownerDocument: { defaultView: { getComputedStyle: () => ({ borderTopWidth: "2px", borderBottomWidth: "2px", fontSize }) } } });
  expect(centredLine(field("13px"), 26)).toEqual(["line-height:18px", "padding-top:2px", "padding-bottom:2px"]);
  expect(centredLine(field("13px"), 60)).toEqual(["line-height:18px", "padding-top:19px", "padding-bottom:19px"]);
  expect(centredLine(field("32px"), 26)).toEqual(["line-height:43px", "padding-top:0px", "padding-bottom:0px"]);
});

// Bug: the editor is a Bevel field whose styles are all !important, so the plain style.width
// that fitEditor wrote lost to them and the editor never grew past the textarea's own width.
test("fitEditor sets the editor's size as !important, so it beats the field's Bevel styles", () => {
  const set = new Map();
  const field = {
    style: { setProperty: (prop, value, priority) => set.set(prop, [value, priority]) },
    offsetWidth: 104, clientWidth: 100, scrollWidth: 400, offsetHeight: 24, clientHeight: 20, scrollHeight: 20,
  };
  const slot = { getBoundingClientRect: () => ({ left: 50, width: 100, height: 24 }) };
  fitEditor(field, slot, 900);
  expect(set.get("width")).toEqual(["404px", "important"]);
  expect(set.get("white-space")).toEqual(["pre", "important"]);
  expect(set.get("height")).toEqual(["24px", "important"]);
});
