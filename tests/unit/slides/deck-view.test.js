/**
 * @jest-environment jsdom
 */
// Drawing a deck in the page (src/slides/view.js). What a person can lose here: words that the screen
// shows and the file does not have, the caret, or a video that starts again at every keystroke.
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { codec, marking, spotOf, typing } from "../../../src/slides/deck-codec.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { createView } from "../../../src/slides/view.js";
import { sample } from "./deck-sample.mjs";

const window_ = seedWindowHelpers.seedWindow({ name: "deck on the page", full: 1200, routine: 80 });
function randomOf(seed) {
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) random();
  return random;
}

function show(inner, options) {
  document.body.innerHTML = "<div deck>" + inner + "</div>";
  const root = document.querySelector("[deck]");
  let { doc } = codec.read(root.innerHTML);
  const view = createView(root, options);
  view.start(doc);
  const act = (...actions) => {
    for (const action of actions) {
      const next = { ...doc };
      if (codec.validate(action) && codec.apply(next, action).out === "applied") doc = next;
    }
    view.draw(doc);
  };
  return { root, view, act, doc: () => doc };
}

// The page as a reader of the file would get it: without the extra <br> of an empty line, and without
// what a view does not draw (comments, scripts and loose words).
const bare = ({ props, slides }) => {
  const parsed = document.createElement("template");
  // A browser writes <path/> as <path></path>.
  const asParsed = (html) => ((parsed.innerHTML = html), parsed.innerHTML);
  const plain = (node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return node;
    return Object.fromEntries(Object.entries(node).filter(([key]) => key !== "above" && key !== "rest").map(([key, value]) => [key, key === "html" || key === "art" ? asParsed(value) : plain(value)]));
  };
  return plain({ props, slides });
};
function onScreen(root) {
  const copy = root.cloneNode(true);
  for (const el of copy.querySelectorAll("p,h1,h2,h3,td,th")) if (el.lastChild?.localName === "br") el.lastChild.remove();
  return bare(codec.read(copy.innerHTML).doc);
}
// Every element of the deck by its path, with the part of the deck it shows.
function parts(root, doc) {
  const out = new Map();
  const add = (parent, map, path) => {
    for (const [id, node] of inOrder(map ?? {})) {
      const el = [...parent.children].find((kid) => kid.getAttribute("data-id") === id);
      out.set(path + id, { el, node });
      add(el, node.objs ?? node.paras, path + id + "/");
    }
  };
  add(root.querySelector("main"), doc.slides, "");
  return out;
}

test("after any edit the page shows the deck, and an element whose part did not change is the same one", () => {
  let kept = 0;
  for (const seed of window_.seeds) {
    const { doc, actions } = sample(randomOf(seed));
    const page = show(codec.write(doc, null));
    expect({ seed, screen: onScreen(page.root) }).toEqual({ seed, screen: bare(page.doc()) });
    for (const action of actions) {
      const before = parts(page.root, page.doc());
      page.act(action);
      expect({ seed, action, screen: onScreen(page.root) }).toEqual({ seed, action, screen: bare(page.doc()) });
      for (const [path, { el, node }] of parts(page.root, page.doc())) {
        if (before.get(path)?.node !== node) continue;
        kept += 1;
        if (before.get(path).el !== el) throw new Error("seed " + seed + ": " + path + " is another element after " + JSON.stringify(action));
      }
    }
  }
  expect(kept).toBeGreaterThan(window_.seeds.length * 20);
});

const TITLE = { slide: "s1", obj: "title", para: "p1" };
const FOX = "The quick brown fox";
const SMALL = '<main class="deck">\n<section data-id="s1" data-pos="a" class="slide">\n<div data-id="title" data-pos="a" class="obj" tabindex="0"><p data-id="p1" data-pos="a">The quick <b>brown</b> fox</p><p data-id="p2" data-pos="b"></p></div>\n<video data-id="film" data-pos="b" class="obj"></video>\n</section>\n</main>\n';
const at = (view) => {
  const now = view.caret();
  return now && [now.anchor.para, now.anchor.at, now.focus.para, now.focus.at];
};

test("a deck this app saved is not touched when it opens, but for the line of an empty paragraph", () => {
  document.body.innerHTML = "<div deck>" + codec.write(codec.read(SMALL).doc, null) + "</div>";
  const [root, film] = [document.querySelector("[deck]"), document.querySelector("video")];
  createView(root).start(codec.read(root.innerHTML).doc);
  expect(document.querySelector("video")).toBe(film);
  expect(root.querySelector('[data-id="p2"]').innerHTML).toBe("<br>");
});

// Bug it catches: a coworker types in the line somebody is in, and the caret jumps to the start.
test("the caret and a selection stay at their words while somebody else changes the paragraph", () => {
  const { view, act, doc } = show(SMALL);
  view.select({ anchor: { ...TITLE, at: 15 }, focus: { ...TITLE, at: 10 } });
  act(typing(FOX, 0, 0, "Look: ", spotOf(doc(), TITLE)));
  expect(at(view)).toEqual(["p1", 21, "p1", 16]);
  expect(String(getSelection())).toBe("brown");
  act(marking("Look: " + FOX, 0, 25, { i: "" }, spotOf(doc(), TITLE)));
  expect(at(view)).toEqual(["p1", 21, "p1", 16]);
  act(typing("Look: " + FOX, 25, 0, "!", spotOf(doc(), TITLE)));
  expect(at(view)).toEqual(["p1", 21, "p1", 16]);
  act({ t: "set", ...TITLE, props: { tag: "h2" } });
  expect(at(view)).toEqual(["p1", 21, "p1", 16]);
  // Somebody else takes out the words the caret is in, then types where it is.
  act(typing("Look: " + FOX + "!", 12, 10, "", spotOf(doc(), TITLE)));
  expect(at(view)).toEqual(["p1", 12, "p1", 12]);
  act(typing("Look: The qufox!", 12, 0, "yy", spotOf(doc(), TITLE)));
  expect(at(view)).toEqual(["p1", 12, "p1", 12]);
});

test("what the browser typed is not written again, so the caret and the letters stay as they are", () => {
  const { root, view, act, doc } = show(SMALL);
  const words = root.querySelector('[data-id="p1"]').firstChild;
  words.data = "The very quick ";
  getSelection().collapse(words, 9);
  act(typing(FOX, 4, 0, "very ", spotOf(doc(), TITLE)));
  expect(root.querySelector('[data-id="p1"]').firstChild).toBe(words);
  expect([getSelection().anchorNode, getSelection().anchorOffset]).toEqual([words, 9]);
  expect(at(view)).toEqual(["p1", 9, "p1", 9]);
});

test("every place in the words is the same place when it is read back, at line breaks and in empty lines too", () => {
  const { view, act, doc } = show(SMALL);
  act(typing(FOX, 9, 0, "\u2028", spotOf(doc(), TITLE)), typing("The quick\u2028 brown fox", 20, 0, "\u2028", spotOf(doc(), TITLE)));
  const text = doc().slides.s1.objs.title.paras.p1.text;
  for (const [para, length] of [["p1", text.length], ["p2", 0]]) {
    for (let n = 0; n <= length; n++) {
      view.select({ anchor: { ...TITLE, para, at: n } });
      expect(at(view)).toEqual([para, n, para, n]);
    }
  }
  // A click below the words puts the caret behind the extra line break.
  const box = view.elementOf({ slide: "s1", obj: "title" });
  for (const [para, n] of [["p1", text.length], ["p2", 0]]) {
    const el = view.elementOf({ ...TITLE, para });
    getSelection().collapse(el, el.childNodes.length);
    expect(at(view)).toEqual([para, n, para, n]);
  }
  // Select all in a box gives places between its paragraphs.
  getSelection().setBaseAndExtent(box, 0, box, 2);
  expect(at(view)).toEqual(["p1", 0, "p2", 0]);
});

// Bug it catches: a coworker brings a box to the front, and the person who types in it loses the keys.
test("a box that moves in the layer order keeps the keys and the caret", () => {
  const { view, act } = show(SMALL);
  const box = view.elementOf({ slide: "s1", obj: "title" });
  box.focus();
  view.select({ anchor: { ...TITLE, at: 7 } });
  act({ t: "set", slide: "s1", obj: "title", props: { pos: "c" } });
  expect(box.nextElementSibling).toBe(null);
  expect(document.activeElement).toBe(box);
  expect(at(view)).toEqual(["p1", 7, "p1", 7]);
});

// Bug it catches: a coworker's letter ends the word an input method is in the middle of.
// Bug it catches: one box goes to the back, all the others are taken out and put in again, and a video in
// one of them starts from the beginning.
test("only the thing that changes its place is moved in the page", () => {
  const thing = (id) => '<div data-id="' + id + '" data-pos="' + id + '" class="obj"></div>\n';
  const { root, act } = show('<main class="deck">\n<section data-id="s1" data-pos="a" class="slide">\n' + ["b", "c", "d", "e"].map(thing).join("") + "</section>\n</main>\n");
  const watch = new MutationObserver(() => {});
  watch.observe(root, { childList: true, subtree: true });
  for (const [obj, pos, order] of [["b", "z", "cdeb"], ["b", "a", "bcde"], ["d", "bb", "bdce"], ["d", "dd", "bcde"]]) {
    act({ t: "set", slide: "s1", obj, props: { pos } });
    expect(new Set(watch.takeRecords().flatMap(({ removedNodes }) => [...removedNodes].map((el) => el.dataset.id)))).toEqual(new Set([obj]));
    expect([...root.querySelectorAll(".obj")].map((el) => el.dataset.id).join("")).toBe(order);
  }
});

test("a paragraph with an unfinished word is left alone, and catches up after it", () => {
  let composing = null;
  const { root, view, act, doc } = show(SMALL, { composing: () => composing });
  composing = root.querySelector('[data-id="p1"]');
  composing.lastChild.data = " fox ni";
  act(typing(FOX, 0, 0, "Look: ", spotOf(doc(), TITLE)), { t: "set", slide: "s1", obj: "title", props: { x: 20 } });
  expect(composing.textContent).toBe(FOX + " ni");
  expect(view.elementOf({ slide: "s1", obj: "title" }).style.left).toBe("20%");
  composing = null;
  view.draw(doc());
  expect(root.querySelector('[data-id="p1"]').textContent).toBe("Look: " + FOX);
});

test("what a browser leaves in a box, and what a drag showed, is gone after the next draw", () => {
  const { root, view, act, doc } = show(SMALL);
  const box = view.elementOf({ slide: "s1", obj: "title" });
  box.append("loose", document.createElement("div"));
  box.style.left = "55%";
  // And a letter that the deck did not take.
  box.querySelector('[data-id="p1"]').append("!");
  view.forget(box);
  view.draw(doc());
  expect([...box.childNodes].map((node) => node.dataset?.id)).toEqual(["p1", "p2"]);
  expect(box.firstChild.textContent).toBe(FOX);
  expect(box.hasAttribute("style")).toBe(false);
  box.style.left = "55%";
  view.restore({ slide: "s1", obj: "title" }, doc());
  expect(box.hasAttribute("style")).toBe(false);
  box.setAttribute("slides-chosen", "");
  act({ t: "set", slide: "s1", obj: "title", props: { x: 20 } });
  expect(box.hasAttribute("slides-chosen")).toBe(true);
  // Only the parser takes this name.
  act({ t: "set", slide: "s1", obj: "title", props: { "@@click": "go()" } });
  expect(root.querySelector('[data-id="title"]').outerHTML).toContain('@click="go()"');
});
