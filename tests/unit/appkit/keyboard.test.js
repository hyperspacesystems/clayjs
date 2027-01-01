/**
 * @jest-environment jsdom
 */
// A phone's keyboard over an app (src/appkit/keyboard.js). jsdom has no keyboard and no layout, so the window here
// says what a phone's says. What is at stake: tools that are behind the keyboard, or a page that jumps while
// somebody writes the name of their document above the app.
import { expect, jest, test } from "@jest/globals";
import { watchKeyboard } from "../../../src/appkit/keyboard.js";

function phone({ top = 300 } = {}) {
  document.body.innerHTML = '<input id="name"><main><textarea></textarea></main>';
  const seen = Object.assign(new EventTarget(), { height: 800, scale: 1, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: seen });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 800 });
  const column = document.querySelector("main");
  let at = 0;
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => at });
  column.getBoundingClientRect = () => ({ top: top - at });
  // It brings back what is seen as well as the page, where scrollTo only moves the page.
  column.scrollIntoView = jest.fn(() => ((at = top), (seen.offsetTop = 0)));
  const onChange = jest.fn();
  const keyboard = watchKeyboard({ column, onChange });
  const see = (more) => (Object.assign(seen, more), seen.dispatchEvent(new Event("resize")));
  const sheets = () => [...(document.adoptedStyleSheets ?? []), ...document.querySelectorAll("style")].map((one) => one.textContent ?? [...one.cssRules].map((rule) => rule.cssText).join("")).join("");
  return { keyboard, onChange, see, column, css: sheets, field: column.firstChild, name: document.getElementById("name") };
}

test("with a keyboard up, the app is as high as what is left, and at the top of it", () => {
  const { keyboard, onChange, see, css, field, column } = phone();
  field.focus();
  see({ height: 760 });
  expect([keyboard.up, css()]).toEqual([false, ""]);
  see({ height: 460 });
  expect(css()).toContain("--clay-above-keyboard: 460px");
  expect(css()).toContain("--clay-keyboard: 340px");
  expect(window.scrollY).toBe(300);
  see({ height: 420 });
  expect(css()).toContain("--clay-above-keyboard: 420px");
  see({ height: 800 });
  expect(css()).toBe("");
  expect(onChange.mock.calls).toEqual([[true], [false]]);
  expect(column.scrollIntoView).toHaveBeenCalledTimes(1);
});

// Bug it catches: a field low on the screen makes the browser move what is seen, and the app stays above it, with
// nothing between its tools and the keyboard.
test("what the browser moved to show a field is brought back to the app", () => {
  const { see, column, field } = phone({ top: 0 });
  field.focus();
  see({ height: 460, offsetTop: 120 });
  expect(visualViewport.offsetTop).toBe(0);
  see({ height: 460 });
  expect(column.scrollIntoView).toHaveBeenCalledTimes(1);
});

test("a keyboard for a field outside the app moves nothing, until the keys go to the app", () => {
  const { keyboard, see, field, name } = phone();
  name.focus();
  see({ height: 460 });
  expect([keyboard.up, window.scrollY]).toEqual([false, 0]);
  field.focus();
  expect([keyboard.up, window.scrollY]).toEqual([true, 300]);
});

// Bug it catches: somebody makes the whole page larger with two fingers, and the app takes that for a keyboard.
test("a page that somebody made larger has no keyboard", () => {
  const { keyboard, see, field } = phone();
  field.focus();
  see({ height: 400, scale: 2, offsetTop: 120 });
  expect([keyboard.up, window.scrollY]).toEqual([false, 0]);
});

test("an app that is taken down leaves nothing behind", () => {
  const { keyboard, see, css, field } = phone();
  field.focus();
  see({ height: 460 });
  keyboard.dispose();
  expect(css()).toBe("");
  see({ height: 400 });
  expect(css()).toBe("");
});
