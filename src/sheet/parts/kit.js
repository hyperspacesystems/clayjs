// The pieces of the sheet's interface, each its own plugin: a part's file adds its builder here,
// and chrome.js hands them to the shared app frame, which draws the ones the page loaded.
// `plugins=sheet` brings them all, and a page leaves one out with `exclude=sheet-toolbar`.
export const sheetParts = new Map();

export { appendSvg, CARET, line, pinStyle, svgFill } from "../../appkit/icons.js";
