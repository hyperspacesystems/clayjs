/**
 * @jest-environment node
 */
// The deck codec for the ordered live room: the codec laws, decks that people and AI wrote going
// through it, then two headless tabs on one deck through the reference host, which runs the real
// room registry (src/server/rooms) and the real room client (src/live-room/room-client.js).
import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import jsdom from "jsdom";
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { createReferenceHost } from "../../live-room/host/reference-host.mjs";
import { checkCodec } from "../../../src/live-room/codec.js";
import { commitRegion, findRegion } from "../../../src/live-room/region.js";
import { connect, createFileClient, createRoomClient } from "../../../src/live-room/room-client.js";
import { serialize, parse } from "../../../src/live-room/core/record.js";
import { useCodec } from "../../../src/live-room/core/codec.js";
import { REAL_LIMITS, labLimits } from "../../../src/live-room/core/limits.js";
import { codec as deck, keyBetween, marking, splitting, spotOf, typing } from "../../../src/slides/deck-codec.js";
import { locate } from "../../../src/slides/deck-words.js";
import { sample, withNotes } from "./deck-sample.mjs";

const seeds = seedWindowHelpers.seedWindow({ name: "deck codec laws", full: 40, routine: 4 });

// ---- the laws ----

// Bug it catches: a deck codec that breaks a law the room's proof assumes, such as an undo that
// leaves a table without its cells, or a slide that does not survive being saved.
test("the deck codec keeps every codec law", () => {
  for (const seed of seeds.seeds) for (const decks of [sample, withNotes]) expect({ seed, window: seeds.label, decks: decks.name, failures: checkCodec(deck, decks, { seed, runs: 60 }) }).toEqual({ seed, window: seeds.label, decks: decks.name, failures: [] });
}, 60000);

// Bug it catches: samples that a change made malformed or that miss their deck, so the laws above
// would hold with nothing checked.
test("the samples hold every kind of action, on a deck that takes it", () => {
  let state = 7;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const applied = {};
  for (let i = 0; i < 150; i++) {
    const { doc, actions } = sample(random);
    for (const action of actions) if (deck.validate(action) && deck.apply(structuredClone(doc), action).out === "applied") applied[action.t] = (applied[action.t] ?? 0) + 1;
  }
  for (const kind of ["set", "type", "mark", "split", "join", "add", "del", "batch"]) expect({ kind, enough: applied[kind] > 15 }).toEqual({ kind, enough: true });
});

// Bugs they catch: speaker notes that come to a slide with notes are refused, stand between the lines that are there, or take
// those with them when they go away again. Or somebody without a network starts the notes of a slide and takes that back, and
// then the notes that a coworker wrote there meanwhile are gone.
test("new speaker notes add their lines after those of the slide, and only those lines go back", () => {
  const line = (pos, text) => ({ props: { tag: "p", pos }, text, marks: [] });
  const notes = (paras, tag = "notes") => ({ t: "add", slide: "s1", obj: "n", value: { props: { tag: "div", pos: "~", "@data-kind": tag, "@data-nosnippet": "", "@hidden": "" }, paras } });
  const doc = deck.read('<main><section data-id="s1" data-pos="a"></section></main>').doc;
  const texts = () => inOrder(doc.slides.s1.objs.n?.paras ?? {}).map((id) => doc.slides.s1.objs.n.paras[id].text);
  const empty = { ...doc };
  expect(deck.apply(doc, notes({ a1: line("b", "Thank the cook") })).out).toBe("applied");
  const first = deck.write(doc, null);
  const mine = notes({ b1: line("a", "Ask for help"), b2: line("c", "Stop at ten") });
  const takenBack = deck.apply(empty, mine).inverse;
  deck.apply(doc, mine);
  expect(texts()).toEqual(["Thank the cook", "Ask for help", "Stop at ten"]);
  const again = deck.apply(doc, takenBack);
  expect([deck.validate(takenBack), again.out, deck.write(doc, null)]).toEqual([true, "applied", first]);
  deck.apply(doc, again.inverse);
  expect([deck.validate(again.inverse), texts()]).toEqual([true, ["Thank the cook", "Ask for help", "Stop at ten"]]);
  // A line that was pasted above one of them stays there.
  const pasted = { t: "add", slide: "s1", obj: "n", para: "b3", before: "b2", value: line("aV", "And for chairs") };
  const under = deck.apply(doc, pasted);
  expect([deck.validate(pasted), texts()]).toEqual([true, ["Thank the cook", "Ask for help", "And for chairs", "Stop at ten"]]);
  deck.apply(doc, under.inverse);
  // Also when somebody else has put a line there since.
  deck.apply(doc, { t: "add", slide: "s1", obj: "n", para: "b4", value: line(doc.slides.s1.objs.n.paras.b2.props.pos + "0V", "For Ben") });
  deck.apply(doc, { ...pasted, before: "b4", value: line(doc.slides.s1.objs.n.paras.b2.props.pos + "V", "And at eleven") });
  expect(texts()).toEqual(["Thank the cook", "Ask for help", "Stop at ten", "And at eleven", "For Ben"]);
  for (const para of ["b3", "b4"]) deck.apply(doc, { t: "del", slide: "s1", obj: "n", para });
  deck.apply(doc, takenBack);
  // An undo that comes after a coworker wrote in one of the lines leaves that line.
  deck.apply(doc, again.inverse);
  deck.apply(doc, typing("Ask for help", 12, 0, " on Friday", spotOf(doc, { slide: "s1", obj: "n", para: "b1" })));
  const late = deck.apply(doc, takenBack);
  expect([late.out, deck.validate(late.inverse), texts()]).toEqual(["applied", true, ["Thank the cook", "Ask for help on Friday"]]);
  deck.apply(doc, { t: "del", slide: "s1", obj: "n", para: "b1" });
  // So does one that would put another line in its place.
  const a1 = { slide: "s1", obj: "n", para: "a1" };
  const other = deck.apply(doc, { t: "batch", actions: [{ t: "del", ...a1 }, { t: "add", ...a1, value: line("b", "Thank them all") }] }).inverse;
  const wrote = deck.apply(doc, typing("Thank them all", 14, 0, " twice", spotOf(doc, a1))).inverse;
  deck.apply(doc, other);
  expect(texts()).toEqual(["Thank them all twice"]);
  deck.apply(doc, wrote);
  deck.apply(doc, other);
  expect(deck.write(doc, null)).toBe(first);
  // Notes without a line change nothing.
  expect(deck.validate(deck.apply(doc, notes({})).inverse)).toBe(true);
  for (const theirs of [notes({ b1: line("c", "Ask for help") }), notes({ b1: line("c", "Ask"), b2: line("d", "Stop at ten") }), { t: "batch", actions: [notes({ b1: line("c", "Ask") }), { t: "add", slide: "s1", obj: "n", para: "b2", value: line("d", "Stop") }] }]) {
    expect(deck.holds(doc, theirs)).toBe(false);
    const { out, inverse } = deck.apply(doc, theirs);
    const both = deck.write(doc, null);
    expect([out, deck.validate(inverse), deck.holds(doc, theirs), texts()[0]]).toEqual(["applied", true, true, "Thank the cook"]);
    const back = deck.apply(doc, inverse);
    expect([back.out, deck.write(doc, null)]).toEqual(["applied", first]);
    deck.apply(doc, back.inverse);
    expect(deck.write(doc, null)).toBe(both);
    deck.apply(doc, inverse);
  }
  // The same lines again, a comment, or a thing that shows, is no second set of notes.
  for (const other of [notes({ a1: line("b", "Again") }), notes({ b1: line("c", "Why?") }, "comment")]) expect(deck.apply(doc, other).out).toBe("refused");
});

test("the laws catch a deck codec that refuses typing whose words moved", () => {
  const strict = {
    ...deck,
    apply(doc, action) {
      const para = doc.slides[action.slide]?.objs?.[action.obj]?.paras?.[action.para];
      if (action.t === "type" && para?.text !== undefined && !locate(para.text, action).exact) return { out: "refused", inverse: null };
      return deck.apply(doc, action);
    },
  };
  const laws = new Set([1, 2, 3].flatMap((seed) => checkCodec(strict, sample, { seed, runs: 60 }).map((failure) => failure.law)));
  expect([...laws]).toContain("C7");
});

// ---- decks the codec did not write ----

const page = readFileSync(new URL("./example-deck.html", import.meta.url), "utf8");
const EXAMPLE = page.slice(page.indexOf("<div deck>") + 10, page.lastIndexOf("</div>\n</body>"));
const { JSDOM } = jsdom;
const elementsOf = (html) => new JSDOM("<body>" + html).window.document.body;
const styleOf = (el) => Object.fromEntries((el.getAttribute("style") ?? "").split(";").map((part) => part.split(":").map((side) => side.trim())).filter(([name]) => name));
// Every element of was is in now at the same place, with every attribute, style declaration and
// piece of text it had. now may carry ids and places the codec gave. Returns how many it compared.
function kept(was, now, path = "body") {
  const texts = (el) => [...el.childNodes].filter((node) => node.nodeType === 3 && node.data.trim()).map((node) => node.data);
  expect({ path, tag: now.tagName }).toEqual({ path, tag: was.tagName });
  for (const attr of was.attributes) {
    if (attr.name === "style") expect({ path, style: styleOf(now) }).toEqual({ path, style: styleOf(was) });
    else expect({ path, [attr.name]: now.getAttribute(attr.name) }).toEqual({ path, [attr.name]: attr.value });
  }
  expect({ path, added: [...now.attributes].map((attr) => attr.name).filter((name) => !was.hasAttribute(name) && name !== "data-id" && name !== "data-pos") }).toEqual({ path, added: [] });
  expect({ path, texts: texts(now) }).toEqual({ path, texts: texts(was) });
  expect({ path, children: [...now.children].map((el) => el.tagName) }).toEqual({ path, children: [...was.children].map((el) => el.tagName) });
  return [...was.children].reduce((sum, child, at) => sum + kept(child, now.children[at], path + " > " + child.tagName.toLowerCase() + ":" + at), 1);
}
const twice = (html) => {
  const first = deck.read(html);
  const out = deck.write(first.doc, first.record);
  const second = deck.read(out);
  expect(deck.write(second.doc, second.record)).toBe(out);
  expect(second.doc).toEqual(first.doc);
  return { doc: first.doc, record: first.record, out };
};
const inOrder = (map) => Object.entries(map).sort(([a, x], [b, y]) => (x.props.pos + " " + a < y.props.pos + " " + b ? -1 : 1)).map(([id]) => id);

// Bug it catches: a reader that takes only the bytes its own writer makes, so a deck somebody
// wrote or edited by hand comes back with parts missing.
test("the example deck, written by hand, goes through the codec with every element, attribute and style kept", () => {
  const { doc, record, out } = twice(EXAMPLE);
  const original = elementsOf(EXAMPLE).querySelectorAll("*").length;
  expect(original).toBeGreaterThan(50);
  expect(kept(elementsOf(EXAMPLE), elementsOf(out)) - 1).toBe(original);
  expect(record.doc).toBe("doc0123456789abc");
  expect(inOrder(doc.slides)).toEqual(["k3f9", "r8nc", "v2sf"]);
  expect(doc.people).toEqual({ "person-ada": "Ada", "person-ben": "Ben" });
  // An AI that tidies the page gives the names a class, and they are still the names.
  expect(deck.read(EXAMPLE.replace("<div clay-people", '<div class="people" clay-people')).doc.people).toEqual(doc.people);
  expect(doc.props).toEqual({ "@class": "deck", "@data-ratio": "16:9", "@data-theme": "plain" });
  const { objs } = doc.slides.k3f9;
  expect(objs.t7qa).toMatchObject({ props: { tag: "div", x: 8, y: 30, w: 70, "css:min-height": "18%" }, paras: { p1xe: { props: { pos: "a0", tag: "h1" }, text: "Quarterly review", marks: [] } } });
  expect(objs.m2vd.paras.p8rk).toMatchObject({ text: "Retention, onboarding and the January plan", marks: [[30, {}], [7, { b: "" }], [5, {}]] });
  expect(objs["k3f9-notes"].paras.n4ty.text).toBe("Open with the retention jump. Two minutes on this slide.");
  expect(Object.values(objs.c6wm.paras).map((said) => [said.props["@data-by"], said.text])).toEqual([["person-ada", "Does this include the renewals of December 30?"], ["person-ben", "Yes, all of them."]]);
  const { b4dy, x3hq } = doc.slides.r8nc.objs;
  expect(b4dy.grid.rows.j7ck.cells).toMatchObject({ q2ny: { text: "Q3" }, d6rf: { text: "61%" } });
  expect([x3hq.grid.rows.z5tn.cells.g8wn.text, x3hq.art.startsWith("<svg")]).toEqual(["61", true]);
});

// Bug it catches: a person's or an AI's own way of writing the same deck read as another deck.
test("another way to write the same thing reads as the same deck", () => {
  const canonical = twice(EXAMPLE).out;
  const title = '<div data-id="t7qa" data-pos="a0" class="obj" data-kind="box" data-role="title" style="left:8%;top:30%;width:70%;font-size:6cqw;min-height:18%">';
  expect(canonical).toContain(title);
  const reordered = canonical.replace(title, "<DIV style='top: 30%; min-height: 18%; left:8.0%;font-size:6cqw; width:70%;' data-role=title class=\"obj\" data-kind='box' data-pos=\"a0\" data-id=\"t7qa\">").replace("<h1 data-id=\"p1xe\" data-pos=\"a0\">Quarterly review</h1>", "\n  <h1 data-pos=a0 data-id=p1xe>Quarterly review</h1>\n");
  expect(reordered).not.toBe(canonical);
  expect(twice(reordered).out).toBe(canonical);
  expect(twice(canonical.replaceAll("\n", "\r\n")).out).toBe(canonical);
  // Slides moved by hand: their order in the file wins over the places written on them.
  const slides = canonical.split(/(?=<section)/);
  const last = slides[3].indexOf("</main>");
  const moved = [slides[0], slides[3].slice(0, last), slides[1], slides[2], slides[3].slice(last)].join("");
  expect(inOrder(twice(moved).doc.slides)).toEqual(["v2sf", "k3f9", "r8nc"]);
});

// Bug it catches: a deck an AI wrote with no ids, no places and no <main> read as empty, or its
// lists, pixels and extra elements dropped at the first save.
test("a plain deck an AI wrote is read whole, and gets the ids and places it lacks", () => {
  const { doc, out } = twice('<!-- made by hand -->\n<section class=slide>\n<h1>Added &mdash; by hand</h1>\n<div class=obj style="left: 10px; top: 5%">\n<p>One\n<p>Two <strong>bold <em>both</em></strong> <span style="color: #AA3322; font-size: 3cqw">red</span><br><a href="?a=1&amp;b=2" target=_blank>link</a>\n<ul><li>a<li>b</ul></div>\n<table class=obj><tr><th>A<th>B<tr><td>1</table>\n<img class=obj src=a.png>\n</section>\n<footer>Draft</footer>\n<section class=slide data-id=two>loose <b>words</b></section>');
  const [first, footer, second] = inOrder(doc.slides);
  expect([second, doc.slides[footer].html, doc.slides[first].props.above, doc.rest, doc.props]).toEqual(["two", "Draft", "<!-- made by hand -->", "", { "@class": "deck" }]);
  expect(Object.values(doc.slides[second].objs).flatMap((box) => Object.values(box.paras)).map(({ text, marks }) => [text, marks])).toEqual([["loose words", [[6, {}], [5, { b: "" }]]]]);
  const { objs } = doc.slides[first];
  const [heading, box, table, image] = inOrder(objs).map((id) => objs[id]);
  expect(heading).toMatchObject({ props: { tag: "h1" }, text: "Added \u2014 by hand" });
  expect(box.props).toMatchObject({ "css:left": "10px", y: 5 });
  const [one, two, list] = inOrder(box.paras).map((id) => box.paras[id]);
  expect([one.text, list.text, list.props["@data-list"]]).toEqual(["One", "a", "bullet"]);
  expect(two.text).toBe("Two bold both red\u2028link");
  expect(two.marks).toEqual([[4, {}], [5, { b: "" }], [4, { b: "", i: "" }], [1, {}], [3, { "css:color": "#AA3322", "css:font-size": "3cqw" }], [1, {}], [4, { a: "?a=1&b=2", "a:target": "_blank" }]]);
  expect(Object.keys(table.grid.cols).length).toBe(2);
  expect(inOrder(table.grid.rows).map((id) => inOrder(table.grid.cols).map((col) => table.grid.rows[id].cells[col].text.trim()))).toEqual([["A", "B"], ["1", ""]]);
  expect(image.props["@src"]).toBe("a.png");
  expect(elementsOf(out).querySelectorAll("section.slide, h1, [data-list], td, th, img, footer, strong, em, b, i").length).toBeGreaterThan(12);
});

// Bug it catches: a list an AI wrote is one piece, so of two people who type in it one loses letters. Or it is taken apart
// where that shows: a second list counts on from the first, a point with a picture loses it, and the next save does it again.
test("an ordinary list is read as lines with a place of their own, and stays a list where lines would look or count differently", () => {
  const linesOf = (html) => {
    const { doc, out } = twice('<main class="deck"><section class="slide" data-id="s" data-pos="a"><div class="obj" data-id="b" data-pos="a">' + html + "</div></section></main>");
    const { paras } = doc.slides.s.objs.b;
    return { out, lines: inOrder(paras).map((id) => [id, paras[id].text ?? paras[id].html, ...["@data-list", "@data-level"].map((key) => paras[id].props[key]).filter(Boolean)]) };
  };
  const apart = linesOf('<p data-id="p" data-pos="c">Plan</p><!-- why --><ol data-id="l" data-pos="e"><li>One<ul><li>Small\n  words</li><li><br></li></ul></li><li><p>Two</p></li></ol><p>And</p><ul><li>Three</li></ul><ol><li>First</li></ol>');
  expect(apart.lines).toEqual([["p", "Plan"], ["l-0", "One", "number"], ["l-1", "Small words", "bullet", "2"], ["l-2", "", "bullet", "2"], ["l-3", "Two", "number"], ["b-5", "And"], ["b-6", "Three", "bullet"], ["b-7", "First", "number"]]);
  expect(apart.out).toMatch(/<!-- why -->\s*<p data-id="l-0" data-pos="e"/);
  for (const list of ['<ul class="ticks"><li>One</li></ul>', "<ul><li>One</li><li style=\"color: red\">Two</li></ul>", '<ul><li><img src="a.png"></li></ul>', '<ol start="4"><li>Four</li></ol>', "<ol><li>One<ol><li>a</li></ol><ol><li>a</li></ol></li></ol>", "<ul></ul>"]) expect(linesOf(list).lines).toHaveLength(1);
  expect(linesOf("<ol><li>One</li></ol><ol><li>One</li><li>Two</li></ol>").lines).toEqual([["b-0", "One", "number"], ["b-1", "<li>One</li><li>Two</li>"]]);
  const long = linesOf('<ul data-pos="b">' + "<li>x</li>".repeat(400) + '</ul><p data-pos="c">End</p>');
  expect(long.lines).toHaveLength(401);
  expect(Math.max(...[...long.out.matchAll(/data-pos="([^"]*)"/g)].map(([, place]) => place.length))).toBeLessThan(12);
  // The field for the speaker notes shows them as they are written.
  const { doc } = twice('<main class="deck"><section class="slide" data-id="s" data-pos="a"><div data-id="n" data-kind="notes" hidden><ul><li>Greet them</li><li>Show the oven</li></ul></div></section></main>');
  expect(Object.values(doc.slides.s.objs.n.paras).map(({ html }) => html)).toEqual(["<li>Greet them</li><li>Show the oven</li>"]);
});

// Bug it catches: a part this version does not know, written by a later one or by hand, that is gone
// after the first save here.
test("what the codec does not know is kept as it was written", () => {
  const strange = twice(EXAMPLE).out
    .replace("Before the guided setup", 'Before <kbd class="key">the</kbd> guided setup &nosuchname;')
    .replace("<td>Q3</td><td>61%</td>", '<td colspan="2">Q3</td>')
    .replace('<section data-id="r8nc"', '<!-- reviewed by Sam -->\n<section data-id="r8nc" data-from-the-future="glow"')
    .replace("</main>", "<script>if (a < b) '</section>'</script></main>\n<x-tool>kept</x-tool>");
  const { doc, out } = twice(strange);
  expect(doc.slides.r8nc.objs.w9ek.paras.p6mo.html).toContain('<kbd class="key">the</kbd> guided setup &nosuchname;');
  expect(doc.slides.r8nc.objs.w9ek.paras.p3bu.text).toContain("New caregivers");
  expect(doc.slides.r8nc.objs.b4dy.html).toContain('<td colspan="2">Q3</td>');
  for (const part of ["&nosuchname;", 'colspan="2"', "<!-- reviewed by Sam -->", 'data-from-the-future="glow"', "<script>if (a < b) '</section>'</script>", "<x-tool>kept</x-tool>"]) expect(out).toContain(part);
});

// Bug it catches: a page whose region ends in the middle of a slide, because the region finder and the
// deck reader disagree on what a tag is, so a save writes the first half over the whole.
test("the page's region is the whole deck, however its tags are written", () => {
  const inner = '<main class="deck"><section class="slide"data-id="s1"><div class="obj"data-id="a"><p>x</p></div><!-- a --!><div data-id=b title="</div>">y</div></section></main>';
  const page = '<!doctype html><title>The <div deck> file</title><!-- <div deck> --><div class="app"deck>' + inner + "</div><p>after</p>";
  expect(findRegion(page)).toMatchObject({ codec: "deck", inner });
  expect(Object.keys(deck.read(inner).doc.slides.s1.objs)).toEqual(["a", "b"]);
  // A <div> somebody forgot to close ends with its slide, and an empty title in a drawing with itself.
  for (const slide of ["<div><p>x</p>", "<svg><title/><path/></svg><p>x</p>", "<svg><style/></svg>", "<svg><style><![CDATA[ .a > .b { } </div> ]]></style></svg>"]) {
    const deckHtml = "<main><section>" + slide + "</section></main>";
    expect(findRegion("<body><div><div deck>" + deckHtml + "</div></div><footer>after</footer></body>")).toMatchObject({ inner: deckHtml });
  }
  expect(findRegion("<body><div deck><main></main><footer>after</footer></body>")).toBe(null);
  expect(commitRegion('<div deck><svg><title/></svg><script type="application/json" deck-commit>{}</script></div>')).not.toBe(null);
});

// ---- two people's edits, in either order ----

const deckOf = (inside) => deck.read('<main class="deck"><section class="slide" data-id="s1">' + inside + "</section></main>").doc;
const small = () => deckOf('<div class="obj" data-id="title" data-kind="box" style="left:10%;top:10%;width:80%;height:20%"><p data-id="p1">The quick brown fox</p></div><div class="obj" data-id="logo" data-kind="box" style="left:5%;top:70%;width:20%;height:20%;background:#F6F7F9"></div>');
const TITLE = { slide: "s1", obj: "title", para: "p1" };
// Where a tab types in the title: nothing comes after its one paragraph.
const SPOT = { ...TITLE, next: null };
const parasOf = (doc, obj = "title") => inOrder(doc.slides.s1.objs[obj].paras).map((id) => doc.slides.s1.objs[obj].paras[id].text);
// The deck after the actions, which were all made on the same deck and arrive one after the other.
function after(doc, ...actions) {
  const now = structuredClone(doc);
  for (const action of actions) {
    expect({ action, valid: deck.validate(action) }).toEqual({ action, valid: true });
    expect({ action, out: deck.apply(now, action).out }).toEqual({ action, out: "applied" });
  }
  return now;
}
const inverseOf = (doc, action) => deck.apply(structuredClone(doc), action).inverse;
const FOX = "The quick brown fox";
const enter = (at, into = "p2") => splitting(FOX, at, into, { pos: "z", tag: "p" }, SPOT);

// Bug it catches: Enter sent as "this paragraph is now X, and a new one holds Y", so what a coworker
// types in Y meanwhile is lost, or stays behind in the wrong paragraph.
test("Enter in a paragraph somebody else types in keeps their words, on the side where they typed them", () => {
  const late = typing(FOX, 15, 0, " red", SPOT);
  const early = typing(FOX, 3, 0, "n", SPOT);
  for (const order of [[enter(9), late, early], [late, early, enter(9)], [late, enter(9), early]]) expect(parasOf(after(small(), ...order))).toEqual(["Then quick", " brown red fox"]);
  // Two people press Enter in one paragraph.
  for (const order of [[enter(3), enter(9, "p3")], [enter(9, "p3"), enter(3)]]) expect(parasOf(after(small(), ...order)).join("|")).toBe("The| quick| brown fox");
});

test("bold, and what follows Enter, go to the words they were made on", () => {
  const bold = marking(FOX, 10, 5, { b: "" }, SPOT);
  for (const order of [[enter(9), bold], [bold, enter(9)]]) {
    const { p2 } = after(small(), ...order).slides.s1.objs.title.paras;
    expect([p2.text, p2.marks]).toEqual([" brown fox", [[1, {}], [5, { b: "" }], [4, {}]]]);
  }
});

// Bug it catches: a Backspace that joins two paragraphs and is undone as one long paragraph, or with
// the second one's own settings gone.
test("joining two paragraphs keeps the words of both, and undoing it gives both back as they were", () => {
  const doc = deckOf('<div data-id="title"><p data-id="p1">One</p><h2 data-id="p2" data-step="2">Two <b>bold</b></h2><p data-id="p3">Three</p></div>');
  const join = { t: "join", ...TITLE, from: "p2" };
  const typed = typing("One", 0, 0, "Number ", SPOT);
  for (const order of [[join, typed], [typed, join]]) expect(parasOf(after(doc, ...order))).toEqual(["Number OneTwo bold", "Three"]);
  const back = after(doc, join, typed, inverseOf(doc, join));
  expect(parasOf(back)).toEqual(["Number One", "Two bold", "Three"]);
  expect(back.slides.s1.objs.title.paras.p2).toEqual(doc.slides.s1.objs.title.paras.p2);
});

// Bug it catches: a new column that empties the cells a coworker fills, or a row with one cell less.
test("a new row, a new column and typing in a cell all land in one table, in any order", () => {
  const doc = deckOf('<table data-id="t"><colgroup><col data-id="c1" data-pos="a"></colgroup><tr data-id="r1" data-pos="a"><td>Q3</td></tr></table>');
  const at = { slide: "s1", obj: "t" };
  const cell = (text) => ({ props: { tag: "td" }, text, marks: [] });
  const row = { t: "add", ...at, row: "r2", value: { props: { pos: "b" }, cells: { c1: cell("Q4") } } };
  const col = { t: "add", ...at, col: "c2", value: { props: { pos: "b" }, cells: { r1: cell("61%") } } };
  const type = typing("Q3", 2, 0, " 2026", { ...at, row: "r1", col: "c1" });
  const width = { t: "set", ...at, col: "c1", props: { "css:width": "30%" } };
  const all = [row, col, type, width];
  for (const order of [all, [...all].reverse(), [type, col, width, row]]) {
    const { grid } = after(doc, ...order).slides.s1.objs.t;
    expect(["r1", "r2"].map((r) => ["c1", "c2"].map((c) => grid.rows[r].cells[c].text))).toEqual([["Q3 2026", "61%"], ["Q4", ""]]);
    expect(grid.cols.c1.props["css:width"]).toBe("30%");
  }
  // Taking the column out and undoing that brings its cells back with it.
  const gone = { t: "del", ...at, col: "c1" };
  const before = after(doc, type, row);
  expect(after(before, gone, inverseOf(before, gone))).toEqual(before);
});

// Bug it catches: undo of "add a box" that throws away the paragraph a coworker wrote in it.
test("undoing an added box says so when somebody else has put words in it since", () => {
  const add = { t: "add", slide: "s1", obj: "new", value: { props: { pos: "z", tag: "div", x: 5, y: 5 }, paras: { a1: { props: { pos: "a", tag: "p" }, text: "", marks: [] } } } };
  const undo = inverseOf(small(), add);
  expect(deck.unseen(after(small(), add), undo, null)).toEqual([]);
  const typed = typing("", 0, 0, "Ben's idea", { slide: "s1", obj: "new", para: "a1" });
  expect(deck.unseen(after(small(), add, typed), undo, null)).toEqual([["s1/new/a1", "Ben's idea"]]);
});

// Bug it catches: a slide pasted and its empty box taken out in one step, which Undo then refuses.
test("undoing a step that added a slide and changed things in it takes the slide away, and says so when somebody wrote in it since", () => {
  const box = (text) => ({ props: { pos: "a", tag: "div", x: 5, y: 5 }, paras: { a1: { props: { pos: "a", tag: "p" }, text, marks: [] } } });
  const place = { slide: "s2", obj: "one", para: "a1" };
  const step = { t: "batch", actions: [{ t: "add", slide: "s2", value: { props: { pos: "z", "@class": "slide" }, objs: { one: box("Plan"), two: box("") }, rest: "" } }, typing("Plan", 4, 0, " B", place), { t: "del", slide: "s2", obj: "two" }] };
  const undo = inverseOf(small(), step);
  expect(after(small(), step, undo)).toEqual(small());
  expect(deck.unseen(after(small(), step), undo, null)).toEqual([]);
  const typed = typing("Plan B", 6, 0, " or C", place);
  expect(deck.unseen(after(small(), step, typed), undo, null)).toEqual([["s2/one/a1", "Plan B or C"]]);
});

// Bug it catches: bold that ends in the middle of an emoji, which saves two broken characters for it.
// Bug it catches: the first edit anywhere in a deck takes out every element with no words in it.
test("a colored dot, a progress bar and an icon with no words in them stay, and a label with a link or a bold word in it stays one label", () => {
  const kept = ['<span class="dot green"></span> On track', '<span class="bar" style="width:80%"></span>', '<span class="pill">Read <a href="https://x.y">docs</a> now</span>', "<code>npm <b>run</b> build</code>"];
  const doc = deckOf('<div class="obj" data-id="title"><p data-id="p1">' + FOX + '</p></div><div class="obj" data-id="o">' + kept.map((html) => "<p>" + html + "</p>").join("") + '</div><table data-id="t"><tr><td><span class="bar" style="width:40%"></span></td></tr></table>');
  const html = deck.write(after(doc, typing(FOX, 0, 0, "!", SPOT)), null);
  for (const one of [...kept, '<span class="bar" style="width:40%"></span>']) expect(html).toContain(">" + one + "</");
});

// Bug it catches: eight letters that still stand on one side of deleted words count as the same words,
// also in the middle of another word, and a short title never has eight.
test("undo never takes letters out of another word, and works in a short title after the next word changed", () => {
  const typed = (doc, word, ins) => { const text = parasOf(doc)[0]; return typing(text, text.indexOf(word), 0, ins, SPOT); };
  const swapped = (doc, word, to) => { const text = parasOf(doc)[0]; return typing(text, text.indexOf(word), word.length, to, SPOT); };
  const titled = (text) => deckOf('<div class="obj" data-id="title"><p data-id="p1">' + text + "</p></div>");
  const undone = (doc, mine, theirs) => {
    const undo = inverseOf(doc, mine);
    const now = after(doc, mine);
    return parasOf(after(now, theirs(now), undo))[0];
  };
  const office = titled("Open the Austin office the first quarter");
  expect(undone(office, typed(office, "the first", "in "), (now) => swapped(now, "office in ", ""))).toBe("Open the Austin the first quarter");
  const short = titled("Q3 results");
  expect(undone(short, typed(short, "results", "draft "), (now) => swapped(now, "results", "numbers"))).toBe("Q3 numbers");
  const plan = titled("Our plan");
  expect(undone(plan, typing("Our plan", 8, 0, " for 2027", SPOT), (now) => swapped(now, "plan", "goals"))).toBe("Our goals");
  expect(parasOf(after(short, typed(short, "results", "2027 "), swapped(short, "results", "n")))[0]).toBe("Q3 2027 n");
});

// Bug it catches: the letters of one word on both sides of a coworker's Enter.
test("somebody's Enter at the end of a paragraph leaves the word a coworker types there whole", () => {
  const doc = small();
  let own = 0;
  const letter = (ch, at, text) => ({ ...typing(text, at, 0, ch, SPOT), ...(own++ ? { own: own - 1 } : {}) });
  const [a, b, c] = [letter("a", 19, FOX), letter("b", 20, FOX + "a"), letter("c", 21, FOX + "ab")];
  const down = enter(19);
  for (const order of [[a, down, b, c], [a, b, down, c], [down, a, b, c]]) expect(parasOf(after(doc, ...order))).toEqual([FOX + "abc", ""]);
});

// Bug it catches: Enter where a coworker is typing in a short title, which has too few letters around
// the spot, or right after her letters, where one paragraph ends and the next one starts.
test("Enter at the very spot where a coworker types leaves her word whole", () => {
  for (const [text, at] of [["the", 1], ["the", 0], ["Q3 results", 3], ["a", 0], [FOX, 9]]) {
    const doc = deckOf('<div class="obj" data-id="title"><p data-id="p1">' + text + "</p></div>");
    const typed = [..."ABC"].map((ch, i) => ({ ...typing(text.slice(0, at) + "ABC".slice(0, i) + text.slice(at), at + i, 0, ch, SPOT), ...(i ? { own: i } : {}) }));
    const down = splitting(text, at, "p2", { pos: "z", tag: "p" }, SPOT);
    for (let before = 0; before <= 3; before++) {
      const paras = parasOf(after(doc, ...typed.slice(0, before), down, ...typed.slice(before)));
      expect({ text, at, before, paras, whole: paras.some((one) => one.includes("ABC")), rest: paras.join("").replace("ABC", "") }).toEqual({ text, at, before, paras, whole: true, rest: text });
    }
  }
});

test("bold on a word of a short title stays on it when a coworker changes the word beside it", () => {
  const doc = deckOf('<div class="obj" data-id="title"><p data-id="p1">to do to</p></div>');
  const bold = marking("to do to", 6, 2, { b: "" }, SPOT);
  expect(after(doc, typing("to do to", 3, 2, "win", SPOT), bold).slides.s1.objs.title.paras.p1).toMatchObject({ text: "to win to", marks: [[7, {}], [2, { b: "" }]] });
  expect(after(doc, typing("to do to", 0, 3, "", SPOT), bold).slides.s1.objs.title.paras.p1).toMatchObject({ text: "do to", marks: [[3, {}], [2, { b: "" }]] });
});

// Bug it catches: the undo of a step leaves out what the step did in a paragraph it added, also when
// that took in a paragraph from before, or left another new one behind.
test("undoing a step that joined a paragraph onto a new one gives it back, and one that split a new one takes both halves away", () => {
  const doc = small();
  const line = (pos, text) => ({ props: { pos, tag: "p" }, text, marks: [] });
  const over = { t: "batch", actions: [{ t: "add", ...TITLE, para: "new", value: line("x", "Look: ") }, { t: "join", ...TITLE, para: "new", from: "p1" }] };
  expect(parasOf(after(doc, over))).toEqual(["Look: " + FOX]);
  expect(after(doc, over, inverseOf(doc, over))).toEqual(doc);

  const cut = { t: "batch", actions: [{ t: "add", ...TITLE, para: "new", value: line("x", "onetwo") }, splitting("onetwo", 3, "newer", { pos: "y", tag: "p" }, { ...TITLE, para: "new", next: null })] };
  expect(parasOf(after(doc, cut))).toEqual([FOX, "one", "two"]);
  expect(after(doc, cut, inverseOf(doc, cut))).toEqual(doc);
});

test("a mark or a new paragraph that would cut an emoji in half is refused", () => {
  const half = [[1, { b: "" }], [1, {}]];
  const cat = "\u{1F408}";
  const mark = { ...marking("a" + cat, 1, 2, { b: "" }, SPOT) };
  const add = (marks) => ({ t: "add", slide: "s1", obj: "title", para: "p9", value: { props: { pos: "z", tag: "p" }, text: cat, marks } });
  expect([mark, { ...mark, to: half }, add([[2, { b: "" }]]), add(half)].map((action) => deck.validate(action))).toEqual([true, false, true, false]);
});

// Bug it catches: a picture sent in one message of 600 KB, or a page of Chinese in one that is three
// times what its letters count to, which a host that takes 64 KB at a time refuses.
test("a large edit is cut into messages that a host takes, whatever it is made of", () => {
  for (const text of ["a", '"', "\u4e2d", "\u{1F408}"]) {
    const action = { t: "add", slide: "s1", obj: "pic", value: { props: { pos: "z", tag: "img", "@src": text.repeat(200_000) } } };
    const { head, parts } = deck.split({ action, saw: null }, REAL_LIMITS);
    expect(Math.max(...parts.map((part) => Buffer.byteLength(JSON.stringify(part)))) < 63 * 1024).toBe(true);
    expect(deck.assemble(head, parts).action).toEqual(action);
  }
  // A picture and a long text in another alphabet beside it.
  const both = { t: "add", slide: "s1", obj: "pic", value: { props: { pos: "z", tag: "img", "@src": "a".repeat(250_000), "@alt": "\u4e2d\"".repeat(25_000) } } };
  const { head, parts } = deck.split({ action: both, saw: null }, REAL_LIMITS);
  expect(Math.max(...parts.map((part) => Buffer.byteLength(JSON.stringify(part)))) < 63 * 1024).toBe(true);
  expect(deck.assemble(head, parts).action).toEqual(both);
});

// Bug it catches: a place typed in pixels by hand that stays beside the new one, so a dragged box
// jumps back, or an undo that does not bring the pixels back.
test("dragging a thing that was placed in pixels moves it, and undo puts the pixels back", () => {
  const doc = deckOf('<div data-id="box" style="left:10px;top:5%"></div>');
  const drag = { t: "set", slide: "s1", obj: "box", props: { x: 40, y: 41 } };
  const { box } = after(doc, drag).slides.s1.objs;
  expect(box.props).toMatchObject({ x: 40, y: 41 });
  expect(box.props).not.toHaveProperty("css:left");
  expect(after(doc, drag, inverseOf(doc, drag))).toEqual(doc);
  // Not when a coworker dragged it on since.
  const theirs = { t: "set", slide: "s1", obj: "box", props: { x: 80 } };
  const { props } = after(doc, drag, theirs, inverseOf(doc, drag)).slides.s1.objs.box;
  expect([props.x, props.y, props["css:left"]]).toEqual([80, 5, undefined]);
});

// Bug it catches: an edit whose words changed meanwhile that looks for them in the whole box, and takes
// them out of the next bullet, which nobody touched.
test("deleting words a coworker changed at that moment leaves the same words in the next bullet alone, and still follows an Enter", () => {
  const [one, two] = ["Open the Austin office in the first quarter", "Staff the Austin office in the first quarter"];
  const three = "Fill the Austin office in the first quarter";
  const doc = deckOf('<div data-id="title">' + [one, two, three].map((text, at) => '<p data-id="p' + (at + 1) + '">' + text + "</p>").join("") + "</div>");
  const spot = spotOf(doc, TITLE);
  expect(spot.next).toBe("p2");
  const fix = typing(one, one.indexOf("first"), 5, "second", spot);
  const cut = typing(one, one.indexOf(" in the first"), 21, "", spot);
  const more = typing(one, one.length, 0, ", due Friday", spot);
  expect(parasOf(after(doc, fix, cut))).toEqual(["Open the Austin office in the second quarter", two, three]);
  expect(parasOf(after(doc, fix, more))).toEqual(["Open the Austin office in the second quarter, due Friday", two, three]);
  const enter = splitting(one, 22, "new", { pos: keyBetween(...["p1", "p2"].map((id) => doc.slides.s1.objs.title.paras[id].props.pos)), tag: "p" }, spot);
  expect(parasOf(after(doc, enter, cut))).toEqual(["Open the Austin office", "", two, three]);
  expect(parasOf(after(doc, enter, more))).toEqual(["Open the Austin office", " in the first quarter, due Friday", two, three]);
  // The bullet after it is gone, so nothing says where the author's one ended.
  expect(parasOf(after(doc, fix, { t: "del", ...TITLE, para: "p2" }, cut))).toEqual(["Open the Austin office in the second quarter", three]);
});

// Bug it catches: a title of a few letters, where what is typed at its end stays on the first line when a
// coworker presses Enter in it.
test("typing at the end of a short title follows a coworker's Enter", () => {
  const doc = deckOf('<div data-id="title"><p data-id="p1">Q3 Plan</p></div>');
  const enter = splitting("Q3 Plan", 3, "p2", { pos: "z", tag: "p" }, SPOT);
  expect(parasOf(after(doc, enter, typing("Q3 ", 0, 0, "A ", { ...TITLE, next: "p2" }), typing("Q3 Plan", 7, 0, " 2027", SPOT)))).toEqual(["A Q3 ", "Plan 2027"]);
});

// Bug it catches: bold that is lost, or an undo of it that leaves the bold, because a coworker typed a
// letter in the middle of the words.
test("bold goes on and comes off also when a coworker typed inside the words", () => {
  const bold = marking(FOX, 4, 11, { b: "" }, SPOT);
  const theirs = typing(FOX, 9, 0, "er", SPOT);
  const wide = [[4, {}], [13, { b: "" }], [4, {}]];
  const marksOf = (doc) => doc.slides.s1.objs.title.paras.p1.marks;
  expect(marksOf(after(small(), theirs, bold))).toEqual(wide);
  expect(marksOf(after(small(), bold, theirs))).toEqual(wide);
  expect(marksOf(after(small(), bold, theirs, inverseOf(small(), bold)))).toEqual([]);
  // The words are gone, so there is nothing to make bold.
  expect(marksOf(after(small(), typing(FOX, 0, FOX.length, "Nobody came", SPOT), bold))).toEqual([]);
});

// Bug it catches: undo of a Backspace that puts the paragraph back above the half that a coworker's
// Enter made of the one before it.
test("undoing a join after a coworker's Enter keeps the paragraphs in order", () => {
  const doc = deckOf('<div data-id="title"><p data-id="p1" data-pos="b">Hello world this is long</p><p data-id="p2" data-pos="c">Second</p></div>');
  const join = { t: "join", ...TITLE, from: "p2" };
  const enter = splitting("Hello world this is longSecond", 5, "new", { pos: "z", tag: "p" }, SPOT);
  expect(parasOf(after(doc, join, enter, inverseOf(doc, join)))).toEqual(["Hello", " world this is long", "Second"]);
});

// Bug it catches: an undo that does nothing, and says nothing, because a coworker changed the next word.
test("undo takes back my words also when a coworker changed the word beside them, and nothing when mine are gone", () => {
  const mine = typing(FOX, 4, 0, "very ", SPOT);
  const undo = inverseOf(small(), mine);
  const theirs = typing("The very quick brown fox", 14, 0, "er", SPOT);
  expect(parasOf(after(small(), mine, theirs, undo))).toEqual(["The quicker brown fox"]);
  const gone = typing("The very quick brown fox", 4, 5, "", SPOT);
  expect(parasOf(after(small(), mine, gone, undo))).toEqual([FOX]);
  const cut = typing(FOX, 4, 6, "", SPOT);
  const rewritten = typing("The brown fox", 0, 13, "Nobody came", SPOT);
  expect(parasOf(after(small(), cut, rewritten, inverseOf(small(), cut)))).toEqual(["Nobody came"]);
});

// Bug it catches: in a deck an AI wrote, two people in one heading replace each other's words, because
// only words in a box of ours are words.
test("two people edit words straight in a slide, in a heading or beside a word with a class, and both stay", () => {
  const doc = deckOf('<h1 data-id="h">Growth plan</h1><div data-id="title"><p data-id="p1">Up <span class="accent">12%</span> now</p></div>');
  const heading = { slide: "s1", obj: "h" };
  const now = after(doc, typing("Growth plan", 0, 0, "Our ", heading), typing("Growth plan", 11, 0, " 2027", heading), typing("Up 12% now", 10, 0, "!", SPOT), typing("Up 12% now", 5, 0, ".5", SPOT));
  expect(now.slides.s1.objs.h.text).toBe("Our Growth plan 2027");
  expect(deck.write(now, null)).toContain('Up <span class="accent">12.5%</span> now!</p>');
});

// Bug it catches: a deck that looks different after its first save, because its styles, its head rows or
// its words were put in another order.
test("a deck that somebody opens and saves looks the same", () => {
  const { out } = twice(`<main><section>
<!-- Slide 1: Revenue -->
<h1 style="background:linear-gradient(90deg,#111,#eee);-webkit-background-clip:text;color:transparent">Revenue</h1>
<div style="inset:0;left:50%;all:unset"></div>
<table><thead><tr><th>Month</th></tr></thead><tbody><tr><td>May</td></tr></tbody><tfoot><tr><td>Sum</td></tr></tfoot></table>
<p><span class="badge">Up <b>12%</b> <span style="color:#1f5fbf">now</span></span></p>
<p><span class="chip">One</span><span class="chip">Two</span></p>
<p><span style="font-size:2em">Big <span style="font-size:.5em">small</span></span></p>
<p>One</br>Two</p>
</section>
<!-- Slide 2: Words -->
<section>Hello <b>big</b> world <i>and</i> all</section></main>`);
  const body = elementsOf(out);
  const style = (selector) => body.querySelector(selector).getAttribute("style").split(";").map((part) => part.split(":")[0]);
  expect(style("h1")).toEqual(["background", "color", "-webkit-background-clip"]);
  expect(style("div")).toEqual(["all", "inset", "left"]);
  expect([...body.querySelectorAll("thead th, tbody td, tfoot td")].map((cell) => cell.closest("thead, tbody, tfoot").tagName + " " + cell.textContent)).toEqual(["THEAD Month", "TBODY May", "TFOOT Sum"]);
  expect(body.querySelector(".badge").outerHTML).toBe('<span class="badge">Up <b>12%</b> <span style="color:#1f5fbf">now</span></span>');
  expect([...body.querySelectorAll(".chip")].map((chip) => chip.textContent)).toEqual(["One", "Two"]);
  expect(body.querySelector("span span[style*='.5em']").textContent).toBe("small");
  expect(out).toContain("One<br>Two");
  expect(body.querySelector("section:last-of-type").textContent.trim()).toBe("Hello big world and all");
  expect(out).toMatch(/<!-- Slide 1: Revenue -->\n<h1/);
  expect(out).toMatch(/<!-- Slide 2: Words -->\n<section/);
});

// Bug it catches: a host reads the file itself and a tab reads it from its page, where &#10; is a line feed like the
// end of a line in the file. The two then have other words, and a break is gone after the next save.
test("the words of a deck are the same for a host, who has the file, and for a tab, which has the page", () => {
  const file = '<main class="deck"><section class="slide"><div class="obj"><p>One&#10;two\n  three&#x0A;<b>four</b><br>five&#100;</p></div><table class="obj"><tr><td>Six&#010;\nseven</td></tr></table></section></main>';
  const [host, tab] = [file, elementsOf(file).innerHTML].map((html) => deck.write(deck.read(html).doc, null));
  expect(tab).toBe(host);
  expect(host).toMatch(/>One two three <b>four<\/b><br>fived<\/p>/);
  expect(host).toContain(">Six seven</td>");
});

// Bug it catches: one tag somebody forgot to close, and every slide after it is inside that one after
// the first save.
test("a mistake in one slide stays in that slide", () => {
  for (const slip of ["<button>Next", "<svg><path>", "<h2>Plan</h3>", "<td>x", "<svg><mi>", "<math><title>"]) {
    const { doc } = twice(`<main>${["a", "b", "c"].map((id) => '<section data-id="' + id + '"><div>' + (id === "a" ? slip : id) + "</div></section>").join("")}</main>`);
    expect([slip, inOrder(doc.slides)]).toEqual([slip, ["a", "b", "c"]]);
  }
  // A link nobody closed ends where the next one starts.
  const { doc } = twice('<main><section><p><a href="#a">First <a href="#b">Second</a> plain</p></section></main>');
  expect(Object.values(Object.values(doc.slides)[0].objs)[0].marks).toEqual([[6, { a: "#a" }], [6, { a: "#b" }], [6, {}]]);
});

// Bug it catches: a picture address with an apostrophe in it, and the box it is on loses its place.
test("a style a browser cannot read takes nothing else with it", () => {
  const { box, two } = deckOf(`<div data-id="box" style="background: url(team's-photo.jpg); left: 10%; width: 50%"></div><div data-id="two" style="background: url('a;b.png'); top: 5%"></div>`).slides.s1.objs;
  expect(box.props).toMatchObject({ x: 10, w: 50 });
  expect(two.props).toMatchObject({ "css:background": "url('a;b.png')", y: 5 });
});

// Bug it catches: the notes and the comments of a slide counted among what it shows, so a box added on
// top gets a place no other tab agrees with.
test("notes and comments keep their place after everything else, whatever their ids are", () => {
  const { slides } = deckOf('<div data-id="a" data-pos="a0"></div><div data-id="new"></div><aside data-id="z-notes" data-pos="~" hidden><p>Smile</p></aside><aside data-id="c1" data-pos="~" hidden><p>Why?</p></aside>');
  const { a, new: added, "z-notes": notes, c1 } = slides.s1.objs;
  expect([a, notes, c1].map(({ props }) => props.pos)).toEqual(["a0", "~", "~"]);
  expect(added.props.pos > "a0" && added.props.pos < "~").toBe(true);
});

// Bug it catches: an AI writes the notes as it would write any other aside, and the readers of the page see them.
test("notes and comments that somebody wrote without saying more are hidden, and no things of the slide", () => {
  const { slides } = deckOf('<h1 data-id="h">Our year</h1><aside data-id="n" data-kind="notes"><p>We let people go</p></aside><aside data-id="c" data-kind="comment"><p>Final?</p></aside><aside data-id="a"><p>A box</p></aside><aside hidden data-id="x"><p>For me</p></aside>');
  const { h, n, c, a, x } = slides.s1.objs;
  for (const { props } of [n, c, x]) expect(props).toMatchObject({ pos: "~", "@hidden": "" });
  for (const { props } of [h, a]) expect([props.pos < "~", props["@hidden"]]).toEqual([true, undefined]);
});

// Bugs they catch: an AI writes speaker notes or a comment with no <p> in it, and what the owner types there is nowhere in
// the file. It joins two slides with both their notes, and only the first ones show.
test("words straight in notes, in a comment or in a box are a line of it, and all the notes of a slide are in one place", () => {
  const { doc, out } = twice('<main><section data-id="s1"><div data-id="title">Up <b>12%</b></div><div data-id="key">Press <img src="k.png"> now</div><aside data-id="n" data-kind="notes">\n  Greet <i>everyone</i>\n  first.<p>Then wait</p></aside><aside data-kind="comment" data-id="c">Is the price right?</aside><!-- from slide 3 --><aside data-kind="notes" data-id="m">Ask for help</aside><aside hidden data-id="d">{"rate": 3}</aside></section></main>');
  expect([parasOf(doc), parasOf(doc, "n"), parasOf(doc, "c")]).toEqual([["Up 12%"], ["Greet everyone first.", "Then wait", "Ask for help"], ["Is the price right?"]]);
  expect([doc.slides.s1.objs.key.html, doc.slides.s1.objs.d.html]).toEqual(['Press <img src="k.png"> now', '{"rate": 3}']);
  expect(out.match(/data-kind="notes"/g)).toHaveLength(1);
  expect(out).toContain("<!-- from slide 3 -->");
});

// Bugs they catch: notes that an AI wrote in a <div> show in the notes field, and are in the clean copy for a customer. Or
// Google quotes the notes of a public presentation under its link, because the mark against that is not there, or stands on
// an element on which Google does not look for it.
test("notes and comments in an element of any name are read as the one kind of element that no reader and no search result shows", () => {
  const { doc, out } = twice('<main><section data-id="s1"><div data-id="title"><p>Our offer</p></div><div data-id="n" data-kind="notes"><p>Lowest price is 4,000</p></div><p data-id="c" data-kind="comment">Not in May</p><aside data-id="d" data-kind="comment" hidden><p>Ask Ana</p></aside></section></main>');
  expect(["n", "c", "d"].map((id) => parasOf(doc, id))).toEqual([["Lowest price is 4,000"], ["Not in May"], ["Ask Ana"]]);
  for (const id of ["n", "c", "d"]) expect(doc.slides.s1.objs[id].props.pos).toBe("~");
  expect(out.match(/<div [^>]*data-nosnippet="" hidden=""/g)).toHaveLength(3);
});

// Bug it catches: a box with a note from its author in it (<!-- KPI -->), whose words two people cannot
// edit, or whose note is gone after a save.
test("words in a box with an HTML comment in it are words, and the comment stays above them", () => {
  const { doc, out } = twice('<main><section data-id="s1"><div data-id="title"><!-- KPI --><p data-id="p1">Up 12%</p></div></section></main>');
  expect(parasOf(doc)).toEqual(["Up 12%"]);
  expect(out).toMatch(/<!-- KPI --><p /);
});

// Bug it catches: a character the page shows and this file does not know, cut in half by an edit, so the
// saved file says &#xfdd0;.
test("a character written by its name is a character, and words with an unknown one are kept as they are", () => {
  const doc = deckOf('<div data-id="title"><p data-id="p1">5% &pm; 1% &checkmark;</p><p data-id="p2">a &zopf; b</p></div>');
  expect(doc.slides.s1.objs.title.paras).toMatchObject({ p1: { text: "5% \u00b1 1% \u2713" }, p2: { html: "a &zopf; b" } });
  expect(deck.validate(typing("ab", 1, 0, "\ufdd0", SPOT))).toBe(false);
});

// Bug it catches: a slide, its heading and a table row that all get the id n0, so a script that names
// one of them changes another.
test("no two things in a page get the same id from the reader", () => {
  const ids = [...twice("<main>" + "<section><h1>A</h1><div><p>B</p><p>C</p></div><table><tr><td>1</td></tr><tr><td>2</td></tr></table></section>".repeat(2) + "</main>").out.matchAll(/data-id="([^"]*)"/g)].map(([, id]) => id);
  expect(ids).toHaveLength(18);
  expect(new Set(ids).size).toBe(18);
});

// Bug it catches: a few kilobytes from one person that keep a host busy for everybody on it.
test("an edit with more around its spot than an edit carries is refused, and tags too deep to nest are dropped", () => {
  const long = typing(FOX, 4, 0, "x", SPOT);
  expect([long, { ...long, pre: "x".repeat(13) }, { ...long, post: "x".repeat(13) }].map((action) => deck.validate(action))).toEqual([true, false, false]);
  expect(deckOf('<p data-id="deep">' + "<b>".repeat(5000) + "x</p>").slides.s1.objs.deep.text).toBe(undefined);
  const now = after(small(), { t: "set", ...TITLE, props: { html: "<b>".repeat(5000) + "x" + "</b>".repeat(5000) } });
  expect(deck.write(now, null).split("<b>").length).toBeLessThan(600);
});

// Bug it catches: Recovered edits with an empty line, or a name of the program's own, where a person
// has to choose between two versions.
test("every kind of edit says what it did and where, and shows the words it is about", () => {
  const doc = deckOf('<div data-id="title" data-kind="box"><p data-id="p1">The quick brown fox</p><p data-id="p2">jumps</p></div>');
  const said = (action) => {
    expect([action.t, deck.validate(action)]).toEqual([action.t, true]);
    const { title, cells } = deck.describe(action, doc);
    expect([action.t, Boolean(title), cells.every(({ target, label }) => Boolean(target && label) && !/[{}#]|undefined/.test(label))]).toEqual([action.t, true, true]);
    return cells.map(({ target, stored }) => [stored, deck.current(doc, target)]);
  };
  const box = { props: { pos: "z", tag: "div" }, paras: { p9: { props: { pos: "a", tag: "p" }, text: "New words", marks: [] } } };
  const whole = "The quick brown fox jumps";
  expect(said({ t: "set", slide: "s1", obj: "title", props: { x: 5, "@data-step": "2" } })).toEqual([["2", null], [5, null]]);
  expect(said(typing(FOX, 4, 0, "very ", SPOT))).toEqual([["very ", FOX]]);
  expect(said(marking(FOX, 4, 5, { b: "" }, SPOT))).toEqual([["quick", FOX]]);
  expect(said(splitting(FOX, 4, "p3", { pos: "a5", tag: "p" }, SPOT))).toEqual([["", FOX]]);
  expect(said({ t: "join", ...TITLE, from: "p2" })).toEqual([["", FOX]]);
  expect(said({ t: "add", slide: "s1", obj: "two", value: box })).toEqual([["New words", null]]);
  expect(said({ t: "del", slide: "s1", obj: "title" })).toEqual([["", whole]]);
  expect(said({ t: "batch", actions: [typing(FOX, 0, 0, "Look: ", SPOT), { t: "del", slide: "s1" }] })).toEqual([["Look: ", FOX], ["", whole]]);
});

// Bug it catches: a script or a style sheet added as a thing on a slide, which is no thing any more
// once the file is read again.
test("something that is no thing on a slide cannot be added as one", () => {
  const add = (tag) => ({ t: "add", slide: "s1", obj: "new", value: { props: { pos: "z", tag }, html: "" } });
  expect(["svg", "script", "style", "template"].map((tag) => deck.validate(add(tag)))).toEqual([true, false, false, false]);
  // The file is read with "\n" for every line, so nothing else can be in it.
  expect(["a\nb", "a\r\nb"].map((html) => deck.validate({ t: "set", ...TITLE, props: { html } }))).toEqual([true, false]);
});

// ---- two people, through the room ----

const RECORD = { v: 2, doc: "doc0123456789abc", gen: "0.00000000", epoch: 0, commit: "c00000000000", parent: null, through: 0 };
const open = [];
async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("the condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
afterEach(() => Promise.all(open.splice(0).map((one) => one.close())));

async function world(doc = small(), { limits = labLimits(), names = ["ana", "ben"], title = SPOT, idleMs = 5, room = true } = {}) {
  let ids = 0;
  const host = createReferenceHost({ codecs: { deck }, codec: "deck", room, rooms: { limits, newId: () => 1000 * ++ids } });
  useCodec(deck);
  host.put("doc", serialize(room ? RECORD : { ...RECORD, room: null, mode: "file" }, { wb: doc, seen: {}, lineage: [], cut: null, floor: -1 }));
  const clients = names.map((clientId, at) => (room ? createRoomClient : createFileClient)({ page: "doc", codec: deck, clientId, fetch: host.fetch, subscribe: host.subscribe, limits, firstId: 10_000 * (at + 1), idleMs, maxMs: 4 * idleMs, waitMs: 20 }));
  open.push(...clients);
  await Promise.all(clients.map((client) => client.ready));
  const file = () => {
    useCodec(deck);
    return parse(host.file("doc").bytes).state.wb;
  };
  const wordsOf = (view) => view?.slides[title.slide].objs[title.obj]?.paras[title.para]?.text;
  // What a tab does for a keystroke: a splice at the caret, with the words its own screen shows around it.
  const type = (client, find, ins, del = 0) => {
    const text = wordsOf(client.view());
    return client.submit(typing(text, find === null ? text.length : text.indexOf(find), del, ins, title));
  };
  const bytes = (view) => deck.write(view, null);
  // Everybody's work is saved, and every tab shows what the file holds.
  const settle = async () => {
    const outcomes = Object.assign({}, ...(await Promise.all(clients.map((client) => client.flush()))));
    await until(() => clients.every((client) => bytes(client.view()) === bytes(file())));
    return outcomes;
  };
  return { host, clients, file, type, settle, words: () => wordsOf(file()), saved: () => file().slides[title.slide].objs };
}

// Bug it catches: the room writing the deck back without the parts the codec does not model, or a
// deck setting, a name, a note or a comment sitting where the room does not carry it.
test("two people change a setting, words, a name, notes and a comment of the example deck, and all of it reaches the file", async () => {
  const w = await world(deck.read(EXAMPLE).doc, { title: { slide: "k3f9", obj: "t7qa", para: "p1xe" }, limits: labLimits({ actionBytes: 4096 }) });
  const [ana, ben] = w.clients;
  w.type(ana, "review", "business ");
  ana.submit({ t: "set", props: { "@data-theme": "dark" } });
  ana.submit({ t: "set", slide: "v2sf", props: { "@data-skip": null } });
  ana.submit({ t: "set", people: true, props: { "person-cy": "Cy & co" } });
  ben.submit({ t: "set", props: { "css:--slide-accent": "#0A7F5A" } });
  ben.submit(typing("Open with the retention jump. Two minutes on this slide.", 0, 0, "Smile. ", { slide: "k3f9", obj: "k3f9-notes", para: "n4ty" }));
  ben.submit({ t: "add", slide: "k3f9", obj: "c6wm", para: "p2new", value: { props: { pos: "a2", tag: "p", "@data-by": "person-ben", "@data-at": "2026-12-31T16:00:00Z" }, text: "Done.", marks: [] } });
  await w.settle();
  const now = elementsOf(w.host.file("doc").bytes);
  const main = now.querySelector("main.deck");
  expect([main.dataset.theme, main.getAttribute("style")]).toEqual(["dark", "--slide-accent:#0A7F5A"]);
  expect(now.querySelector('[data-id="t7qa"] h1').textContent).toBe("Quarterly business review");
  expect(now.querySelector('[data-id="k3f9-notes"]').textContent).toBe("Smile. Open with the retention jump. Two minutes on this slide.");
  expect([...now.querySelectorAll('[data-id="c6wm"] p')].map((p) => p.textContent)).toEqual(["Does this include the renewals of December 30?", "Yes, all of them.", "Done."]);
  expect([...now.querySelectorAll("[clay-people] data")].map((el) => [el.value ?? el.getAttribute("value"), el.textContent])).toEqual([["person-ada", "Ada"], ["person-ben", "Ben"], ["person-cy", "Cy & co"]]);
  expect(now.querySelector('[data-id="v2sf"]').hasAttribute("data-skip")).toBe(false);
  expect(now.querySelectorAll("*").length).toBe(elementsOf(EXAMPLE).querySelectorAll("*").length + 2);
});

// Bug it catches: text in a box travelling as the whole paragraph, so the second person's save
// replaces the first person's words.
test("two people typing in one text box both keep their words, at two places and at one", async () => {
  const w = await world();
  const [ana, ben] = w.clients;
  const sent = [w.type(ana, "quick", "very "), w.type(ben, null, " jumps")];
  const outcomes = await w.settle();
  expect(sent.map(({ id }) => outcomes[id])).toEqual(["saved", "saved"]);
  expect(w.words()).toBe("The very quick brown fox jumps");
  w.type(ana, "brown", "[ana]");
  w.type(ben, "brown", "[ben]");
  await w.settle();
  expect(["The very quick [ana][ben]brown fox jumps", "The very quick [ben][ana]brown fox jumps"]).toContain(w.words());
});

// Bug it catches: offsets that go stale while both people keep typing, so letters land in the
// other person's word.
test("two people typing a word each, letter by letter and at once, end with both words whole", async () => {
  const w = await world(deckOf('<div data-id="title"><p data-id="p1">{}Plan: &lt;&gt;</p></div>'));
  const [ana, ben] = w.clients;
  for (const letter of "launch") {
    w.type(ana, ">", letter);
    w.type(ben, "}", letter.toUpperCase());
    if (letter === "u") await new Promise((resolve) => setTimeout(resolve, 12));
  }
  await w.settle();
  expect(w.words()).toBe("{LAUNCH}Plan: <launch>");
});

// Bug it catches: two people who type at the end of one line get their letters mixed into one word.
test("two people typing at one spot at once end with two whole words, wherever the spot is", () => {
  const word = (text, at, letters) => [...letters].map((letter, n) => typing(text.slice(0, at) + letters.slice(0, n) + text.slice(at), at + n, 0, letter, { ...SPOT, ...(n ? { own: n } : {}) }));
  for (const at of [0, 9, FOX.length]) for (const order of ["ABABABAB", "BABABABA", "AABBAABB", "BAABBAAB", "ABBBBAAA"]) {
    const [mine, theirs] = [word(FOX, at, "more"), word(FOX, at, " and")];
    const text = parasOf(after(small(), ...[...order].map((who) => (who === "A" ? mine : theirs).shift())))[0];
    expect({ at, order, text, whole: text.includes("more") && text.includes(" and") }).toEqual({ at, order, text, whole: true });
  }
});

// Bug it catches: one edit the host refuses for good, and everything the person does after it waits
// behind it, with nothing said.
test("a malformed edit is refused on the spot, and the ones after it are saved", async () => {
  const w = await world();
  const [ana] = w.clients;
  expect(() => ana.submit({ t: "set", people: true, props: { "person-x": "Ada " } })).toThrow(/malformed/);
  w.type(ana, null, " jumps");
  await w.settle();
  expect(w.words()).toBe(FOX + " jumps");
});

// Bug it catches: bold that travels as the whole paragraph, so it takes away what a coworker types
// meanwhile, or lands on the wrong words once theirs moved.
test("bold on some words and a coworker's typing around and inside them both stay, and taking the bold off leaves their words", async () => {
  const w = await world();
  const [ana, ben] = w.clients;
  const bold = marking(FOX, 4, 11, { b: "" }, SPOT);
  const unbold = inverseOf(ana.view(), bold);
  w.type(ben, "The", "Look: ");
  ana.submit(bold);
  await w.settle();
  expect(w.saved().title.paras.p1).toMatchObject({ text: "Look: The quick brown fox", marks: [[10, {}], [11, { b: "" }], [4, {}]] });
  w.type(ben, " brown", "er");
  await w.settle();
  ana.submit(unbold);
  await w.settle();
  expect(w.words()).toBe("Look: The quicker brown fox");
});

// Bug it catches: a move that travels as the whole object, so it undoes the other person's resize;
// or two moves that mix one person's left edge with the other's top edge.
test("two people moving one thing at once end in one of the two places, and a move keeps the other person's resize", async () => {
  const w = await world();
  const [ana, ben] = w.clients;
  const logo = (props, was) => ({ t: "set", slide: "s1", obj: "logo", props, ...(was ? { was } : {}) });
  ana.submit(logo({ x: 30, y: 31 }));
  ben.submit(logo({ x: 60, y: 61 }));
  await w.settle();
  const { x, y } = w.saved().logo.props;
  expect([[30, 31], [60, 61]]).toContainEqual([x, y]);
  ana.submit(logo({ x: 40, y: 41 }));
  ben.submit(logo({ w: 33, h: 34, "@data-from-the-future": "glow" }));
  await w.settle();
  expect(w.saved().logo.props).toMatchObject({ x: 40, y: 41, w: 33, h: 34, "css:background": "#F6F7F9", "@data-from-the-future": "glow" });
  // Undo leaves alone what the other person set since.
  ben.submit(logo({ x: 60 }));
  await w.settle();
  ana.submit(logo({ x: 1, y: 2 }, { x: 40, y: 41 }));
  await w.settle();
  expect(w.saved().logo.props).toMatchObject({ x: 60, y: 2 });
});

// Bug it catches: Undo that puts back the paragraph as it was, wiping what the other person typed since.
test("undo after the other person typed takes back only my words", async () => {
  const w = await world();
  const [ana, ben] = w.clients;
  const mine = typing(FOX, 4, 0, "very ", SPOT);
  const undo = inverseOf(ana.view(), mine);
  ana.submit(mine);
  await w.settle();
  w.type(ben, null, " jumps");
  w.type(ben, "The", "Look: ");
  await w.settle();
  ana.submit(undo);
  await w.settle();
  expect(w.words()).toBe("Look: The quick brown fox jumps");
});

// Bug it catches: a late keystroke that brings back half of a box somebody deleted.
test("typing in a box somebody just deleted does not bring the box back, and its writer is told", async () => {
  const w = await world();
  const [ana, ben] = w.clients;
  const keys = typing(FOX, FOX.length, 0, " jumps", SPOT);
  const gone = ana.submit({ t: "del", slide: "s1", obj: "title" });
  const late = ben.submit(keys);
  const outcomes = await w.settle();
  expect(w.saved().title).toBeUndefined();
  expect([outcomes[gone.id], outcomes[late.id]]).toEqual(["saved", "dropped"]);
});

// Bug it catches: a tab that sends slides to a host from before slides had a room, which has nothing to
// open them with, so nobody's edits are saved.
test("a deck opens a room only on a host that says it holds decks, and saves by file on one that does not", async () => {
  const w = await world();
  const on = async (extensions) => {
    const client = await connect({ page: "doc", codec: deck, clientId: "cy", fetch: w.host.fetch, subscribe: w.host.subscribe, extensions });
    if (client) open.push(client);
    return client && client.status.mode;
  };
  expect([await on(["ordered-room", "ordered-room:deck"]), await on(["ordered-room", "ordered-file"]), await on(["ordered-room"])]).toEqual(["ordered", "file", null]);
});

// ---- when something goes wrong around the edit ----
// Bugs they catch: typing that, sent again after a lost answer, a lost room or a changed file, lands
// twice, lands nowhere, or wipes the other change.

test("typing whose answer from the host was lost is in the deck once", async () => {
  const w = await world(small(), { names: ["ana"] });
  w.host.fault("lose", (req) => req.method === "POST" && req.url.includes("/_/sync/room"));
  w.type(w.clients[0], "quick", "very ");
  await w.settle();
  expect(w.words()).toBe("The very quick brown fox");
});

test("when the host loses the room, typing that was not saved yet reaches the file once", async () => {
  const w = await world();
  const [ana, ben] = w.clients;
  await w.type(ana, "quick", "very ").admitted;
  await w.type(ben, null, " jumps").admitted;
  w.host.loseRoom("doc");
  await w.settle();
  expect(w.words()).toBe("The very quick brown fox jumps");
});

test("a change made to the file from outside while a person has unsaved typing loses neither", async () => {
  const w = await world(small(), { names: ["ana"] });
  const [ana] = w.clients;
  const typed = w.type(ana, "quick", "very ");
  await typed.admitted;
  useCodec(deck);
  const { record, state } = parse(w.host.file("doc").bytes);
  state.wb = after(state.wb, { t: "set", slide: "s1", obj: "logo", props: { x: 50 } });
  const written = await w.host.outside("doc", serialize(record, state), "agent");
  const outcomes = await ana.flush();
  await until(() => ana.view()?.slides.s1.objs.logo.props.x === 50);
  expect([written.backup, outcomes[typed.id], w.saved().logo.props.x]).toEqual([true, "recovered", 50]);
  const backups = w.host.versions("doc").filter((one) => one.kind === "backup").map((one) => deck.read(one.bytes).doc);
  expect(backups.map((doc) => doc.slides.s1.objs.title.paras.p1.text)).toContain("The very quick brown fox");
});

// Bug it catches: an AI agent writes the file anew without ids and with a slide in front, and what people in the room type
// goes on in the slide that is now at the place of theirs.
// Or the ids are there, and counted anew: s1, s2, s3.
test.each([["a room", ""], ["no room", ""], ["a room", "counted"], ["no room", "counted"]])("when somebody writes the file anew without ids, or with other ones, people on a host with %s go on in the slide they were in %s", async (which, ids) => {
  const says = (id) => (ids ? ' data-id="' + id + '"' : "");
  const w = await world(small(), { names: ["ana"], room: which === "a room" });
  const [ana] = w.clients;
  w.type(ana, "quick", "very ");
  await w.settle();
  const written = '<main class="deck"><section class="slide"' + says("s1") + '><h1' + says("title") + '>Agenda</h1><p>Three points</p></section><section class="slide"' + says("s2") + '><div' + says("s2-title") + '><p' + says("s2-p1") + '>The very quick brown fox</p></div></section></main>';
  await w.host.outside("doc", written, "agent");
  await until(() => Object.keys(ana.view().slides).length === 2);
  expect(w.words()).toBe("The very quick brown fox");
  w.type(ana, null, " jumps");
  await w.settle();
  expect(w.words()).toBe("The very quick brown fox jumps");
  expect(Object.values(w.file().slides).map(({ objs }) => Object.values(objs)[0].text)).toContain("Agenda");
});

// Bug it catches: a program writes a long list or table anew without ids, and the host compares every line with every other
// one: seconds of work in which it answers nobody, or more memory than it has.
test("a long list that is written anew without ids keeps its lines, without a look at every pair of them", () => {
  const LINES = 1000;
  const list = (says, id) => deckOf('<div class="obj" data-kind="box"' + id("b1") + ">" + Array.from({ length: LINES }, (_, n) => "<p" + id("p" + n) + ">" + says + " line " + n + "</p>").join("") + "</div>");
  const like = list("Old", (id) => ' data-id="' + id + '"');
  const anew = list("New", () => "");
  const looks = jest.spyOn(Set.prototype, "has");
  const { slides } = deck.named(anew, like);
  const count = looks.mock.calls.length;
  looks.mockRestore();
  expect(Object.entries(Object.values(slides)[0].objs.b1.paras).filter(([id, { text }]) => text === "New line " + id.slice(1)).length).toBe(LINES);
  expect(count).toBeLessThan(50 * LINES);
});

// Bug it catches: a picture kept in the file that is larger than one message, so adding it, deleting
// its slide or undoing that fails for good and every edit after it waits.
test("four large pictures travel to the other person, and the slide they are on can be deleted and brought back", async () => {
  const w = await world(small(), { limits: REAL_LIMITS, idleMs: 100 });
  const [ana, ben] = w.clients;
  const picture = (at) => ({ t: "add", slide: "s1", obj: "pic" + at, value: { props: { pos: "z" + at, tag: "img", "@src": "data:image/png;base64," + String(at).repeat(600_000) } } });
  for (const at of [1, 2, 3, 4]) ana.submit(picture(at));
  w.type(ben, "quick", "very ");
  await w.settle();
  expect(ben.view().slides.s1.objs.pic4.props["@src"].length).toBeGreaterThan(600_000);
  const gone = { t: "del", slide: "s1" };
  const back = inverseOf(ben.view(), gone);
  ben.submit(gone);
  await w.settle();
  expect(ana.view().slides).toEqual({});
  ben.submit(back);
  await w.settle();
  expect(Object.keys(ana.view().slides.s1.objs).length).toBe(6);
  expect(w.words()).toBe("The very quick brown fox");
}, 60000);
