/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";
import { active, boot, cleanup, coarsePointer, labels, main, press, rest, ui } from "./helpers/blocks-page.js";

/**
 * editable="blocks", the phone bar: under a finger the grip stays off the block being
 * typed in, so a bar on top of the keyboard holds the unit's actions. It shows only
 * under a finger, while a block is typed in or a unit is selected, and each of its
 * buttons is one step of the page's undo history. Where the bar sits over the keyboard
 * is a browser's to prove.
 */

jest.setTimeout(30000);

const BODY = `
<main editable="blocks">
  <p id="one">One</p>
  <p id="two">Two</p>
  <p id="three">Three</p>
  <img id="pic" src="a.png" width="600" height="300" alt="">
</main>
`;

let restore = null;
afterEach(async () => {
  await cleanup();
  restore?.();
  restore = null;
});

const bar = () => ui().querySelector(".bar");
const tap = (label) => bar().querySelector(`[role="toolbar"] [aria-label="${label}"]`) ?? [...bar().querySelectorAll("button")].find((el) => el.textContent === label);
const order = () => [...main().children].filter((el) => !el.matches("[data-richclay-float], [data-richclay-toolbar]")).map((el) => el.id || el.nodeName);

async function click(label) {
  tap(label).click();
  await rest();
}

test("the bar shows only under a finger, while a block is typed in, and Done stops typing", async () => {
  await boot(BODY);
  await press(document.getElementById("two"));
  expect(bar().hidden).toBe(true);
  await cleanup();
  restore = coarsePointer();
  await boot(BODY);
  expect(bar().hidden).toBe(true);
  const two = document.getElementById("two");
  await press(two);
  expect(active()).toEqual([two]);
  expect(bar().hidden).toBe(false);
  expect(bar().querySelector('[role="toolbar"]').getAttribute("aria-label")).toBe("Block actions");
  await press(document.getElementById("pic"));
  expect(ui().querySelector(".pane").hidden).toBe(false);
  expect(bar().hidden).toBe(true);
  await press(two);
  expect(bar().hidden).toBe(false);
  await click("Done");
  expect(active()).toEqual([]);
  expect(bar().hidden).toBe(true);
});

test("each button acts on the unit of the block being typed in as one step, and the bar stays for the unit a move selects", async () => {
  restore = coarsePointer();
  const clay = await boot(BODY);
  await press(document.getElementById("one"));
  expect(tap("Move up").getAttribute("aria-disabled")).toBe("true");
  await press(document.getElementById("two"));
  expect(tap("Move up").hasAttribute("aria-disabled")).toBe(false);
  await click("Move down");
  expect(order()).toEqual(["one", "three", "two", "pic"]);
  expect(bar().hidden).toBe(false);
  await click("Move up");
  expect(order()).toEqual(["one", "two", "three", "pic"]);
  await click("Duplicate");
  expect(order()).toEqual(["one", "two", "P", "three", "pic"]);
  await click("Delete");
  expect(order()).toEqual(["one", "two", "three", "pic"]);
  expect(labels(clay)).toEqual(["Move", "Move", "Duplicate", "Delete"]);
});

test("the bar's Undo takes back a Delete, since a phone has no Cmd+Z, and Delete leaves the next unit selected so the bar stays", async () => {
  restore = coarsePointer();
  const clay = await boot(BODY);
  await press(document.getElementById("two"));
  expect(tap("Undo").getAttribute("aria-disabled")).toBe("true");
  await click("Delete");
  expect(order()).toEqual(["one", "three", "pic"]);
  expect(bar().hidden).toBe(false);
  expect(tap("Undo").hasAttribute("aria-disabled")).toBe(false);
  await click("Undo");
  expect(order()).toEqual(["one", "two", "three", "pic"]);
  expect(labels(clay)).toEqual([]);
  expect(tap("Undo").getAttribute("aria-disabled")).toBe("true");
});

test("a caret the bar would cover scrolls up past the bar", async () => {
  restore = coarsePointer();
  await boot(BODY);
  const scrolls = [];
  window.scrollBy = (x, y) => scrolls.push([x, y]);
  const rects = Range.prototype.getClientRects;
  let bottom = 0;
  Range.prototype.getClientRects = () => [{ top: bottom - 20, bottom, left: 0, right: 10, width: 10, height: 20 }];
  try {
    const two = document.getElementById("two");
    await press(two);
    expect(bar().hidden).toBe(false);
    const top = window.innerHeight - bar().offsetHeight;
    bottom = top - 40;
    document.dispatchEvent(new Event("selectionchange"));
    expect(scrolls).toEqual([]);
    bottom = top + 10;
    document.dispatchEvent(new Event("selectionchange"));
    expect(scrolls).toEqual([[0, 22]]);
  } finally {
    Range.prototype.getClientRects = rects;
  }
});
