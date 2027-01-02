/**
 * @jest-environment jsdom
 */
// Typing in a box (src/slides/text.js) and its clipboard (paste.js). What a person can lose here: letters
// they typed, the place of the caret, the look of their words, or a coworker's words in the same line.
import { jest } from "@jest/globals";
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { codec, spotOf, typing as typingAction } from "../../../src/slides/deck-codec.js";
import { createDeck } from "../../../src/slides/deck.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { asClipboard, carry, readParagraphs } from "../../../src/slides/paste.js";
import { offsetIn, pointAt, wordsOn } from "../../../src/slides/paragraph.js";
import { createTyping } from "../../../src/slides/text.js";
import { createView } from "../../../src/slides/view.js";

const window_ = seedWindowHelpers.seedWindow({ name: "typing in a deck", full: 1500, routine: 120 });
function randomOf(seed) {
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) random();
  return random;
}

const BOX = { slide: "s1", obj: "box" };
const page = (paragraphs, more = "") => '<main class="deck">\n<section data-id="s1" data-pos="a" class="slide">\n<div data-id="box" data-pos="a" class="obj" tabindex="0">' + paragraphs + "</div>\n" + more + "</section>\n</main>\n";
const THREE = '<p data-id="p1" data-pos="a">The quick <b>brown</b> fox</p><h2 data-id="p2" data-pos="b">Second</h2><p data-id="p3" data-pos="c"></p>';

let close = () => {};
afterEach(() => close());

// An editor with one box open, and somebody who types in it the way a browser does.
function open(inner, { place = BOX, to = "end", ...options } = {}) {
  document.body.innerHTML = "<div deck>" + inner + "</div>";
  const root = document.querySelector("[deck]");
  let typing;
  const view = createView(root, { composing: () => typing?.composing() ?? null });
  const deck = createDeck(root, {
    codec,
    changed: ({ to: caret, before } = {}) => {
      view.draw(deck.view(), { to: caret ?? (before && typing.after(before)) });
      typing.refresh();
    },
  });
  view.start(deck.view());
  const run = jest.fn((name) => (name === "undo" || name === "redo" ? deck[name]() : null));
  typing = createTyping({ deck, view, run, ...options });
  close = typing.dispose;
  typing.open(view.elementOf(place), place, to);
  const host = view.elementOf(place);

  const selection = getSelection();
  const moved = () => document.dispatchEvent(new Event("selectionchange"));
  const ask = (inputType, data = null) => host.dispatchEvent(new InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true }));
  const tell = (inputType, data = null) => {
    host.dispatchEvent(new InputEvent("input", { inputType, data, bubbles: true }));
    moved();
  };
  const lineAt = (node) => (node.nodeType === 1 ? node : node.parentElement).closest("p,h1,h2,h3") ?? host;
  // What a browser does with letters: they go in the words the caret is in, and an empty line's <br> goes.
  function put(text) {
    const range = selection.getRangeAt(0);
    range.deleteContents();
    let { startContainer: node, startOffset: at } = range;
    if (node.nodeType === 1) {
      const next = node.childNodes[at];
      const fresh = document.createTextNode("");
      node.insertBefore(fresh, next ?? null);
      if (next?.localName === "br" && !next.nextSibling) next.remove();
      [node, at] = [fresh, 0];
    }
    node.insertData(at, text);
    selection.collapse(node, at + text.length);
  }
  // It keeps a line to type in: in an empty paragraph, and behind a line break at the end.
  function take(from, to) {
    const el = lineAt(selection.focusNode);
    const { text } = wordsOn(el);
    const left = text.slice(0, from) + text.slice(to);
    selection.setBaseAndExtent(...pointAt(el, from), ...pointAt(el, to));
    selection.getRangeAt(0).deleteContents();
    const breaks = left.split("\u2028").length - (left && !left.endsWith("\u2028") ? 1 : 0);
    if (el.querySelectorAll("br").length < breaks) el.append(document.createElement("br"));
    selection.collapse(...pointAt(el, from));
  }
  const me = {
    type(text) {
      for (const letter of text) {
        if (ask("insertText", letter)) {
          put(letter);
          tell("insertText", letter);
        } else moved();
      }
      return me;
    },
    enter: () => (ask("insertParagraph"), moved(), me),
    lineBreak: () => (ask("insertLineBreak"), moved(), me),
    erase(by) {
      const kind = by < 0 ? "deleteContentBackward" : "deleteContentForward";
      if (ask(kind)) {
        const el = lineAt(selection.focusNode);
        const { startContainer, startOffset, endContainer, endOffset, collapsed } = selection.getRangeAt(0);
        const [a, b] = [offsetIn(el, startContainer, startOffset), offsetIn(el, endContainer, endOffset)];
        if (collapsed) take(...(by < 0 ? [a - 1, a] : [a, a + 1]));
        else take(a, b);
        tell(kind);
      } else moved();
      return me;
    },
    select(anchor, focus = anchor) {
      view.select({ anchor: { ...place, ...anchor }, focus: { ...place, ...focus } });
      moved();
      return me;
    },
    clipboard(type, items = {}) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      event.clipboardData = { getData: (kind) => items[kind] ?? "", setData: (kind, value) => (items[kind] = value) };
      host.dispatchEvent(event);
      moved();
      return items;
    },
    ask,
    tell,
    put,
    moved,
  };
  const lines = (doc = deck.view()) => inOrder(doc.slides[place.slide].objs[place.obj]?.paras ?? {}).map(([id, node]) => ({ id, ...node }));
  return { root, deck, view, typing, run, host, me, lines, texts: () => lines().map((line) => line.text ?? line.html) };
}
const dead = (text) => text.replaceAll("\u2028", "|");

// The words on the screen, letter by letter, as a person sees them.
const onScreen = (host) => [...host.children].map((el) => {
  const copy = el.cloneNode(true);
  if (copy.lastChild?.localName === "br") copy.lastChild.remove();
  for (const br of copy.querySelectorAll("br")) br.replaceWith("|");
  return copy.textContent;
});

test("whatever somebody types, erases, selects and pastes, the deck, the screen and the caret are what a plain editor would have", () => {
  for (const seed of window_.seeds) {
    const random = randomOf(seed);
    const upTo = (n) => Math.floor(random() * n);
    const { deck, view, host, me, lines } = open(page(THREE));
    // The same words as letters with their look. A letter that was typed has no look to compare.
    let model = lines().map(({ text, marks }) => {
      const looks = (marks.length ? marks : [[text.length, {}]]).flatMap(([n, look]) => Array(n).fill(JSON.stringify(look)));
      return [...text].map((letter, at) => [letter, looks[at]]);
    });
    const first = lines().map((line) => line.text);
    let [a, b] = [[2, 0], [2, 0]];
    const log = [];
    const cut = () => {
      const [from, to] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
      model.splice(from[0], to[0] - from[0] + 1, [...model[from[0]].slice(0, from[1]), ...model[to[0]].slice(to[1])]);
      a = b = [...from];
    };
    const empty = () => a[0] === b[0] && a[1] === b[1];
    const insert = (rows) => {
      cut();
      const tail = model[a[0]].splice(a[1]);
      const typed = rows.map((row) => [...row].map((letter) => [letter]));
      typed[0] = [...model[a[0]], ...typed[0]];
      const end = [a[0] + rows.length - 1, typed.at(-1).length];
      typed[typed.length - 1] = [...typed.at(-1), ...tail];
      model.splice(a[0], 1, ...typed);
      a = b = end;
    };
    const point = ([line, at]) => ({ para: lines()[line].id, at });
    for (let step = 0; step < 25; step++) {
      const what = upTo(10);
      if (what < 3) {
        const letters = ["a", "bc", " ", "x y", "é", "oo"][upTo(6)];
        log.push("type " + letters);
        me.type(letters);
        insert([letters]);
      } else if (what === 3) {
        log.push("enter");
        me.enter();
        insert(["", ""]);
      } else if (what === 4) {
        log.push("line break");
        me.lineBreak();
        insert(["\u2028"]);
      } else if (what < 7) {
        const by = random() < 0.6 ? -1 : 1;
        log.push(by < 0 ? "backspace" : "delete");
        const [line, at] = b;
        me.erase(by);
        if (!empty()) cut();
        else if (by < 0 ? at > 0 : at < model[line].length) {
          model[line].splice(by < 0 ? at - 1 : at, 1);
          a = b = [line, by < 0 ? at - 1 : at];
        } else if (model[line + by]) {
          a = by < 0 ? [line - 1, model[line - 1].length] : [line, at];
          b = by < 0 ? [line, 0] : [line + 1, 0];
          cut();
        }
      } else if (what < 9) {
        const any = () => {
          const line = upTo(model.length);
          return [line, upTo(model[line].length + 1)];
        };
        a = any();
        b = random() < 0.5 ? a : any();
        log.push("select " + a + " to " + b);
        me.select(point(a), point(b));
      } else {
        const rows = [["pasted"], ["one", "two"], ["up", "", "down"]][upTo(3)];
        log.push("paste " + rows);
        me.clipboard("paste", { "text/plain": rows.join("\n") });
        insert(rows);
      }
      const now = lines();
      const caret = view.caret();
      const said = { seed, log, texts: now.map((line) => dead(line.text)), screen: onScreen(host), caret: caret && [caret.anchor, caret.focus].map(({ para, at }) => [now.findIndex((line) => line.id === para), at]) };
      const texts = model.map((row) => dead(row.map(([letter]) => letter).join("")));
      expect(said).toEqual({ seed, log, texts, screen: texts, caret: [a, b] });
      now.forEach(({ text, marks }, row) => {
        const looks = (marks.length ? marks : [[text.length, {}]]).flatMap(([n, look]) => Array(n).fill(JSON.stringify(look)));
        model[row].forEach(([letter, look], at) => {
          if (look !== undefined && look !== looks[at]) throw new Error("seed " + seed + ": " + letter + " at " + row + ":" + at + " looks like " + looks[at] + ", not " + look + ", after " + log.join(", "));
        });
      });
    }
    const last = lines().map((line) => line.text);
    let steps = 0;
    while (deck.undo().ok) steps += 1;
    expect({ seed, log, texts: lines().map((line) => line.text) }).toEqual({ seed, log, texts: first });
    while (deck.redo().ok) steps -= 1;
    expect({ seed, log, steps, texts: lines().map((line) => line.text), screen: onScreen(host) }).toEqual({ seed, log, steps: 0, texts: last, screen: last.map(dead) });
    close();
  }
});

// Bug it catches: a coworker types in the line while an accent or a Japanese word is half done. Drawing the
// line then ends the input method, or their words are lost at its end.
test("a word an input method is in the middle of keeps going while a coworker types in the same line", () => {
  const { deck, host, me, texts } = open(page(THREE), { to: { anchor: { ...BOX, para: "p1", at: 19 } } });
  const fire = (type) => host.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  const node = () => getSelection().focusNode;
  fire("compositionstart");
  for (const [was, word] of [["", " n"], [" n", " に"]]) {
    fire("compositionupdate");
    me.ask("insertCompositionText", word);
    node().deleteData(node().data.length - was.length, was.length);
    me.put(word);
    me.tell("insertCompositionText", word);
  }
  const line = node();
  deck.edit(typingAction(texts()[0], 0, 0, "Look: ", spotOf(deck.view(), { ...BOX, para: "p1" })));
  expect(node()).toBe(line);
  expect(line.isConnected).toBe(true);
  fire("compositionend");
  expect(texts()[0]).toBe("Look: The quick brown fox に");
  expect(onScreen(host)[0]).toBe("Look: The quick brown fox に");
  me.type("!");
  expect(texts()[0]).toBe("Look: The quick brown fox に!");
});

// Bug it catches: the browser deletes the words itself, and the second line or the first letter in it stays behind.
test("an input method that starts over words in two lines writes in one", () => {
  const { host, me, texts } = open(page(THREE));
  const fire = (type) => host.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  me.select({ para: "p2", at: 6 }, { para: "p1", at: 19 });
  fire("compositionstart");
  expect(texts()).toEqual(["The quick brown fox", ""]);
  fire("compositionupdate");
  me.ask("insertCompositionText", "に");
  me.put("に");
  me.tell("insertCompositionText", "に");
  fire("compositionend");
  expect(texts()).toEqual(["The quick brown foxに", ""]);
  expect(onScreen(host)).toEqual(["The quick brown foxに", ""]);
});

// What Safari does with the words of the only line in a box: the line goes with them.
function emptyAsSafari(host) {
  host.replaceChildren(document.createElement("br"));
  getSelection().collapse(host, 0);
}
const HEADING = '<h2 data-id="p1" data-pos="a">One two</h2>';
const linesIn = (deck) => inOrder(deck.view().slides.s1.objs.box.paras).map(([id, { text, props }]) => [id, props.tag, text]);

// Bug it catches: somebody chooses a whole title in Safari, deletes it and types the new one. The new words are in an
// ordinary line, and an empty heading stands under them.
test("the only line of a box stays what it is when the browser takes it out with its words", () => {
  const { deck, host, me } = open(page(HEADING));
  emptyAsSafari(host);
  me.tell("deleteContentBackward");
  me.type("New");
  expect(linesIn(deck)).toEqual([["p1", "h2", "New"]]);
  expect(onScreen(host)).toEqual(["New"]);
  // Once more on the empty line, where nothing in the deck changes.
  for (const each of "New") me.erase(-1);
  emptyAsSafari(host);
  me.tell("deleteContentBackward");
  me.type("!");
  expect(linesIn(deck)).toEqual([["p1", "h2", "!"]]);
});

// Bug it catches: Safari takes a Japanese word out before it puts the accepted one in. In a box with no other words the
// accepted word was in a line of its own, in front of an empty heading.
test("a word of an input method that is accepted in an empty title is in the title", () => {
  const { deck, host, me } = open(page('<h2 data-id="p1" data-pos="a"></h2>'));
  const fire = (type) => host.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  fire("compositionstart");
  fire("compositionupdate");
  me.put("ね");
  me.tell("insertCompositionText", "ね");
  me.ask("deleteCompositionText");
  emptyAsSafari(host);
  host.dispatchEvent(new InputEvent("input", { inputType: "deleteCompositionText", bubbles: true })); // the browser says later where the caret is
  me.put("猫");
  me.tell("insertFromComposition", "猫");
  fire("compositionend");
  expect(linesIn(deck)).toEqual([["p1", "h2", "猫"]]);
  expect(onScreen(host)).toEqual(["猫"]);
  // Bug it catches: the word that was out for a moment is an undo step of its own, and comes back with the second undo.
  deck.undo();
  expect(linesIn(deck)).toEqual([["p1", "h2", ""]]);
  expect(deck.undo().ok).toBe(false);
});

// Bug it catches: a phone puts in a saved snippet or a dictated "new line" with a line feed, and the break is a space
// after the next visit.
test("a line feed a browser puts among the words is a line break", () => {
  const { me, texts, root, deck } = open(page(THREE), { to: { anchor: { ...BOX, para: "p1", at: 19 } } });
  me.put(" one\nfox two");
  me.tell("insertText", " one\nfox two");
  expect(dead(texts()[0])).toBe("The quick brown fox one|fox two");
  expect(codec.write(deck.view())).toContain("The quick <b>brown</b> fox one<br>fox two");
  expect(root.querySelector('[data-id="p1"]').textContent).toMatch(/^The quick brown fox one\n?fox two$/);
});

test("a box with no line can be typed in, and only the first letter puts a line in the deck", () => {
  const { deck, host, me, texts } = open(page(""));
  expect(host.innerHTML).toMatch(/^<p data-id="\w+"><br><\/p>$/);
  expect(texts()).toEqual([]);
  expect(deck.canUndo()).toBe(false);
  me.type("Hi");
  expect(texts()).toEqual(["Hi"]);
  expect(onScreen(host)).toEqual(["Hi"]);
  while (deck.undo().ok);
  expect(texts()).toEqual([]);
  me.type("Yo").enter().type("you");
  expect(texts()).toEqual(["Yo", "you"]);
  close();
  const pasted = open(page(""));
  pasted.me.clipboard("paste", { "text/plain": "one\ntwo" });
  expect(pasted.texts()).toEqual(["one", "two"]);
  expect(pasted.view.caret().focus).toMatchObject({ para: pasted.lines()[1].id, at: 3 });
  close();
  const entered = open(page(""));
  entered.me.enter().type("x");
  expect(entered.texts()).toEqual(["", "x"]);
});

// The notes of a slide are not in the deck until somebody writes in them.
test("typing in a place the deck does not have yet makes the thing with its first letter", () => {
  const field = { slide: "s1", obj: "s1-notes" };
  const missing = jest.fn((place, words, id) => [{ t: "add", ...place, value: { props: { tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }, paras: { [id]: { props: { tag: "p", pos: "a" }, ...words } } } }]);
  const { deck, typing, view } = open(page(THREE), { missing });
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("tabindex", "0");
  const fromField = (node, offset) => host.contains(node) && { ...field, para: host.querySelector("p").dataset.id, at: offset };
  const caret = view.caret;
  view.caret = () => {
    const { focusNode, focusOffset } = getSelection();
    const focus = fromField(focusNode, focusOffset);
    return focus ? { anchor: focus, focus } : caret();
  };
  typing.open(host, field, null);
  const text = document.createTextNode("N");
  host.querySelector("p").replaceChildren(text);
  getSelection().collapse(text, 1);
  host.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "N", bubbles: true }));
  expect(missing).toHaveBeenCalledTimes(1);
  expect(Object.values(deck.view().slides.s1.objs["s1-notes"].paras).map((line) => line.text)).toEqual(["N"]);
});

// Bug it catches: the first letter puts the line in the deck, the line is drawn anew, and the input method starts over
// behind that letter. Somebody who writes "inu" in empty notes in Safari gets い犬.
test("an input method that starts in a place with no line yet goes on in the line it started in", () => {
  const field = { slide: "s1", obj: "s1-notes" };
  const missing = (place, words, id) => [{ t: "add", ...place, value: { props: { tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }, paras: { [id]: { props: { tag: "p", pos: "a" }, ...words } } } }];
  for (const where of ["box", "notes"]) {
    const { deck, typing, view, host: box } = open(page(""), { missing });
    const host = where === "box" ? box : document.body.appendChild(document.createElement("div"));
    if (where === "notes") {
      host.tabIndex = 0;
      view.mirror(host, field, deck.view());
      typing.open(host, field, "end");
    }
    const fire = (type, Kind = CompositionEvent, more = {}) => host.dispatchEvent(new Kind(type, { bubbles: true, ...more }));
    const words = document.createTextNode("");
    fire("compositionstart");
    for (const text of ["i", "い", "いn", "いぬ"]) {
      fire("compositionupdate");
      if (!words.isConnected) host.querySelector("p").replaceChildren(words);
      words.data = text;
      getSelection().collapse(words, text.length);
      const moved = jest.spyOn(getSelection(), "setBaseAndExtent");
      fire("input", InputEvent, { inputType: "insertCompositionText", data: text });
      // Setting the selection ends the input method's word as well, also when it is the same one.
      expect([where, text, moved.mock.calls.length, words.isConnected, getSelection().focusNode === words]).toEqual([where, text, 0, true, true]);
      moved.mockRestore();
    }
    fire("compositionend");
    const thing = deck.view().slides.s1.objs[where === "box" ? "box" : field.obj];
    expect([where, inOrder(thing.paras).map(([, line]) => line.text), onScreen(host)]).toEqual([where, ["いぬ"], ["いぬ"]]);
    close();
  }
});

// A phone's keyboard, a spelling helper or an extension can change a box without asking first.
test("what a browser did to a box by itself ends up in the deck, and the box keeps a line to type in", () => {
  const { deck, host, me, texts } = open(page(THREE));
  host.innerHTML = "";
  getSelection().collapse(host, 0);
  me.tell("deleteContentBackward");
  expect(texts()).toEqual([""]);
  expect(onScreen(host)).toEqual([""]);
  me.type("new");
  expect(texts()).toEqual(["new"]);
  deck.undo();
  deck.undo();
  expect(texts()).toEqual(["The quick brown fox", "Second", ""]);

  const loose = document.createElement("div");
  loose.textContent = "loose";
  host.firstElementChild.after(loose, "words");
  getSelection().collapse(loose.firstChild, 2);
  me.tell("insertText");
  expect(texts()).toEqual(["The quick brown fox", "loose", "words", "Second", ""]);
  expect(onScreen(host)).toEqual(texts());
  me.type("!");
  expect(texts()[1]).toBe("lo!ose");

  const font = document.createElement("font");
  const bold = host.querySelector("b");
  bold.replaceWith(font);
  font.append(bold, "er");
  getSelection().collapse(font.lastChild, 2);
  me.tell("insertText");
  expect(host.children[0].innerHTML).toBe("The quick <b>browner</b> fox");
});

test("Enter goes on with the list, and Enter or Backspace in an empty line of it ends the list", () => {
  const list = '<p data-id="p1" data-pos="a" data-list="bullet" data-level="2" data-step="1">One</p><p data-id="p2" data-pos="b" data-list="number">Two</p>';
  const { me, lines, texts } = open(page(list), { to: { anchor: { ...BOX, para: "p1", at: 3 } } });
  me.enter();
  expect(lines()[1].props).toMatchObject({ "@data-list": "bullet", "@data-level": "2" });
  me.enter();
  expect(texts()).toEqual(["One", "", "Two"]);
  expect(lines()[1].props).not.toHaveProperty("@data-list");
  expect(lines()[1].props).not.toHaveProperty("@data-level");
  me.select({ para: "p2", at: 0 }).erase(-1);
  expect(texts()).toEqual(["One", "", "Two"]);
  expect(lines()[2].props).not.toHaveProperty("@data-list");
  me.erase(-1);
  expect(texts()).toEqual(["One", "Two"]);
  // A heading keeps its look when the empty line above it goes.
  me.enter().erase(-1);
  expect(texts()).toEqual(["One", "Two"]);
});

test("a look chosen with no words selected goes on the next letters, and is forgotten when the caret moves", () => {
  const { typing, me, lines } = open(page(THREE), { to: { anchor: { ...BOX, para: "p2", at: 6 } } });
  typing.setLook({ i: "" });
  me.type("ab");
  expect(lines()[1].marks).toEqual([[6, {}], [2, { i: "" }]]);
  typing.setLook({ i: null });
  me.type("c");
  expect(lines()[1].marks).toEqual([[6, {}], [2, { i: "" }], [1, {}]]);
  typing.setLook({ b: "" });
  me.select({ para: "p2", at: 3 }).type("x");
  expect(typing.look).toBe(null);
  expect(lines()[1].marks).toEqual([[7, {}], [2, { i: "" }], [1, {}]]);
});

test("the browser's own bold and undo are the app's, because the browser's would change what the deck does not know", () => {
  const { run, me, texts } = open(page(THREE), { to: { anchor: { ...BOX, para: "p2", at: 6 } } });
  me.type("!");
  for (const type of ["formatBold", "historyUndo", "formatFontColor", "insertFromDrop", "insertHorizontalRule"]) expect(me.ask(type)).toBe(false);
  expect(run.mock.calls).toEqual([["bold"], ["undo"]]);
  expect(texts()[1]).toBe("Second");
});

// Somebody can write a <ruby> or a <small> in the file by hand. The app keeps it, and it can be typed in.
test("a line that holds more than words keeps what it holds while somebody edits around and in it", () => {
  const ruby = "<ruby>漢<rt>kan</rt></ruby> sign";
  const { deck, host, me, lines, texts } = open(page('<p data-id="p1" data-pos="a">One</p><p data-id="p2" data-pos="b">' + ruby + '</p><p data-id="p3" data-pos="c">Three</p>'), { to: { anchor: { ...BOX, para: "p2", at: 9 } } });
  me.type("s");
  expect(texts()[1]).toBe(ruby + "s");
  me.enter();
  expect(texts()).toEqual(["One", ruby + "s", "", "Three"]);
  me.erase(-1).type("!");
  expect(texts()).toEqual(["One", ruby + "s!", "Three"]);
  me.select({ para: "p1", at: 1 }, { para: "p3", at: 2 }).erase(-1);
  expect(texts()).toEqual(["Oree"]);
  expect(onScreen(host)).toEqual(["Oree"]);
  while (deck.undo().ok);
  expect(texts()).toEqual(["One", ruby, "Three"]);
  me.select({ para: "p1", at: 1 }, { para: "p2", at: 3 }).type("x");
  expect(texts()).toEqual(["Ox", "<ruby><rt>n</rt></ruby> sign", "Three"]);
  expect(lines()[0].marks).toEqual([]);
});

// Bug it catches: an AI writes the points as a <ul>, and for the deck that is one piece. The tools for lists do nothing
// there, and of two people who type in it, one loses letters.
test("an ordinary list is lines like the others, and one with a look of its own stays one piece", () => {
  const LIST = '<ul data-id="p2" data-pos="b">\n  <li>Flour</li>\n  <li><p>Call <b>Ana</b></p></li>\n  <li>Bank\n    <ol><li>Loan</li><li>Card</li></ol>\n  </li>\n</ul>';
  const ticks = '<ul class="ticks" data-id="p3" data-pos="c"><li>Done</li></ul>';
  const { deck, lines, me, texts } = open(page('<p data-id="p1" data-pos="a">To do</p>' + LIST + ticks));
  expect(lines().map(({ text, props }) => [text, props["@data-list"], props["@data-level"]])).toEqual([["To do", undefined, undefined], ["Flour", "bullet", undefined], ["Call Ana", "bullet", undefined], ["Bank", "bullet", undefined], ["Loan", "number", "2"], ["Card", "number", "2"], [undefined, undefined, undefined]]);
  expect(lines()[2].marks).toEqual([[5, {}], [3, { b: "" }]]);
  expect(texts().at(-1)).toBe("<li>Done</li>");
  me.select({ para: "p2-0", at: 5 }, { para: "p2-0", at: 5 }).type("s");
  expect(texts()[1]).toBe("Flours");
  expect(deck.undo().ok).toBe(true);
  expect([texts()[1], deck.canUndo()]).toEqual(["Flour", false]);
});

// Bug it catches: a selection that ends in the first point of a list takes away every point of it.
test("a selection that reaches into a list written by hand takes only what is selected", () => {
  const ALL = ["Plan for spring", "<li>Open on Sundays</li><li>Hire two bakers</li>", "Done"];
  const { deck, me, texts } = open(page('<p data-id="p1" data-pos="a">Plan for spring</p><ul class="ticks" data-id="p2" data-pos="b">' + ALL[1] + '</ul><p data-id="p3" data-pos="c">Done</p>'));
  me.select({ para: "p1", at: 9 }, { para: "p2", at: 4 }).erase(-1);
  expect(texts()).toEqual(["Plan for ", "<li> on Sundays</li><li>Hire two bakers</li>", "Done"]);
  me.type("x");
  expect(texts()[0]).toBe("Plan for x");
  while (deck.undo().ok);
  expect(texts()).toEqual(ALL);
  const { "text/plain": text } = me.select({ para: "p2", at: 18 }, { para: "p3", at: 2 }).clipboard("cut");
  expect(text).toBe("re two bakers\nDo");
  expect(texts()).toEqual(["Plan for spring", "<li>Open on Sundays</li><li>Hi</li>", "ne"]);
  while (deck.undo().ok);
  me.select({ para: "p1", at: 0 }, { para: "p2", at: 15 }).erase(-1);
  expect(texts()).toEqual(["", "<li>Hire two bakers</li>", "Done"]);
  while (deck.undo().ok);
  me.select({ para: "p2", at: 21 }, { para: "p3", at: 2 });
  expect(me.ask("insertText", "X")).toBe(false);
  expect(texts()).toEqual(["Plan for spring", "<li>Open on Sundays</li><li>Hire </li>", "Xne"]);
});

// Bugs they catch: somebody empties a point of a list that is one piece and writes it anew, and the words are in the point
// above. Or a point that was empty in the file gets them beside the list. A coworker writes in the point above, and the
// next letters land in the middle of a word. Or a coworker adds a point above, and they land in that one. In a list with
// each point on a line of its own in the file, they land between two points.
test("a point of a list written by hand that is emptied and written anew is still that point, whoever writes above it", () => {
  const points = (...words) => words.map((one) => "<li>" + one + "</li>").join("");
  const { deck, host, me, texts } = open(page('<ol class="steps" data-id="p2" data-pos="b">' + points("Mix", "Wait", "Bake") + "</ol>"));
  const wait = host.querySelectorAll("li")[1];
  const empty = () => {
    getSelection().selectNodeContents?.(wait);
    getSelection().setBaseAndExtent(wait.firstChild, 0, wait.firstChild, wait.firstChild.data.length);
    expect(me.ask("deleteContentBackward")).toBe(true);
    wait.innerHTML = "<br>";
    getSelection().collapse(wait, 0);
    me.tell("deleteContentBackward");
  };
  empty();
  expect(texts()).toEqual([points("Mix", "<br>", "Bake")]);
  me.type("Knead");
  expect(texts()).toEqual([points("Mix", "Knead", "Bake")]);
  deck.edit({ t: "set", ...BOX, para: "p2", props: { html: points("Mix flour and water", "Knead", "Bake") } });
  me.type(" well");
  expect(texts()).toEqual([points("Mix flour and water", "Knead well", "Bake")]);
  const [list] = host.children;
  for (const html of [points("", "Mix"), points("Mix", "", ""), points("Mix", "", "Bake"), points("Mix", "<br>", "", "Bake"), "<li>Mix<ul><li><br></li><li>Salt</li></ul></li><li>Bake</li>", "\n  <li>Mix</li>\n  <li></li>\n  <li>Bake</li>\n"]) {
    list.innerHTML = html;
    const places = [...list.querySelectorAll("li")].flatMap((li) => (li.firstChild?.nodeType === 3 ? [[li.firstChild, 0], [li.firstChild, li.firstChild.data.length]] : [[li, 0]]));
    expect(places.map(([node, at]) => pointAt(list, offsetIn(list, node, at)))).toEqual(places);
  }
  expect([list.firstChild, list.lastChild].map((feed) => pointAt(list, offsetIn(list, feed, 1)))).toEqual([[list.querySelector("li").firstChild, 0], [list.querySelector("li:last-child").firstChild, 4]]);
  expect(deck.undo().ok).toBe(true);
  for (const [was, at, now, typed, then] of [
    [["Mix", ""], 4, ["Mix", "Salt", ""], "Eggs", ["Mix", "Salt", "Eggs"]],
    [["Mix", "Bake"], 4, ["Mix", "Basil", "Bake"], "Then ", ["Mix", "Basil", "Then Bake"]],
    [["Mix", "Bake"], 0, ["Mix", "Bake well"], "Now ", ["Now Mix", "Bake well"]],
  ]) {
    const both = open(page('<ol class="steps" data-id="p2" data-pos="b">' + points(...was) + "</ol>"));
    both.me.select({ para: "p2", at });
    both.deck.edit({ t: "set", ...BOX, para: "p2", props: { html: points(...now) } });
    both.me.type(typed);
    expect(both.texts()).toEqual([points(...then)]);
  }
  const late = open(page('<ol class="steps" data-id="p2" data-pos="b">' + points("Mix", "") + "</ol>"));
  late.me.type("Bake");
  expect(late.texts()).toEqual([points("Mix", "Bake")]);
});

// Bug it catches: Delete at the end of a list that is one piece, or Backspace at its start, takes all of it away.
test("a list written by hand is not joined to the line beside it, and an empty line beside it goes", () => {
  const ALL = ["Plan", "<li>Bake</li><li>Open</li>", "Done"];
  for (const [para, at, by] of [["p2", 9, 1], ["p2", 0, -1], ["p1", 4, 1], ["p3", 0, -1]]) {
    const { deck, me, texts } = open(page('<p data-id="p1" data-pos="a">Plan</p><ol start="5" data-id="p2" data-pos="b">' + ALL[1] + '</ol><p data-id="p3" data-pos="c">Done</p>'));
    me.select({ para, at }).erase(by);
    expect({ para, texts: texts(), undo: deck.canUndo() }).toEqual({ para, texts: ALL, undo: false });
  }
  for (const [para, at, by] of [["p2", 9, 1], ["p3", 0, -1]]) {
    const { me, texts } = open(page('<ol start="5" data-id="p2" data-pos="b">' + ALL[1] + '</ol><p data-id="p3" data-pos="c"></p>'));
    me.select({ para, at }).erase(by).type("s");
    expect(texts()).toEqual(["<li>Bake</li><li>Opens</li>"]);
  }
});

// Bugs they catch: an edit that the deck does not take, so nothing happens and the page stops. A picture beside what is
// selected goes too.
test("a selection that reaches into a line with an image or a sign in it leaves what is not selected", () => {
  const LAST = '<p data-id="p2" data-pos="b">A <ruby>\u6f22<rt>n</rt></ruby> sign</p>';
  const first = open(page('<p data-id="p1" data-pos="a">One</p>' + LAST));
  first.me.select({ para: "p1", at: 1 }, { para: "p2", at: 5 }).erase(-1);
  expect(first.texts()).toEqual(["O", "sign"]);
  const ICON = '<li><img src="icon.png">Keep</li>';
  for (const [at, left] of [[0, ICON], [1, "<li>Keep</li>"], [3, "<li>ep</li>"]]) {
    const { me, texts } = open(page('<p data-id="p1" data-pos="a">Remove this</p><ul class="ticks" data-id="p2" data-pos="b">' + ICON + "</ul>"));
    me.select({ para: "p1", at: 7 }, { para: "p2", at }).erase(-1);
    expect(texts()).toEqual(["Remove ", left]);
  }
});

const plain = (text, props = null) => ({ text, marks: [], props });
const read = (html, text = "") => readParagraphs({ getData: (kind) => ({ "text/html": html, "text/plain": text })[kind] ?? "" });

test("words from other apps come in as lines with their bold, italic, links and lists, and without their page's styles", () => {
  const cases = {
    "Google Docs, which wraps everything in a <b> that is not bold": [
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr" style="line-height:1.38"><span style="font-size:11pt;font-family:Arial;color:#000000;font-weight:400">Plain </span><span style="font-weight:700">bold</span></p><ul><li dir="ltr"><p role="presentation"><span style="font-style:italic">point</span></p></li><ul><li><p><span>deeper</span></p></li></ul></ul></b><br class="Apple-interchange-newline">',
      [{ text: "Plain bold", marks: [[6, {}], [4, { b: "" }]], props: null }, { text: "point", marks: [[5, { i: "" }]], props: { "@data-list": "bullet" } }, plain("deeper", { "@data-list": "bullet", "@data-level": "2" })],
    ],
    "Word, with its own tags, comments and line breaks inside words": [
      '<html xmlns:o="urn:x"><head><style>p{color:red}</style><title>t</title></head><body><!--StartFragment--><p class=MsoNormal>First\nline <b>is</b><o:p></o:p></p>\n<p class=MsoNormal><o:p>&nbsp;</o:p></p>\n<h1>Head</h1><!--EndFragment--></body></html>',
      [{ text: "First line is", marks: [[11, {}], [2, { b: "" }]], props: null }, plain("\u00a0"), { text: "Head", marks: [[4, { b: "" }]], props: null }],
    ],
    "a web page, with a script and a link that runs one": [
      '<div>See <a href="https://example.com/a">this</a> and <a href="javascript:alert(1)">that</a><script>alert(1)</script></div><div><br></div><div>end<br>of it</div>',
      [{ text: "See this and that", marks: [[4, {}], [4, { a: "https://example.com/a" }], [9, {}]], props: null }, plain(""), plain("end\u2028of it")],
    ],
    "a table, one line for each row": ["<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>", [plain("a\tb"), plain("c\td")]],
    "code, which keeps its spaces": ["<pre>if (a) {\n  b();\n}</pre>", [plain("if (a) {\u2028  b();\u2028}")]],
    "code from an editor that says so in a style": ['<div style="font-family:Menlo;white-space:pre;"><div><span>if (a) {</span></div><div><span>    return  b;</span></div></div>', [plain("if (a) {"), plain("    return  b;")]],
    "a part that the page hides": ["<p>Seen</p><aside hidden><p>Secret</p></aside><p style='display:none'>Secret</p>", [plain("Seen")]],
    "loose words around a block": ["one <i>two</i><p style='text-align:center'>three</p>four", [{ text: "one two", marks: [[4, {}], [3, { i: "" }]], props: null }, plain("three", { "@data-align": "center" }), plain("four")]],
  };
  for (const [name, [html, wanted]] of Object.entries(cases)) expect({ name, lines: read(html) }).toEqual({ name, lines: wanted });
  expect(read("<img src='x.png'>", "")).toBe(null);
  expect(read("<img src='x.png'>", "words")).toEqual([{ text: "words", marks: null, props: null }]);
  expect(read("", "a\r\nb\n")).toEqual([{ text: "a", marks: null, props: null }, { text: "b", marks: null, props: null }]);
});

test("words copied in the app and pasted again are the same words with the same look", () => {
  const lines = [
    { props: { tag: "h2", pos: "a" }, text: "Big words", marks: [[3, { "css:color": "red" }], [6, { b: "", "css:font-size": "3cqw" }]] },
    { props: { tag: "p", pos: "b", "@data-list": "bullet" }, text: "one\u2028two\u2028", marks: [] },
    { props: { tag: "p", pos: "c", "@data-list": "number", "@data-level": "3", "@data-align": "end" }, text: "deep  er", marks: [[4, { a: "https://example.com/" }], [4, { u: "", s: "" }]] },
    { props: { tag: "p", pos: "d" }, text: "", marks: [] },
    { props: { tag: "p", pos: "e", "@data-align": "center" }, text: "last & <least>", marks: [[14, { i: "", code: "" }]] },
  ];
  const { html, text } = asClipboard(lines);
  expect(text).toBe("Big words\none\ntwo\n\ndeep  er\n\nlast & <least>");
  const same = lines.map(({ text: words, marks, props: { pos, tag, ...props } }) => ({ text: words, marks, props: Object.keys(props).length || tag !== "p" ? { ...props, ...(tag !== "p" ? { tag } : {}) } : null }));
  expect(read(html, text)).toEqual(same);
  // Safari turns the sizes of what comes from another site into pixels, and Windows has its own line ends.
  const rewritten = html.replace(/(?<=data-clay-slides="[^"]*">.*)font-size:3cqw/s, "font-size: 38.4px");
  expect(rewritten).not.toBe(html);
  expect(read(rewritten, text.replaceAll("\n", "\r\n"))).toEqual(same);
});

// Bug it catches: words somebody changed in a mail come back as they were before.
test("words that another app changed come back changed", () => {
  const { html, text } = asClipboard([{ props: { tag: "p", pos: "a" }, text: "Meet at nine", marks: [[8, {}], [4, { b: "" }]] }]);
  expect(read(html.replace(/nine(?=<\/b><\/p>)/, "ten"), text.replace("nine", "ten"))).toEqual([{ text: "Meet at ten", marks: [[8, {}], [3, { b: "" }]], props: null }]);
});

// Any page can put this app's mark on what it copies.
test("a page that says it is this app gets no script and no picture address into the deck", () => {
  const readOwn = (html, text) => read(carry({ kind: "words" }, { text, html }).html, text);
  expect(readOwn('<p><a href="javascript:alert(1)" target="_blank">click</a> <span style="background-image:url(https://example.com/seen);color:red">me</span></p>', "click me")).toEqual([{ text: "click me", marks: [[6, {}], [2, { "css:color": "red" }]], props: null }]);
  expect(readOwn('<p><a href="https://example.com/" target="_blank" onclick="steal()" onpointerenter="steal()" style="position:fixed;inset:0;color:red">text</a></p>', "text")).toEqual([{ text: "text", marks: [[4, { a: "https://example.com/", "a:target": "_blank" }]], props: null }]);
  for (const href of ["java\nscript:steal()", " javascript:steal()", "JAVASCRIPT:steal()", "data:text/html,x", "vbscript:x"]) {
    expect({ href, lines: readOwn('<p><a href="' + href + '">text</a></p>', "text") }).toEqual({ href, lines: [{ text: "text", marks: [], props: null }] });
  }
  for (const value of ["image-set('https://example.com/x' 1x)", "u\\72l(https://example.com/x)", "url(https://example.com/x)"]) {
    expect({ value, lines: readOwn('<p><span style="background:' + value + '">text</span></p>', "text") }).toEqual({ value, lines: [{ text: "text", marks: [], props: null }] });
  }
});

// A list with a look of its own is one piece for the deck, and the browser edits inside it.
test("in a list written by hand, a copy and a cut are the browser's, and pasted words go where the caret is", () => {
  const { me, host, view, texts } = open(page('<ul class="ticks" data-id="p1" data-pos="a"><li>Alpha</li><li>Beta</li></ul>'));
  const list = host.querySelector("ul");
  getSelection().setBaseAndExtent(list.firstChild.firstChild, 1, list.firstChild.firstChild, 3);
  me.moved();
  expect(me.clipboard("cut")).toEqual({});
  expect(me.ask("deleteByCut")).toBe(true);
  expect(texts()).toEqual(["<li>Alpha</li><li>Beta</li>"]);
  document.execCommand = jest.fn();
  try {
    me.clipboard("paste", { "text/plain": "one\ntwo" });
    expect(document.execCommand).toHaveBeenCalledWith("insertText", false, "one\ntwo");
  } finally {
    delete document.execCommand;
  }
  expect(asClipboard([{ props: { tag: "ul", pos: "a" }, html: "<li>Alpha</li><li>Beta</li>" }]).text).toBe("Alpha\nBeta");
});

// Bug it catches: the browser puts the words in, cuts the line in two, and the second pasted line is lost.
test.each([
  ["a line with a picture", '<p data-id="p1" data-pos="a">Before <img alt="" src="a.png"> <b>after</b></p>', 'Before <img alt="" src="a.png"> <b>after', "one<br>two", "</b>"],
  ["a block of code", '<pre data-id="p1" data-pos="a">let a = 1;</pre>', "let a = 1;", "one\ntwo", ""],
])("lines pasted at the end of %s are all in it, once, and one undo takes them out", (_name, line, before, pasted, after) => {
  const { me, texts, deck } = open(page(line));
  const was = texts();
  me.clipboard("paste", { "text/plain": "one\ntwo" });
  expect(texts()).toEqual([before + pasted + after]);
  me.type("!");
  expect(texts()).toEqual([before + pasted + "!" + after]);
  deck.undo();
  deck.undo();
  expect(texts()).toEqual(was);
});

// Bug it catches: of three lines from a mail, the first and the last become points and the one between them does not.
test("lines from another app pasted into a list are all points of it, and lines with a look of their own keep it", () => {
  const looks = (line, items) => {
    const { me, lines } = open(page(line));
    me.select({ para: "p1", at: lines()[0].text.length }).clipboard("paste", items);
    const out = lines().map(({ text, props }) => [text, props["@data-list"] ?? "", props["@data-level"] ?? ""].join(" ").trim());
    close();
    return out;
  };
  const point = (words) => '<p data-id="p1" data-pos="a" data-list="bullet" data-level="2">' + words + "</p>";
  for (const items of [{ "text/plain": "one\ntwo\nthree" }, { "text/html": "<div>one</div><div>two</div><div>three</div>", "text/plain": "one\ntwo\nthree" }]) {
    expect(looks(point(""), items)).toEqual(["one bullet 2", "two bullet 2", "three bullet 2"]);
    expect(looks(point("Milk "), items)).toEqual(["Milk one bullet 2", "two bullet 2", "three bullet 2"]);
  }
  const copied = (...lists) => {
    const { html, text } = asClipboard(lists.map((list, n) => ({ props: { tag: "p", pos: "abc"[n], ...(list ? { "@data-list": list } : {}) }, text: ["one", "two", "three"][n], marks: [] })));
    return { "text/html": html, "text/plain": text };
  };
  expect(looks(point(""), copied("", "number", ""))).toEqual(["one", "two number", "three"]);
  expect(looks('<p data-id="p1" data-pos="a"></p>', copied("bullet", "", ""))).toEqual(["one bullet", "two", "three"]);
});

// Bug it catches: a list in a list, or a table in a box, comes back from the clipboard as one word.
test("a copied list with a list in it, and a table in a box, come back line by line", () => {
  const { html, text } = asClipboard([
    { props: { tag: "ul", pos: "a", "@class": "ticks" }, html: "<li><b>Morning</b><ul><li>Bake</li><li>Open</li></ul></li>" },
    { props: { tag: "table", pos: "b" }, html: "<tbody><tr><td>Bread</td><td>$4</td></tr><tr><td>Cake</td><td>$12</td></tr></tbody>" },
  ]);
  const bullet = { "@data-list": "bullet" };
  expect(read(html, text)).toEqual([{ text: "Morning", marks: [[7, { b: "" }]], props: bullet }, plain("Bake", { ...bullet, "@data-level": "2" }), plain("Open", { ...bullet, "@data-level": "2" }), plain("Bread\t$4"), plain("Cake\t$12")]);
  expect(read("<ul><li>Morning <ul><li>Bake</li></ul></li></ul>")).toEqual([plain("Morning", bullet), plain("Bake", { ...bullet, "@data-level": "2" })]);
});

// Bug it catches: somebody moves three lines down with Cut and Paste, and the picture in the second one is gone. Nobody says so.
test("a picture in a line that is cut and pasted is left out, and that is told", () => {
  const onLeft = jest.fn();
  const { lines, me, texts } = open(page('<p data-id="p1" data-pos="a">To do</p><p data-id="p2" data-pos="b"><img src="oven.png" alt=""> Oven</p><p data-id="p3" data-pos="c">Done</p>'), { onLeft });
  const items = me.select({ para: "p1", at: 2 }, { para: "p3", at: 4 }).clipboard("cut");
  me.clipboard("paste", items);
  expect([texts(), onLeft.mock.calls.length]).toEqual([["To do", "Oven", "Done"], 1]);
  me.clipboard("paste", me.select({ para: lines()[0].id, at: 0 }, { para: lines()[0].id, at: 5 }).clipboard("copy"));
  expect(onLeft).toHaveBeenCalledTimes(1);
});

test("copy takes the selected words, and cut takes them out of the deck", () => {
  const { me, texts, host } = open(page(THREE));
  me.select({ para: "p1", at: 10 }, { para: "p2", at: 3 });
  const items = me.clipboard("cut");
  expect(items["text/plain"]).toBe("brown fox\nSec");
  expect(texts()).toEqual(["The quick ond", ""]);
  me.clipboard("paste", items);
  expect(texts()).toEqual(["The quick brown fox", "Second", ""]);
  expect(host.innerHTML).toContain("The quick <b>brown</b> fox");
  expect(me.clipboard("copy")).toEqual({});
});
