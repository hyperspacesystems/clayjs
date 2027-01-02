/**
 * @jest-environment jsdom
 */
// The Slides screen as a whole (src/slides/app.js): the commands, the keys, the slides at the side, the notes,
// the panels and the clipboard, on a deck that is saved from its edits. What a person can lose here: something
// they made, a key that does another thing than they meant, or what the editor draws getting into their file.
import { jest } from "@jest/globals";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { readThings, thingsOut } from "../../../src/slides/clipboard.js";
import "../../helpers/simple-fetch.js";
import { closeRooms, roomOf } from "../../helpers/deck-room.js";
import { LATER } from "../../../src/slides/app.js";
import { PARTS, box, clipboard, fillBrowser, press, settle, slide, startEditor, type } from "../../helpers/slides-app.js";

const TWO = slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "First <b>words</b>") + box("two", "b", "left:50%;top:50%;width:20%;height:10%", "Second")) + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "On the next one"));

beforeAll(fillBrowser);
let app = null;
let deck = null;
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = (slides = TWO, attributes = "") => (({ app, deck } = startEditor(slides, attributes)), app);
const things = (id = app.stage.now) => inOrder(deck.view().slides[id].objs);
const saved = () => deck.serialize({ purpose: "save" });

test("starts on the first slide, with every part of the screen", () => {
  start();
  expect(app.stage.now).toBe("s1");
  expect(app.frame.part("toolbar").button("undo")).toBeTruthy();
  expect(app.list.host.children).toHaveLength(2);
  expect(app.frame.part("status").el.textContent).toContain("1 of 2");
});

// Bug it catches: New, Duplicate and Download copy are only under the gear, and people look in File.
test("File begins with what the page's menu has for the whole file", async () => {
  const before = window.clay;
  const made = jest.fn();
  window.clay = { ...before, menu: { fileItems: () => [{ id: "clay.new", label: "New talk", run: made }, { type: "separator" }, { id: "clay.download", label: "Download copy", run() {} }] } };
  try {
    start();
    app.frame.topRoot.querySelector('[data-top-menu="file"]').click();
    await settle(3);
    const rows = [...app.frame.topRoot.querySelectorAll('[role="menu"] [data-menu-item]')].map((el) => el.getAttribute("data-menu-item"));
    expect(rows).toEqual(["clay.new", "clay.download", "pdf", "clean-copy", "print", "print-notes"]);
    app.frame.topRoot.querySelector('[data-menu-item="clay.new"]').click();
    expect(made).toHaveBeenCalledTimes(1);
  } finally {
    window.clay = before;
  }
});

test("a new text box takes words, and one that is left empty goes away", async () => {
  start();
  app.commands.run("text-box");
  type("Hello");
  press("Escape");
  const [id, made] = things().at(-1);
  expect(Object.values(made.paras)[0].text).toBe("Hello");
  expect(app.stage.selection.ids()).toEqual([id]);
  expect(app.stage.hasFocus).toBe(true);
  app.commands.run("text-box");
  press("Escape");
  expect(things()).toHaveLength(3);
});

// Bug it catches: a list nobody wrote in, or the empty point at its end, is a lonely dot on paper.
test("on paper a point with no words has no dot, and a point with a line break keeps its own", () => {
  const point = (id, pos, words) => '<p data-id="' + id + '" data-pos="' + pos + '" data-list="bullet">' + words + "</p>";
  start(slide("s1", "a", '<div class="obj" data-id="one" data-pos="a" data-kind="box" style="left:5%">' + point("p1", "a", "Our oven<br>is new") + point("p2", "b", "") + "</div>"));
  window.dispatchEvent(new Event("beforeprint"));
  const points = [...app.stage.elementOf("one").children];
  expect(points.map((el) => [el.textContent, el.hasAttribute("slides-blank")])).toEqual([["Our ovenis new", false], ["", true]]);
  expect([...document.querySelectorAll("style")].map((el) => el.textContent).join("")).toMatch(/@media print \{ \[slides-blank\]::before \{ content: none/);
});

// Bug it catches: the window gets smaller, the slide with it, and the status line goes on saying the size from before.
test("the status line says how large the slide is after the window changed", async () => {
  const told = [];
  window.ResizeObserver = class {
    constructor(tell) {
      told.push(tell);
    }
    observe() {}
    disconnect() {}
  };
  const room = (width) => ["clientWidth", "clientHeight"].map((name) => jest.spyOn(Element.prototype, name, "get").mockReturnValue(width));
  const size = async () => {
    for (const tell of told) tell([]);
    await Promise.resolve();
    return Number(/(\d+)%/.exec(app.frame.part("status").el.textContent)[1]);
  };
  try {
    room(2000);
    start();
    const before = await size();
    room(1400);
    const after = await size();
    expect([before, after]).toEqual([before, Math.round(app.stage.scale * 100)]);
    expect(after).toBeLessThan(before);
  } finally {
    delete window.ResizeObserver;
    jest.restoreAllMocks();
  }
});

test("keys belong to the words while somebody types, and to the chosen things after that", () => {
  start();
  app.stage.openText("one", "end");
  expect(press("Backspace").defaultPrevented).toBe(false);
  expect(press("a", { ctrlKey: true }).defaultPrevented).toBe(false);
  expect(app.stage.selection.ids()).toEqual(["one"]);
  press("Escape");
  press("Delete");
  expect(things().map(([id]) => id)).toEqual(["two"]);
  press("Delete");
  expect(things().map(([id]) => id)).toEqual(["two"]);
});

// Bug it catches: with no box of words open any more, or with the keys on nothing, Backspace takes the whole box.
test("Backspace after a press beside the slide leaves the box somebody types in", () => {
  start();
  app.stage.openText("one", "end");
  document.activeElement.blur();
  press("Backspace", {}, document.body);
  expect(things().map(([id]) => id)).toEqual(["one", "two"]);
});

test("the tool for a text box, pressed twice, leaves one box", () => {
  start();
  app.commands.run("text-box");
  app.commands.run("text-box");
  expect(things()).toHaveLength(3);
  type("Here");
  press("Escape");
  expect(things().map(([, { paras }]) => Object.values(paras)[0].text)).toEqual(["First words", "Second", "Here"]);
});

test("an arrow key that is held down is one step to undo", () => {
  start();
  app.stage.selection.set(["two"]);
  const before = things()[1][1].props.x;
  for (let n = 0; n < 5; n++) press("ArrowRight");
  expect(things()[1][1].props.x).toBeGreaterThan(before);
  app.commands.run("undo");
  expect(things()[1][1].props.x).toBe(before);
  expect(app.commands.can("undo")).toBe(false);
});

test("with nothing chosen, the arrows go from slide to slide, and an undo shows the slide it changed", () => {
  start();
  app.stage.focus();
  press("ArrowDown");
  expect(app.stage.now).toBe("s2");
  app.commands.run("delete-slide");
  expect(app.stage.now).toBe("s1");
  app.commands.run("undo");
  expect(app.stage.now).toBe("s2");
  expect(app.list.host.children).toHaveLength(2);
});

test("notes are typed in under the slide, and are in it, hidden", () => {
  start();
  const { field } = app.notes;
  field.focus();
  type("Say hello first");
  const [, notes] = Object.entries(deck.view().slides.s1.objs).find(([id]) => id === "s1-notes");
  expect(notes.props).toMatchObject({ tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" });
  expect(field.textContent).toBe("Say hello first");
  type(", then wait");
  app.stage.show("s2");
  expect(field.textContent).toBe("");
  app.stage.show("s1");
  expect(field.textContent).toBe("Say hello first, then wait");
  expect(saved()).toContain('hidden=""><p');
  app.commands.run("undo");
  expect(field.textContent).toBe("Say hello first");
  app.commands.run("undo");
  expect(field.textContent).toBe("");
});

// Bug it catches: a presentation that shows its notes to readers, and a field that says they don't see them.
test("the empty notes field says who sees the notes", () => {
  start();
  const said = () => app.notes.field.getAttribute("aria-placeholder");
  expect(said()).toMatch(/Readers don't see them, but they stay in the file/);
  deck.edit({ t: "set", props: { "@data-notes": "shown" } });
  expect(said()).toBe("Add speaker notes.");
});

// Bugs it catches: an AI gives a slide a name of sixty letters, and no note on it is ever saved. And a note that is longer
// than a room takes at once, or such a line in a list written by hand, is not saved, but stays there as if it was.
test("notes are saved on a slide with a long name, and words that are not saved are not on the screen", async () => {
  const STEPS = '<ol class="steps" data-id="u1" data-pos="a"><li>Open at eight</li></ol><p data-id="u2" data-pos="b">Ring <img alt="" src="bell.png"></p>';
  start(slide("s".repeat(64), "a", "") + slide("s2", "b", '<div class="obj" data-id="b1" data-pos="a" data-kind="box" style="left:6%;top:10%;width:60%">' + STEPS + "</div>"));
  app.notes.field.focus();
  type("Say hello");
  expect(saved()).toContain("Say hello");
  app.stage.leaveText();
  app.notes.field.blur();
  const live = roomOf(saved()).client();
  await deck.join(live);
  app.stage.show("s2");
  app.notes.field.focus();
  type("N".repeat(live.largest + 200));
  app.stage.leaveText();
  expect([app.notes.field.textContent.slice(0, 20), saved().includes("NNN")]).toEqual(["", false]);
  for (const [para, html] of [["u1", "<li>" + "N".repeat(live.largest + 200) + "</li>"], ["u2", "NNN <p>NNN</p>"]]) {
    app.stage.openText("b1", "end");
    const line = app.view.elementOf({ slide: "s2", obj: "b1", para });
    const before = line.innerHTML;
    line.innerHTML = html;
    line.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    expect(line.innerHTML.slice(0, 200)).toBe(before);
    app.stage.leaveText();
  }
});

// Bug it catches: an AI calls a box that everybody sees "s1-notes". The field for the speaker notes shows that box, and
// what the speaker writes there for themselves is on the slide.
test("speaker notes are never in a thing that shows, whatever that thing is called", () => {
  const box = '<div class="obj" data-id="s1-notes" data-pos="a" data-kind="box" style="left:6%;top:70%;width:60%"><p data-id="q1" data-pos="a">Notes for you</p></div>';
  start(slide("s1", "a", box));
  expect(app.notes.field.textContent).toBe("");
  app.notes.field.focus();
  type("Not the price");
  const [thing, notes] = ["box", "notes"].map((kind) => new DOMParser().parseFromString(saved(), "text/html").querySelector('section > [data-kind="' + kind + '"]'));
  expect([thing.textContent, notes.textContent, notes.hidden]).toEqual(["Notes for you", "Not the price", true]);
});

// Bug it catches: a coworker deletes a slide while somebody writes its notes, and the end of the sentence is in the
// notes of the next slide.
test("when the slide of the notes goes away, nobody types in another slide's notes before they go there", () => {
  start();
  app.notes.field.focus();
  type("Old");
  deck.edit({ t: "del", slide: "s1" });
  expect(app.stage.now).toBe("s2");
  expect(app.notes.field.textContent).toBe("");
  expect([app.typing.place, document.activeElement]).toEqual([null, document.body]);
  app.notes.field.focus();
  type("Kept");
  expect(app.notes.field.textContent).toBe("Kept");
  expect(saved()).toContain("Kept");
});

test("the list of slides: keys go to a slide, move it, make one and take one away", () => {
  start();
  const rows = () => [...app.list.host.shadowRoot.querySelectorAll("[role=option]")];
  rows()[0].focus();
  rows()[0].click();
  press("ArrowDown", { ctrlKey: true, metaKey: true });
  expect(app.stage.slides()).toEqual(["s2", "s1"]);
  press("ArrowUp");
  expect(app.stage.now).toBe("s2");
  press("Enter");
  expect(app.stage.slides()).toHaveLength(3);
  expect(app.stage.slides()[1]).toBe(app.stage.now);
  press("Delete");
  expect(app.stage.slides()).toEqual(["s2", "s1"]);
  expect(rows().map((row) => row.getAttribute("aria-selected"))).toEqual(["false", "true"]);
});

describe("several slides at once", () => {
  const NAMES = ["s1", "s2", "s3", "s4", "s5"];
  const open = () => start(NAMES.map((id, at) => slide(id, "abcde"[at], box(id + "b", "a", "left:10%;top:10%;width:30%;height:20%", id))).join(""));
  const rows = () => [...app.list.host.shadowRoot.querySelectorAll("[role=option]")];
  const row = (id) => rows().find((one) => one.getAttribute("data-slide") === id);
  const click = (id, more = {}) => row(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ...more }));
  const chosen = () => rows().filter((one) => one.getAttribute("aria-selected") === "true").map((one) => one.getAttribute("data-slide"));
  const order = () => app.stage.slides();
  const words = (id) => things(id).map(([, { paras }]) => Object.values(paras)[0].text).join();
  const skipped = () => order().filter((id) => deck.view().slides[id].props["@data-skip"] === "yes");

  // Bug it catches: the slides that look chosen are not the ones that a command takes.
  test("Shift and Ctrl choose them, the open one is always one of them, and another way to a slide chooses that one alone", () => {
    open();
    click("s2");
    click("s4", { shiftKey: true });
    expect([chosen(), app.stage.now]).toEqual([["s2", "s3", "s4"], "s4"]);
    press("ArrowUp", { shiftKey: true });
    expect([chosen(), app.stage.now]).toEqual([["s2", "s3"], "s3"]);
    click("s5", { ctrlKey: true });
    expect([chosen(), app.stage.now]).toEqual([["s2", "s3", "s5"], "s5"]);
    click("s5", { metaKey: true });
    expect([chosen(), app.stage.now]).toEqual([["s2", "s3"], "s3"]);
    click("s2", { ctrlKey: true });
    click("s3", { ctrlKey: true });
    expect([chosen(), app.stage.now]).toEqual([["s3"], "s3"]);
    press("a", { ctrlKey: true });
    expect([chosen(), app.stage.now]).toEqual([NAMES, "s3"]);
    expect(app.commands.can("delete-slide")).toBe(false);
    press("Escape");
    expect(chosen()).toEqual(["s3"]);
    press("End", { shiftKey: true });
    expect(chosen()).toEqual(["s3", "s4", "s5"]);
    press("ArrowUp");
    expect(chosen()).toEqual(["s4"]);
    click("s1", { shiftKey: true });
    app.stage.selection.set(["s1b"]);
    expect(chosen()).toEqual(["s1"]);
  });

  test("each command is for all of them in one undo step, and its menu says how many", () => {
    open();
    const undo = () => app.commands.run("undo");
    const pick = (...ids) => ids.forEach((id, at) => click(id, { ctrlKey: at > 0 }));
    pick("s2", "s4");
    jest.spyOn(app.frame, "openMenu");
    row("s4").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    const said = app.commands.rows(app.frame.openMenu.mock.calls[0][0].items).map(({ label }) => label);
    expect(said).toEqual(expect.arrayContaining(["New slide", "Delete 2 slides", "Skip 2 slides", "Move 2 slides up"]));
    app.commands.run("skip-slide");
    expect(skipped()).toEqual(["s2", "s4"]);
    undo();
    expect(skipped()).toEqual([]);

    pick("s2", "s4");
    press("ArrowDown", { ctrlKey: true });
    expect(order()).toEqual(["s1", "s3", "s5", "s2", "s4"]);
    expect(chosen()).toEqual(["s2", "s4"]);
    press("ArrowUp", { ctrlKey: true });
    press("ArrowUp", { ctrlKey: true });
    expect(order()).toEqual(["s1", "s2", "s4", "s3", "s5"]);
    for (const _ of "123") undo();
    expect(order()).toEqual(NAMES);

    pick("s2", "s4");
    app.commands.run("animate");
    const into = (name) => app.dock.host.shadowRoot.querySelector('[data-animate="in-' + name + '"]');
    into("fade").click();
    expect(order().map((id) => deck.view().slides[id].props["@data-transition"] ?? null)).toEqual([null, "fade", null, "fade", null]);
    undo();
    expect(order().some((id) => deck.view().slides[id].props["@data-transition"])).toBe(false);

    pick("s1", "s3");
    app.commands.run("duplicate-slide");
    expect(order().map(words)).toEqual(["s1", "s2", "s3", "s1", "s3", "s4", "s5"]);
    expect(chosen()).toEqual(order().slice(3, 5));
    undo();
    expect(order()).toEqual(NAMES);

    pick("s4", "s2");
    app.list.focus();
    const { data } = clipboard("cut");
    expect(order()).toEqual(["s1", "s3", "s5"]);
    press("End");
    clipboard("paste", data);
    expect(order().map(words)).toEqual(["s1", "s3", "s5", "s2", "s4"]);
    undo();
    undo();
    expect(order()).toEqual(NAMES);
  });

  // Bug it catches: a coworker takes one of them away, and the next command does nothing, or is for another slide.
  test("one that goes away is no longer chosen", () => {
    open();
    click("s2");
    click("s4", { shiftKey: true });
    deck.edit({ t: "del", slide: "s3" });
    expect(chosen()).toEqual(["s2", "s4"]);
    press("Delete");
    expect(order()).toEqual(["s1", "s5"]);
  });

  test("a drag takes the others along, and one that is not chosen goes alone", () => {
    open();
    const drag = (id, to) => {
      rows().forEach((one, at) => (one.getBoundingClientRect = () => ({ left: 0, top: at * 40, width: 100, height: 40, right: 100, bottom: at * 40 + 40 })));
      const at = order().indexOf(id) * 40 + 20;
      for (const [type, y] of [["pointerdown", at], ["pointermove", to * 40], ["pointerup", to * 40]]) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: 50, clientY: y, button: 0 });
        row(id).dispatchEvent(Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" } }));
      }
    };
    click("s1");
    click("s3", { ctrlKey: true });
    drag("s3", 4);
    expect(order()).toEqual(["s2", "s4", "s1", "s3", "s5"]);
    expect(chosen()).toEqual(["s1", "s3"]);
    drag("s2", 5);
    expect(order()).toEqual(["s4", "s1", "s3", "s5", "s2"]);
  });
});

test("nothing the editor puts on the page gets into the file", async () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "", ' data-role="title"') + box("two", "b", "left:50%;top:50%;width:20%;height:10%", "Second")));
  const before = saved();
  app.stage.selection.set(["one", "two"]);
  app.stage.openText("two", "all");
  app.commands.run("format");
  await settle();
  app.stage.elementOf("one").setAttribute("style", "left:77%");
  expect(document.querySelector("[slides-prompt]")).toBeTruthy();
  expect(saved()).toBe(before);
  expect(saved()).not.toMatch(/slides-|contenteditable|tabindex|aria-|77%/);
});

test("copied things come back beside the first ones, and in another deck without what could run there", () => {
  start();
  app.stage.selection.set(["one", "two"]);
  const { data } = clipboard("copy");
  expect(data["text/plain"]).toBe("First words\nSecond");
  clipboard("paste", data);
  clipboard("paste", data);
  expect(things()).toHaveLength(6);
  expect(things().slice(0, 4).map(([, { props }]) => props.x)).toEqual([10, 50, 12, 52]);
  expect(new Set(things().map(([, { props }]) => props.x + "/" + props.y)).size).toBe(6);
  expect(app.stage.selection.ids()).toEqual(things().slice(4).map(([id]) => id));

  const bad = thingsOut([["x", { props: { tag: "div", "@class": "obj", "@data-kind": "box", "@onclick": "steal()", "css:background": "url(https://bad.example/x)", x: 1, y: 1, w: 9, pos: "a" }, paras: { p: { props: { tag: "p", pos: "a" }, text: "Go", marks: [[2, { a: "javascript:steal()" }]] } } }], ["y", { props: { tag: "img", "@class": "obj", "@data-kind": "image", "@src": "javascript:steal()", x: 1, y: 1, w: 9, h: 9, pos: "b" } }]]);
  const read = readThings(bad);
  expect(JSON.stringify(read)).not.toMatch(/steal|bad\.example/);
  expect(Object.values(read.slides[0][1].objs)[0].paras.p.text).toBe("Go");
});

const AWAY = slide("s1", "a",
  box("one", "a", "left:10%;top:10%;width:30%;height:20%", 'See <a href="about.html">about us</a> now') +
  box("two", "b", "left:50%;top:10%;width:30%;height:20%", 'A <span class="hi">word</span> here') +
  '<div class="obj" data-id="list" data-pos="c" data-kind="box" style="left:10%;top:50%;width:30%"><ul data-id="u" data-pos="a"><li>Alpha</li><li>Beta <a href="b.html">two</a></li></ul></div>' +
  '<img class="obj" data-id="pic" data-pos="d" data-kind="image" src="/_/uploads/deck/dog.png" alt="A dog" style="left:50%;top:50%;width:20%;height:20%">' +
  '<div data-id="s1-notes" data-pos="~" data-kind="notes" data-nosnippet hidden><p data-id="n1" data-pos="a">Say this</p></div>' +
  '<div data-id="c1" data-pos="~" data-kind="comment" data-nosnippet hidden><p data-id="c1p" data-pos="a">Between us</p></div>' +
  '<aside hidden><p>An AI wrote this</p></aside>');

// Bug it catches: private notes in the file of a client, or in the hands of any page that somebody pastes the slide in.
test("a slide goes to another deck with its links, lists and picture, and its notes and comments stay", () => {
  start(AWAY);
  app.list.focus();
  const { data } = clipboard("copy");
  expect(JSON.stringify(data)).not.toMatch(/Between us|Say this|An AI wrote/);
  const texts = (id) => things(id).filter(([, { paras }]) => paras).map(([, { paras }]) => inOrder(paras).map(([, { text }]) => text));

  const into = (html) => {
    app.dispose();
    start();
    const notice = jest.spyOn(app.frame.notice, "show");
    clipboard("paste", { ...data, "text/html": html });
    return { now: app.stage.now, notice };
  };
  const near = into(data["text/html"]);
  expect(near.now).not.toBe("s1");
  expect(texts()).toEqual([["See about us now"], ["A word here"], ["Alpha", "Beta two"]]);
  expect(saved()).toContain('<a href="b.html">two</a>');
  expect(saved()).toContain('<a href="about.html">about us</a>');
  expect(saved()).toContain('src="/_/uploads/deck/dog.png"');
  expect(near.notice.mock.calls).toEqual([[expect.stringMatching(/^Speaker notes/)]]);

  // Safari gives what comes from another site without its addresses and its percents, and leaves attributes.
  into(data["text/html"].replace(/(?<=data-clay-slides="[^"]*">).*(?=<\/div>$)/s, "<p>See about us now</p>"));
  expect(saved()).toContain('src="/_/uploads/deck/dog.png"');
  expect(texts()[2]).toEqual(["Alpha", "Beta two"]);

  const from = (page) => data["text/html"].replace(location.origin + location.pathname, page);
  into(from("https://ada.example/deck"));
  expect(saved()).toContain('src="https://ada.example/_/uploads/deck/dog.png"');
  const far = into(from("http://talks.htmlclay.localhost:1212/deck.html"));
  expect(saved()).not.toContain("dog.png");
  expect(far.notice).toHaveBeenCalledTimes(1);
});

// Bug it catches: a slide that somebody moves with Cut and Paste loses what coworkers said about it.
test("a slide that is cut and pasted keeps its comments, and a second paste of it has none", () => {
  start(AWAY + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "Next")));
  const comments = () => saved().match(/Between us/g)?.length ?? 0;
  app.list.focus();
  const { data } = clipboard("cut");
  expect([app.stage.slides().length, comments()]).toEqual([1, 0]);
  expect(JSON.stringify(data)).not.toContain("Between us");
  clipboard("paste", data);
  expect([app.stage.slides().length, comments()]).toEqual([2, 1]);
  clipboard("paste", data);
  expect([app.stage.slides().length, comments()]).toEqual([3, 1]);
  clipboard("cut");
  app.commands.run("undo");
  clipboard("paste", data);
  expect(comments()).toBe(1);
});

// Bugs they catch: a paste that is taken back takes the comments with it for good, and in another presentation nobody
// hears that they stayed behind.
test("the comments of a cut slide come with the paste that stays, and another presentation says that they did not", () => {
  start(AWAY + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "Next")));
  const comments = () => saved().match(/Between us/g)?.length ?? 0;
  app.list.focus();
  const { data } = clipboard("cut");
  clipboard("paste", data);
  app.commands.run("undo");
  expect(comments()).toBe(0);
  app.list.focus();
  clipboard("paste", data);
  clipboard("paste", data);
  expect([app.stage.slides().length, comments()]).toEqual([3, 1]);
  app.dispose();
  start();
  const notice = jest.spyOn(app.frame.notice, "show");
  clipboard("paste", data);
  expect(notice.mock.calls).toEqual([[expect.stringMatching(/comments/)]]);
});

// Bug it catches: an AI agent or a coworker writes notes for the slide that shows. The field stays empty, and the first
// letter that somebody types there takes those notes out.
test("notes that come from elsewhere show at once, and what is typed goes on with them", () => {
  start();
  const { field } = app.notes;
  field.focus();
  const value = { props: { tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }, paras: { n1: { props: { tag: "p", pos: "a" }, text: "Greet everyone", marks: [] } } };
  deck.edit({ t: "add", slide: "s1", obj: "theirs", value });
  expect(field.textContent).toBe("Greet everyone");
  type(" first");
  expect([field.textContent, Object.keys(deck.view().slides.s1.objs).filter((id) => id.endsWith("notes"))]).toEqual(["Greet everyone first", []]);
  expect(deck.view().slides.s1.objs.theirs.paras.n1.text).toBe("Greet everyone first");
});

// Bug it catches: a room takes no edit over 3 MB, so a large photo that somebody cuts is gone. No paste and no undo brings
// it back.
test("what a room could not take back is not cut", () => {
  start();
  const notice = jest.spyOn(app.frame.notice, "show");
  const takes = jest.spyOn(deck, "takes").mockReturnValue(false);
  app.list.focus();
  expect(clipboard("cut").data).toEqual({});
  app.stage.selection.set(["one"]);
  app.stage.focus();
  expect(clipboard("cut").data).toEqual({});
  expect([takes.mock.calls.length, app.stage.slides().length, things().length, notice.mock.calls.length]).toEqual([2, 2, 2, 2]);
  takes.mockRestore();
});

// Bug it catches: a line with a picture in it is over 3 MB. Somebody cuts it, says that Undo need not bring it back, and the
// paste has the words alone.
test("a line that a room could not take back is not cut, and nobody is asked to let it go", async () => {
  start(slide("s1", "a", '<div class="obj" data-id="one" data-pos="a" data-kind="box" style="left:5%"><p data-id="p1" data-pos="a">Our oven</p><p data-id="p2" data-pos="b"><img src="data:image/png;base64,' + "A".repeat(9000) + '"> is new</p><p data-id="p3" data-pos="c">Buy it</p></div>'));
  const room = roomOf(saved());
  await deck.join(room.client());
  const notice = app.frame.topRoot.querySelector("[data-slides-notice]");
  app.stage.openText("one", "end");
  const box = app.view.elementOf({ slide: "s1", obj: "one" });
  getSelection().setBaseAndExtent(box.querySelector("p").firstChild, 0, box.querySelector("p:last-of-type").firstChild, 6);
  document.dispatchEvent(new Event("selectionchange"));
  clipboard("cut");
  expect([saved().includes("A".repeat(9000)), notice.hidden, notice.querySelector("[data-slides-notice-action]").hidden]).toEqual([true, false, true]);
  await closeRooms();
});

// Bug it catches: a photo that is too large for a room is deleted, and no undo brings it back. Nobody was told.
test("what Undo could not bring back goes only when somebody says so", async () => {
  const photo = (size) => '<img class="obj" data-id="photo" data-pos="c" src="data:image/png;base64,' + "A".repeat(size) + '" style="left:5%">';
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:20%;height:20%", "First") + photo(9000)));
  const room = roomOf(saved());
  await deck.join(room.client());
  const notice = app.frame.topRoot.querySelector("[data-slides-notice]");
  const ids = () => things().map(([id]) => id);
  app.stage.selection.set(["photo"]);
  app.stage.focus();
  press("Delete");
  expect([ids(), notice.hidden]).toEqual([["one", "photo"], false]);
  // Somebody who goes on with something else is not asked any more.
  app.stage.selection.set(["one"]);
  press("ArrowRight");
  expect(notice.hidden).toBe(true);
  app.commands.run("undo");
  app.stage.selection.set(["photo"]);
  press("Delete");
  notice.querySelector("[data-slides-notice-action]").click();
  expect([ids(), notice.hidden, deck.canUndo()]).toEqual([["one"], true, false]);
  await closeRooms();
});

// Bugs they catch: a slide from a page that says it is this app has a link that lies over the whole page, and a list in
// a cell comes in as an empty cell.
test("a slide from elsewhere shows nothing outside of itself, and has the words of a list in a cell", () => {
  start(slide("s1", "a", '<table class="obj" data-id="t" data-pos="a" data-kind="table" style="left:10%;top:10%;width:50%"><tr><td>Ana</td><td><ul><li>Flour</li><li><b>Bank</b></li></ul></td></tr></table>', ' style="background:#223344;overflow:visible;z-index:9;position:fixed"'));
  app.list.focus();
  const { data } = clipboard("copy");
  app.dispose();
  start();
  clipboard("paste", data);
  const { props } = app.stage.slide();
  expect(Object.keys(props).filter((name) => name.startsWith("css:"))).toEqual(["css:background"]);
  expect(saved()).toContain("<td>Flour<br><b>Bank</b></td>");
});

// Bug it catches: private notes in a mail, or in a box of words.
test("a copied slide that is pasted as words says nothing of its notes", () => {
  start(AWAY);
  app.list.focus();
  const { data } = clipboard("copy");
  expect(data["text/plain"]).not.toContain("Say this");
  app.stage.openText("two", "end");
  clipboard("paste", data);
  expect(JSON.stringify(things().find(([id]) => id === "two"))).not.toContain("Say this");
  app.dispose();
  start(slide("s1", "a", '<div class="obj" data-id="odd" data-pos="e" style="left:1%"><i>Odd</i><!-- An AI wrote this --><aside hidden>An AI wrote this</aside></div><table class="obj" data-id="grid" data-pos="f"><tr><td>Ours<aside data-kind="notes">An AI wrote this</aside></td></tr></table>'));
  app.list.focus();
  const { "text/html": html, ...rest } = clipboard("copy").data;
  expect([html.includes("<i>Odd</i>"), (html + JSON.stringify(rest)).includes("An AI wrote")]).toEqual([true, false]);
});

// Safari gives no paste to a page that did not say it takes one, unless words are being edited.
test("Copy, Cut and Paste are offered for a chosen thing and for a slide, and are the browser's for words", () => {
  start();
  const offered = () => ["beforecopy", "beforecut", "beforepaste"].map((kind) => clipboard(kind).event.defaultPrevented);
  app.stage.focus();
  expect(offered()).toEqual([false, false, true]);
  app.stage.selection.set(["one"]);
  expect(offered()).toEqual([true, true, true]);
  app.list.focus();
  expect(offered()).toEqual([true, true, true]);
  app.stage.openText("one", "end");
  expect(offered()).toEqual([false, false, false]);
});

test("a cut leaves a locked thing where it is", () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "One", ' data-lock="yes"') + box("two", "b", "left:50%;top:50%;width:20%;height:10%", "Two")));
  app.commands.run("select-all");
  app.stage.selection.set(["one", "two"]);
  const { data } = clipboard("cut");
  expect(data["text/plain"]).toBe("Two");
  expect(things().map(([id]) => id)).toEqual(["one"]);
});

test("pasted words go in the empty box that is chosen, else in a box of their own", () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "", ' data-role="title"')));
  app.stage.selection.set(["one"]);
  clipboard("paste", { "text/plain": "A title" });
  expect(Object.values(things()[0][1].paras).map(({ text }) => text)).toEqual(["A title"]);
  press("Escape");
  clipboard("paste", { "text/html": "<p>One</p><ul><li>Two</li></ul>", "text/plain": "One\nTwo" });
  const [, made] = things()[1];
  expect(inOrder(made.paras).map(([, { text, props }]) => [text, props["@data-list"]])).toEqual([["One", undefined], ["Two", "bullet"]]);
});

test("a duplicated slide has the notes and none of the comments, and a slide that is cut and pasted has both", () => {
  const ABOUT = '<div data-id="c1" data-pos="~" data-kind="comment" data-nosnippet data-on="one" hidden><p data-id="c1p" data-pos="a">Is this right?</p></div>';
  const NOTES = '<div data-id="s1-notes" data-pos="~" data-kind="notes" data-nosnippet hidden><p data-id="n1" data-pos="a">Say this</p></div>';
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "One") + NOTES + ABOUT) + slide("s2", "b"));
  const kinds = (id) => Object.values(deck.view().slides[id].objs).map(({ props }) => props["@data-kind"]).filter((kind) => ["notes", "comment"].includes(kind)).sort();
  app.commands.run("duplicate-slide");
  expect([kinds("s1"), kinds(app.stage.now)]).toEqual([["comment", "notes"], ["notes"]]);
  app.stage.show("s1");
  app.list.focus();
  const { data } = clipboard("cut");
  clipboard("paste", data);
  expect(kinds(app.stage.now)).toEqual(["comment", "notes"]);
});

test("a slide is copied from the list of slides with its notes", () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "One") + '<div data-id="s1-notes" data-pos="~" data-kind="notes" data-nosnippet hidden><p data-id="n1" data-pos="a">Say this</p></div>'));
  app.list.focus();
  const { data } = clipboard("copy");
  clipboard("paste", data);
  const [, copy] = app.stage.slides();
  expect(app.stage.now).toBe(copy);
  expect(Object.values(deck.view().slides[copy].objs[copy + "-notes"].paras)[0].text).toBe("Say this");
});

test("the look of words: a change on a chosen box is for all of it, and one on chosen words is for them", async () => {
  start();
  app.stage.selection.set(["one"]);
  app.commands.run("bold");
  expect(things()[0][1].paras.onep.marks).toEqual([[11, { b: "" }]]);
  app.commands.run("bold");
  expect(things()[0][1].paras.onep.marks.every(([, look]) => look.b === undefined)).toBe(true);
  app.look.setWords("size", 64);
  expect(things()[0][1].props["css:font-size"]).toBe("5cqw");
  expect(app.look.read().size).toBe(64);
  app.stage.openText("one", { anchor: { slide: "s1", obj: "one", para: "onep", at: 0 }, focus: { slide: "s1", obj: "one", para: "onep", at: 5 } });
  app.look.setWords("color", "var(--slide-accent)");
  expect(things()[0][1].paras.onep.marks).toEqual([[5, { "css:color": "var(--slide-accent)" }], [6, {}]]);
  app.look.setWords("size", 32);
  press("Escape");
  app.look.setWords("size", 48);
  expect(JSON.stringify(things()[0][1].paras)).not.toContain("font-size");
  app.look.clear();
  expect(things()[0][1].paras.onep.marks.length).toBeLessThan(2);
});

// Chrome and Safari put the caret at the start of a box that gets the keys back. jsdom leaves it, so this does it.
test("words that were chosen are still chosen after a dialog had the keys", () => {
  start();
  const at = (n) => ({ slide: "s1", obj: "one", para: "onep", at: n });
  app.stage.openText("one", { anchor: at(6), focus: at(11) });
  document.dispatchEvent(new Event("selectionchange"));
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  getSelection().removeAllRanges();
  document.dispatchEvent(new Event("selectionchange"));
  const host = app.stage.elementOf("one");
  host.addEventListener("focus", () => getSelection().collapse(host.firstChild, 0), { once: true });
  app.typing.focus();
  app.look.setWords("color", "#AA2200");
  expect(things()[0][1].paras.onep.marks.at(-1)).toEqual([5, { b: "", "css:color": "#AA2200" }]);
});

test("a link is on the chosen words, and with the caret in it the whole link can be changed", () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", 'See <a href="https://a.example/">our <b>new</b> page</a> today')));
  const at = (n) => ({ anchor: { slide: "s1", obj: "one", para: "onep", at: n } });
  app.stage.openText("one", at(6));
  document.dispatchEvent(new Event("selectionchange"));
  const [{ from, to }] = app.look.linkRanges();
  expect([from, to]).toEqual([4, 16]);
  app.look.setLink("https://b.example/", app.look.linkRanges());
  expect(saved()).not.toContain("a.example");
  app.typing.open(app.stage.elementOf("one"), { slide: "s1", obj: "one" }, at(1));
  expect(app.look.linkRanges()).toEqual([]);
});

test("numbers in the panel move and size what is chosen, and not what is locked", async () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "One", ' data-lock="yes"') + box("two", "b", "left:50%;top:50%;width:20%;height:10%", "Two")));
  app.stage.selection.set(["two"]);
  app.commands.run("format");
  const field = (name) => app.dock.root.querySelector("[data-place-" + name + "]");
  const enter = (name, value) => {
    field(name).value = value;
    field(name).dispatchEvent(new Event("input"));
    field(name).dispatchEvent(new Event("change"));
  };
  expect([field("x").value, field("w").value]).toEqual(["640", "256"]);
  enter("x", "128");
  expect(things()[1][1].props.x).toBe(10);
  enter("opacity", "50%");
  expect(things()[1][1].props["css:opacity"]).toBe("0.5");
  enter("w", "wide");
  expect(field("w").value).toBe("256");
  // Enter in a field that nobody changed leaves the part of a pixel that it does not show.
  deck.edit({ t: "set", slide: "s1", obj: "two", props: { x: 10.04 } });
  await settle();
  expect(field("x").value).toBe("129");
  field("x").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(things()[1][1].props.x).toBe(10.04);
  app.stage.selection.set(["one"]);
  await settle();
  enter("x", "5");
  expect(things()[0][1].props.x).toBe(10);
});

// Bugs it catches: somebody wants to add a word to a title that is there. Their second click does nothing, End goes to the
// last slide, and what they type next is nowhere. Or every drag of a chosen box ends with a caret in its words.
test("a second click goes into the words of a box, and Home and End go to their start and their end", () => {
  start();
  const at = (x, y) => ({ clientX: x * app.stage.scale, clientY: y * app.stage.scale, bubbles: true, composed: true, cancelable: true });
  const click = (from, to = from) => {
    const words = app.stage.elementOf("one").firstElementChild;
    words.dispatchEvent(new MouseEvent("pointerdown", at(...from)));
    window.dispatchEvent(new MouseEvent("pointerup", at(...to)));
    words.dispatchEvent(new MouseEvent("click", at(...to)));
  };
  const words = () => app.stage.elementOf("one").textContent;
  click([200, 100]);
  expect([app.stage.selection.ids(), app.typing.place]).toEqual([["one"], null]);
  click([200, 100], [260, 130]);
  expect(app.typing.place).toBeNull();
  click([200, 100]);
  expect(app.typing.place?.obj).toBe("one");
  type("!");
  expect(words()).toBe("First words!");

  press("Escape");
  press("Home");
  type("My ");
  press("Escape");
  press("End");
  type("?");
  expect([words(), app.stage.now]).toEqual(["My First words!?", "s1"]);
  press("Escape");
  press("Enter");
  type(".");
  expect(words()).toBe("My First words!?.");
  press("Escape");
  press("N");
  expect(getSelection().toString()).toBe("My First words!?.");
});

// Bug it catches: somebody gives the file a name, clicks on a slide and picks an emoji, and it is in the name of the file.
test("when the slide gets the keys, no caret stays in a field beside it", () => {
  start();
  const name = document.body.appendChild(document.createElement("span"));
  name.contentEditable = "true";
  name.textContent = "Plan";
  getSelection().collapse(name.firstChild, 4);
  app.stage.focus();
  expect(getSelection().rangeCount).toBe(0);
  name.remove();
});

test("what somebody types in the panel is for the thing they typed it for, also when a press on another one ends it", async () => {
  const image = (id, pos, x) => '<img class="obj" data-id="' + id + '" data-pos="' + pos + '" data-kind="image" src="https://a.example/' + id + '.png" alt="old ' + id + '" style="left:' + x + '%;top:10%;width:20%;height:20%">';
  start(slide("s1", "a", image("pa", "a", 10) + image("pb", "b", 50)));
  app.stage.selection.set(["pa"]);
  app.commands.run("format");
  await settle();
  const field = (name) => app.dock.root.querySelector("[data-place-" + name + "]");
  const alts = () => things().map(([, { props }]) => props["@alt"]);
  // A browser: the press, then what it chooses, then the field loses the keys.
  const pressOn = async (id, name) => {
    app.stage.elementOf(id).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
    app.stage.selection.set([id]);
    await settle();
    field(name).dispatchEvent(new Event("change"));
    field(name).blur();
    await settle();
  };

  field("alt").focus();
  for (const words of ["A", "A d", "A dog"]) {
    field("alt").value = words;
    field("alt").dispatchEvent(new Event("input"));
  }
  expect(saved()).toContain('alt="A dog"');
  await pressOn("pb", "alt");
  expect(alts()).toEqual(["A dog", "old pb"]);
  expect(field("alt").value).toBe("old pb");

  field("w").focus();
  field("w").value = "640";
  field("w").dispatchEvent(new Event("input"));
  await pressOn("pa", "w");
  expect(things().map(([, { props }]) => props.w)).toEqual([20, 50]);
  expect(field("w").value).toBe("256");

  app.commands.run("undo");
  app.commands.run("undo");
  expect(alts()).toEqual(["old pa", "old pb"]);
});

test("another layout keeps the words, and a theme is saved in the deck", () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:30%;height:20%", "Title", ' data-role="title"'), ' data-layout="title"'));
  app.commands.run("new-slide");
  expect(app.stage.slide().props["@data-layout"]).toBe("title-body");
  app.commands.run("theme");
  const card = app.dock.root.querySelector('[data-theme-card="night"]');
  expect(card.style.background).toBe("rgb(18, 21, 28)");
  card.click();
  expect(saved()).toMatch(/data-theme="night"[^>]*--slide-bg/);
});

test("what another tab wrote in the page is what the editor goes on with", () => {
  start();
  app.stage.openText("one", "end");
  const root = document.querySelector("[deck]");
  root.querySelector("main").outerHTML = '<main class="deck">' + slide("s9", "a", box("nine", "a", "left:1%;top:1%;width:9%;height:9%", "Theirs")) + "</main>";
  app.reread();
  expect(app.stage.now).toBe("s9");
  app.stage.openText("nine", "end");
  type("!");
  expect(saved()).toContain("Theirs!");
  expect(root.querySelectorAll("[slides-own]")).toHaveLength(1);
  // Bug it catches: after another presentation was opened, Undo said that somebody had changed this one.
  expect(app.commands.can("undo")).toBe(true);
  app.reread({ another: true });
  expect(["undo", "redo"].map((id) => app.commands.can(id))).toEqual([false, false]);
});

describe("pictures", () => {
  const RealImage = globalThis.Image;
  beforeAll(() => {
    URL.createObjectURL = () => "blob:one";
    URL.revokeObjectURL = () => {};
    globalThis.Image = class {
      naturalWidth = 800;
      naturalHeight = 400;
      set src(_) { setTimeout(() => this.onload()); }
    };
  });
  afterAll(() => (globalThis.Image = RealImage));
  const file = () => new File(["x"], "a.png", { type: "image/png" });
  const PLACE = slide("s1", "a", '<div class="obj" data-id="pic" data-pos="a" data-kind="box" data-role="picture" style="left:10%;top:10%;width:80%;min-height:80%"></div>');

  test("one goes in the empty picture box that is chosen, and the slide keeps it when the host has no uploads", async () => {
    start(PLACE);
    app.stage.selection.set(["pic"]);
    await app.transfer.addPictures([file()]);
    const [[, { props }], ...others] = things();
    expect(others).toHaveLength(0);
    expect(props).toMatchObject({ tag: "img", "@data-kind": "image", "@data-role": "picture", x: 10, w: 80 });
    expect(props["@src"]).toMatch(/^data:image\/png/);
    app.commands.run("undo");
    expect(things()[0][0]).toBe("pic");
  });

  // Bug it catches: a photo lies on the words "Add text", and everybody has to move it or to delete the box by hand.
  test("photos take the place of an empty box, side by side, unless somebody has typed in it by then", async () => {
    const empty = (id, role, place, words = "") => '<div class="obj" data-id="' + id + '" data-pos="' + id + '" data-kind="box" data-role="' + role + '" style="' + place + '"><p data-id="' + id + '1" data-pos="a">' + words + "</p></div>";
    const PAGE = slide("s1", "a", empty("a", "title", "left:6%;top:6%;width:88%;min-height:30%") + empty("b", "left", "left:6%;top:40%;width:42%;min-height:50%", "Beans") + empty("c", "right", "left:52%;top:40%;width:42%;min-height:50%"));
    start(PAGE);
    await app.transfer.addPictures([file(), file()]);
    const [one, two] = things().slice(2).map(([, { props }]) => props);
    expect(things().map(([id]) => id).slice(0, 2)).toEqual(["a", "b"]);
    expect([one.x, one.w, two.x, two.w, one.y === two.y, one["@data-role"]]).toEqual([52, 20, 74, 20, true, "picture"]);
    app.commands.run("undo");
    expect(things().map(([id]) => id)).toEqual(["a", "b", "c"]);
    const done = app.transfer.addPictures([file()]);
    app.stage.openText("c", "end");
    app.typing.insert([{ text: "Lentils", marks: [], props: {} }]);
    await done;
    expect(things().map(([, { props, paras }]) => props["@data-role"] + ":" + Object.values(paras ?? {}).map(({ text }) => text))).toEqual(["title:", "left:Beans", "right:Lentils", "undefined:"]);
    // What is dropped stays where it was dropped.
    start(PAGE);
    await app.transfer.addPictures([file()], { at: { x: 640, y: 360 } });
    expect(things().map(([id]) => id).slice(0, 3)).toEqual(["a", "b", "c"]);
  });

  // Bug it catches: the name of the file as words on the slide.
  test("a picture file copied in a folder is pasted as a picture, also while somebody types", async () => {
    start(TWO);
    const [adding, done] = [jest.spyOn(app.transfer, "addPictures"), () => new Promise((resolve) => setTimeout(resolve, 60))];
    clipboard("paste", { "text/plain": "a.png" }, [file()]);
    await done();
    expect(things().map(([, { props }]) => props["@data-kind"])).toEqual(["box", "box", "image"]);
    app.stage.openText("one", "end");
    clipboard("paste", { "text/plain": "a.png" }, [file()]);
    await done();
    expect(things().map(([, { props }]) => props["@data-kind"])).toEqual(["box", "box", "image", "image"]);
    expect(saved()).not.toContain("a.png");
    adding.mockRestore();
  });

  // Safari on a phone never says what was chosen to a field that is not in the page.
  test("the field to choose one is in the page while it is open, and then goes", async () => {
    start(TWO);
    let field = null;
    const click = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function () {
      field = this;
    });
    app.commands.run("picture");
    click.mockRestore();
    expect([field.type, field.isConnected]).toEqual(["file", true]);
    Object.defineProperty(field, "files", { value: [file()] });
    field.dispatchEvent(new Event("change"));
    expect(field.isConnected).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(things().at(-1)[1].props["@data-kind"]).toBe("image");
  });

  // Bug it catches: a photo that only the browser of the person who added it can show.
  test("a photo in a format few browsers show is sent to the host in one that all of them show", async () => {
    const canvas = HTMLCanvasElement.prototype;
    const [context, data] = [canvas.getContext, canvas.toDataURL];
    canvas.getContext = () => ({ drawImage() {} });
    canvas.toDataURL = () => "data:image/webp;base64,AAAA";
    const upload = jest.fn(async (one) => ({ ok: true, uploads: [{ url: "/_/uploads/" + one.name }] }));
    try {
      ({ app, deck } = startEditor(TWO, "", { ready: { upload: { upload } } }));
      await app.transfer.addPictures([new File(["x"], "beach.heic", { type: "image/heic" }), file()]);
    } finally {
      [canvas.getContext, canvas.toDataURL] = [context, data];
    }
    expect(upload.mock.calls.map(([one]) => [one.name, one.type])).toEqual([["beach.webp", "image/webp"], ["a.png", "image/png"]]);
    expect(things().slice(2).map(([, { props }]) => props["@src"])).toEqual(["/_/uploads/beach.webp", "/_/uploads/a.png"]);
  });

  // Bug it catches: what a visitor tries out alone is sent to the host.
  test("a photo in a visitor's own draft stays in the page", async () => {
    const upload = jest.fn(async () => ({ ok: true, uploads: [{ url: "/_/uploads/a.png" }] }));
    ({ app, deck } = startEditor(TWO, "", { alone: true, ready: { upload: { upload } } }));
    await app.transfer.addPictures([file()]);
    expect([upload.mock.calls.length, things().at(-1)[1].props["@src"].slice(0, 15)]).toEqual([0, "data:image/png;"]);
  });

  test("one that took a while goes on the slide it was made for", async () => {
    start(TWO);
    const adding = app.transfer.addPictures([file(), file()]);
    app.stage.show("s2");
    await adding;
    expect(things("s1")).toHaveLength(4);
    expect(things("s2")).toHaveLength(1);
    expect(app.stage.now).toBe("s2");
  });
});

describe("a part that is fetched on first use", () => {
  const all = { ...LATER };
  afterEach(() => Object.assign(LATER, all));
  // Each is an answer to one try: false is a network that is gone.
  function comes(name, ...answers) {
    LATER[name] = jest.fn(async () => {
      if (answers.shift() === false) throw new Error("offline");
      return PARTS[name];
    });
    return LATER[name];
  }
  const begin = (slides, ...names) => (({ app, deck } = startEditor(slides, "", { ready: Object.fromEntries(names.map((name) => [name, null])) })), app);

  // Bugs they catch: a panel that never opens again after the wifi was gone for a moment, and one that a second press closes
  // the moment it is there.
  test("one that did not come says so and comes with the next press, and a double press opens it once", async () => {
    const fetched = comes("animate", false);
    begin(TWO, "animate");
    const notice = jest.spyOn(app.frame.notice, "show");
    app.commands.run("animate");
    await settle();
    expect([app.dock.current, notice.mock.calls]).toEqual([null, [[expect.stringMatching(/could not load/)]]]);
    const opened = jest.spyOn(app.dock, "open");
    app.commands.run("animate");
    app.commands.run("animate");
    await settle();
    expect([app.dock.current, opened.mock.calls.length, fetched.mock.calls.length, notice.mock.calls.length]).toEqual(["animate", 1, 2, 1]);
  });

  // Bug it catches: the first panel arrives late and takes the place of the one somebody works in.
  test("a panel that comes late does not take the place of the one that was asked for after it", async () => {
    comes("animate");
    begin(TWO, "animate");
    app.commands.run("animate");
    app.commands.run("theme");
    await settle();
    expect(app.dock.current).toBe("theme");
  });

  // Bug it catches: on a slow connection somebody closes the panel, and another one opens over their slide.
  test("a panel that is on its way stays away when somebody closes the one that is open", async () => {
    comes("animate");
    begin(TWO, "animate");
    app.commands.run("theme");
    app.commands.run("animate");
    app.dock.close(true);
    await settle();
    expect(app.dock.current).toBeNull();
  });

  // Bug it catches: a comment that nobody sees until they open the panel.
  test("a deck without charts and comments fetches neither, and a comment of a coworker is marked on the slide", async () => {
    const [charts, comments] = [comes("charts"), comes("comments")];
    begin(TWO, "charts", "comments");
    app.stage.openText("one", "end");
    type("!");
    await settle();
    expect([charts.mock.calls.length, comments.mock.calls.length]).toEqual([0, 0]);
    app.dispose();
    begin(AWAY, "charts", "comments");
    await settle(2);
    expect([charts.mock.calls.length, comments.mock.calls.length]).toEqual([0, 1]);
    const marks = [...document.querySelectorAll("*")].flatMap((el) => [...(el.shadowRoot?.querySelectorAll(".pin") ?? [])]);
    expect(marks).toHaveLength(1);
  });

  // Bug it catches: a talk that was open at the desk does not start in a room with no network.
  test("the show comes by itself once the page is at rest, and then it starts inside of the press", async () => {
    jest.useFakeTimers();
    try {
      const fetched = comes("show", true, false);
      begin(TWO, "show");
      expect(fetched).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(5000);
      expect(fetched).toHaveBeenCalledTimes(1);
      app.commands.run("present");
      expect(app.show?.at).toBe("s1");
    } finally {
      jest.useRealTimers();
    }
  });
});
