/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";
import { active, boot, caret, cleanup, coarsePointer, key, labels, main, press, rest, ui } from "./helpers/blocks-page.js";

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

// A paste event as a browser sends it: each flavor named in `types`, files apart.
async function paste(target, { html = "", text = "", files = [] }) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  const data = { "text/html": html, "text/plain": text };
  const types = [...Object.keys(data).filter((name) => data[name]), ...(files.length ? ["Files"] : [])];
  Object.defineProperty(event, "clipboardData", { value: { types, files, getData: (name) => data[name] ?? "" } });
  target.dispatchEvent(event);
  await rest();
  return event;
}

const FIGURE = `
<main editable="blocks">
  <p class="body" id="first">First words</p>
  <figure class="shot"><img id="shot" src="shot.png" width="400" height="400" alt="Shot"></figure>
  <p class="body" id="second">Second words</p>
</main>
`;

const LINKED = `
<main editable="blocks">
  <p class="body" id="first">First words</p>
  <a href="https://x.test/" id="lnk"><img id="pic" src="a.png" width="600" height="300" alt="A"></a>
  <p class="body" id="second">Second words</p>
</main>
`;

test("a spreadsheet's paste, words beside a picture of them, keeps the words; a copied picture alone still lands as an image", async () => {
  const clay = await boot(FIGURE);
  stubStore(clay);
  const first = document.getElementById("first");
  await press(first);
  caret(first.firstChild, 5);
  await paste(first, { html: '<meta charset="utf-8"><img src="https://elsewhere.test/a.png">', files: [new File(["png"], "copied.png", { type: "image/png" })] });
  expect(clay.upload).toHaveBeenCalledTimes(1);
  expect(labels(clay)).toEqual(["Paste"]);
  await press(first);
  caret(first.firstChild, 5);
  await paste(first, { html: "<table><tr><td>Basic</td><td>$12</td></tr></table>", text: "Basic\t$12", files: [new File(["png"], "image.png", { type: "image/png" })] });
  expect(clay.upload).toHaveBeenCalledTimes(1);
  expect(main().textContent).toContain("Basic");
});

test("after an undo or redo puts a link back around the open image, its whole link unit is selected, so Backspace leaves no empty <a>", async () => {
  const clay = await boot(LINKED);
  stubStore(clay);
  const pic = document.getElementById("pic");
  await press(pic);
  await type(field("Link"), "");
  expect(main().querySelector("a")).toBe(null);
  await clay.undo.undo();
  expect(pic.parentElement.id).toBe("lnk");
  await key(document.body, "Backspace");
  expect(pic.isConnected).toBe(false);
  expect(main().querySelector("a")).toBe(null);
  await clay.undo.undo();
  await press(pic);
  await type(field("Link"), "https://lake.test/");
  await clay.undo.undo();
  await clay.undo.redo();
  expect(pic.parentElement.nodeName).toBe("A");
  await key(document.body, "Backspace");
  expect(pic.isConnected).toBe(false);
  expect(main().querySelector("a")).toBe(null);
});

test("words typed in Description while Replace uploads stay when the upload ends", async () => {
  const clay = await boot(FIGURE);
  stubStore(clay);
  let finish = null;
  clay.upload = jest.fn(() => new Promise((resolve) => { finish = resolve; }));
  const shot = document.getElementById("shot");
  await press(shot);
  button("Replace").click();
  const picker = pane().querySelector('input[type="file"]');
  Object.defineProperty(picker, "files", { configurable: true, value: [photo()] });
  picker.dispatchEvent(new Event("change"));
  await rest();
  expect(button("Uploading…")).toBeTruthy();
  const description = field("Description");
  description.focus();
  description.value = "A calm lake at da";
  finish({ ok: true, msg: "Uploaded", uploads: [{ url: NEW }] });
  await rest();
  expect(shot.getAttribute("src")).toBe(NEW);
  expect(button("Replace")).toBeTruthy();
  expect(description.value).toBe("A calm lake at da");
});

test("a pasted picture is cropped only to the width and height its new row copies; with none it keeps its own shape", async () => {
  const clay = await boot(`
<main editable="blocks">
  <p class="body" id="one">One</p>
  <p><img id="wide" src="banner.png" alt="Banner"></p>
  <p class="body" id="two">Two</p>
</main>
`);
  stubStore(clay);
  const wide = document.getElementById("wide");
  Object.defineProperty(wide, "naturalWidth", { configurable: true, value: 1200 });
  Object.defineProperty(wide, "naturalHeight", { configurable: true, value: 400 });
  const two = document.getElementById("two");
  await press(two);
  caret(two.firstChild, 3);
  const file = new File(["png"], "phone-screenshot.png", { type: "image/png" });
  await paste(two, { files: [file] });
  expect(clay.quickcrop).not.toHaveBeenCalled();
  expect(clay.upload).toHaveBeenCalledWith(file);
  expect(next(two).outerHTML.replace(/ data-id="[^"]*"/, "")).toBe(`<p><img src="${NEW}" alt=""></p>`);
});

test("under a finger an image is picked by the tap's click, so a scroll that starts on it opens nothing", async () => {
  const restore = coarsePointer();
  try {
    const clay = await boot(FIGURE);
    stubStore(clay);
    const shot = document.getElementById("shot");
    await press(shot, "touch");
    expect(pane().hidden).toBe(true);
    shot.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await rest();
    expect(pane().hidden).toBe(false);
    await press(document.getElementById("first"), "touch");
    document.getElementById("first").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await rest();
    shot.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await rest();
    expect(pane().hidden).toBe(true);
  } finally {
    restore();
  }
});

test("a HEIC photo, which most browsers can't show, is refused with a toast and changes nothing", async () => {
  const clay = await boot(FIGURE);
  stubStore(clay);
  const shot = document.getElementById("shot");
  await drop(shot, [new File(["heic"], "IMG_0412.HEIC", { type: "image/heic" })]);
  expect(clay.upload).not.toHaveBeenCalled();
  expect(clay.toast).toHaveBeenCalledWith(expect.stringContaining("JPEG"), "error");
  expect(shot.getAttribute("src")).toBe("shot.png");
  expect(labels(clay)).toEqual([]);
});

test("a file dropped in the gap between blocks (the container, a cell's padding) lands beside the nearest row", async () => {
  const clay = await boot(`
<main editable="blocks">
  <p class="body" id="one">One</p>
  <img id="pic" src="a.png" width="600" height="300" alt="A">
  <table><tbody><tr><td id="cell" style="padding:0 0 24px"><p id="tp">Row one</p></td></tr><tr><td><p>Row two</p></td></tr></tbody></table>
</main>
`);
  stubStore(clay);
  const onMain = await drop(main(), [photo()]);
  expect(onMain.defaultPrevented).toBe(true);
  expect(next(document.getElementById("one")).getAttribute("src")).toBe(NEW);
  await drop(document.getElementById("cell"), [photo()]);
  expect(labels(clay)).toEqual(["Add image", "Add image"]);
  expect(main().querySelector("tbody").rows).toHaveLength(3);
});

test("the Link field of an image inside a card that is one link shows the card's link and cannot change it", async () => {
  const clay = await boot(`
<main editable="blocks">
  <p class="body" id="one">One</p>
  <a class="card" href="/post" id="card"><div class="shot"><img id="pic" src="a.png" width="600" height="300" alt=""></div><h3 class="t">Title</h3><p class="d">Words</p></a>
</main>
`);
  stubStore(clay);
  await press(document.getElementById("pic"));
  expect(field("Link").value).toBe("/post");
  expect(field("Link").disabled).toBe(true);
  field("Link").value = "";
  await key(field("Link"), "Enter");
  expect(document.getElementById("card").getAttribute("href")).toBe("/post");
  expect(document.getElementById("card").children).toHaveLength(3);
});

test("a file dropped beside a figure of two pictures makes a figure of the new picture alone", async () => {
  const clay = await boot(`
<main editable="blocks">
  <p class="body" id="one">One</p>
  <figure class="pair"><img id="a" src="a.png" width="300" height="200" alt="A"><a href="/b"><img id="b" src="b.png" width="300" height="200" alt="B"></a><figcaption>Two shots</figcaption></figure>
  <p class="body" id="two">Two</p>
</main>
`);
  stubStore(clay);
  const two = document.getElementById("two");
  await drop(two, [photo()]);
  const made = next(two);
  expect(made.nodeName).toBe("FIGURE");
  expect([...made.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([NEW]);
  expect(made.querySelector("a")).toBe(null);
  expect(labels(clay)).toEqual(["Add image"]);
});

test("a site typed in Link gets https://, and a page name stays beside this page", async () => {
  const clay = await boot(FIGURE);
  stubStore(clay);
  const shot = document.getElementById("shot");
  await press(shot);
  await type(field("Link"), "example.com/pricing");
  expect(shot.closest("a").getAttribute("href")).toBe("https://example.com/pricing");
  expect(field("Link").value).toBe("https://example.com/pricing");
  await type(field("Link"), "about.html");
  expect(shot.closest("a").getAttribute("href")).toBe("about.html");
  expect(labels(clay)).toEqual(["Link image", "Link image"]);
});

test("a dropped picture copies the nearest image's row but not its link", async () => {
  const clay = await boot(`
<main editable="blocks">
  <p class="body" id="first">First words</p>
  <p class="art"><a href="https://x.test/" id="lnk"><img id="pic" src="a.png" width="600" height="300" alt="A"></a></p>
  <p class="body" id="second">Second words</p>
</main>
`);
  stubStore(clay);
  const second = document.getElementById("second");
  await drop(second, [photo()]);
  const made = next(second);
  expect(made.className).toBe("art");
  expect(made.querySelector("img").getAttribute("src")).toBe(NEW);
  expect(made.querySelector("img").getAttribute("width")).toBe("600");
  expect(made.querySelector("a")).toBe(null);
  expect(document.getElementById("lnk").getAttribute("href")).toBe("https://x.test/");
});
