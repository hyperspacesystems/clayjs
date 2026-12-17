/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";
import { active, boot, caret, cleanup, key, labels, main, press, rest, ui } from "./helpers/blocks-page.js";

/**
 * editable="blocks", images: a press on an image opens its popover (Replace,
 * Description, Link, Duplicate, Delete), a file dropped on an image replaces it, and a
 * file dropped between rows or pasted lands as a new image row copied from the nearest
 * image. Every change is one step of the page's undo history. clay.quickcrop and
 * clay.upload are stubs, so the tests read what the layer asked of them.
 */

jest.setTimeout(30000);

const BODY = `
<main editable="blocks">
  <h2 class="title">Heading</h2>
  <p class="body" id="first" data-id="p1">First words</p>
  <picture data-id="pic"><source srcset="hero.webp" type="image/webp"><img id="hero" src="hero.jpg" srcset="hero-2x.jpg 2x" sizes="100vw" width="600" height="300" alt="Old"></picture>
  <p class="body" id="second" data-id="p2">Second words</p>
  <figure class="shot" data-id="fig"><img id="shot" src="shot.png" width="400" height="400" alt="Shot"><figcaption>Caption words</figcaption></figure>
  <p class="body" id="third" data-id="p3">Third words</p>
</main>
`;

const NEW = "https://files.test/new.jpg";

afterEach(cleanup);

const photo = () => new File(["pixels"], "photo.jpg", { type: "image/jpeg" });

// clay.quickcrop answers a smaller picture of the same type; clay.upload stores it.
function stubStore(clay, result = { ok: true, msg: "Uploaded", uploads: [{ url: NEW }] }) {
  clay.quickcrop = jest.fn(async (file) => ({ blob: new Blob(["cropped"], { type: file.type }), width: 1, height: 1 }));
  clay.upload = jest.fn(async () => result);
  clay.toast = jest.fn();
}

const pane = () => ui().querySelector(".pane");
const button = (label) => [...pane().querySelectorAll("button")].find((el) => el.textContent === label);
const field = (label) => [...pane().querySelectorAll("label")].find((el) => el.textContent.startsWith(label)).querySelector("input");
// The next sibling past richclay's floating toolbar, which sits beside the block it edits.
const next = (el) => {
  let at = el.nextElementSibling;
  while (at?.matches("[data-richclay-float], [data-richclay-toolbar]")) at = at.nextElementSibling;
  return at;
};

async function type(input, text) {
  input.focus();
  input.value = text;
  await key(input, "Enter");
}

// A file dragged in from the desktop and dropped. jsdom has no layout, so every row
// measures zero and the drop point sits in a row's lower half: below it.
async function drop(target, files) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
  Object.defineProperty(event, "clientY", { value: 0 });
  target.dispatchEvent(event);
  await rest();
  return event;
}

test("Replace crops the new picture to the image's shape and lands it in one step that drops srcset, sizes and the picture's sources, and undo puts them back", async () => {
  const clay = await boot(BODY);
  stubStore(clay);
  const img = document.getElementById("hero");
  await press(img);
  expect(pane().hidden).toBe(false);
  button("Replace").click();
  const picker = pane().querySelector('input[type="file"]');
  const file = photo();
  Object.defineProperty(picker, "files", { configurable: true, value: [file] });
  picker.dispatchEvent(new Event("change"));
  await rest();
  expect(clay.quickcrop).toHaveBeenCalledWith(file, expect.objectContaining({ aspect: 2 }));
  const sent = clay.upload.mock.calls[0][0];
  expect([sent.name, sent.type, sent.size]).toEqual(["photo.jpg", "image/jpeg", "cropped".length]);
  expect(img.getAttribute("src")).toBe(NEW);
  expect(img.hasAttribute("srcset")).toBe(false);
  expect(img.hasAttribute("sizes")).toBe(false);
  expect(img.parentElement.querySelectorAll("source")).toHaveLength(0);
  expect([img.getAttribute("width"), img.getAttribute("height"), img.getAttribute("alt")]).toEqual(["600", "300", "Old"]);
  expect(labels(clay)).toEqual(["Replace image"]);
  await clay.undo.undo();
  expect(img.getAttribute("src")).toBe("hero.jpg");
  expect(img.getAttribute("srcset")).toBe("hero-2x.jpg 2x");
  expect(img.getAttribute("sizes")).toBe("100vw");
  expect(img.parentElement.querySelector("source").getAttribute("srcset")).toBe("hero.webp");
});

test("Enter on a selected image opens its popover; Description and Link land as one step each, the selection follows a link's new unit, and an emptied link unwraps", async () => {
  const clay = await boot(BODY);
  stubStore(clay);
  const first = document.getElementById("first");
  const img = document.getElementById("hero");
  const picture = img.parentElement;
  await press(first);
  caret(first.firstChild, 0);
  await key(first, "Escape");
  await key(document.body, "ArrowDown");
  const enter = await key(document.body, "Enter");
  expect(enter.defaultPrevented).toBe(true);
  expect(pane().hidden).toBe(false);
  expect(ui().activeElement).toBe(button("Replace"));
  expect(active()).toEqual([]);
  await type(field("Description"), "  A calm lake  ");
  expect(img.getAttribute("alt")).toBe("A calm lake");
  await type(field("Link"), "https://lake.test/");
  const link = picture.parentElement;
  expect(link.nodeName).toBe("A");
  expect(link.getAttribute("href")).toBe("https://lake.test/");
  expect(link.parentElement).toBe(main());
  await type(field("Link"), "");
  expect(picture.parentElement).toBe(main());
  expect(main().querySelector("a")).toBe(null);
  await type(field("Link"), "https://lake.test/");
  expect(labels(clay)).toEqual(["Describe image", "Link image", "Link image", "Link image"]);
  button("Duplicate").click();
  await rest();
  const copies = [...main().children].filter((el) => el.nodeName === "A");
  expect(copies).toHaveLength(2);
  expect(copies.map((el) => el.querySelectorAll("picture").length)).toEqual([1, 1]);
  expect(labels(clay).at(-1)).toBe("Duplicate");
});

test("after an undone link the popover reads the image again, so closing it writes nothing back", async () => {
  const clay = await boot(BODY);
  stubStore(clay);
  const img = document.getElementById("hero");
  await press(img);
  await type(field("Link"), "https://lake.test/");
  expect(main().querySelector("a")).not.toBe(null);
  await clay.undo.undo();
  expect(main().querySelector("a")).toBe(null);
  expect(field("Link").value).toBe("");
  await key(field("Link"), "Escape");
  expect(pane().hidden).toBe(true);
  expect(main().querySelector("a")).toBe(null);
  expect(labels(clay)).toEqual([]);
});

test("a file dropped between rows lands below the row as a copy of the nearest image's row: new address, no description, a fresh data-id, an empty caption, cropped to that image's shape", async () => {
  const clay = await boot(BODY);
  stubStore(clay);
  const third = document.getElementById("third");
  const event = await drop(third.firstChild.parentElement, [new File(["notes"], "notes.txt", { type: "text/plain" }), photo()]);
  expect(event.defaultPrevented).toBe(true);
  expect(clay.quickcrop).toHaveBeenCalledWith(expect.objectContaining({ name: "photo.jpg" }), expect.objectContaining({ aspect: 1 }));
  const made = next(third);
  expect(made.nodeName).toBe("FIGURE");
  expect(made.className).toBe("shot");
  expect(made.getAttribute("data-id")).not.toBe("fig");
  expect(made.getAttribute("data-id")).toBeTruthy();
  const img = made.querySelector("img");
  expect([img.getAttribute("src"), img.getAttribute("alt"), img.getAttribute("width"), img.hasAttribute("id")]).toEqual([NEW, "", "400", false]);
  expect(made.querySelector("figcaption").textContent).toBe("");
  expect(document.getElementById("shot").getAttribute("alt")).toBe("Shot");
  expect(labels(clay)).toEqual(["Add image"]);
  await clay.undo.undo();
  expect(next(third)).toBe(null);
});

test("a file dropped on an image replaces it; a failed upload says why in a toast and changes nothing", async () => {
  const clay = await boot(BODY);
  stubStore(clay, { ok: false, msg: "This host does not store uploaded files", code: "unsupported", uploads: [] });
  const img = document.getElementById("shot");
  const refused = await drop(img, [photo()]);
  expect(refused.defaultPrevented).toBe(true);
  expect(clay.toast).toHaveBeenCalledWith("This host does not store uploaded files", "error");
  expect(img.getAttribute("src")).toBe("shot.png");
  expect(labels(clay)).toEqual([]);
  stubStore(clay);
  await drop(img, [photo()]);
  expect(clay.quickcrop).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ aspect: 1 }));
  expect(img.getAttribute("src")).toBe(NEW);
  expect(labels(clay)).toEqual(["Replace image"]);
});

test("a pasted image file lands after the block being typed in as a new image row, in one Paste step", async () => {
  const clay = await boot(BODY);
  stubStore(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.firstChild, 0);
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { types: ["Files"], files: [photo()], getData: () => "" } });
  first.dispatchEvent(event);
  await rest();
  expect(event.defaultPrevented).toBe(true);
  const made = next(first);
  expect(made.nodeName).toBe("PICTURE");
  expect(made.getAttribute("data-id")).not.toBe("pic");
  expect(made.querySelectorAll("source")).toHaveLength(0);
  expect([made.querySelector("img").getAttribute("src"), made.querySelector("img").getAttribute("alt")]).toEqual([NEW, ""]);
  expect(labels(clay)).toEqual(["Paste"]);
});
