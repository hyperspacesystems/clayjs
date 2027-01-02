/**
 * @jest-environment jsdom
 */
// The pages of a file as buttons a person drags and asks about (src/appkit/list.js): Sheet's tabs and the
// slides. What a person can lose here: a page that lands in the wrong place, or one that moves while they
// only wanted to scroll with a finger.
import { jest } from "@jest/globals";
import { createList } from "../../../src/appkit/list.js";

const theme = { tokens: {}, parts: {}, scheme: "light" };
let list = null;
afterEach(() => {
  list?.dispose();
  jest.useRealTimers();
});

// Four pages of 100 by 40 pixels, side by side or under one another.
function open({ down = false } = {}) {
  document.body.innerHTML = '<div id="list">' + ["a", "b", "c", "d"].map((id) => '<button data-entry="' + id + '"><span>' + id + "</span></button>").join("") + "</div>";
  const holder = document.getElementById("list");
  const size = down ? 40 : 100;
  [...holder.children].forEach((button, at) => {
    const box = down ? { left: 0, top: at * size, width: 100, height: size } : { left: at * size, top: 0, width: size, height: 40 };
    button.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height });
    for (const [name, value] of Object.entries({ offsetLeft: box.left, offsetTop: box.top, offsetWidth: box.width, offsetHeight: box.height })) Object.defineProperty(button, name, { value });
  });
  const told = { onOpen: jest.fn(), onMenu: jest.fn(), onMove: jest.fn() };
  list = createList({ holder, attr: "data-entry", win: window, theme, tone: (_, color) => color, down: () => down, ...told });
  const fire = (type, target, { x = 0, y = 0, pointerType = "mouse", ...more } = {}) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, ...more });
    Object.assign(Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: pointerType } }));
    target.dispatchEvent(event);
    return event;
  };
  const page = (id) => holder.querySelector('[data-entry="' + id + '"] span');
  // From the middle of one page to a place along the list.
  const drag = (id, to, more) => {
    const from = "abcd".indexOf(id) * size + size / 2;
    const at = (along) => (down ? { x: 50, y: along } : { x: along, y: 20 });
    fire("pointerdown", page(id), { ...at(from), ...more });
    fire("pointermove", page(id), { ...at(to), ...more });
    const shown = holder.querySelector("[data-list-drop]");
    const mark = shown && !shown.hidden && shown.style[down ? "top" : "left"];
    fire("pointerup", page(id), { ...at(to), ...more });
    return mark;
  };
  return { holder, page, fire, drag, size, ...told };
}

test.each([["side by side", false], ["under one another", true]])("a page goes where the mark shows, for pages %s", (_, down) => {
  const { drag, size, onMove, holder } = open({ down });
  expect(drag("a", size * 2.8)).toBe(size * 3 - 2 + "px");
  expect(onMove).toHaveBeenLastCalledWith("a", 2, 3);
  expect(drag("d", size * 0.2)).toBe("-2px");
  expect(onMove).toHaveBeenLastCalledWith("d", -3, 0);
  expect(drag("b", size * 3.9)).toBe(size * 4 + "px");
  expect(onMove).toHaveBeenLastCalledWith("b", 2, 4);
  expect(onMove).toHaveBeenCalledTimes(3);
  // Dropped where it was, on either side of itself, and a press that only shook.
  drag("b", size * 1.2);
  drag("b", size * 2.4);
  drag("b", size * 1.5 + 4);
  expect(onMove).toHaveBeenCalledTimes(3);
  expect(holder.querySelector("[data-list-drop]").hidden).toBe(true);
});

test("a finger scrolls the list and moves no page, and its long press opens the menu", () => {
  jest.useFakeTimers();
  const { drag, page, fire, onMove, onMenu, size } = open();
  drag("a", size * 3, { pointerType: "touch" });
  expect(onMove).not.toHaveBeenCalled();
  fire("pointerdown", page("b"), { x: 150, y: 10, pointerType: "touch" });
  fire("pointercancel", page("b"), { pointerType: "touch" });
  jest.advanceTimersByTime(1000);
  expect(onMenu).not.toHaveBeenCalled();
  fire("pointerdown", page("b"), { x: 150, y: 10, pointerType: "touch" });
  jest.advanceTimersByTime(1000);
  expect(onMenu).toHaveBeenCalledWith("b", page("b").parentElement, 150, 10);
});

test("a right click, the Menu key and a double click are the page's own", () => {
  const { page, fire, holder, onMenu, onOpen } = open();
  expect(fire("contextmenu", page("c"), { x: 210, y: 5 }).defaultPrevented).toBe(true);
  expect(onMenu).toHaveBeenLastCalledWith("c", page("c").parentElement, 210, 5);
  page("d").parentElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
  expect(onMenu).toHaveBeenLastCalledWith("d", page("d").parentElement, 0, 0);
  fire("dblclick", page("a"));
  expect(onOpen).toHaveBeenCalledWith("a");
  fire("contextmenu", holder);
  expect(onMenu).toHaveBeenCalledTimes(2);
});

test("a drag that is let go outside the window moves nothing", () => {
  const { page, fire, onMove, size, holder } = open();
  fire("pointerdown", page("a"), { x: 50, y: 20 });
  fire("pointermove", page("a"), { x: size * 3, y: 20 });
  fire("pointercancel", window, {});
  fire("pointerup", page("a"), { x: size * 3, y: 20 });
  expect(onMove).not.toHaveBeenCalled();
  expect(holder.querySelector("[data-list-drop]").hidden).toBe(true);
});
