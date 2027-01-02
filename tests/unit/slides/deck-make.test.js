// Placing things (src/slides/place.js), and making and copying them (make.js, layouts.js, themes.js). What a
// person can lose here: a line that jumps when they let go, or a copy that shares an id with the first one, so
// an edit to one changes the other.
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { codec } from "../../../src/slides/deck-codec.js";
import { newChart } from "../../../src/slides/charts.js";
import { DRAWN_FOR, inOrder } from "../../../src/slides/deck-doc.js";
import { LAYOUTS } from "../../../src/slides/layouts.js";
import { SHAPES, copySlide, copyThings, newSlide, notesOf, picture, placeAfter, relayout, shape, straightLine, textBox } from "../../../src/slides/make.js";
import { mediaThing } from "../../../src/slides/media.js";
import { SLIDE, boxOf, placing } from "../../../src/slides/place.js";
import { emptyTable } from "../../../src/slides/tables.js";
import { THEMES, themeProps } from "../../../src/slides/themes.js";
import { safeProps } from "../../../src/slides/trust.js";
import { sample } from "./deck-sample.mjs";

const window_ = seedWindowHelpers.seedWindow({ name: "copies in a deck", full: 1000, routine: 100 });
function randomOf(seed) {
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) random();
  return random;
}
const EMPTY = '<main class="deck">\n<section data-id="s1" data-pos="a" class="slide">\n</section>\n</main>\n';
function deckWith(objs = {}) {
  const { doc } = codec.read(EMPTY);
  doc.slides = { s1: { ...doc.slides.s1, objs: Object.fromEntries(Object.entries(objs).map(([id, obj], at) => [id, { ...obj, props: { pos: "a" + at, ...obj.props } }])) } };
  return doc;
}
function apply(doc, actions) {
  const next = { ...doc };
  for (const action of actions) {
    if (!codec.validate(action)) throw new Error("not an edit: " + JSON.stringify(action));
    expect(codec.apply(next, action).out).toBe("applied");
  }
  return next;
}
const again = (doc) => codec.read(codec.write(doc, null)).doc;

// The middle of a thing on the slide, worked out from the file's CSS: a line turns around its left end.
function seenAt({ props }, high) {
  const [x, y, w] = [(props.x / 100) * SLIDE.w, (props.y / 100) * SLIDE.h, (props.w / 100) * SLIDE.w];
  const r = ((props.r ?? 0) * Math.PI) / 180;
  if (props["@data-kind"] !== "line") return { x: x + w / 2, y: y + high / 2 };
  return { x: x + (w / 2) * Math.cos(r), y: y + high / 2 + (w / 2) * Math.sin(r) };
}

test("a thing is saved where somebody let go of it, and only the values that changed are saved", () => {
  const random = randomOf(4);
  const between = (from, to) => from + random() * (to - from);
  for (let n = 0; n < 400; n++) {
    const line = n % 2 === 0;
    const base = line ? straightLine() : n % 4 === 1 ? textBox() : shape("rect");
    const node = { ...base, props: { ...base.props, x: 10.5, y: 20.25, w: 30, ...(n % 3 ? { r: -30 } : {}) } };
    const el = { offsetHeight: line ? 4 : 100 };
    const was = boxOf(node, el);
    expect(was.x + was.w / 2).toBeCloseTo(seenAt(node, was.h).x, 6);
    expect(was.y + was.h / 2).toBeCloseTo(seenAt(node, was.h).y, 6);
    expect(placing(node, was, line ? was : {})).toEqual({});
    const change = [{ x: was.x + between(-200, 200), y: was.y + between(-200, 200) }, { w: between(20, 900) }, { r: between(-179, 179) }, { x: was.x + 5, y: was.y - 5, w: 300, r: 45 }][n % 4 === 2 ? 0 : Math.floor(random() * 4)];
    const props = placing(node, was, change);
    if (!line || (change.w === undefined && change.r === undefined)) for (const key of Object.keys(props)) expect(change).toHaveProperty(key);
    const now = boxOf({ ...node, props: { ...node.props, ...props } }, el);
    for (const key of ["x", "y", "w", "h", "r"]) expect(Math.abs(now[key] - { ...was, ...change }[key])).toBeLessThan(0.05);
  }
});

test("a box of words says how high it is at least, a shape how high it is, and a turn back to none is not saved", () => {
  const el = { offsetHeight: 200 };
  const words = textBox();
  expect(boxOf(words, el).h).toBe(200);
  expect(placing(words, boxOf(words, el), { h: 144 })).toEqual({ "css:min-height": "20%" });
  const round = shape("ellipse");
  expect(placing(round, boxOf(round, el), { h: 144 })).toEqual({ h: 20 });
  const turned = { ...round, props: { ...round.props, r: 30 } };
  expect(placing(turned, boxOf(turned, el), { r: 0 })).toEqual({ r: null });
  expect(placing(turned, boxOf(turned, el), { r: 370 })).toEqual({ r: 10 });
  expect(placing(turned, boxOf(turned, el), { x: -0.00001 })).toEqual({ x: 0 });
});

test("every new thing, slide and theme is an edit the deck takes, and is the same after it was saved", () => {
  const things = { words: textBox(), ...Object.fromEntries(SHAPES.map((name) => [name, shape(name)])), line: straightLine(), arrow: straightLine("arrow"), film: picture({ src: "a.png", width: 4000, height: 1000 }) };
  let doc = deckWith();
  let after = null;
  for (const [id, value] of Object.entries(things)) {
    const { pos } = placeAfter(doc.slides.s1.objs, after);
    doc = apply(doc, [{ t: "add", slide: "s1", obj: id, value: { ...value, props: { ...value.props, pos } } }]);
    after = id;
  }
  for (const layout of Object.keys(LAYOUTS)) {
    const value = newSlide(layout);
    doc = apply(doc, [{ t: "add", slide: "new-" + layout, value: { ...value, props: { ...value.props, pos: placeAfter(doc.slides, null).pos } } }]);
  }
  for (const name of Object.keys(THEMES)) doc = apply(doc, [{ t: "set", props: themeProps(name) }]);
  expect(again(doc)).toEqual(doc);
  expect(things.film.props).toMatchObject({ x: 20, w: 60, h: 26.667 });
  expect(inOrder(doc.slides.s1.objs).map(([id]) => id)).toEqual(Object.keys(things));
});

// Bug it catches: a slide that is pasted in another presentation loses a setting, such as letters that get smaller, because
// the list of what a paste may hold is older than the setting.
test("what the app makes keeps its settings when it is pasted in another tab", () => {
  const film = { kind: "video", width: 320, height: 180, still: null };
  const made = [textBox(), ...SHAPES.map(shape), straightLine("arrow"), picture({ src: "a.png", width: 10, height: 10 }), newChart("column"), emptyTable(2, 2), mediaThing("a.mp4", film), mediaThing("a.mp3", { kind: "audio" }), ...Object.keys(LAYOUTS).flatMap((layout) => [newSlide(layout), ...Object.values(newSlide(layout).objs)])];
  const settings = (props) => Object.entries(props).filter(([name]) => name.startsWith("@data-") && name !== DRAWN_FOR);
  for (const { props } of made) expect(settings(safeProps(props))).toEqual(settings(props));
});

test("a new place is right behind its neighbor, two people get different ones, and a list with no room is numbered anew", () => {
  const list = Object.fromEntries(["a", "b", "c"].map((pos, at) => ["n" + at, { props: { pos } }]));
  const order = (map) => inOrder(map).map(([id]) => id).join(" ");
  expect(order({ ...list, x: { props: { pos: placeAfter(list, "n1").pos } } })).toBe("n0 n1 x n2");
  expect(order({ ...list, x: { props: { pos: placeAfter(list, null).pos } } })).toBe("x n0 n1 n2");
  expect(order({ ...list, notes: { props: { pos: "~" } }, x: { props: { pos: placeAfter({ ...list, notes: { props: { pos: "~" } } }, "n2").pos } } })).toBe("n0 n1 n2 x notes");
  expect(new Set(Array.from({ length: 40 }, () => placeAfter(list, "n1").pos)).size).toBeGreaterThan(30);
  const tight = { n0: { props: { pos: "a" } }, n1: { props: { pos: "a0" } }, n2: { props: { pos: "b" } } };
  const { pos, moves } = placeAfter(tight, "n0");
  const moved = { x: { props: { pos } }, ...tight };
  for (const [id, next] of moves) moved[id] = { props: { pos: next } };
  expect(order(moved)).toBe("n0 x n1 n2");
});

const words = (obj) => inOrder(obj.paras ?? {}).map(([, para]) => para.text).join("/");
function written(id, slide, texts) {
  const objs = Object.fromEntries(Object.entries(slide.objs).map(([key, obj]) => {
    const text = texts[obj.props["@data-role"]] ?? "";
    return [key, { ...obj, paras: Object.fromEntries(Object.entries(obj.paras).map(([para, node]) => [para, { ...node, text }])) }];
  }));
  return { ...slide, props: { ...slide.props, pos: "a" }, objs };
}

test("another layout keeps every word, moves the boxes that have a place in it and takes empty ones away", () => {
  for (const from of Object.keys(LAYOUTS)) {
    for (const to of Object.keys(LAYOUTS)) {
      const roles = LAYOUTS[from].filter(({ kind }) => !kind).map(({ role }) => role);
      for (const texts of [Object.fromEntries(roles.map((role) => [role, "words of " + role])), {}]) {
        const doc = codec.read(EMPTY).doc;
        doc.slides = { s1: written("s1", newSlide(from), texts) };
        const next = apply(doc, relayout({ slide: "s1" }, doc.slides.s1, to)).slides.s1;
        const all = Object.values(next.objs);
        expect(all.map(words).filter(Boolean).sort()).toEqual(Object.values(texts).sort());
        for (const { role, x, y, w, h, middle } of LAYOUTS[to]) expect(all.filter(({ props }) => props["@data-role"] === role).map(({ props }) => [props.x, props.y, props.w, props["css:min-height"], props["@data-middle"] ?? undefined])).toEqual([[x, y, w, h + "%", middle ? "yes" : undefined]]);
        if (!Object.keys(texts).length) expect(all).toHaveLength(LAYOUTS[to].length);
        expect(next.props["@data-layout"]).toBe(to);
      }
    }
  }
  const doc = codec.read(EMPTY).doc;
  doc.slides = { s1: written("s1", newSlide("title-body"), { body: "points" }) };
  const next = apply(doc, relayout({ slide: "s1" }, doc.slides.s1, "two-columns")).slides.s1;
  expect(Object.values(next.objs).filter((obj) => words(obj)).map(({ props }) => props["@data-role"])).toEqual(["left"]);

  // An AI wrote where things stand in its own way, so a new box gets its place together with the others.
  doc.slides.s1.objs = Object.fromEntries(Object.entries(doc.slides.s1.objs).map(([id, obj], at) => [id, { ...obj, props: { ...obj.props, pos: "item-" + (at + 1) } }]));
  const placed = apply(doc, relayout({ slide: "s1" }, doc.slides.s1, "two-columns")).slides.s1.objs;
  expect(inOrder(placed).map(([, { props }]) => props["@data-role"])).toEqual(["title", "left", "right"]);

  // What no layout put there, and what is locked, stays where somebody put it.
  const own = deckWith({ logo: picture({ src: "a.png", width: 40, height: 40 }), arrow: straightLine("arrow"), words: textBox(), title: { ...textBox(), props: { ...textBox().props, "@data-role": "title", "@data-lock": "yes" } } });
  for (const to of Object.keys(LAYOUTS)) {
    const after = apply(own, relayout({ slide: "s1" }, own.slides.s1, to)).slides.s1.objs;
    for (const id of ["logo", "arrow", "words", "title"]) expect({ to, id, props: after[id]?.props }).toEqual({ to, id, props: own.slides.s1.objs[id].props });
    expect(Object.values(after).filter(({ props }) => props["@data-role"] === "title")).toHaveLength(1);
  }
});

// Every id in a slide, with the ids it names.
function idsIn(objs) {
  const [ids, names] = [[], []];
  for (const [id, obj] of objs) {
    ids.push(id, ...Object.keys(obj.paras ?? {}), ...Object.keys(obj.grid?.cols ?? {}), ...Object.keys(obj.grid?.rows ?? {}));
    if (obj.props["@data-on"]) names.push(obj.props["@data-on"]);
  }
  return { ids, names };
}
const looks = (objs) => inOrder(Object.fromEntries(objs)).map(([id, obj]) => {
  const plain = codec.write(deckWith({ [id]: obj }), null);
  return plain.replace(/ data-(?:id|pos|on|group|morph)="[^"]*"/g, "");
});

test("a copy looks the same, and shares no id and no group with what it was copied from", () => {
  let grouped = 0;
  for (const seed of window_.seeds) {
    const { doc } = sample(randomOf(seed));
    for (const [slide, node] of Object.entries(doc.slides)) {
      if (!node.objs) continue;
      // The first two are a group, and a comment is pinned to the first.
      const objs = Object.entries(node.objs).map(([id, obj], at, all) => [id, { ...obj, props: { ...obj.props, ...(at < 2 ? { "@data-group": "g1" } : {}), ...(at === 2 ? { "@data-on": all[0][0] } : {}) } }]);
      const copy = copyThings(objs);
      const [first, second] = [idsIn(objs), idsIn(copy)];
      expect({ seed, shared: second.ids.filter((id) => first.ids.includes(id)) }).toEqual({ seed, shared: [] });
      expect(new Set(second.ids).size).toBe(second.ids.length);
      expect({ seed, looks: looks(copy).sort() }).toEqual({ seed, looks: looks(objs).sort() });
      const groups = (list) => list.map(([, obj]) => obj.props["@data-group"]).filter(Boolean);
      grouped += groups(copy).length;
      expect(groups(copy).some((id) => groups(objs).includes(id))).toBe(false);
      expect(new Set(groups(copy)).size).toBe(new Set(groups(objs)).size);
      for (const name of second.names) expect(first.ids.includes(name)).toBe(false);

      const { id, value, actions } = copySlide({ slide }, node);
      const { pos, moves } = placeAfter(doc.slides, slide);
      const next = apply(doc, [...actions, ...moves.map(([one, place]) => ({ t: "set", slide: one, props: { pos: place } })), { t: "add", slide: id, value: { ...value, props: { ...value.props, pos } } }]);
      expect(again(next)).toEqual(next);
      const order = inOrder(next.slides).map(([key]) => key);
      expect(order.indexOf(id)).toBe(order.indexOf(slide) + 1);
      const pairs = (one) => Object.values(one.objs).filter(({ props }) => props.pos !== "~").map(({ props }) => props["@data-morph"]).sort();
      expect(pairs(next.slides[id])).toEqual(pairs(next.slides[slide]));
      expect(pairs(next.slides[id])).not.toContain(undefined);
      if (notesOf(node)) expect(notesOf(value)[0]).toBe(id + "-notes");
    }
  }
  expect(grouped).toBeGreaterThan(0);
});

// WCAG's contrast of two colors.
function contrast(a, b) {
  const light = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
test("in every theme the words can be read on the slide and on a shape", () => {
  for (const [name, { bg, ink, soft, accent, on, second }] of Object.entries(THEMES)) {
    const found = { name, ink: contrast(ink, bg) >= 7, soft: contrast(soft, bg) >= 4.5, on: contrast(on, accent) >= 4.5, accent: contrast(accent, bg) >= 3, second: contrast(second, bg) >= 3 };
    expect(found).toEqual({ name, ink: true, soft: true, on: true, accent: true, second: true });
  }
});
