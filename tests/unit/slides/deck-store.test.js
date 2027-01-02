/**
 * @jest-environment node
 */
// The deck in memory (src/slides/deck.js), its undo list (history.js) and two versions of it put
// together (merge.js): what a person can lose while they edit, save and go back.
import { jest } from "@jest/globals";
import jsdom from "jsdom";
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { RECORD, bytes, closeRooms, roomOf as roomFor, until } from "../../helpers/deck-room.js";
import { codec, marking, splitting, spotOf, typing } from "../../../src/slides/deck-codec.js";
import { createDeck } from "../../../src/slides/deck.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { createHistory } from "../../../src/slides/history.js";
import { mergeDecks } from "../../../src/slides/merge.js";
import { sample } from "./deck-sample.mjs";

// Always run: edits of several parts that change nothing, which were a step of their own, and (114) two drawings of
// one chart, one of them without the mark of its numbers.
const window_ = seedWindowHelpers.seedWindow({ name: "deck in memory", full: 2000, routine: 120, keep: [97, 114, 330, 956, 1783] });
const rooms = seedWindowHelpers.seedWindow({ name: "two decks in a room", full: 60, routine: 6 });
function randomOf(seed) {
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) random();
  return random;
}

const roomOf = (inner = SMALL, how) => roomFor(inner, how);
const pageOf = (inner) => new jsdom.JSDOM("<!doctype html><body><div deck>" + inner + "</div>").window.document;
const thing = (id, left, inside = "") => '<div class="obj" data-id="' + id + '" data-kind="box" data-pos="' + id + '" style="left:' + left + '%;top:10%;width:20%;height:20%">' + inside + "</div>";
const SMALL = '<main class="deck"><section class="slide" data-id="s1" data-pos="a">' + thing("title", 10, '<p data-id="p1" data-pos="a">The quick brown fox</p>') + thing("b", 40) + thing("c", 70) + '</section><section class="slide" data-id="s2" data-pos="b"></section></main>';
const TITLE = { slide: "s1", obj: "title", para: "p1" };
function open(inner = SMALL, options) {
  const deck = createDeck(pageOf(inner).querySelector("[deck]"), options);
  const words = () => deck.view().slides.s1.objs.title.paras.p1.text;
  const type = (letters, at = words().length) => [...letters].forEach((letter, n) => deck.edit(typing(words(), at + n, 0, letter, spotOf(deck.view(), TITLE)), { typing: true }));
  const left = (obj) => deck.view().slides.s1.objs[obj]?.props.x;
  const move = (...ids) => deck.edit(ids.map((obj) => ({ t: "set", slide: "s1", obj, props: { x: left(obj) + 5 } })));
  return { deck, words, type, left, move };
}

// ---- undo ----

test("undo to the start and redo to the end give the same deck, step by step", () => {
  let steps = 0;
  for (const seed of window_.seeds) {
    const { doc, actions } = sample(randomOf(seed));
    const deck = createDeck({ innerHTML: codec.write(doc, RECORD) });
    const states = [bytes(deck.view())];
    for (const action of actions) {
      if (codec.validate(action) && deck.edit(action) && bytes(deck.view()) !== states.at(-1)) states.push(bytes(deck.view()));
    }
    steps += states.length - 1;
    const back = [bytes(deck.view())];
    while (deck.canUndo()) {
      expect({ seed, undo: deck.undo().ok }).toEqual({ seed, undo: true });
      back.unshift(bytes(deck.view()));
    }
    expect({ seed, back }).toEqual({ seed, back: states });
    const forth = [bytes(deck.view())];
    while (deck.canRedo()) {
      expect({ seed, redo: deck.redo().ok }).toEqual({ seed, redo: true });
      forth.push(bytes(deck.view()));
    }
    expect({ seed, forth }).toEqual({ seed, forth: states });
  }
  expect(steps).toBeGreaterThan(window_.seeds.length * 3);
});

// Bug it catches: undo that takes back one letter at a time, or a whole paragraph at once.
test("typing is taken back word by word, and what was done between is a step of its own", () => {
  const { deck, words, type } = open();
  type(" jumps over it");
  const seen = [];
  while (deck.undo().ok) seen.push(words());
  expect(seen).toEqual(["The quick brown fox jumps over", "The quick brown fox jumps", "The quick brown fox"]);
  while (deck.redo().ok);
  expect(words()).toBe("The quick brown fox jumps over it");
  type("s");
  deck.edit(marking(words(), 0, 3, { b: "" }, spotOf(deck.view(), TITLE)));
  type("e");
  deck.pause();
  type("lf");
  const steps = [];
  while (deck.undo().ok) steps.push(words() + " " + deck.view().slides.s1.objs.title.paras.p1.marks.length);
  expect(steps.slice(0, 4)).toEqual(["The quick brown fox jumps over itse 2", "The quick brown fox jumps over its 2", "The quick brown fox jumps over its 0", "The quick brown fox jumps over it 0"]);
});

test("letters taken out one by one, forwards or backwards, come back together", () => {
  for (const at of [(n) => 18 - n, () => 10]) {
    const { deck, words } = open();
    for (let n = 0; n < 4; n++) deck.edit(typing(words(), at(n), 1, "", spotOf(deck.view(), TITLE)), { typing: true });
    expect(words()).toHaveLength(15);
    deck.undo();
    expect(words()).toBe("The quick brown fox");
    expect(deck.canUndo()).toBe(false);
  }
});

const nudge = (deck, props, obj = "b") => deck.edit({ t: "set", slide: "s1", obj, props }, { typing: true });

test("a box moved with the arrow keys, in two directions, goes back in one step", () => {
  const { deck } = open(SMALL.replace("left:40%", "left:512px"));
  for (const props of [{ x: 41, "css:left": null }, { x: 42 }, { y: 11 }, { y: 12 }]) nudge(deck, props);
  const moved = bytes(deck.view());
  deck.undo();
  expect(bytes(deck.view())).toBe(bytes(codec.read(SMALL.replace("left:40%", "left:512px")).doc));
  expect(deck.canUndo()).toBe(false);
  deck.redo();
  expect(bytes(deck.view())).toBe(moved);
});

// Bug it catches: the word from before a change goes away with the letters that came after it.
test("what was typed before something that was undone is a step of its own", () => {
  const { deck, words, type } = open();
  type("es");
  deck.edit({ t: "set", ...TITLE, props: { "css:text-align": "center" } });
  deck.undo();
  type("!");
  deck.undo();
  expect(words()).toBe("The quick brown foxes");
  nudge(deck, { x: 41 });
  nudge(deck, { x: 71 }, "c");
  deck.undo();
  nudge(deck, { x: 42 });
  deck.undo();
  expect(deck.view().slides.s1.objs.b.props.x).toBe(41);
});

// Bug it catches: an undo that says somebody else changed it, to a person who works alone.
test("moved there and back, or the same word typed over itself, is no step", () => {
  const { deck, left, move, words, type } = open();
  move("c");
  nudge(deck, { x: 41 });
  nudge(deck, { x: 40 });
  deck.edit(typing(words(), 16, 3, "f", spotOf(deck.view(), TITLE)), { typing: true });
  type("ox");
  expect(words()).toBe("The quick brown fox");
  expect(deck.undo().ok).toBe(true);
  expect(left("c")).toBe(70);
  expect(deck.canUndo()).toBe(false);
});

// Bug it catches: three slides with large pictures, taken back, cost everything that was done before them.
test("large things that wait for a redo leave the steps before them, and the last one can come back", () => {
  let doc = codec.read(SMALL).doc;
  let id = 0;
  const send = (action) => {
    const next = { ...doc };
    const { inverse } = codec.apply(next, action);
    doc = next;
    return { id: ++id, inverse };
  };
  const history = createHistory({ codec, view: () => doc, send, bytes: 9000 });
  for (let x = 41; x <= 50; x++) history.push(send(setX("b", x)));
  for (const slide of ["n1", "n2", "n3"]) history.push(send({ t: "add", slide, value: { props: { pos: "c" + slide, "@title": "x".repeat(5000) }, objs: {} } }));
  for (let n = 0; n < 3; n++) history.undo();
  expect(history.redo().ok).toBe(true);
  expect(Object.keys(doc.slides)).toEqual(["s1", "s2", "n1"]);
  for (let n = 0; n < 11; n++) expect({ n, ...history.undo() }).toMatchObject({ n, ok: true });
  expect(bytes(doc)).toBe(bytes(codec.read(SMALL).doc));
});

// Bug it catches: somebody types in a line with a picture in it, and each letter keeps the whole picture for its undo.
test("many edits of one large thing count once when they are saved, and count while the room can refuse them", () => {
  for (const [open, left] of [[false, 3], [true, 1]]) {
    let doc = codec.read(SMALL).doc;
    let id = 0;
    const send = (action) => {
      const next = { ...doc };
      const { inverse } = codec.apply(next, action);
      doc = next;
      return { id: ++id, inverse };
    };
    const history = createHistory({ codec, view: () => doc, send, open: () => open, bytes: 100_000 });
    for (const x of [41, 42]) history.push(send(setX("b", x)));
    for (let n = 1; n <= 40; n++) history.push(send({ t: "set", slide: "s1", obj: "b", props: { "@title": "x".repeat(5000) + n } }), { typing: true });
    let steps = 0;
    while (history.undo().ok) steps += 1;
    expect({ open, steps, title: doc.slides.s1.objs.b.props["@title"] }).toEqual({ open, steps: left, title: undefined });
  }
});

test("a new edit after an undo ends the redo, and an edit that does not fit or changes nothing is no step", () => {
  const { deck, type, left, move } = open();
  move("b");
  deck.undo();
  expect(deck.canRedo()).toBe(true);
  expect(deck.edit({ t: "set", slide: "s1", obj: "gone", props: { x: 5 } })).toBe(false);
  deck.edit({ t: "set", slide: "s1", obj: "b", props: { x: left("b") } });
  deck.edit(marking("The quick brown fox", 0, 3, { b: null }, spotOf(deck.view(), TITLE)));
  expect([deck.canUndo(), deck.canRedo()]).toEqual([false, true]);
  type("s");
  expect([deck.canUndo(), deck.canRedo()]).toEqual([true, false]);
  expect(() => deck.edit({ t: "set", slide: "s1", obj: "b", props: { x: "wide" } })).toThrow(/does not take/);
});

// ---- the page's own save, and a page that another tab saved ----

const change = (inner, ...actions) => {
  const { doc } = codec.read(inner);
  for (const action of actions) expect(codec.apply(doc, action).out).toBe("applied");
  return codec.write(doc, { ...RECORD, commit: "c00000000009" });
};
const setX = (obj, x) => ({ t: "set", slide: "s1", obj, props: { x } });

test("a page that another tab saved is taken over, with this tab's own edits kept and still to save", () => {
  const { deck, left, words, type } = open();
  type("es");
  const theirs = change(SMALL, setX("b", 55), typing("The quick brown fox", 4, 0, "very ", { ...TITLE, next: null }));
  const land = deck.merge({ document: pageOf(theirs), base: pageOf(SMALL) });
  expect(left("b")).toBe(40);
  expect(land()).toBe(true);
  expect([left("b"), words()]).toEqual([55, "The very quick brown foxes"]);
  expect(deck.serialize()).toContain("c00000000009");
  deck.undo();
  expect([left("b"), words()]).toEqual([55, "The very quick brown fox"]);
});

// Bug it catches: two titles typed in two tabs become one, or the end of an old line goes on a new one.
test("one paragraph that two tabs changed keeps both changes when a letter lies between, and else is refused", () => {
  const para = (inner) => codec.read(SMALL.replace("The quick brown fox", inner)).doc;
  const wordsOf = (doc) => /<p data-id="p1"[^>]*>(.*?)<\/p>/.exec(bytes(doc))[1];
  const both = (...versions) => {
    const [base, one, two] = versions.map(para);
    const merged = [[one, two], [two, one]].map(([ours, theirs]) => {
      try {
        return wordsOf(mergeDecks(base, ours, theirs));
      } catch (error) {
        return /same place/.test(error.message) ? null : error.message;
      }
    });
    expect(merged[0]).toBe(merged[1]);
    return merged[0];
  };
  for (const [want, ...versions] of [
    [null, "", "Q4 retention", "2027 plans"],
    [null, "Launch on Friday", "Postponed until March", "Launch on Friday at 9am"],
    [null, "First point. Second point.", "First point. ", "First point. Second point. (cut)"],
    [null, "Launch on Friday", "Launch on Monday", "Launch on Sunday"],
    [null, "Launch on Friday", "Launch on <b>Friday</b>", "Launch on <i>Friday</i>"],
    ["The very quick brown foxes", "The quick brown fox", "The very quick brown fox", "The quick brown foxes"],
    ["<b>Quarterly</b> review for Q4 2026", "Quarterly review for Q4", "<b>Quarterly</b> review for Q4", "Quarterly review for Q4 2026"],
    ["Go, stop, go <i>now</i>", "Go, go, go", "Go, stop, go", "Go, go, go <i>now</i>"],
    ["Hi 😁 there!", "Hi 😀 there", "Hi 😁 there", "Hi 😀 there!"],
  ]) expect({ versions, merged: both(...versions) }).toEqual({ versions, merged: want });
});

// Bug it catches: Enter in the same place in two tabs, and the words after it are there twice.
test("the same line cut by both tabs is refused, and a new line from each with the lines as they were stays", () => {
  const spot = (doc) => spotOf(doc, TITLE);
  const enter = (id, at, pos = "b") => ({ doc }) => codec.apply(doc, splitting("The quick brown fox", at, id, { pos, tag: "p" }, spot(doc)));
  const [base, ...tabs] = [null, enter("n1", 9), enter("n2", 9), enter("n3", 19, "c"), enter("n4", 19, "d")].map((make) => {
    const read = codec.read(SMALL);
    make?.(read);
    return read.doc;
  });
  const linesOf = (doc) => Object.values(doc.slides.s1.objs.title.paras).map(({ text }) => text);
  expect(linesOf(tabs[0])).toEqual(["The quick", " brown fox"]);
  for (const [ours, theirs] of [[0, 1], [1, 0]]) expect(() => mergeDecks(base, tabs[ours], tabs[theirs])).toThrow(/same place/);
  expect(linesOf(mergeDecks(base, tabs[2], tabs[3])).sort()).toEqual(["", "", "The quick brown fox"]);
  expect(linesOf(mergeDecks(base, tabs[0], tabs[3])).sort()).toEqual(["", " brown fox", "The quick"]);
});

// Bug it catches: an AI agent that wrote the deck without ids writes it anew with a slide at the top, and what this tab
// has not saved yet lands on another slide.
test("in a file without ids, what is not saved yet stays with the slide it was made on", () => {
  const plain = (...slides) => '<main class="deck">' + slides.map(([title, ...lines]) => '<section class="slide"><h1>' + title + "</h1>" + lines.map((line) => '<div class="obj"><p>' + line + "</p></div>").join("") + "</section>").join("") + "</main>";
  const [WELCOME, COSTS, NEXT] = [["Welcome", "Hello all of you"], ["Costs", "We spent four million", "Most of it on flour"], ["Next steps", "Hire a baker"]];
  const has = (deck) => Object.values(deck.view().slides).sort((a, b) => (a.props.pos < b.props.pos ? -1 : 1)).map(({ objs }) => Object.values(objs).map((one) => (one.text ?? Object.values(one.paras)[0].text) + (one.props.x === 60 ? "!" : "")).join(" / "));
  for (const [theirs, want] of [
    [[["Agenda", "Three points"], WELCOME, COSTS, NEXT], ["Agenda / Three points", "Welcome / Hello all of you", "Costs / We spent four million / Most of it on flour!", "Next steps / Hire a baker"]],
    [[COSTS, NEXT], ["Costs / We spent four million / Most of it on flour!", "Next steps / Hire a baker"]],
    [[["Hi", "Good morning"], [...COSTS.slice(0, 2), "And more", COSTS[2]], ["Plans", "None"]], ["Hi / Good morning", "Costs / We spent four million / And more / Most of it on flour!", "Plans / None"]],
  ]) {
    const { deck } = open(plain(WELCOME, COSTS, NEXT));
    const [slide, { objs }] = Object.entries(deck.view().slides).find(([, one]) => Object.values(one.objs)[0].text === "Costs");
    deck.edit({ t: "set", slide, obj: Object.keys(objs)[2], props: { x: 60 } });
    deck.merge({ document: pageOf(plain(...theirs)), base: pageOf(plain(WELCOME, COSTS, NEXT)) })();
    expect(has(deck)).toEqual(want);
    // The next time, the page that both started from is the one without ids.
    deck.edit({ t: "set", slide, obj: Object.keys(objs)[2], props: { x: 61 } });
    deck.edit({ t: "set", slide, obj: Object.keys(objs)[2], props: { x: 60 } });
    deck.merge({ document: pageOf(plain(["First", "Before all"], ...theirs)), base: pageOf(plain(...theirs)) })();
    expect(has(deck)).toEqual(["First / Before all", ...want]);
  }
});

// Bugs they catch: an AI agent writes the file anew, without the comments and with speaker notes, and an answer to a comment
// that is not saved yet lands in the notes, which can be for everybody. Or it puts what the notes say in a box on the slide,
// and what somebody still writes in the notes is there for the whole room.
test.each([["comment", "Is this right?", "notes", "Greet everyone"], ["notes", "Greet everyone", "box", "Greet everyone"]])("what somebody writes in a %s that says %s never gets into the %s of another version", (kind, words, other, theirs) => {
  const plain = (name, said) => '<main class="deck"><section class="slide"><h1>Welcome</h1><div data-kind="' + name + '"><p>' + said + "</p></div></section></main>";
  const from = plain(kind, words);
  const { deck } = open(from);
  const [[slide, { objs }]] = Object.entries(deck.view().slides);
  const obj = Object.keys(objs).find((id) => objs[id].props["@data-kind"] === kind);
  deck.edit({ t: "add", slide, obj, para: "answer", value: { props: { tag: "p", pos: "b" }, text: "Never tell the client", marks: [] } });
  expect(() => deck.merge({ document: pageOf(plain(other, theirs)), base: pageOf(from) })).toThrow(/same place/);
});

// Bug it catches: with no page to compare with, a tab that has nothing to save says it cannot merge.
test("with no common page, a tab with nothing to save takes what arrives, and one with edits says no", () => {
  const theirs = { document: pageOf(change(SMALL, setX("b", 55))), base: null };
  const { deck, left, move } = open();
  expect(deck.merge(theirs)()).toBe(false);
  expect(left("b")).toBe(55);
  move("c");
  deck.serialize();
  deck.captured("save-1");
  expect(() => deck.merge(theirs)).toThrow(/same place/);
  deck.saved("save-1");
  expect(deck.merge(theirs)()).toBe(false);
  move("c");
  deck.serialize();
  deck.captured("save-2");
  move("c");
  deck.saved("save-2");
  expect(() => deck.merge(theirs)).toThrow(/same place/);
});

test("undo puts back what a coworker left there, and says so when nothing is left to put back", () => {
  const { deck, left, move } = open();
  move("b", "c");
  const now = deck.serialize();
  deck.merge({ document: pageOf(change(now, { t: "del", slide: "s1", obj: "b" })), base: pageOf(now) })();
  expect(deck.undo().ok).toBe(true);
  expect([left("b"), left("c")]).toEqual([undefined, 70]);
  move("c");
  const then = deck.serialize();
  deck.merge({ document: pageOf(change(then, { t: "del", slide: "s1", obj: "c" })), base: pageOf(then) })();
  expect(deck.undo()).toEqual({ ok: false, why: "changed" });
});

// Every value of a deck by its path, with the words of a paragraph as one value.
function flat(node, path = "", out = new Map()) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return out.set(path, JSON.stringify(node));
  if (node.text !== undefined) out.set(path + "/words", JSON.stringify([node.text, node.marks]));
  const rest = Object.entries(node).filter(([key]) => node.text === undefined || (key !== "text" && key !== "marks"));
  if (!rest.length) out.set(path + "/", "");
  for (const [key, value] of rest) flat(value, path + "/" + key, out);
  return out;
}

const EMPTY = '["",[]]';
test("two versions put together have every change of both, or are refused", () => {
  const counts = { merged: 0, refused: 0, words: 0 };
  for (const seed of window_.seeds) {
    const random = randomOf(seed);
    const { doc, actions } = sample(random);
    const base = codec.read(codec.write(doc, null)).doc;
    const [ours, theirs] = [0, 1].map((who) => {
      const copy = structuredClone(base);
      for (const action of actions.filter((_, at) => at % 4 === who)) if (codec.validate(action) && codec.fits(copy, action)) codec.apply(copy, action);
      return copy;
    });
    expect(bytes(mergeDecks(base, ours, base))).toBe(bytes(ours));
    expect(bytes(mergeDecks(base, base, theirs))).toBe(bytes(theirs));
    let merged;
    try {
      merged = mergeDecks(base, ours, theirs);
    } catch (error) {
      expect(error.message).toMatch(/same place/);
      counts.refused += 1;
      continue;
    }
    counts.merged += 1;
    expect({ seed, again: bytes(codec.read(bytes(merged)).doc) }).toEqual({ seed, again: bytes(merged) });
    const [b, o, t, m] = [base, ours, theirs, merged].map((one) => flat(one));
    for (const path of new Set([...b.keys(), ...o.keys(), ...t.keys(), ...m.keys()])) {
      const [was, mine, its, now] = [b, o, t, m].map((one) => one.get(path));
      if (path.endsWith("/")) continue;
      // A new row gets a cell for the other side's new column, and loses an empty one with a column that
      // the other side took out.
      if (path.includes("/cells/") && was === undefined && (now === undefined || (mine ?? its) === undefined)) {
        if (path.endsWith("/words")) expect({ seed, path, lost: mine ?? its ?? EMPTY }).toEqual({ seed, path, lost: EMPTY });
        continue;
      }
      if (mine !== was && its !== was && mine !== its) {
        // Each side put its letters in and took its own out, and no more.
        const [before, one, two, after] = [was, mine, its, now].map((words) => JSON.parse(words)[0].length);
        expect({ seed, path, words: path.endsWith("/words"), after }).toEqual({ seed, path, words: true, after: one + two - before });
        expect({ seed, same: flat(mergeDecks(base, theirs, ours)).get(path) }).toEqual({ seed, same: now });
        counts.words += 1;
      } else expect({ seed, path, now }).toEqual({ seed, path, now: mine === was ? its : mine });
    }
  }
  expect(counts.merged).toBeGreaterThan(counts.refused);
  expect(counts.words).toBeGreaterThan(0);
});

// ---- the live room ----

afterEach(closeRooms);

test("two people type and undo in one room, and each takes back only their own", async () => {
  const room = roomOf();
  const [ana, ben] = [open(), open()];
  const lives = [room.client(), room.client()];
  expect(await Promise.all([ana.deck.join(lives[0]), ben.deck.join(lives[1])])).toEqual([{ joined: true, missed: 0 }, { joined: true, missed: 0 }]);
  ana.type("es");
  ben.type("very ", 4);
  ben.move("b");
  await room.settle(...lives);
  expect([ana.words(), ben.words()]).toEqual(Array(2).fill("The very quick brown foxes"));
  expect(ana.deck.undo().ok).toBe(true);
  await room.settle(...lives);
  expect([ben.words(), ben.left("b")]).toEqual(["The very quick brown fox", 45]);
  expect(ana.deck.undo()).toEqual({ ok: false, why: "empty" });
  while (ben.deck.undo().ok);
  await room.settle(...lives);
  expect(bytes(room.file())).toBe(bytes(codec.read(SMALL).doc));
});

// Bug it catches: undo puts back the value from before a coworker's edit, which got in first.
test("undo after two people moved one thing at once gives the other one's place, not the old one", async () => {
  const room = roomOf();
  const people = [open(), open()];
  const lives = [room.client(), room.client()];
  await Promise.all(people.map(({ deck }, at) => deck.join(lives[at])));
  people.forEach(({ deck }, at) => deck.edit(setX("b", [60, 20][at])));
  await room.settle(...lives);
  const last = people[0].left("b") === 60 ? 0 : 1;
  expect(people[last].deck.undo().ok).toBe(true);
  await room.settle(...lives);
  expect(people.map(({ left }) => left("b"))).toEqual(Array(2).fill([60, 20][1 - last]));
});

// Bugs it catches: somebody without a connection takes back what they added, and the words that a coworker wrote in it
// meanwhile are gone from the file, with no word about it. Or a Redo after that is refused, and the other lines are gone.
const TWO = Object.fromEntries([["q1", "x", "Thank the cook"], ["q2", "y", "Close at nine"]].map(([id, pos, text]) => [id, { props: { tag: "p", pos }, text, marks: [] }]));
const withTwo = (props) => ({ t: "add", slide: "s1", obj: "n", value: { props, paras: TWO } });
const PLACE = { slide: "s1", obj: "title", para: "p1", next: null };
const pasted = () => ({ t: "batch", actions: [splitting("The quick brown fox", 19, "q2", { tag: "p", pos: "y" }, PLACE), { t: "add", slide: "s1", obj: "title", para: "q1", value: TWO.q1, before: "q2" }, typing("", 0, 0, "Close at nine", { ...PLACE, para: "q2" })] });
test.each([
  ["two pasted lines", "title", pasted(), ["p1", "q1"]],
  ["two lines", "title", { t: "batch", actions: Object.entries(TWO).map(([para, value]) => ({ t: "add", slide: "s1", obj: "title", para, value })) }, ["p1", "q1"]],
  ["the first speaker notes", "n", withTwo({ tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }), ["q1"]],
  ["a box", "n", withTwo({ tag: "div", pos: "x", "@class": "obj", "@data-kind": "box" }), ["q1", "q2"]],
])("an undo of %s that comes late leaves what a coworker wrote in it meanwhile", async (_, obj, added, left) => {
  const room = roomOf();
  const [ana, ben] = [open(), open()];
  const lives = [room.client(), room.client()];
  const lost = jest.fn();
  await Promise.all([ana, ben].map(({ deck }, at) => deck.join(lives[at], { lost })));
  ana.deck.edit(added);
  await room.settle(...lives);
  const back = room.offline(lives[0]);
  ben.deck.edit(typing("Thank the cook", 14, 0, " and the band", spotOf(ben.deck.view(), { slide: "s1", obj, para: "q1" })));
  await room.settle(lives[1]);
  expect(ana.deck.undo().ok).toBe(true);
  back();
  await room.settle(...lives);
  const { paras } = room.file().slides.s1.objs[obj];
  expect([paras.q1?.text, Object.keys(paras).sort()]).toEqual(["Thank the cook and the band", left]);
  // The box is there with all its lines, so there is nothing to make again.
  expect(ana.deck.redo().ok).toBe(!left.includes("q2"));
  await room.settle(...lives);
  const all = inOrder(room.file().slides.s1.objs[obj].paras).map(([, { text }]) => text);
  expect(all.slice(-2)).toEqual(["Thank the cook and the band", "Close at nine"]);
  expect(ben.deck.view()).toEqual(room.file());
  expect(lost).not.toHaveBeenCalled();
});

// Bug it catches: the page saves what a person typed while the room was on its way, the room finds it
// in the file, and then gets it from the tab as well: the word is there twice.
test("what is typed before the room is there gets in once, and a save meanwhile leaves it to the room", async () => {
  const room = roomOf();
  const ana = open();
  const live = room.client();
  const joining = ana.deck.join(live);
  ana.type("es");
  expect(ana.deck.serialize({ purpose: "save" })).not.toContain("foxes");
  expect(ana.deck.serialize({ purpose: "download" })).toContain("foxes");
  await joining;
  await room.settle(live);
  expect(room.file().slides.s1.objs.title.paras.p1.text).toBe("The quick brown foxes");
  ana.deck.undo();
  await room.settle(live);
  expect(room.file().slides.s1.objs.title.paras.p1.text).toBe("The quick brown fox");
});

test("on a host with no room, and after a room ends, the page saves the edits itself", async () => {
  const none = open();
  const joining = none.deck.join({ ready: Promise.resolve(), status: { mode: "unavailable" }, view: () => null, close() {} });
  none.type("es");
  const before = none.deck.revision;
  expect(await joining).toEqual({ joined: false, missed: 0, outdated: false, apart: false, left: true });
  expect(none.deck.revision).toBeGreaterThan(before);
  expect(none.deck.serialize()).toContain("foxes");

  const room = roomOf();
  const ana = open();
  await ana.deck.join(room.client());
  ana.type("es");
  const then = ana.deck.revision;
  let told;
  ana.deck.leave({ closed: (what) => (told = what) });
  expect([told, ana.words()]).toEqual([{ left: true, outdated: false }, "The quick brown foxes"]);
  expect(ana.deck.revision).toBeGreaterThan(then);
  ana.type("!");
  expect(ana.deck.serialize()).toContain("foxes!");
});

// Bug it catches: a host that was asleep answers the first time with an error, and the tab edits alone for good
// while the others are in the room.
test("a room that answers with errors at first is waited for, and has what was typed meanwhile once", async () => {
  const room = roomOf();
  for (let n = 0; n < 2; n++) room.host.fault("unknown", (request) => request.url.includes("/_/sync/room"));
  const ana = open();
  const live = room.client();
  const joining = ana.deck.join(live);
  await live.ready;
  expect([Boolean(live.status.error), live.view()]).toEqual([true, null]);
  ana.type("es");
  expect(ana.deck.pending).toBe(true);
  expect(ana.deck.serialize()).not.toContain("foxes");
  expect((await joining).joined).toBe(true);
  await room.settle(live);
  expect(room.file().slides.s1.objs.title.paras.p1.text).toBe("The quick brown foxes");
  await until(() => !ana.deck.pending);
});

// Bugs it catches: something between the page and its host holds the first answer back for good, and every save
// leaves out what was typed. Or autosave hears nothing when the room is given up, and the tab is closed.
test.each(["answers with errors", "never answers"])("a room that %s is given up, and the page saves what was typed", async (how) => {
  const room = roomOf();
  const never = setInterval(() => room.host.fault("drop"), 1);
  for (let n = 0; n < 50; n++) room.host.fault("drop");
  const silent = { ready: new Promise(() => {}), status: { mode: "connecting" }, view: () => null, subscribe: () => () => {}, close() {} };
  const heard = [];
  const ana = open(SMALL, { changed: () => heard.push(ana.deck.serialize().includes("foxes")) });
  const joining = ana.deck.join(how === "never answers" ? silent : room.client(), { giveUp: new Promise((resolve) => setTimeout(resolve, 40)) });
  ana.type("es");
  const before = ana.deck.revision;
  expect(await joining).toEqual({ joined: false, missed: 0, outdated: false, apart: true, left: true });
  clearInterval(never);
  expect(ana.deck.revision).toBeGreaterThan(before);
  expect([ana.deck.pending, heard]).toEqual([false, [false, false, true]]);
});

// Bug it catches: a coworker's save arrives while the room is on its way, and this tab's own next save takes it
// out of the file again.
test("what another tab saved while the room is on its way stays in this tab's save", () => {
  const ana = open();
  ana.deck.join({ ready: new Promise(() => {}), status: { mode: "connecting" }, view: () => null, close() {} });
  ana.type("es");
  const ben = open();
  ben.move("b");
  ana.deck.merge({ document: pageOf(ben.deck.serialize()), base: pageOf(SMALL) })();
  expect([ana.left("b"), ana.words()]).toEqual([45, "The quick brown foxes"]);
  const saved = codec.read(ana.deck.serialize()).doc.slides.s1.objs;
  expect([saved.b.props.x, saved.title.paras.p1.text]).toEqual([45, "The quick brown fox"]);
});

test("a host with another version of decks asks for a reload, at the start and later", async () => {
  const theirs = Object.create(codec, { version: { value: codec.version + 1 } });
  const room = roomOf(SMALL, { theirs });
  const newer = room.client(theirs);
  await newer.ready;
  await newer.submit(setX("b", 50)).admitted;
  const ana = open();
  expect(await ana.deck.join(room.client())).toEqual({ joined: false, missed: 0, outdated: true, apart: false, left: false });

  // The host was updated while this tab was in the room.
  const ben = open();
  const live = roomOf().client();
  let told = null;
  await ben.deck.join(live, { closed: (how) => (told = how) });
  ben.type("es");
  const { status } = live;
  Object.defineProperty(live, "status", { get: () => ({ ...status, pending: 1, error: new Error("deck codec: the room reads version 2 and this page reads version 1") }) });
  await until(() => told);
  expect(told).toEqual({ left: true, outdated: true });
  expect(ben.words()).toBe("The quick brown foxes");
  // What the newer version saved meanwhile is not written over.
  expect(() => ben.deck.merge({ document: pageOf(SMALL), base: pageOf(SMALL) })).toThrow(/before an update/);
});

// Bug it catches: a slip before the room is there, taken back at once. The room hears of both, and everything a
// coworker did on that slide since the page was loaded is gone.
test("what is taken back before the room is there never gets to it, and what is made again does", async () => {
  const room = roomOf();
  const [ana, ben] = [open(), open()];
  const theirs = room.client();
  await ben.deck.join(theirs);
  ben.type(" and Ben");
  ben.move("b");
  await room.settle(theirs);
  const now = bytes(room.file());
  const mine = room.client();
  const joining = ana.deck.join(mine, {});
  ana.deck.edit({ t: "del", slide: "s1" });
  ana.deck.undo();
  for (const x of [41, 42]) nudge(ana.deck, { x });
  ana.deck.undo();
  expect(ana.deck.pending).toBe(false);
  ana.deck.edit({ t: "set", slide: "s1", obj: "c", props: { y: 30 } });
  ana.type("es", 19);
  expect([ana.deck.undo().ok, ana.deck.undo().ok, ana.deck.redo().ok, ana.deck.redo().ok, ana.deck.undo().ok, ana.deck.redo().ok]).toEqual(Array(6).fill(true));
  expect((await joining).joined).toBe(true);
  await room.settle(mine, theirs);
  expect(ben.words()).toBe("The quick brown foxes and Ben");
  expect([ana.deck.undo().ok, ana.deck.undo().ok, ana.deck.undo().ok]).toEqual([true, true, false]);
  await room.settle(mine, theirs);
  expect(bytes(room.file())).toBe(now);
});

// Bug it catches: a box is pushed twice with an arrow key while a coworker moves it. The step of two edits keeps
// the old place, and its undo takes the coworker's away.
test("a step of several edits gives back what a coworker left, before them or between them", async () => {
  for (const between of [false, true]) {
    const room = roomOf();
    const people = [open(), open()];
    const lives = [room.client(), room.client()];
    await Promise.all(people.map(({ deck }, at) => deck.join(lives[at])));
    const [ana, ben] = people;
    if (between) {
      nudge(ana.deck, { x: 41 });
      await room.settle(...lives);
    }
    // Ana does not know of an edit that the room has before hers.
    const comeBack = room.offline(lives[0]);
    ben.deck.edit(setX("b", 80));
    await room.settle(lives[1]);
    if (!between) nudge(ana.deck, { x: 41 });
    nudge(ana.deck, { x: 42 });
    comeBack();
    await room.settle(...lives);
    expect(ben.left("b")).toBe(42);
    ana.deck.undo();
    await room.settle(...lives);
    expect({ between, x: ben.left("b"), more: ana.deck.canUndo() }).toEqual({ between, x: 80, more: false });
  }
});

// Bug it catches: somebody replaces a name everywhere, twice in one line, and a coworker deletes a box that had it too.
// Undo says that the words were changed, and takes nothing back.
test("words changed in many places come back where a coworker left them, also two in one line", () => {
  const line = (id, text) => '<p data-id="' + id + '" data-pos="a">' + text + "</p>";
  const { deck } = open('<main class="deck"><section class="slide" data-id="s1" data-pos="a">' + thing("one", 10, line("p1", "Acme and Acme")) + thing("two", 40, line("p2", "By Acme")) + thing("three", 70, line("p3", "Acme or Acme")) + "</section></main>");
  const at = (obj, para) => ({ slide: "s1", obj, para });
  const text = (obj) => Object.values(deck.view().slides.s1.objs[obj]?.paras ?? {}).map((one) => one.text).join();
  const next = { ...deck.view() };
  const edits = [["three", "p3", 8], ["three", "p3", 0], ["two", "p2", 3], ["one", "p1", 9], ["one", "p1", 0]].map(([obj, para, from]) => {
    const action = typing(next.slides.s1.objs[obj].paras[para].text, from, 4, "Dunlin", spotOf(next, at(obj, para)));
    codec.apply(next, action);
    return action;
  });
  deck.edit(edits);
  expect(["one", "two", "three"].map(text)).toEqual(["Dunlin and Dunlin", "By Dunlin", "Dunlin or Dunlin"]);
  // A coworker's edits, which are no steps of this person's.
  deck.edit({ t: "del", slide: "s1", obj: "two" }, { quiet: true });
  deck.edit({ ...typing("Dunlin or Dunlin", 2, 1, "N", spotOf(deck.view(), at("three", "p3"))) }, { quiet: true });
  expect(deck.undo().ok).toBe(true);
  expect(["one", "two", "three"].map(text)).toEqual(["Acme and Acme", "", "DuNlin or Acme"]);

  // The second edit of a line can be of what the first one put there.
  const spot = { ...at("one", "p1"), next: null };
  deck.edit([typing("Acme and Acme", 5, 0, "foo ", spot), typing("Acme foo and Acme", 6, 2, "ee", spot), { t: "set", slide: "s1", obj: "three", props: { x: 20 } }]);
  expect(text("one")).toBe("Acme fee and Acme");
  deck.edit({ t: "del", slide: "s1", obj: "three" }, { quiet: true });
  expect(deck.undo().ok).toBe(true);
  expect(text("one")).toBe("Acme and Acme");
});

// Bug it catches: the same with slides that are much alike, with one that was moved and changed, and in a file where only
// the older things have ids.
test("in a file without ids, slides that are alike, moved or changed are still told apart", () => {
  const plain = (slides) => '<main class="deck">' + slides.map(([title, line]) => '<section class="slide"><h1>' + title + "</h1><p>" + line + "</p></section>").join("") + "</main>";
  const week = (n) => ["Regional sales review", "Store operations, monthly summary, week " + n];
  const weeks = (from, to) => Array.from({ length: to - from + 1 }, (_, at) => week(from + at));
  const [WELCOME, COSTS, NEXT, AGENDA] = [["Welcome", "Good morning and hello to you all"], ["Costs", "We spent 4 million on ovens and flour"], ["Next steps", "Hire two bakers"], ["Agenda", "Three points for today"]];
  const shown = (deck) => Object.entries(deck.view().slides).sort(([, a], [, b]) => (a.props.pos < b.props.pos ? -1 : 1)).map(([, { objs, props }]) => Object.values(objs).map(({ text }) => text).join(" / ") + (props["css:color"] ? "!" : ""));
  const say = ([title, line], mark = "") => title + " / " + line + mark;
  const mend = (from, to, mine) => {
    const { deck } = open(plain(from));
    mine(deck, (text) => Object.keys(deck.view().slides).find((id) => Object.values(deck.view().slides[id].objs).some((one) => one.text === text)));
    expect(deck.merge({ document: pageOf(plain(to)), base: pageOf(plain(from)) })()).toBe(true);
    return shown(deck);
  };
  const color = (line) => (deck, find) => deck.edit({ t: "set", slide: find(line), props: { "css:color": "red" } });
  expect(mend(weeks(1, 10), weeks(2, 11), color(week(5)[1]))).toEqual(weeks(2, 11).map((one) => say(one, one[1] === week(5)[1] ? "!" : "")));
  expect(mend(weeks(1, 4), [...weeks(2, 4), week(1)], color(week(1)[1]))).toEqual([...weeks(2, 4).map((one) => say(one)), say(week(1), "!")]);
  const later = [COSTS[0], "We spent 5 million on ovens and flour"];
  expect(mend([WELCOME, COSTS, NEXT], [WELCOME, AGENDA, NEXT, later], color(COSTS[1]))).toEqual([say(WELCOME), say(AGENDA), say(NEXT), say(later, "!")]);
  expect(mend([WELCOME, COSTS, NEXT], [AGENDA, WELCOME, COSTS, NEXT], (deck, find) => deck.edit({ t: "set", slide: find(NEXT[1]), props: { pos: "00000k" } }))).toEqual([say(AGENDA), say(WELCOME), say(NEXT), say(COSTS)]);

  const named = (inner) => '<main class="deck"><section class="slide" data-id="s1" data-pos="a">' + inner + "</section></main>";
  const { deck } = open(named('<h1 data-id="h1" data-pos="a">Spring plan</h1>'));
  deck.edit({ t: "set", slide: "s1", obj: "h1", props: { x: 7 } });
  expect(deck.merge({ document: pageOf(named('<h2>Corner Bakery</h2><h1 data-id="h1" data-pos="a">Spring plan</h1>')), base: pageOf(named('<h1 data-id="h1" data-pos="a">Spring plan</h1>')) })()).toBe(true);
  expect(Object.values(deck.view().slides.s1.objs).map(({ text, props }) => text + ":" + props.x)).toEqual(expect.arrayContaining(["Corner Bakery:undefined", "Spring plan:7"]));
});

// Bug it catches: an AI agent puts a box first on a slide and counts the boxes anew, and a comment is about another box.
// One that leaves the comment as it was says the same thing with its old name.
test("a comment stays with what it is about when somebody counts the things of a slide anew", () => {
  const box = (id, words) => '<div class="obj" data-kind="box" data-id="' + id + '"><p>' + words + "</p></div>";
  const comment = (on) => '<aside data-kind="comment" data-id="c1" data-on="' + on + '" hidden><p>Is this right?</p></aside>';
  const slide = (id, ...inner) => '<section class="slide" data-id="' + id + '">' + inner.join("") + "</section>";
  const inMain = (...slides) => '<main class="deck">' + slides.join("") + "</main>";
  const [FLOUR, PRICE, HOURS] = ["Flour and eggs from the mill", "Price is four dollars a loaf", "Open from seven to noon"];
  const about = (deck) => Object.values(deck.view().slides).flatMap(({ objs }) => Object.values(objs).filter(({ props }) => props["@data-on"]).map(({ props }) => Object.values(objs[props["@data-on"]]?.paras ?? {}).map(({ text }) => text).join()));
  const counted = (on) => [inMain(slide("s1", box("b1", FLOUR), box("b2", PRICE), box("b3", HOURS), comment("b2"))), inMain(slide("s1", box("b1", "Our new bakery"), box("b2", FLOUR), box("b3", PRICE), box("b4", HOURS), comment(on)))];
  const within = [inMain(slide("s1", box("s1-a", "Our bakery")), slide("s2", box("s2-a", FLOUR), box("s2-b", PRICE), comment("s2-b"))), inMain(slide("s1", box("s1-a", "Welcome all")), slide("s2", box("s2-a", "Our bakery")), slide("s3", box("s3-a", FLOUR), box("s3-b", PRICE), comment("s3-b")))];
  for (const [from, to] of [counted("b3"), counted("b2"), within]) {
    const { deck } = open(from);
    deck.merge({ document: pageOf(to), base: pageOf(from) })();
    expect(about(deck)).toEqual([PRICE]);
  }
});

// Bugs it catches: an AI writes the first notes of a slide into the file while somebody types theirs. The slide has two sets
// of notes then, the field shows one of them, and in a room the tab never has the same deck as the file again. Or there is a
// line of the one, a line of the other, and so on.
test("the first notes that an AI and a person write at once are one set, the lines of one after those of the other", async () => {
  const notes = (id) => '<aside data-kind="notes"' + id + " hidden><p>From the AI</p><p>And more</p></aside>";
  const line = (pos, text) => ({ props: { tag: "p", pos }, text, marks: [] });
  const mine = { t: "add", slide: "s1", obj: "s1-notes", value: { props: { tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }, paras: { q1: line("J", "From Ana"), q2: line("K", "Good bye") } } };
  const said = (doc) => Object.values(doc.slides.s1.objs).filter((obj) => obj.props["@data-kind"] === "notes").map(({ paras }) => Object.entries(paras).sort(([a, x], [b, y]) => (x.props.pos + " " + a < y.props.pos + " " + b ? -1 : 1)).map(([, { text }]) => text).join(", "));
  const [ANA, AI] = ["From Ana, Good bye", "From the AI, And more"];
  for (const id of ["", ' data-id="s1-notes"', ' data-id="n1"']) {
    const theirs = SMALL.replace("</section>", notes(id) + "</section>");
    for (const obj of ["s1-notes", "n2"]) {
      const { deck } = open(SMALL);
      deck.edit({ ...mine, obj });
      deck.merge({ document: pageOf(theirs), base: pageOf(SMALL) })();
      expect({ id, obj, said: said(deck.view()) }).toEqual({ id, obj, said: [ANA + ", " + AI] });
    }

    const room = roomOf();
    const live = room.client();
    const ana = open(SMALL);
    await ana.deck.join(live);
    ana.deck.edit(mine);
    await room.host.outside("doc", theirs, "agent");
    await until(() => [ANA, AI].every((words) => said(room.file())[0]?.includes(words)));
    await room.settle(live);
    expect([id, said(ana.deck.view())]).toEqual([id, said(room.file())]);
    expect(said(room.file())).toHaveLength(1);
  }
});

// Bugs they catch: an AI agent copies a slide with its ids to start a new one, and what this tab has not saved lands on
// the copy. It puts a new slide where one was, and a comment on the old slide is about the new one.

test("in a deck with ids, a copy of a slide and one that took another's place get nothing that is not saved yet", () => {
  const section = (id, title, line, pos = id) => '<section class="slide"' + (id ? ' data-id="' + id + '" data-pos="' + pos + '"' : "") + '><h1 data-id="h" data-pos="a">' + title + '</h1><p data-id="t" data-pos="b">' + line + "</p></section>";
  const inMain = (...slides) => '<main class="deck">' + slides.join("") + "</main>";
  const [START, FIVE, FOUR] = [section("a", "Our weeks", "How it goes"), section("b", "Week 5", "We sold 410 loaves"), section("c", "Week 4", "We sold 380 loaves")];
  const from = inMain(START, FIVE, FOUR);
  const shown = (deck) => Object.values(deck.view().slides).sort((a, b) => (a.props.pos < b.props.pos ? -1 : 1)).map(({ objs }) => objs.h.text + ": " + objs.t.text);
  const more = (deck) => deck.edit(typing("We sold 410 loaves", 18, 0, " again", spotOf(deck.view(), { slide: "b", obj: "t" })));
  const SIX = ["Week 6", "We sold 455 loaves"];
  for (const copies of [[section("b", ...SIX), FIVE], [FIVE, section("b", ...SIX)], [section("b", ...SIX, "bV"), FIVE]]) {
    const { deck } = open(from);
    more(deck);
    expect(deck.merge({ document: pageOf(inMain(START, ...copies, FOUR)), base: pageOf(from) })()).toBe(true);
    const want = ["Our weeks: How it goes", ...copies.map((one) => (one === FIVE ? "Week 5: We sold 410 loaves again" : SIX.join(": "))), "Week 4: We sold 380 loaves"];
    expect(shown(deck)).toEqual(want);
    expect(shown(open(deck.serialize()).deck)).toEqual(want);
  }
  // The first one is still where this tab moved it.
  const moved = open(from).deck;
  moved.edit({ t: "set", slide: "b", props: { pos: "d" } });
  expect(moved.merge({ document: pageOf(inMain(START, FIVE, section("b", ...SIX), FOUR)), base: pageOf(from) })()).toBe(true);
  expect(shown(moved)).toEqual(["Our weeks: How it goes", SIX.join(": "), "Week 4: We sold 380 loaves", "Week 5: We sold 410 loaves"]);
  // A slide before the others, one that went away, and two that changed places, each time with the ids counted anew.
  const [one, two, three] = [["Our weeks", "How it goes"], ["Week 5", "We sold 410 loaves"], ["Week 4", "We sold 380 loaves"]];
  const counted = (...slides) => inMain(...slides.map((words, at) => section("s" + (at + 1), ...words).replace(/data-id="(?=[ht]")/g, '$&s' + (at + 1) + "-")));
  const lines = (deck) => Object.values(deck.view().slides).sort((a, b) => (a.props.pos < b.props.pos ? -1 : 1)).map(({ objs }) => Object.values(objs).map(({ text }) => text).join(": "));
  for (const slides of [[SIX, one, two, three], [one, SIX, two, three], [two, three], [one, three, two]]) {
    const { deck } = open(counted(one, two, three));
    const [{ text }, spot] = [deck.view().slides.s2.objs["s2-t"], spotOf(deck.view(), { slide: "s2", obj: "s2-t" })];
    deck.edit(typing(text, text.length, 0, " again", spot));
    const want = (list) => list.map((words) => words.join(": ") + (words === two ? " again" : ""));
    expect(deck.merge({ document: pageOf(counted(...slides)), base: pageOf(counted(one, two, three)) })()).toBe(true);
    expect(lines(deck)).toEqual(want(slides));
    expect(lines(open(deck.serialize()).deck)).toEqual(want(slides));
    // And it writes the file once more, before this tab saved.
    const more = [["Agenda", "Three points for today"], ...slides];
    expect(deck.merge({ document: pageOf(counted(...more)), base: pageOf(counted(...slides)) })()).toBe(true);
    expect(lines(deck)).toEqual(want(more));
    expect(new Set(Object.values(deck.view().slides).flatMap(({ objs }) => Object.keys(objs))).size).toBe(more.length * 2);
  }
  // It changes the slide that it counts anew, or gives one another name.
  const COSTS = ["Costs", "We spent 4 million on ovens"];
  for (const [start, next, want] of [
    [counted(one, COSTS), counted(one, ["Agenda", "Three points for today"], ["Costs", "We spent 5 million on ovens"]), ["Our weeks: How it goes", "Agenda: Three points for today", "Costs: We spent 5 million on ovens again"]],
    [counted(one, COSTS), inMain(section("s1", ...one), section("costs", ...COSTS)), ["Our weeks: How it goes", "Costs: We spent 4 million on ovens again"]],
  ]) {
    const { deck } = open(start);
    deck.edit(typing(COSTS[1], COSTS[1].length, 0, " again", spotOf(deck.view(), { slide: "s2", obj: "s2-t" })));
    expect(deck.merge({ document: pageOf(next), base: pageOf(start) })()).toBe(true);
    expect(lines(deck)).toEqual(want);
  }
  // It cuts one slide in two, and writes another one anew that it moves: that one still has the id it got in the editor.
  const made = (...slides) => inMain(...slides.map(([id, ...words]) => section(id, ...words)));
  const weeks = [["kx3mr8aa", "Our weeks", "We bake at night and sell at the market"], ["q8rahh2b", "Plan", "More bread on Sunday"], ["c0zz1pdd", "Costs", "We spent 4 million on ovens"]];
  const { deck: cut } = open(made(...weeks));
  cut.edit({ t: "set", slide: "q8rahh2b", props: { "@data-skip": "yes" } });
  expect(cut.merge({ document: pageOf(made(["q8rahh2b", "Het plan", "Meer brood op zondag"], ["kx3mr8aa", "Our weeks", "In short"], ["half", "How they go", weeks[0][2]], weeks[2])), base: pageOf(made(...weeks)) })()).toBe(true);
  expect(lines(cut)).toEqual(["Het plan: Meer brood op zondag", "Our weeks: In short", "How they go: " + weeks[0][2], "Costs: We spent 4 million on ovens"]);
  expect(Object.values(cut.view().slides).filter(({ props }) => props["@data-skip"]).map(({ objs }) => Object.values(objs)[0].text)).toEqual(["Het plan"]);

  // Slides that build up a list say nearly the same, and with one put before them each is still itself.
  const LIST = ["Mix the flour", "Let it rest", "Shape the loaves", "Bake them"];
  const build = LIST.map((_, at) => ["How we bake", ...LIST.slice(0, at + 1)]);
  const numbered = (slides) => inMain(...slides.map((things, at) => '<section class="slide" data-id="s' + (at + 1) + '">' + things.map((text, n) => '<p data-id="b' + n + '">' + text + "</p>").join("") + "</section>"));
  for (const n of [2, 3, 4]) {
    const { deck } = open(numbered(build));
    deck.edit(typing(LIST[0], LIST[0].length, 0, " well", spotOf(deck.view(), { slide: "s" + n, obj: "b1" })));
    expect(deck.merge({ document: pageOf(numbered([["Welcome"], ...build])), base: pageOf(numbered(build)) })()).toBe(true);
    expect(lines(deck).flatMap((words, at) => (words.includes("well") ? [at] : []))).toEqual([n]);
  }
  // It joins two slides, and both of their ids stay where they were.
  const parts = [["p", "Open at seven on Sundays"], ["q", "Two bakers and one person at the counter are enough"]].map(([id, words], at) => '<p data-id="' + id + '" data-pos="' + "cd"[at] + '">' + words + "</p>").join("");
  const hours = (more) => '<section class="slide" data-id="s1" data-pos="a"><h1 data-id="h" data-pos="a">Our hours</h1>' + more + "</section>";
  const apart = inMain(hours(""), '<section class="slide" data-id="s2" data-pos="b">' + parts + "</section>");
  const joined = open(apart).deck;
  joined.edit(typing("Our hours", 9, 0, " now", spotOf(joined.view(), { slide: "s1", obj: "h" })));
  expect(joined.merge({ document: pageOf(inMain(hours(parts))), base: pageOf(apart) })()).toBe(true);
  expect(Object.entries(joined.view().slides).map(([id, { objs }]) => [id, objs.h.text, Object.keys(objs)])).toEqual([["s1", "Our hours now", ["h", "p", "q"]]]);

  // An id cannot be longer than it is.
  const long = "b".repeat(64);
  const far = open(inMain(START, section(long, ...SIX))).deck;
  far.merge({ document: pageOf(inMain(START, section(long, "Week 7", "We sold 470 loaves"), section(long, ...SIX))), base: pageOf(inMain(START, section(long, ...SIX))) })();
  expect(Object.keys(far.view().slides).map((slide) => far.edit({ t: "set", slide, props: { "css:color": "red" } }))).toEqual([true, true, true]);

  const { deck } = open(from);
  more(deck);
  expect(() => deck.merge({ document: pageOf(inMain(START, section(null, "Our team", "Maria bakes, Ben sells"), FOUR)), base: pageOf(from) })).toThrow(/same place/);
});

// Bug it catches: a coworker's edit arrives while the code that looked at the deck still runs, and the screen stays one
// step behind until somebody does something.
test("whoever hears of a change in a room sees the deck with that change", async () => {
  const inner = (words) => '<main class="deck"><section class="slide" data-id="s1"><h1 data-id="h">' + words + "</h1></section></main>";
  const changed = jest.fn();
  const { deck } = open(inner("Before"), { changed });
  const [mine, theirs] = ["Before", "After"].map((words) => codec.read(inner(words)).doc);
  let now = mine;
  let tell = null;
  await deck.join({ ready: Promise.resolve(), status: { mode: "ordered" }, largest: 4096, view: () => structuredClone(now), subscribe: (listener) => ((tell = listener), () => {}), close() {}, committed: () => null });
  const words = () => deck.view().slides.s1.objs.h.text;
  expect(words()).toBe("Before");
  now = theirs;
  let heard = null;
  changed.mockImplementation(() => (heard = words()));
  tell({ type: "change" });
  expect(heard).toBe("After");
});

// Bug it catches: a slide with many pictures in it is larger than one edit in a room can be. Somebody deletes it, and no
// undo ever brings it back.
test("a slide that is larger than a room takes at once comes back with an undo, and a larger thing says so", async () => {
  const photo = (id, size) => '<img class="obj" data-id="' + id + '" data-pos="' + id + '" src="data:image/png;base64,' + "A".repeat(size) + '" style="left:5%">';
  const room = roomOf('<main class="deck"><section class="slide" data-id="s1" data-pos="a">' + thing("title", 10, '<p data-id="p1" data-pos="a">Our trip</p>') + "</section></main>");
  const [ana, ben] = [open(""), open("")];
  const lives = [room.client(), room.client()];
  await ana.deck.join(lives[0]);
  await ben.deck.join(lives[1]);
  const settled = () => room.settle(...lives);
  const now = () => [ana, ben].map(({ deck }) => Object.values(deck.view().slides.s1?.objs ?? {}).length);
  for (const id of ["c", "d", "e", "f"]) {
    const [value] = Object.values(codec.read("<main><section>" + photo(id, 1500) + "</section></main>").doc.slides.n0.objs);
    ana.deck.edit({ t: "add", slide: "s1", obj: id, value });
    await settled();
  }
  const whole = bytes(room.file());
  ana.deck.edit({ t: "del", slide: "s1" });
  await settled();
  expect(now()).toEqual([0, 0]);
  expect(ana.deck.undo().ok).toBe(true);
  await settled();
  expect(bytes(room.file())).toBe(whole);
  expect(ana.deck.redo().ok).toBe(true);
  await settled();
  expect(now()).toEqual([0, 0]);
  ana.deck.undo();
  await settled();
  expect(now()).toEqual([5, 5]);
  const [value] = Object.values(codec.read("<main><section>" + photo("g", 9000) + "</section></main>").doc.slides.n0.objs);
  const { s1 } = ana.deck.view().slides;
  expect([ana.deck.takes([["s1", s1]]), ana.deck.takes([["s1", { ...s1, objs: { ...s1.objs, g: value } }]])]).toEqual([true, false]);
  expect([ana.deck.edit({ t: "add", slide: "s1", obj: "g", value }), ana.deck.tooLarge, ana.deck.edit(setX("title", 12)), ana.deck.tooLarge]).toEqual([false, true, true, false]);
  await settled();
  expect(now()).toEqual([5, 5]);
});

// Bug it catches: somebody deletes a photo that is too large for a room, or puts another in its place, and Undo says that
// it is too large. It is gone for good.
test("an edit that nobody could take back in a room is made only by somebody who is sure", async () => {
  const src = (letter, size) => "data:image/png;base64," + letter.repeat(size);
  const photo = { slide: "s1", obj: "photo" };
  const trip = '<main class="deck"><section class="slide" data-id="s1" data-pos="a">' + thing("title", 10, '<p data-id="p1" data-pos="a">Our trip</p>') + '<img class="obj" data-id="photo" data-pos="z" src="' + src("A", 9000) + '"></section></main>';
  for (const action of [{ t: "del", ...photo }, { t: "set", ...photo, props: { "@src": src("B", 90) } }, { t: "del", slide: "s1" }]) {
    const room = roomOf(trip);
    const [ana, live] = [open(""), room.client()];
    await ana.deck.join(live);
    const before = ana.deck.serialize();
    expect(ana.deck.edit(setX("title", 12))).toBe(true);
    expect([ana.deck.edit(action), ana.deck.tooLarge, ana.deck.view().slides.s1.objs.photo.props["@src"].length]).toEqual([false, false, src("A", 9000).length]);
    expect(ana.deck.unsure()).toBe(true);
    await room.settle(live);
    expect(bytes(room.file())).not.toContain("A".repeat(9000));
    expect(ana.deck.unsure).toBe(null);
    // Undo takes back what was done before it, where that is still there.
    expect([ana.deck.undo().ok, ana.deck.canUndo()]).toEqual([action.obj !== undefined, false]);
    await room.settle(live);
    expect(ana.deck.view().slides.s1?.objs.title.props.x).toBe(action.obj === undefined ? undefined : 10);
    expect(before).toContain("A".repeat(9000));
  }
  // Somebody is sure of what they saw, not of what a coworker wrote since. It ends what could be made again.
  const room = roomOf(trip);
  const [ana, ben] = [open(""), open("")];
  const lives = [room.client(), room.client()];
  await ana.deck.join(lives[0]);
  await ben.deck.join(lives[1]);
  const gone = { t: "del", slide: "s1" };
  ana.deck.edit(setX("title", 12));
  ana.deck.undo();
  ana.deck.edit(gone);
  const { unsure } = ana.deck;
  await room.settle(...lives);
  ben.deck.edit(setX("title", 30));
  await room.settle(...lives);
  expect([unsure(), ana.deck.unsure, ana.deck.tooLarge, ana.left("title"), ana.deck.canRedo()]).toEqual([false, null, false, 30, true]);
  expect([ana.deck.edit({ t: "set", ...photo, props: { "@src": src("B", 9000) } }), ana.deck.unsure, ana.deck.tooLarge]).toEqual([false, null, true]);
  ana.deck.edit(gone);
  expect([ana.deck.unsure(), ana.deck.canRedo()]).toEqual([true, false]);
  await room.settle(...lives);
  // A page of its own keeps anything.
  const alone = open(trip).deck;
  expect([alone.edit({ t: "del", ...photo }), alone.undo().ok, alone.view().slides.s1.objs.photo.props["@src"].length]).toEqual([true, true, src("A", 9000).length]);
});

// Bug it catches: a coworker's letter comes before the place where somebody types. Their undo puts letters back in
// another order, or does nothing.
test("a word that was typed or taken out while a coworker typed before it goes back as it was", async () => {
  const at = (who, from, del, ins) => who.deck.edit(typing(who.words(), from, del, ins, spotOf(who.deck.view(), TITLE)), { typing: true });
  const out = (ana) => at(ana, ana.words().length - 1, 1, "");
  const add = (letter) => (ana) => at(ana, ana.words().length, 0, letter);
  const before = (ben) => at(ben, 0, 0, "X");
  const less = (ben) => at(ben, 0, 1, "");
  for (const [name, keys, bens, want] of [
    ["taken out", [out, out, out, out], before, "The quick brown fox"],
    ["typed", [add("a"), add("b"), add("l"), add("e")], less, "The quick brown fox"],
  ]) for (const seen of [false, true]) {
    const room = roomOf();
    const [ana, ben] = [open(), open()];
    const lives = [room.client(), room.client()];
    await Promise.all([ana, ben].map(({ deck }, n) => deck.join(lives[n])));
    for (const key of keys) {
      key(ana);
      await room.settle(lives[0]);
      bens(ben);
      await (seen ? room.settle(...lives) : lives[1].flush());
    }
    await room.settle(...lives);
    while (ana.deck.undo().ok);
    await room.settle(...lives);
    expect({ name, seen, words: ben.words(), more: ana.deck.canUndo() }).toEqual({ name, seen, words: name === "typed" ? want.slice(4) : "XXXX" + want, more: false });
  }
});

// Bug it catches: a coworker drags a box between two presses of an arrow key on it, or changes the words on both sides of
// a word between two of its letters. The undo says that somebody changed it, takes nothing back, and is gone.
test("what a coworker's edit cuts in two is undone as far as it goes, piece by piece", async () => {
  const inner = SMALL.replace("The quick brown fox", "Old  end");
  const typed = (who, ...edit) => who.deck.edit(typing(who.words(), ...edit, spotOf(who.deck.view(), TITLE)), { typing: true });
  const nudge = (who) => who.deck.edit({ t: "set", slide: "s1", obj: "b", props: { x: who.left("b") + 1 } }, { typing: true });
  const now = (who) => [who.words(), who.left("b")];
  for (const [first, bens, second, after, undone] of [
    [nudge, (ben) => ben.deck.edit({ t: "set", slide: "s1", obj: "b", props: { x: 70 } }), nudge, ["Old  end", 42], ["Old  end", 70]],
    [(ana) => typed(ana, 4, 0, "o"), (ben) => [typed(ben, 0, 3, "New"), typed(ben, 6, 3, "now")], (ana) => typed(ana, 5, 0, "k"), ["New ok now", 40], ["New o now", 40]],
  ]) {
    const room = roomOf(inner);
    const [ana, ben] = [open(inner), open(inner)];
    const lives = [room.client(), room.client()];
    await Promise.all([ana, ben].map(({ deck }, n) => deck.join(lives[n])));
    first(ana);
    await room.settle(...lives);
    // Ana does not know of Ben's edit, which the room has before her second one.
    const comeBack = room.offline(lives[0]);
    bens(ben);
    await room.settle(lives[1]);
    second(ana);
    comeBack();
    await room.settle(...lives);
    expect(now(ben)).toEqual(after);
    expect(ana.deck.undo().ok).toBe(true);
    await room.settle(...lives);
    expect([ana, ben].map(now)).toEqual([undone, undone]);
  }
});

// Bug it catches: the last letter of a word is refused, and the undo of the letters that are in the file goes with it.
test("one refused edit of a step leaves the undo of the others", async () => {
  const room = roomOf();
  const [ana, ben] = [open(), open()];
  const lives = [room.client(), room.client()];
  await ana.deck.join(lives[0]);
  await ben.deck.join(lives[1]);
  ana.type("!");
  await room.settle(...lives);
  // The box is gone at the host before Ana's letter gets there.
  const back = room.offline(lives[0]);
  ana.type("?");
  ben.deck.edit({ t: "del", slide: "s1", obj: "title" });
  await lives[1].flush();
  await until(() => !room.file().slides.s1.objs.title);
  back();
  await room.settle(...lives);
  await until(() => !ana.deck.pending);
  ben.deck.undo();
  await room.settle(...lives);
  expect(ana.words()).toBe("The quick brown fox!");
  expect(ana.deck.undo().ok).toBe(true);
  await room.settle(...lives);
  expect(ben.words()).toBe("The quick brown fox");
});

// A line to the host can break without a sign, and a train has slow ones. The person sees an old slide then.
// Bugs it catches: what came back was the slide as this tab had last seen it, and the coworker's saved words were gone;
// and a slide that was deleted once more came back by itself.
test.each([
  ["in a room", {}],
  ["in a room that had let go of this tab", { gone: true }],
  ["on a host that saves by file", { byFile: true }],
])("a slide that is deleted and taken back has the words that this tab had not seen, %s", async (_, { gone, byFile }) => {
  for (const how of ["at once", "later", "at once, and deleted again", "at once, deleted again and taken back", "at once, and deleted again until it is in the file"]) {
    const inner = SMALL.replace('data-pos="b"></section>', 'data-pos="b">' + thing("t2", 10, '<p data-id="p9" data-pos="a">Cut two meetings</p>') + "</section>");
    const AT = { slide: "s2", obj: "t2", para: "p9" };
    const said = (doc) => doc.slides.s2?.objs.t2.paras.p9.text;
    const room = roomOf(inner, { byFile });
    const tabs = [room.client(), room.client()];
    const decks = tabs.map(() => open(inner).deck);
    await Promise.all(decks.map((deck, at) => deck.join(tabs[at])));
    decks[1].edit({ t: "set", slide: "s1", obj: "b", props: { x: 41 } });
    await room.settle(...tabs);
    await room.deafen(tabs[1], { gone });
    decks[0].edit(typing(said(decks[0].view()), 16, 0, " and drop one", spotOf(decks[0].view(), AT)));
    await tabs[0].flush();
    expect(said(decks[1].view())).toBe("Cut two meetings");
    decks[1].edit({ t: "del", slide: "s2" });
    if (how === "later") await tabs[1].flush();
    expect(decks[1].undo().ok).toBe(true);
    const isGone = how.endsWith("again");
    if (how.includes("deleted again")) expect(decks[1].redo().ok).toBe(true);
    if (how.endsWith("file")) await tabs[1].flush().then(() => until(() => !decks[1].pending));
    if (how.includes("again ") || how.includes("again until")) expect(decks[1].undo().ok).toBe(true);
    await tabs[1].flush();
    await until(() => !decks[1].pending);
    const words = isGone ? undefined : "Cut two meetings and drop one";
    expect({ how, file: said(room.file()), here: said(decks[1].view()) }).toEqual({ how, file: words, here: words });
  }
});

test("an edit that came too late is told, and is no step to undo", async () => {
  const room = roomOf();
  const [ana, ben] = [open(), open()];
  const lives = [room.client(), room.client()];
  const lost = [];
  await ana.deck.join(lives[0]);
  await ben.deck.join(lives[1], { lost: (state) => lost.push(state) });
  ana.deck.edit({ t: "del", slide: "s1", obj: "title" });
  ben.type("es");
  await room.settle(...lives);
  await until(() => lost.length);
  expect(new Set(lost)).toEqual(new Set(["dropped"]));
  expect([ben.deck.view().slides.s1.objs.title, ben.deck.canUndo()]).toEqual([undefined, false]);
});

test("two decks in one room that edit, undo and redo at random end the same as the file", async () => {
  for (const seed of rooms.seeds) {
    const random = randomOf(seed);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const room = roomOf();
    const decks = [open(), open()];
    const lives = [room.client(), room.client()];
    await Promise.all(decks.map(({ deck }, at) => deck.join(lives[at])));
    let made = 0;
    for (let i = 0; i < 60; i++) {
      const { deck, type, move } = pick(decks);
      const view = deck.view();
      const before = bytes(view);
      const things = Object.keys(view.slides.s1?.objs ?? {});
      const paras = Object.entries(view.slides.s1?.objs.title?.paras ?? {});
      const para = pick(paras);
      const spot = para && spotOf(view, { ...TITLE, para: para[0] });
      const at = para && Math.floor(random() * (para[1].text.length + 1));
      pick([
        () => para?.[0] === "p1" && type(pick(["a", "bc ", " d"]), at),
        () => para?.[0] === "p1" && type(pick(["a", "bc ", " d"]), at),
        () => para && deck.edit(splitting(para[1].text, at, "n" + seed + "x" + i, { pos: para[1].props.pos + "m", tag: "p" }, spot)),
        () => things.length && move(...things.filter((id) => view.slides.s1.objs[id].props.x !== undefined)),
        () => things.length > 1 && random() < 0.3 && deck.edit({ t: "del", slide: "s1", obj: pick(things.filter((id) => id !== "title")) }),
        () => deck.undo(),
        () => deck.undo(),
        () => deck.redo(),
      ])();
      if (bytes(deck.view()) !== before) made += 1;
      if (random() < 0.1) await new Promise((resolve) => setTimeout(resolve, 6));
    }
    await room.settle(...lives);
    expect({ seed, same: decks.every(({ deck }) => bytes(deck.view()) === bytes(room.file())) }).toEqual({ seed, same: true });
    expect(made).toBeGreaterThan(15);
    await Promise.all(lives.map((one) => one.close()));
  }
}, 60000);
