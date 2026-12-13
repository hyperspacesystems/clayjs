/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * What counts as unsaved work in a kept file.
 *
 * <html save="marked"> means only the kept parts reach the file. So everything else on
 * the page is, by the author's own declaration, chrome: a badge the page redraws, a
 * theme class on <html>, a widget that re-renders itself. Counting that as unsaved work
 * would fire the close warning at a person who typed nothing, and comparing it would
 * mark a save dirty that a save cannot express.
 *
 * The comparison clone is pruned to the kept parts and the managed head entries before
 * it is serialized, and the region policy says the same thing per element: outside a
 * kept part, nothing starts an autosave and nothing is undoable.
 */

import { keptMode, pruneToKept } from "../../src/lib/region-policy.js";
import { resolveRegionPolicy } from "../../src/lib/region-policy.js";

let snapshot, gate;

const SRC = [
  "<!DOCTYPE html>",
  '<html lang=en save="marked">',
  "<head><title>Groceries</title></head>",
  "<body>",
  '<header class=toolbar><span id=badge>0</span> &copy; shop</header>',
  '<ul id="items" save>',
  "  <li data-id=a>Apples</li>",
  "  <li data-id=b class='x'>Bread &mdash; fresh</li>",
  "</ul>",
  "<footer>end</footer>",
  "</body>",
  "</html>",
].join("\n");

const badge = () => document.querySelector("#badge");
const header = () => document.querySelector("header");
const liB = () => document.querySelector('[data-id="b"]');

beforeAll(async () => {
  window.clayEditMode = true;
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  snapshot = await import("../../src/core/snapshot.js");
  gate = await import("../../src/lib/dirty-gate.js");
});

afterAll(() => snapshot.setSaveRenderer(null));

describe("a kept file's comparison domain", () => {
  test("chrome outside the kept parts is not unsaved work, and an edit inside one is", () => {
    const before = snapshot.captureForComparisonAndDirty({ flushUndo: false });

    badge().firstChild.data = "5";
    header().setAttribute("class", "toolbar dark");
    const churn = snapshot.captureForComparisonAndDirty({ flushUndo: false });
    expect(churn.forComparison).toBe(before.forComparison);
    expect(churn.forDirty).toBe(before.forDirty);

    liB().firstChild.data = "Bread, rye";
    const edited = snapshot.captureForComparisonAndDirty({ flushUndo: false });
    expect(edited.forComparison).not.toBe(before.forComparison);
    expect(edited.forDirty).not.toBe(before.forDirty);

    liB().firstChild.data = "Bread \u2014 fresh";
    badge().firstChild.data = "0";
    header().setAttribute("class", "toolbar");
  });

  test("a save capture reads the comparison domain the same way", () => {
    const saved = snapshot.captureForSaveAndComparison({ emitForSync: false }).forComparison;
    const compared = snapshot.captureForComparisonAndDirty({ flushUndo: false }).forComparison;
    expect(saved).toBe(compared);
  });

  test("the region policy keeps a kept part, and lets go of everything else", () => {
    const outside = resolveRegionPolicy(badge());
    expect(outside.autosaveTriggered).toBe(false);
    expect(outside.dirtyTracked).toBe(false);
    expect(outside.undoable).toBe(false);

    const inside = resolveRegionPolicy(liB());
    expect(inside.autosaveTriggered).toBe(true);
    expect(inside.dirtyTracked).toBe(true);
    expect(inside.undoable).toBe(true);

    expect(resolveRegionPolicy(document.querySelector("title")).autosaveTriggered).toBe(true);
  });

  test("pruneToKept is what the comparison reads, and it takes the chrome with it", () => {
    const clone = document.documentElement.cloneNode(true);
    pruneToKept(clone);
    expect(clone.querySelector("#items")).not.toBeNull();
    expect(clone.querySelector("#badge")).toBeNull();
    expect(clone.querySelector("header")).toBeNull();
  });
});

describe("the dirty gate in a kept file", () => {
  test("typing outside a kept part leaves the gate clean, and typing inside one does not", () => {
    const outsideInput = document.createElement("input");
    header().append(outsideInput);
    const insideInput = document.createElement("input");
    document.querySelector("#items").append(insideInput);

    try {
      const before = gate.gateRevision();
      outsideInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(gate.gateRevision()).toBe(before);

      insideInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(gate.gateRevision()).toBe(before + 1);
    } finally {
      outsideInput.remove();
      insideInput.remove();
    }
  });
});

describe("a file that did not opt in", () => {
  test("its chrome still counts as unsaved work", () => {
    document.documentElement.removeAttribute("save");
    expect(keptMode()).toBe(false);
    try {
      const before = snapshot.captureForComparisonAndDirty({ flushUndo: false }).forComparison;
      badge().firstChild.data = "5";
      const after = snapshot.captureForComparisonAndDirty({ flushUndo: false }).forComparison;
      expect(after).not.toBe(before);
    } finally {
      badge().firstChild.data = "0";
      document.documentElement.setAttribute("save", "marked");
    }
  });
});
