/**
 * @jest-environment jsdom
 */

/**
 * The formatting bar and the floating Clay menu, on a phone.
 *
 * Bug: on a page whose text starts near the top, the bar opens under the Edit switch, and Link, Undo and Redo cannot be
 * pressed. jsdom has no layout, so every box is given its size here; the bar's place is what richclay and
 * richclay-place.js make of those sizes.
 */
const VIEW = { width: 390, height: 844 };
const BAR = { width: 374, height: 79 };
const box = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

let RichClay;
let field;
let menu;

const placeOf = (root) => /translate\((-?\d+)px, (-?\d+)px\)/.exec(root.style.getPropertyValue("transform")).slice(1).map(Number);

beforeAll(async () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: VIEW.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: VIEW.height });
  window.scrollTo = () => {};
  for (const [name, side] of [["offsetWidth", "width"], ["offsetHeight", "height"]]) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get() { return this.matches(".richclay-float") ? BAR[side] : 0; } });
  }
  Element.prototype.getBoundingClientRect = function () {
    if (this.matches(".richclay-float")) {
      const [x, y] = placeOf(this);
      return box(x, y, x + BAR.width, y + BAR.height);
    }
    return this.matches(".clay-menu") ? menu : this.id === "field" ? field : box(0, 0, 0, 0);
  };
  window.clay = { mode: "view" };
  const plugin = await import("../../src/plugins/richclay.js");
  await plugin.ready;
  ({ RichClay } = plugin);
});

async function placed({ embedded = false } = {}) {
  document.body.innerHTML = '<p id="field" editable>Keep space around the logo.</p><div class="clay-menu"><button></button></div>';
  window.clay = { menu: { button: document.querySelector(".clay-menu button"), embedded } };
  const [editor] = RichClay.init([document.getElementById("field")]);
  editor.ensureFloatingToolbar();
  await import("../../src/plugins/richclay-place.js");
  await new Promise((r) => setTimeout(r, 0));
  const at = placeOf(editor.float.root);
  editor.float.reposition();
  expect(placeOf(editor.float.root)).toEqual(at);
  RichClay.stripElement(editor.element);
  return at;
}

const CORNER = box(216, 12, 378, 46);

test("a bar that would open under the menu goes below its field", async () => {
  [field, menu] = [box(12, 103, 378, 163), CORNER];
  expect(await placed()).toEqual([8, 179]);
});

test("with no room below the field it goes under the menu, or over a menu at the bottom", async () => {
  [field, menu] = [box(12, 103, 378, 820), CORNER];
  expect(await placed()).toEqual([8, 54]);
  [field, menu] = [box(12, 40, 378, 740), box(216, 798, 378, 832)];
  expect(await placed()).toEqual([8, 711]);
});

test("a bar that meets no menu stays where richclay puts it", async () => {
  [field, menu] = [box(12, 103, 378, 163), box(216, 798, 378, 832)];
  expect(await placed()).toEqual([8, 8]);
  [field, menu] = [box(12, 103, 378, 163), CORNER];
  expect(await placed({ embedded: true })).toEqual([8, 8]);
});
