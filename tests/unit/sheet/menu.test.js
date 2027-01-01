/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { createMenu, SWATCHES } from "../../../src/sheet/menu.js";
import { standOver } from "../../../src/ui/standing.js";

// What was last set on each element, as the code said it: jsdom leaves out a value it does not know, such as
// inherit for a color, light-dark() and clamp().
function watchStyles() {
  const proto = CSSStyleDeclaration.prototype;
  const original = proto.setProperty;
  const said = new WeakMap();
  proto.setProperty = function (prop, value, priority) {
    if (prop === "all") said.set(this, new Map());
    else if (said.has(this)) said.get(this).set(prop, String(value).trim());
    return original.call(this, prop, value, priority);
  };
  return { of: (el, prop) => said.get(el.style)?.get(prop) ?? "initial", stop: () => (proto.setProperty = original) };
}

function setupHost(theme) {
  document.body.innerHTML = "";
  const textarea = document.createElement("textarea");
  document.body.append(textarea);
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  shadow.append(container);
  document.body.append(host);
  const anchor = document.createElement("button");
  container.append(anchor);
  const menu = createMenu({ container, theme, getReturnFocus: () => textarea });
  return { textarea, host, shadow, container, anchor, menu };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("sheet Bevel menu", () => {
  // Bug: menu items lacked ARIA menu/menuitem/menuitemradio/separator roles or swatches included pure black/white.
  test("renders role=menu with menuitem, menuitemradio aria-checked, separator and 30 off-value swatches", () => {
    const { shadow, anchor, menu } = setupHost();
    menu.open({
      anchor,
      label: "Format",
      items: [
        { id: "auto", label: "Automatic", checked: false, detail: "42", onSelect: () => {} },
        { id: "curr", label: "Currency", checked: true, detail: "$42.00", onSelect: () => {} },
        { type: "separator" },
        { type: "swatches", current: "#8F6310", onSelect: () => {} },
        { id: "reset", label: "Reset", onSelect: () => {} },
      ],
    });

    const surface = shadow.querySelector('[role="menu"]');
    expect(surface).not.toBeNull();
    expect(anchor.getAttribute("aria-expanded")).toBe("true");
    expect(surface.querySelector('[role="separator"]')).not.toBeNull();

    const radios = [...surface.querySelectorAll('[role="menuitemradio"]')];
    expect(radios.length).toBe(2 + 30);
    expect(radios[0].getAttribute("aria-checked")).toBe("false");
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    expect(shadow.activeElement).toBe(radios[1]);

    const resetItem = surface.querySelector('[data-menu-item="reset"]');
    expect(resetItem.getAttribute("role")).toBe("menuitem");

    expect(SWATCHES).toHaveLength(30);
    for (const { hex } of SWATCHES) {
      expect(hex.toLowerCase()).not.toBe("#000000");
      expect(hex.toLowerCase()).not.toBe("#ffffff");
      expect(hex.toLowerCase()).not.toBe("#000");
      expect(hex.toLowerCase()).not.toBe("#fff");
    }

    menu.dispose();
  });

  // Bug: a row that was off looked like every other row, so did one that deletes, and on a page with its own colors
  // every square of the color menu looked like a button with nothing in it.
  test.each([
    ["with its own colors", { bevel: false, scheme: "light", parts: {}, tokens: { text: "#101010", mutedText: "#606060", danger: "#a01010", surface: "#fafafa", border: "#c0c0c0", accent: "#1010a0" } }],
    ["without", undefined],
  ])("on a page %s, a row that is off, a row that deletes and a color each look like what they are", (_, theme) => {
    const { shadow, menu } = setupHost(theme);
    const styles = watchStyles();
    menu.open({
      items: [
        { id: "on", label: "Copy" },
        { id: "off", label: "Paste", disabled: true },
        { id: "gone", label: "Delete", danger: true },
        { id: "gone-off", label: "Delete all", danger: true, disabled: true },
        // An app takes the color from a style, where a browser writes it like this.
        { type: "swatches", colors: ["#123456", "#654321"], current: "rgb(101, 67, 33)" },
      ],
    });
    styles.stop();
    // The color the words are drawn in: their own, or that of the first box around them that has one.
    const ink = (el) => (styles.of(el, "color") === "inherit" ? ink(el.parentElement) : styles.of(el, "color"));
    const [on, off, gone, goneOff] = ["on", "off", "gone", "gone-off"].map((id) => {
      const row = shadow.querySelector(`[data-menu-item="${id}"]`);
      return ink([...row.querySelectorAll("span")].filter((el) => !el.children.length && el.textContent).at(-1));
    });
    expect(new Set([on, off, gone]).size).toBe(3);
    expect(goneOff).toBe(off);
    expect([on, off, gone]).not.toContain("initial");
    if (theme) expect([on, off, gone]).toEqual(["text", "mutedText", "danger"].map((token) => theme.tokens[token]));
    const squares = [...shadow.querySelectorAll("[data-swatch]")];
    for (const name of ["pointerenter", "pointerleave"]) {
      squares[0].dispatchEvent(new Event(name));
      expect(squares.map((el) => el.style.backgroundColor || el.style.background)).toEqual(["rgb(18, 52, 86)", "rgb(101, 67, 33)"]);
    }
    expect(squares[1].style.borderWidth).toBe("2px");
    expect(squares.map((el) => el.getAttribute("aria-checked"))).toEqual(["false", "true"]);
  });

  // Bug: on a phone the squares of a color or table size menu were 20 pixels wide, so a finger took the one beside it.
  test("on a phone the squares of a grid are as wide as the screen has room for", () => {
    const width = (matches) => {
      window.matchMedia = (query) => ({ matches: query.includes(matches) });
      const { shadow, menu } = setupHost();
      const styles = watchStyles();
      menu.open({ items: [{ type: "swatches", colors: ["#123456"] }, { type: "sizes" }] });
      styles.stop();
      return ["[data-swatch]", "[data-size]"].map((square) => styles.of(shadow.querySelector(square), "width"));
    };
    try {
      expect(width("nothing")).toEqual(["20px", "20px"]);
      expect(width("coarse")).toEqual(["28px", "28px"]);
      for (const wide of width("max-width")) expect(wide).toContain("100vw");
    } finally {
      delete window.matchMedia;
    }
  });

  // Bug: arrow keys, Home/End, Enter and Space failed to move through enabled items or choose and return focus to the textarea.
  test("ArrowDown, ArrowUp, Home and End skip disabled items, and Enter and Space choose and return focus", () => {
    const { shadow, textarea, menu } = setupHost();
    const chosen = [];
    const openSample = () =>
      menu.open({
        x: 20,
        y: 30,
        items: [
          { id: "one", label: "One", onSelect: () => chosen.push("one") },
          { id: "off", label: "Disabled", disabled: true, onSelect: () => chosen.push("off") },
          { id: "two", label: "Two", onSelect: () => chosen.push("two") },
          { id: "three", label: "Three", onSelect: () => chosen.push("three") },
        ],
      });

    const surface = openSample();
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("one");

    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("two");

    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("three");

    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("one");

    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("three");

    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(chosen).toEqual(["three"]);
    expect(menu.isOpen).toBe(false);
    expect(document.activeElement).toBe(textarea);

    const surface2 = openSample();
    surface2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    surface2.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    expect(chosen).toEqual(["three", "two"]);
    expect(document.activeElement).toBe(textarea);
  });

  // Bug: ArrowUp from the top swatch row wrapped by the whole row length, or skipped the item just
  // above the grid (the borders menu has weights there).
  test("ArrowUp from the top swatch row reaches the item above the grid, or wraps to the last item when the grid is first, and steps one row inside the grid", () => {
    const { shadow, menu } = setupHost();
    const surface = menu.open({
      x: 10,
      y: 30,
      items: [
        { id: "custom", label: "Custom", checked: true, onSelect: () => {} },
        { type: "swatches", label: "Text color", onSelect: () => {} },
        { id: "reset", label: "Reset", onSelect: () => {} },
      ],
    });
    const key = (name) => surface.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    const swatches = [...surface.querySelectorAll("[data-swatch]")];

    key("ArrowDown");
    expect(shadow.activeElement).toBe(swatches[0]);
    key("ArrowUp");
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("custom");

    key("Home");
    key("ArrowDown");
    key("ArrowDown");
    expect(shadow.activeElement).toBe(swatches[10]);
    key("ArrowUp");
    expect(shadow.activeElement).toBe(swatches[0]);
    menu.close?.();

    const first = menu.open({
      x: 10,
      y: 30,
      items: [
        { type: "swatches", label: "Text color", onSelect: () => {} },
        { id: "reset", label: "Reset", onSelect: () => {} },
      ],
    });
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("reset");

    menu.dispose();
  });

  // Bug: Escape or clicking outside left the menu open or stranded focus away from the sheet's textarea.
  test("Escape, clicking outside, and clicking the open anchor button close the menu and return focus to the textarea", () => {
    const { shadow, textarea, anchor, menu } = setupHost();

    const s1 = menu.open({
      anchor,
      items: [{ id: "one", label: "One", onSelect: () => {} }],
    });
    expect(menu.isOpen).toBe(true);

    s1.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(menu.isOpen).toBe(false);
    expect(anchor.getAttribute("aria-expanded")).toBeNull();
    expect(document.activeElement).toBe(textarea);

    menu.open({
      anchor,
      items: [{ id: "one", label: "One", onSelect: () => {} }],
    });
    expect(menu.isOpen).toBe(true);
    // A press in a dialog that opened over the menu is not one beside it.
    const over = document.body.appendChild(document.createElement("div"));
    standOver(over, 1);
    over.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }));
    expect(menu.isOpen).toBe(true);
    over.remove();
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }));
    expect(menu.isOpen).toBe(false);
    expect(document.activeElement).toBe(textarea);

    menu.open({
      anchor,
      items: [{ id: "one", label: "One", onSelect: () => {} }],
    });
    expect(menu.isOpen).toBe(true);
    menu.open({
      anchor,
      items: [{ id: "one", label: "One", onSelect: () => {} }],
    });
    expect(menu.isOpen).toBe(false);
    expect(document.activeElement).toBe(textarea);

    // Two buttons of an app can hang their menus from the same place.
    const [sort, color] = ["Sort", "Color"].map((label) => () => menu.open({ anchor, label, items: [{ id: "one", label: "One", onSelect: () => {} }] }));
    const shown = () => shadow.querySelector('[role="menu"]')?.getAttribute("aria-label") ?? null;
    expect([sort, color, color].map((press) => (press(), shown()))).toEqual(["Sort", "Color", null]);
  });

  // Bug: submenu items lacked aria-haspopup, failed to open/close on ArrowRight/ArrowLeft, or outside-mousedown closed the menu when clicking a submenu item.
  test("submenu items open on ArrowRight or click, return to the parent item on ArrowLeft, and execute submenu selections cleanly", () => {
    const { shadow, textarea, menu } = setupHost();
    const chosen = [];
    const surface = menu.open({
      x: 20,
      y: 30,
      items: [
        {
          id: "paste-special",
          label: "Paste special",
          items: [
            { id: "paste-values", label: "Values only", detail: "Ctrl+Shift+V", onSelect: () => chosen.push("values") },
            { id: "paste-transpose", label: "Transposed", onSelect: () => chosen.push("transpose") },
          ],
        },
        { id: "other", label: "Other", onSelect: () => chosen.push("other") },
      ],
    });

    const parentBtn = surface.querySelector('[data-menu-item="paste-special"]');
    expect(parentBtn.getAttribute("aria-haspopup")).toBe("menu");
    expect(parentBtn.getAttribute("aria-expanded")).toBe("false");

    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    const sub = shadow.querySelector('[data-submenu="paste-special"]');
    expect(sub).not.toBeNull();
    expect(parentBtn.getAttribute("aria-expanded")).toBe("true");
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("paste-values");

    sub.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    expect(shadow.querySelector('[data-submenu="paste-special"]')).toBeNull();
    expect(parentBtn.getAttribute("aria-expanded")).toBe("false");
    expect(shadow.activeElement).toBe(parentBtn);

    // The pointer crossing a sibling closes the submenu; the keyboard focus comes back to the parent.
    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("paste-values");
    surface.querySelector('[data-menu-item="other"]').dispatchEvent(new Event("pointerenter"));
    expect(shadow.querySelector('[data-submenu="paste-special"]')).toBeNull();
    expect(shadow.activeElement).toBe(parentBtn);
    // ArrowDown from the parent with its submenu open moves on and closes it.
    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    parentBtn.focus();
    surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(shadow.activeElement.getAttribute("data-menu-item")).toBe("other");
    expect(shadow.querySelector('[data-submenu="paste-special"]')).toBeNull();

    parentBtn.click();
    const sub2 = shadow.querySelector('[data-submenu="paste-special"]');
    const transposeBtn = sub2.querySelector('[data-menu-item="paste-transpose"]');
    transposeBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }));
    expect(menu.isOpen).toBe(true);
    transposeBtn.click();
    expect(chosen).toEqual(["transpose"]);
    expect(menu.isOpen).toBe(false);
    expect(document.activeElement).toBe(textarea);
  });

  // Bug: a menu item's text fell back to the browser's default font because bevelBox reset all styles without restoring the font.
  test("menu item text inherits the menu's font through every wrapper", () => {
    const { shadow, menu } = setupHost();
    const styles = watchStyles();
    menu.open({ items: [{ id: "plain", label: "Plain", onSelect: () => {} }] });
    styles.stop();
    const btn = shadow.querySelector('[data-menu-item="plain"]');
    const words = [...btn.querySelectorAll("span")].find((el) => !el.children.length && el.textContent === "Plain");
    for (let el = words; el !== btn; el = el.parentElement) expect(styles.of(el, "font")).toBe("inherit");
  });
});

// Bug: the menu was placed as if no menu were wider than 200 px, so on a 390 px phone the color
// menus (a 10-column swatch grid, about 243 px) ended past the screen's right edge.
test("a menu wider than the room to its right moves left to stay on screen", () => {
  const { anchor, menu, shadow } = setupHost();
  const width = Object.getOwnPropertyDescriptor(window, "innerWidth");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  const rect = jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
    if (this === anchor) return { left: 300, right: 340, top: 0, bottom: 30, width: 40, height: 30 };
    const left = parseFloat(this.style?.getPropertyValue("left")) || 0;
    return { left, right: left + 243, top: 32, bottom: 332, width: 243, height: 300 };
  });
  try {
    menu.open({ anchor, items: [{ id: "a", label: "Red", onSelect() {} }] });
    const surface = shadow.querySelector('[role="menu"]');
    expect(surface.style.getPropertyValue("left")).toBe("143px");
  } finally {
    rect.mockRestore();
    Object.defineProperty(window, "innerWidth", width);
  }
});
