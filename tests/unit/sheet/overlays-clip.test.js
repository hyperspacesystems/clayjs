import { describe, expect, test } from "@jest/globals";
import { placeBox } from "../../../src/sheet/overlays.js";

const ORIGIN = { left: 10, top: 20 };

describe("placing an overlay box", () => {
  // Guards: an outline for a cell that scrolled under the frozen cells is cut at their
  // edge. Fails if the hidden part is drawn, which paints over the frozen cells.
  test("a box with a hidden part is cut from its left and top", () => {
    const el = document.createElement("div");
    placeBox(el, ORIGIN, { left: 110, top: 70, width: 100, height: 26, clip: { left: 40, top: 6 } });
    expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual(["100px", "50px", "100px", "26px"]);
    expect(el.style.clipPath).toBe("inset(6px 0 0 40px)");
  });
  // Fails if a cut is left on an element reused for a cell that is fully in view.
  test("a box with nothing hidden clears an earlier cut", () => {
    const el = document.createElement("div");
    placeBox(el, ORIGIN, { left: 110, top: 70, width: 100, height: 26, clip: { left: 40, top: 0 } });
    placeBox(el, ORIGIN, { left: 110, top: 70, width: 100, height: 26, clip: { left: 0, top: 0 } });
    expect(el.style.clipPath).toBe("");
    placeBox(el, ORIGIN, { left: 110, top: 70, width: 100, height: 26 });
    expect(el.style.clipPath).toBe("");
  });
});
