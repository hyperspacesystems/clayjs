/**
 * @jest-environment node
 */
// What an AI agent or a script reads of a deck, and the changes it sends back.
import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { codec } from "../../../src/slides/deck-codec.js";
import { deckData, deckPatch } from "../../../src/slides/deck-data.js";
import { LAYOUTS } from "../../../src/slides/layouts.js";
import { unwrap } from "../../../src/slides/unwrap.js";
import { findRegion } from "../../../src/live-room/region.js";

const PAGE = readFileSync(new URL("./example-deck.html", import.meta.url), "utf8");
const example = () => codec.read(findRegion(PAGE).inner).doc;
const ids = () => {
  let n = 0;
  return { newId: () => "new" + ++n };
};
const patched = (patch, doc = example()) => deckPatch(doc, patch, ids());
const after = (patch, doc) => deckData(patched(patch, doc).doc).slides;
const slideHtml = (patch, id, doc) => codec.write(patched(patch, doc).doc, null).split("<section").find((part) => part.includes('data-id="' + id + '"'));
const code = (patch, doc) => {
  try {
    patched(patch, doc);
    return null;
  } catch (error) {
    return error.code;
  }
};

test("a deck reads as plain fields: places in percent, words by line, cells as rows, notes apart, no comments", () => {
  const { slides } = deckData(example());
  expect(slides.map(({ id, layout, skip, transition, notes }) => ({ id, layout, skip, transition, notes }))).toEqual([
    { id: "k3f9", layout: "title", skip: false, transition: null, notes: "Open with the retention jump. Two minutes on this slide." },
    { id: "r8nc", layout: "title-body", skip: false, transition: "morph", notes: "" },
    { id: "v2sf", layout: "blank", skip: true, transition: null, notes: "" },
  ]);
  expect(slides[0].objects.map((one) => one.id)).toEqual(["t7qa", "m2vd", "g5ph"]);
  expect(slides[0].objects[1]).toEqual({ id: "m2vd", kind: "box", role: "subtitle", x: 8, y: 52, w: 70, h: 8, text: "Retention, onboarding and the January plan" });
  const [, body, table, chart, line] = slides[1].objects;
  expect(body.text.split("\n")).toHaveLength(2);
  expect(table).toMatchObject({ kind: "table", text: "", rows: [["Cohort", "Stay 90 days"], ["Q3", "61%"], ["Q4", "78%"]] });
  expect(chart).toMatchObject({ kind: "chart", rows: [["Cohort", "Stay 90 days"], ["Q3", "61"], ["Q4", "78"]] });
  expect(line).toMatchObject({ kind: "line", h: null, r: -20 });
  expect(slides[2].objects[1]).toMatchObject({ kind: "video", src: "https://example.com/demo.mp4", alt: "" });
});

// Bug it catches: a picture kept in the file sent to the agent as a megabyte of letters.
test("a picture kept in the file is named by its type, and a list written by hand reads as its words", () => {
  const { doc } = codec.read('<main><section data-id="s1"><img data-id="p" src="data:image/png;base64,AAAA" alt="A cat"><div data-id="b"><ul class="ticks"><li>One &amp; two</li><li><b>Three</b></li></ul><p>Four</p></div></section></main>');
  const [picture, box] = deckData(doc).slides[0].objects;
  expect(picture).toEqual({ id: "p", kind: "image", role: null, x: null, y: null, w: null, h: null, text: "", embedded: "image/png", alt: "A cat" });
  expect(box.text).toBe("One & two\u2028Three\nFour");
  const [, same] = after([{ slide: "s1", object: "b", text: box.text + "\nFive" }], doc)[0].objects;
  expect(same.text).toBe("One & two\u2028Three\nFour\nFive");
  expect(slideHtml([{ slide: "s1", object: "b", text: box.text + "\nFive" }], "s1", doc)).toContain("<li><b>Three</b></li>");
});

// Bug it catches: an agent that corrects one word takes the bold and the reveal steps off the rest.
test("new words change only what is different, and the rest keeps its look and its reveal steps", () => {
  expect(slideHtml([{ slide: "k3f9", object: "m2vd", text: "Retention and the January plan for 2027" }], "k3f9")).toContain("Retention and the <b>January</b> plan for 2027</p>");
  const [first, second] = deckData(example()).slides[1].objects[1].text.split("\n");
  const html = slideHtml([{ slide: "r8nc", object: "w9ek", text: [first, "A new line", second].join("\n") }], "r8nc");
  expect(html).toContain('data-id="p6mo"');
  expect(html).toMatch(/<p data-id="new1" data-pos="[^"]+" data-list="bullet">A new line<\/p>/);
  expect(html.indexOf("p3bu")).toBeLessThan(html.indexOf("new1"));
  expect(html.indexOf("new1")).toBeLessThan(html.indexOf("p6mo"));
  const [, body] = after([{ slide: "r8nc", object: "w9ek", text: second }])[1].objects;
  expect(body.text).toBe(second);
  expect(slideHtml([{ slide: "r8nc", object: "w9ek", text: second }], "r8nc")).toContain('data-id="p6mo"');
});

test("a new slide gets the boxes of its layout, in the place it is asked for", () => {
  const slides = after([{ add: { layout: "title-body", notes: "Say hello", objects: [{ role: "title", text: "Plan" }, { role: "body", text: "One\nTwo" }, { kind: "table", x: 6, y: 70, w: 40, rows: [["a", 1], [true, null]] }] }, after: "k3f9" }]);
  expect(slides.map((slide) => slide.id)).toEqual(["k3f9", "new1", "r8nc", "v2sf"]);
  expect(slides[1]).toMatchObject({ layout: "title-body", notes: "Say hello", objects: [{ role: "title", text: "Plan", x: 6, w: 88 }, { role: "body", text: "One\nTwo", h: 66 }, { kind: "table", x: 6, y: 70, rows: [["a", "1"], ["true", ""]] }] });
  expect(after([{ add: {}, after: null }])[0].id).toBe("new1");
  expect(after([{ add: {} }]).at(-1).id).toBe("new1");
  for (const layout of Object.keys(LAYOUTS)) expect(after([{ add: { layout } }]).at(-1).objects.map((one) => one.role)).toEqual(LAYOUTS[layout].filter((slot) => !slot.kind).map((slot) => slot.role));
});

test("slides move, skip and go, and things on them are placed, added and taken away", () => {
  expect(after([{ slide: "v2sf", after: null }]).map((slide) => slide.id)).toEqual(["v2sf", "k3f9", "r8nc"]);
  expect(after([{ slide: "k3f9", after: "r8nc", skip: true, transition: "fade", notes: "" }])[1]).toMatchObject({ id: "k3f9", skip: true, transition: "fade", notes: "" });
  expect(after([{ slide: "v2sf", skip: false, transition: null, notes: "First note" }])[2]).toMatchObject({ skip: false, transition: null, notes: "First note" });
  expect(after([{ slide: "k3f9", delete: true }]).map((slide) => slide.id)).toEqual(["r8nc", "v2sf"]);
  const out = patched([{ slide: "k3f9", add: { kind: "image", src: "/cat.png", alt: "A cat", x: 10, y: 10, w: 20, h: 30 } }, { slide: "k3f9", object: "t7qa", x: 5, h: 40, r: 3 }, { slide: "k3f9", object: "g5ph", delete: true }]);
  expect(out).toMatchObject({ added: [{ slide: "k3f9", object: "new1" }], changed: { slides: 1, objects: 3 } });
  expect(deckData(out.doc).slides[0].objects).toMatchObject([{ id: "t7qa", x: 5, y: 30, h: 40, r: 3 }, { id: "m2vd" }, { id: "new1", src: "/cat.png", alt: "A cat", h: 30 }]);
  expect(codec.write(out.doc, null)).toMatch(/data-id="t7qa"[^>]*min-height:40%/);
});

test("table cells take a range of values, and rows go on at the end", () => {
  const table = (patch) => after(patch)[1].objects[2].rows;
  expect(table([{ slide: "r8nc", object: "b4dy", range: "B2", values: [[63], ["80%"]] }])).toEqual([["Cohort", "Stay 90 days"], ["Q3", "63"], ["Q4", "80%"]]);
  expect(table([{ slide: "r8nc", object: "b4dy", append: [["Q1", 0.5], ["Q2"]] }]).slice(3)).toEqual([["Q1", "0.5"], ["Q2", ""]]);
});

// Bug it catches: an agent told that a heading straight in a slide has no text to change, or a table's
// head row counted after its body.
test("a heading that stands in no box, and a table with a head, are read and changed like any other", () => {
  const { doc } = codec.read("<main><section data-id=\"s1\"><h1 data-id=\"h\">Growth <b>plan</b></h1><table data-id=\"t\"><tfoot><tr><td>Sum</td></tr></tfoot><thead><tr><th>Month</th></tr></thead><tr><td>May</td></tr></table></section></main>");
  expect(deckData(doc).slides[0].objects).toMatchObject([{ id: "h", text: "Growth plan" }, { id: "t", rows: [["Month"], ["May"], ["Sum"]] }]);
  const patch = [{ slide: "s1", object: "h", text: "Our growth plan\nfor 2027" }, { slide: "s1", object: "t", range: "A2", values: [["June"]] }];
  expect(after(patch, doc)[0].objects).toMatchObject([{ text: "Our growth plan\u2028for 2027" }, { rows: [["Month"], ["June"], ["Sum"]] }]);
  expect(slideHtml(patch, "s1", doc)).toContain("<b>plan<br>for 2027</b></h1>");
});

// Bug it catches: a slide's second set of notes that stays beside the new words, or an element between two slides that stops the whole deck from being read.
test("a deck written by hand, with loose elements, two sets of notes and a list in a cell, takes the same changes, but not over the list", () => {
  const { doc } = codec.read('<main><hr><section data-id="s1"><aside data-kind="notes" hidden><p>One</p></aside><table data-id="t"><tr><td><ul><li>A</li></ul></td><td>B</td></tr></table><aside data-kind="notes" hidden><p>Two</p></aside></section></main>');
  expect(deckData(doc).slides).toMatchObject([{ id: "s1", notes: "One\nTwo", objects: [{ id: "t", rows: [["A", "B"]] }] }]);
  const [slide] = after([{ slide: "s1", notes: "Three\r\nFour" }, { slide: "s1", object: "t", range: "B1", values: [["C"]] }], doc);
  expect(slide).toMatchObject({ notes: "Three\nFour", objects: [{ rows: [["A", "C"]] }] });
  expect(code([{ slide: "s1", object: "t", range: "A1", values: [["C"]] }], doc)).toBe("bad_value");
});

// Bugs they catch: two agents that write the first notes of a slide at once leave it with two sets, or with the words of one.
test("a slide has one set of notes, after everything on it", () => {
  const doc = example();
  const now = { ...doc };
  for (const words of ["Mine", "Yours"]) for (const action of deckPatch(doc, [{ slide: "r8nc", notes: words }]).actions) codec.apply(now, action);
  expect(deckData(now).slides[1].notes.split("\n").sort()).toEqual(["Mine", "Yours"]);
  const html = slideHtml([{ slide: "r8nc", add: { text: "Late", x: 1, y: 1, w: 1 } }], "r8nc", now);
  expect(html.indexOf("Late")).toBeLessThan(html.indexOf("Mine"));
  expect(html).toContain('data-id="r8nc-notes" data-pos="~"');
});

// Bug it catches: half of a list of changes made, and then a refusal.
test("a change that cannot be made is refused by name, and the deck stays as it was", () => {
  const doc = example();
  const before = codec.write(doc, null);
  const title = { slide: "k3f9", object: "t7qa" };
  expect([
    [], [{}], [{ ...title }], [{ ...title, text: "a", colour: "red" }], [{ slide: "k3f9", delete: "yes" }], [{ slide: "k3f9", object: "t7qa", delete: true, text: "x" }],
  ].map((patch) => code(patch, doc))).toEqual(Array(6).fill("bad_patch"));
  expect([
    [{ ...title, x: "10" }], [{ ...title, text: 5 }], [{ slide: "k3f9", skip: "yes" }], [{ add: { layout: "wall" } }], [{ slide: "k3f9", add: { text: "no place" } }],
    [{ add: { layout: "title", objects: [{ role: "title", text: "One" }, { role: "title", text: "Two" }] } }], [{ ...title, text: "a\0b" }],
    [{ slide: "k3f9", add: { kind: "image", x: 1, y: 1, w: 1 } }], [{ slide: "r8nc", object: "b4dy", text: "x" }], [{ slide: "r8nc", object: "x3hq", range: "B2", values: [[1]] }], [{ slide: "k3f9", after: "k3f9" }],
  ].map((patch) => code(patch, doc))).toEqual(Array(11).fill("bad_value"));
  expect(code([{ ...title, text: "First" }, { slide: "gone", skip: true }], doc)).toBe("unknown_slide");
  expect(code([{ slide: "k3f9", object: "c6wm", delete: true }], doc)).toBe("unknown_object");
  expect(code([{ slide: "r8nc", object: "b4dy", range: "B9", values: [[1]] }], doc)).toBe("outside_table");
  expect(code([{ slide: "r8nc", object: "b4dy", range: "9B", values: [[1]] }], doc)).toBe("bad_range");
  expect(code(["k3f9", "r8nc", "v2sf"].map((slide) => ({ slide, delete: true })), doc)).toBe("last_slide");
  expect(codec.write(doc, null)).toBe(before);
});

// Bug it catches: the changes work on the file and are refused by a live room, or do something else there.
test("the actions a list of changes gives do the same in a live room, and a deck with no room between two places takes them too", () => {
  const { doc } = codec.read('<main><section data-id="s" data-pos="V"><div data-id="x"><p>One</p></div></section><section data-id="t" data-pos="V0"><p>Two</p></section></main>');
  const patch = [{ add: { layout: "title", objects: [{ role: "title", text: "Mid \u{1F408}" }] }, after: "s" }, { slide: "s", object: "x", text: "One\n\u{1F408}\u{1F415}" }, { slide: "s", object: "x", text: "One\n\u{1F42D}\u{1F415}" }];
  const out = patched(patch, doc);
  expect(deckData(out.doc).slides.map((slide) => slide.id)).toEqual(["s", "new1", "t"]);
  expect(deckData(out.doc).slides[0].objects[0].text).toBe("One\n\u{1F42D}\u{1F415}");
  const room = { ...doc };
  for (const action of out.actions) expect([codec.validate(action), codec.apply(room, action).out]).toEqual([true, "applied"]);
  expect(codec.write(room, null)).toBe(codec.write(out.doc, null));
  expect(codec.write(codec.read(codec.write(room, null)).doc, null)).toBe(codec.write(room, null));
});

// Bug it catches: an agent that corrects a caption takes the picture above it out of the file.
test("an agent's new words never take a picture, a list or an icon away: such a line stays, or the change is refused", () => {
  const { doc } = codec.read('<main><section data-id="s1"><div data-id="card"><img src="team.jpg" alt="Team"><p>Our team in 2025</p></div><div data-id="list"><p>Goals</p><ul class="ticks"><li>One <b>big</b> thing</li><li>Two</li></ul></div><table data-id="t"><tr><td><img src="i.svg"> Paid</td><td>Open</td></tr></table></section></main>');
  const text = (object) => deckData(doc).slides[0].objects.find(({ id }) => id === object).text;
  expect(text("card")).toBe("Our team in 2025");
  const html = slideHtml([{ slide: "s1", object: "card", text: "Our team in 2026" }], "s1", doc);
  expect(html).toMatch(/<img [^>]*src="team.jpg"/);
  expect(html).toContain(">Our team in 2026</p>");
  const lists = slideHtml([{ slide: "s1", object: "list", text: text("list").replace("Goals", "Our goals") }], "s1", doc);
  expect(lists).toContain("<li>One <b>big</b> thing</li>");
  expect(lists).toContain(">Our goals</p>");
  expect(code([{ slide: "s1", object: "list", text: text("list").replace("Two", "Three") }], doc)).toBe("bad_value");
  expect(code([{ slide: "s1", object: "list", text: "Goals" }], doc)).toBe("bad_value");
  expect(code([{ slide: "s1", object: "t", range: "A1", values: [["Late"]] }], doc)).toBe("bad_value");
  expect(code([{ slide: "s1", object: "t", range: "A1:B1", values: [["Paid", "Late"]] }], doc)).toBe(null);
});

// Bug it catches: HTML wrapped at 80 columns, whose line ends come back from the agent as new lines.
test("words that are wrapped in the file read as one line, and a changed word brings no line breaks", () => {
  const { doc } = codec.read('<main><section data-id="s1"><h1 data-id="h">\n    Quarterly\n    review\n  </h1><div data-id="b"><p>One long\nsentence</p></div></section></main>');
  const [title, box] = deckData(doc).slides[0].objects;
  expect(title.text.trim().split(/ +/)).toEqual(["Quarterly", "review"]);
  expect(box.text).toBe("One long sentence");
  for (const text of ["Annual review", title.text.replace("Quarterly", "Annual")]) {
    const html = slideHtml([{ slide: "s1", object: "h", text }], "s1", doc);
    expect(html).not.toContain("<br");
    expect(html.replace(/\s+/g, " ")).toMatch(/> ?Annual review ?<\/h1>/);
  }
  const boxHtml = slideHtml([{ slide: "s1", object: "b", text: "One short sentence" }], "s1", doc);
  expect(boxHtml.match(/<p/g)).toHaveLength(1);
  expect(boxHtml).toContain(">One short sentence</p>");
});

// Bug it catches: a formatter puts a link or a bold word on lines of its own, and after a save there are two spaces on each
// side of it, with a line under the ones in the link.
test("a tag on lines of its own in the file is one space on each side, as in a page", () => {
  const read = (inside) => {
    const { doc } = codec.read(`<main><section data-id="s1"><div data-id="b"><p data-id="p">${inside}</p></div></section></main>`);
    return codec.write(doc, null).match(/<p[^>]*>(.*?)<\/p>/s)[1];
  };
  expect(read('\n  Visit\n  <a href="https://example.com/?a>b">\n    our <b>\n      bakery\n    </b>\n  </a>\n  on Sunday.\n')).toMatch(/^Visit <a [^]*>our <b>bakery<\/b><\/a> on Sunday\.$/);
  expect(read("\n  <b>\n    Open\n  </b>\n  <br>\n  <i>\n  daily</i>\n")).toBe("<b>Open</b><br><i>daily</i>");
  // What somebody typed stays: two spaces, and the space between a dot and its words.
  expect(read('<span class="dot"></span>\nTwo  spaces')).toMatch(/<\/span> Two  spaces$/);
  // A server reads decks too, and is not held up by a long line.
  const many = 60000;
  expect(unwrap("\n<b>".repeat(many) + "x" + "\n</b>".repeat(many) + " ".repeat(200000) + "x")).toBe("<b>".repeat(many) + "x" + "</b>".repeat(many) + " ".repeat(200000) + "x");
});

// Bug it catches: a bullet put in between takes the bold and the reveal step of the one after it.
test("a new line between others leaves each of them its look, its step and its id", () => {
  const { doc } = codec.read('<main><section data-id="s1"><div data-id="b"><!-- first --><p id="intro" data-step="1">One</p><p data-step="2">Two is <b>fast</b></p><p data-step="3">Three</p></div></section></main>');
  const html = slideHtml([{ slide: "s1", object: "b", text: "One\nExtra point\nAnother\nTwo is very fast\nThree" }], "s1", doc);
  const steps = [...html.matchAll(/<p([^>]*)>(.*?)<\/p>/g)].map(([, attrs, words]) => [words, /data-step="(\d)"/.exec(attrs)?.[1] ?? null]);
  expect(steps).toEqual([["One", "1"], ["Extra point", null], ["Another", null], ["Two is very <b>fast</b>", "2"], ["Three", "3"]]);
  expect(html.match(/id="intro"/g)).toHaveLength(1);
  expect(html.match(/<!-- first -->/g)).toHaveLength(1);
});
