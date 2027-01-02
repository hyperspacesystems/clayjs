// A deck as plain data, and the HTML it is saved as.
//   doc      { props, people: { [id]: name }, slides: { [id]: slide }, rest, before, after }
//   slide    { props, objs: { [id]: obj }, rest }. Any other element between the slides (a footer
//            somebody wrote) keeps its place there too, as { props, html }.
//   obj      { props, ... } and what it holds, by its element: paras { [id]: para } for a box, text
//            and marks for a heading or a paragraph straight in the slide, grid for a table, grid and
//            art (the drawing) for a chart, html for one this file does not know, and nothing for a
//            picture.
//   para     { props, text, marks }, or { props, html } for a paragraph that holds more than words, or a
//            list with a look of its own. deck-words.js has the words.
//   grid     { props, cols: { [id]: { props } }, rows: { [id]: { props, cells: { [col id]: cell } } } }.
//            A cell is like a paragraph. It has no id: its row and its column name it. rowsOf gives
//            the rows as they stand: the head, the body and the foot of the table.
//   props    pos (its place among its siblings), tag, "@name" for an attribute and "css:name" for a
//            style declaration. On an obj also x, y, w, h (percent of the slide) and r (degrees). On a
//            row part ("head" or "foot"). On a slide, an obj and a para above: the HTML comments
//            written over it.
//   rest, before, after    comments, scripts and loose text, as written: at the end of a slide or of
//            the slides, and before and after <main>.
// The deck, its slides and what they hold are never changed in place, so two docs can share them.
import { RAW_TEXT } from "../live-room/tags.js";
import { VOID, byStyle, decode, declarationOk, declarations, encodeAttribute, encodeText, nodes, whole } from "./deck-html.js";
import { BREAK, TAGS, isText, readWords, wordsHtml } from "./deck-words.js";
import { keysBetween, keysFor } from "./order-keys.js";
import { unwrap } from "./unwrap.js";

// What a chart's drawing was made from stands in this attribute.
export const DRAWN_FOR = "@data-for";
// How much smaller the words of a box are, so that they fit it: fit.js.
export const FIT = "css:--fit";
export const own = (map, key) => (map && key !== undefined && Object.hasOwn(map, key) ? map[key] : undefined);
const ID = /^(?!__proto__$)[A-Za-z0-9_-]{1,64}$/;
export const isId = (value) => typeof value === "string" && ID.test(value);
// A slide has one place for speaker notes.
export const areNotes = (node) => Boolean(node?.paras) && node.props["@data-kind"] === "notes";
// What the notes of a slide are called when they are new: the same for everybody, so two people who write the first note
// at once make one set of notes. An id has at most 64 characters, and something that shows can have that name already.
export function notesId(slide, objs = {}) {
  const name = slide.slice(0, 56) + "-notes";
  let free = name;
  for (let n = 2; Object.hasOwn(objs, free); n++) free = name + n;
  return free;
}
// These lines, with places after all of those that are there.
export function afterAll(there, paras) {
  const list = inOrder(paras);
  const keys = keysBetween(inOrder(there).at(-1)?.[1].props.pos ?? null, null, list.length);
  return Object.fromEntries(list.map(([id, line], at) => [id, { ...line, props: { ...line.props, pos: keys[at] ?? line.props.pos } }]));
}
export const PARAGRAPH = /^(?:p|h[1-6])$/;
const PARAGRAPH_LIKE = new Set("ul ol dl pre blockquote table div figure hr img".split(" "));
const BOXES = new Set(["div", "aside"]);
// What a slide or the deck can hold without it being a thing somebody sees and moves.
export const LOOSE = new Set([...RAW_TEXT, "template", "link", "meta", "base"].filter((tag) => tag !== "iframe" && tag !== "textarea"));

export const BOX = { x: "left", y: "top", w: "width", h: "height", r: "rotate" };
const BOX_OF = Object.fromEntries(Object.entries(BOX).map(([key, name]) => [name, key]));
export const boxNumber = (value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1e6 && !/e/.test(String(value)) && !Object.is(value, -0);
// The other spelling of a place: left in percent is x, and left in anything else is css:left.
export const twin = (key) => (Object.hasOwn(BOX, key) ? "css:" + BOX[key] : key.startsWith("css:") && Object.hasOwn(BOX_OF, key.slice(4)) ? BOX_OF[key.slice(4)] : null);

export function boxValue(name, value) {
  const match = (name === "rotate" ? /^([+-]?(?:\d+\.?\d*|\.\d+))deg$/i : /^([+-]?(?:\d+\.?\d*|\.\d+))%$/).exec(value);
  const number = match ? Number(match[1]) + 0 : NaN;
  return boxNumber(number) ? number : null;
}

const KEPT_APART = new Set(["@data-id", "@data-pos", "@style"]);
export const attributeOk = (key) => /^@[^\s"'<>/=A-Z\u0000-\u001f\u007f]+$/.test(key) && !KEPT_APART.has(key);

function propsOf(attrs, box = false) {
  const props = {};
  for (const [name, value] of attrs) if (attributeOk("@" + name)) props["@" + name] = value;
  for (const [name, value] of declarations(attrs.get("style") ?? "")) {
    const key = box ? BOX_OF[name] : undefined;
    const number = key ? boxValue(name, value) : null;
    if (key) delete props[number === null ? key : "css:" + name];
    if (number === null) props["css:" + name] = value;
    else props[key] = number;
  }
  return props;
}

const blank = (node) => node.type === "text" && !node.raw.trim();
const solid = (list) => list.filter((node) => !blank(node));
const loose = (list) => list.map((node) => whole(node.raw).trim()).filter(Boolean).join("\n");

// ---- order ----

export const byPos = ([a, x], [b, y]) => {
  const [p, q] = [x.props.pos ?? "", y.props.pos ?? ""];
  return p < q ? -1 : p > q ? 1 : a < b ? -1 : a > b ? 1 : 0;
};
export const inOrder = (map) => Object.entries(map).sort(byPos);

// Notes, comments and every hidden aside are pinned after everything a slide shows, in any order: no reader sees them.
// Notes that somebody wrote by hand may say only what they are, in an element of any name: they are read as what
// noteProps makes. As a selector: PRIVATE.
export const LAST = "~";
export const PRIVATE = ':is([data-kind="notes"], [data-kind="comment"], aside[hidden])';
const NOTES = /^(?:notes|comment)$/;
// A page's source has them, and data-nosnippet keeps their words out of Google's results. Google looks for it only on a
// div, a span and a section.
export const noteProps = (kind) => ({ tag: "div", pos: LAST, "@data-kind": kind, "@data-nosnippet": "", "@hidden": "" });
const isNote = (node) => NOTES.test(node.attrs.get("data-kind") ?? "") && !VOID.has(node.tag);
const isPrivate = (node) => isNote(node) || (node.tag === "aside" && node.attrs.has("hidden"));
const pinned = (node) => isPrivate(node) || (node.tag === "aside" && node.attrs.get("data-pos") === LAST);

// What a file does not say, and has from where it stands: which have such an id, and which such a place (twins.js).
export const made = { ids: new WeakSet(), places: new WeakSet() };

// What more than one of a list says of itself. Somebody copied one by hand with its id and its place, and nothing says
// which was first, so those have neither.
function twice(list, name) {
  const seen = new Set();
  return new Set(list.map((node) => node.attrs.get(name)).filter((value) => value !== undefined && (seen.has(value) || !seen.add(value))));
}

// A place for each element of a list. One with none gets one between its neighbors. When somebody
// moved elements by hand, the order in the file wins, and the whole list gets new places: then the answer is null.
function placesOf(list, ids, isCopy) {
  const places = list.map((node) => (isCopy(node) ? null : node.attrs.get("data-pos") || null));
  const given = places.some((place) => place !== null);
  for (let at = 0; at < places.length; at++) {
    if (places[at] !== null) continue;
    const next = places.findIndex((place, to) => to > at && place !== null);
    const count = (next < 0 ? places.length : next) - at;
    places.splice(at, count, ...keysBetween(places[at - 1] ?? null, places[next] ?? null, count));
    at += count;
  }
  const ordered = given && places.every((place, at) => place !== null && (at === 0 || list[at - 1].part !== list[at].part || places[at - 1] < place || (places[at - 1] === place && ids.get(list[at - 1]) < ids.get(list[at]))));
  return ordered ? places : null;
}

// An id and a place for each element of a list. One with no id, or with one that is taken, gets one
// from what it is in and where it stands, so no two of these in a page are alike.
function keyed(list, within) {
  const copied = twice(list, "data-id");
  const taken = new Set(list.map((node) => node.attrs.get("data-id")));
  const used = new Set();
  const ids = list.map((node, at) => {
    let id = node.attrs.get("data-id");
    if (!isId(id) || used.has(id)) for (id = node.hint ?? within + at; taken.has(id) || used.has(id); ) id += "_";
    used.add(id);
    return id;
  });
  const free = list.filter((node) => !pinned(node));
  const same = twice(free, "data-pos");
  const isCopy = ({ attrs }) => copied.has(attrs.get("data-id")) && same.has(attrs.get("data-pos"));
  const given = placesOf(free, new Map(list.map((node, at) => [node, ids[at]])), isCopy);
  const places = given ?? keysFor(free.length);
  const placeOf = new Map(free.map((node, at) => [node, places[at]]));
  return list.map((node, at) => ({ node, id: ids[at], said: ids[at] === node.attrs.get("data-id") && !copied.has(ids[at]), pos: placeOf.get(node) ?? LAST, unplaced: placeOf.has(node) && (!given || isCopy(node)) }));
}
const keep = (list, make, within = "n") => Object.fromEntries(keyed(list, within).map(({ node, id, said, pos, unplaced }) => {
  const read = make(node, id);
  const entry = { ...read, props: { ...read.props, pos, ...(node.above ? { above: node.above } : {}) } };
  if (!said) made.ids.add(entry);
  if (unplaced) made.places.add(entry);
  return [id, entry];
}));
export const inside = (id, kind = "") => id.slice(0, 48) + "-" + kind;

const PARTS = { head: -1, foot: 1 };
export const rowsOf = ({ rows }) => inOrder(rows).sort(([, a], [, b]) => (PARTS[a.props.part] ?? 0) - (PARTS[b.props.part] ?? 0));

// ---- reading ----

const asWritten = (tag, inner) => (VOID.has(tag) ? {} : { html: RAW_TEXT.has(tag) ? inner : whole(inner, tag) });
// Whether an element with this inside is one whole element that a reader gives back as it is.
export function fitsInside(tag, inner) {
  const read = VOID.has(tag) ? [] : nodes("<" + tag + ">" + inner + "</" + tag + ">");
  return read.length === 1 && read[0].inner === inner && (RAW_TEXT.has(tag) || whole(inner, tag) === inner);
}
export function wordsOf(tag, inner) {
  if (!PARAGRAPH.test(tag) && tag !== "td" && tag !== "th") return asWritten(tag, inner);
  const html = unwrap(inner);
  return readWords(html) ?? asWritten(tag, html);
}
const paragraph = (node) => ({ props: { ...propsOf(node.attrs), tag: node.tag }, ...(node.words ?? wordsOf(node.tag, node.inner)) });

// A list that somebody wrote as an ordinary <ul> or <ol> is read as lines of the deck's own, each a paragraph that
// says what it is in. As one piece, of two people who type in it one would lose letters, and no tool for lists could
// do anything there. One with a look of its own, or with more in it than points with words, stays as it is, and so does
// one in the speaker notes. AS_IS says that in the file when nothing else does, so it is read the same the next time.
const LISTS = { ul: "bullet", ol: "number" };
const AS_IS = "data-as-is";
// A list that would be read as lines if it were written with these.
export const isPlainList = ({ tag, ...props }) => Object.hasOwn(LISTS, tag) && !Object.keys(props).some((key) => /^(?:@|css:)/.test(key));
const DEEPEST = 5;
const isList = (node) => node.type === "element" && Object.hasOwn(LISTS, node.tag) && [...node.attrs.keys()].every((name) => name === "data-id" || name === "data-pos");
const isBare = (node, tag) => node.type === "element" && node.tag === tag && !node.attrs.size;
const oneLine = (html) => html.replace(/[ \t\r\n\f]+/g, " ").replace(/ ?(<br\b[^>]*>) ?/gi, "$1").replace(/^ | $/g, "");

// The points of a list as [attributes, words], or null when it stays.
function pointsOf({ tag, inner }, level = 1) {
  const points = solid(nodes(inner)).map((point) => {
    if (!isBare(point, "li")) return null;
    const kids = nodes(point.inner);
    const first = kids.findIndex(isList);
    const own = first < 0 ? kids : kids.slice(0, first);
    const below = first < 0 ? [] : solid(kids.slice(first));
    // Two numbered lists with nothing between them would count on as one.
    if (!below.every(isList) || below.filter((list) => list.tag === "ol").length > 1) return null;
    const only = solid(own);
    const words = readWords(oneLine(only.length === 1 && isBare(only[0], "p") ? only[0].inner : own.map((node) => node.raw).join("")));
    const more = below.map((list) => pointsOf(list, Math.min(level + 1, DEEPEST)));
    if (!words || more.includes(null)) return null;
    const look = [["data-list", LISTS[tag]], ...(level > 1 ? [["data-level", String(level)]] : [])];
    return [[look, words.text === BREAK ? { text: "", marks: [] } : words], ...more.flat()];
  });
  return points.length && !points.includes(null) ? points.flat() : null;
}

function withLines(list, areLines) {
  let counts = false;
  return list.flatMap((node) => {
    const points = areLines && isList(node) && !(counts && node.tag === "ol") ? pointsOf(node) : null;
    const id = node.attrs.get("data-id");
    const pos = node.attrs.get("data-pos");
    const out = points?.map(([look, words], at) => ({
      type: "element", tag: "p", attrs: new Map([...(pos && !at ? [["data-pos", pos]] : []), ...look]), words,
      ...(isId(id) ? { hint: inside(id) + at } : {}), ...(node.above && !at ? { above: node.above } : {}),
    })) ?? [isList(node) ? { ...node, attrs: new Map([...node.attrs, [AS_IS, ""]]) } : node];
    for (const { attrs } of out) if (!attrs.has("data-level")) counts = attrs.get("data-list") === LISTS.ol;
    return out;
  });
}

function gridOf(inner, attrs, id) {
  const plain = (node) => node.type === "element" && !node.attrs.size;
  const kids = solid(nodes(inner));
  const cols = kids[0]?.tag === "colgroup" && plain(kids[0]) ? solid(nodes(kids.shift().inner)) : [];
  const lines = kids.flatMap((node) => {
    const part = /^t(body|head|foot)$/.exec(node.tag)?.[1];
    if (!part || !plain(node)) return [node];
    return solid(nodes(node.inner)).map((line) => (Object.hasOwn(PARTS, part) ? { ...line, part } : line));
  });
  if (cols.some((node) => node.tag !== "col" || node.attrs.has("span")) || lines.some((node) => node.tag !== "tr")) return null;
  const cells = lines.map((line) => solid(nodes(line.inner)));
  if (cells.flat().some((node) => !/^t[dh]$/.test(node.tag ?? "") || node.attrs.has("colspan") || node.attrs.has("rowspan"))) return null;
  const width = Math.max(cols.length, ...cells.map((row) => row.length));
  const columns = keep([...cols, ...Array.from({ length: width - cols.length }, () => ({ attrs: new Map() }))], (node) => ({ props: propsOf(node.attrs) }), inside(id, "c"));
  const ids = inOrder(columns).map(([id]) => id);
  const rows = new Map(lines.map((line, at) => [line, Object.fromEntries(ids.map((id, col) => [id, cells[at][col] ? paragraph(cells[at][col]) : emptyCell()]))]));
  return { props: propsOf(attrs), cols: columns, rows: keep(lines, (line) => ({ props: { ...propsOf(line.attrs), ...(line.part ? { part: line.part } : {}) }, cells: rows.get(line) }), inside(id, "r")) };
}
export const emptyCell = () => ({ props: { tag: "td" }, text: "", marks: [] });

const areWords = (inner) => Boolean(readWords(inner)?.text.trim());
const line = (inner) => ({ type: "element", tag: "p", attrs: new Map(), inner, raw: "<p>" + inner + "</p>" });

// What an object holds, from its element's name, its inside and what it says of itself.
export function contentOf(tag, inner, id = "n", props = {}) {
  if (VOID.has(tag) || RAW_TEXT.has(tag)) return asWritten(tag, inner);
  if (PARAGRAPH.test(tag)) return wordsOf(tag, inner);
  if (tag === "table") {
    const grid = gridOf(inner, new Map(), id);
    if (grid) return { grid };
  }
  const kids = solid(nodes(inner));
  if (tag === "figure" && kids[0]?.tag === "table") {
    const grid = gridOf(kids[0].inner, kids[0].attrs, id);
    if (grid) return { grid, art: whole(kids.slice(1).map((node) => node.raw).join("")).trim() };
  }
  if (!BOXES.has(tag)) return asWritten(tag, inner);
  // Words straight in a box are a line of it. A hidden aside of another kind can hold anything, such as data.
  const said = tag === "div" && NOTES.test(props["@data-kind"] ?? "");
  const closed = tag === "aside" && props["@hidden"] !== undefined;
  const { things, rest } = apart(closed ? kids : solid(boxed(nodes(inner), line, { fit: said ? (words, direct) => direct || areWords(words) : areWords, among: IN_LINE })));
  if (!rest && things.every((node) => PARAGRAPH.test(node.tag) || PARAGRAPH_LIKE.has(node.tag))) return { paras: keep(withLines(things, tag === "div" && !said), paragraph, inside(id)) };
  // Notes and comments are always lines, or what somebody types there would have no place in the file.
  return said ? { paras: keep([{ type: "element", tag: "div", attrs: new Map(), inner }], paragraph, inside(id)) } : asWritten(tag, inner);
}
// The notes and the comments are not for readers, also when whoever wrote them left that out.
export function readObject(node, id) {
  const unseen = isNote(node) ? noteProps(node.attrs.get("data-kind")) : isPrivate(node) ? { "@hidden": "" } : {};
  const props = { ...propsOf(node.attrs, true), tag: node.tag, ...unseen };
  return { props, ...contentOf(props.tag, node.inner, id, props) };
}

// The elements of a list with the comments above each one, and what is left: scripts, and comments
// with nothing after them.
function apart(list) {
  const things = [];
  const rest = [];
  let above = [];
  for (const node of list) {
    if (node.type === "aside") above.push(node);
    else if (node.type === "element" && !LOOSE.has(node.tag)) {
      things.push(above.length ? { ...node, above: loose(above) } : node);
      above = [];
    } else {
      rest.push(...above, node);
      above = [];
    }
  }
  return { things, rest: loose([...rest, ...above]) };
}

const AMONG_WORDS = new Set([...Object.keys(TAGS), ..."a span br abbr q cite time var samp dfn bdi bdo wbr label data ins big font tt".split(" ")]);
// In a box a picture among the words is a part of the line too, and such a line is no words.
const IN_LINE = new Set([...AMONG_WORDS, ..."img picture svg math video audio canvas iframe object button input select meter progress".split(" ")]);
// Words somebody wrote straight into a slide or a box get an element of their own (make), together with the elements
// in the middle of them, so they stay one sentence. fit says whether what stands there is that: direct is that some
// of its words are in no element.
function boxed(list, make, { fit = (inner, direct) => direct, among = AMONG_WORDS } = {}) {
  const out = [];
  let run = [];
  const flush = () => {
    const words = run.map((node) => node.type === "element" || (node.type === "text" && !blank(node)));
    if (words.includes(true)) {
      const [from, to] = [words.indexOf(true), words.lastIndexOf(true) + 1];
      const inner = run.slice(from, to).map((node) => node.raw).join("").trim();
      if (fit(inner, run.some((node) => node.type === "text" && !blank(node)))) run.splice(from, to - from, make(inner));
    }
    out.push(...run);
    run = [];
  };
  for (const node of list) {
    if (node.type !== "element" || among.has(node.tag)) run.push(node);
    else {
      flush();
      out.push(node);
    }
  }
  flush();
  return out;
}

export function readSlide(node, id) {
  if (node.tag !== "section") return { props: { ...propsOf(node.attrs), tag: node.tag }, ...asWritten(node.tag, node.inner) };
  const { things, rest } = apart(solid(boxed(nodes(node.inner), (inner) => ({ type: "element", tag: "div", attrs: new Map(), inner: line(inner).raw }))));
  return { props: propsOf(node.attrs), objs: keep(withOneNotes(things), readObject, inside(id)), rest };
}

// A slide has one place for speaker notes. What somebody wrote in a second one goes on the end of the first.
function withOneNotes(things) {
  const all = things.filter((node) => isNote(node) && node.attrs.get("data-kind") === "notes");
  if (all.length < 2) return things;
  const above = all.map((node) => node.above).filter(Boolean).join("\n");
  const one = { ...all[0], inner: all.map((node) => boxed(nodes(node.inner), line, { fit: (words, direct) => direct || areWords(words), among: IN_LINE }).map(({ raw }) => raw).join("")).join(""), ...(above ? { above } : {}) };
  return things.filter((node) => !all.includes(node) || node === all[0]).map((node) => (node === all[0] ? one : node));
}

function namesOf(node) {
  if (node.tag !== "div" || !node.attrs.has("clay-people")) return null;
  const names = {};
  for (const kid of solid(nodes(node.inner))) {
    const id = kid.attrs?.get("value");
    if (kid.tag !== "data" || kid.attrs.size !== 1 || !isId(id) || own(names, id) !== undefined || !kid.inner.trim() || /</.test(kid.inner)) return null;
    names[id] = decode(kid.inner).trim();
  }
  return names;
}

function recordOf(node) {
  try {
    return JSON.parse(node.inner);
  } catch {
    return null;
  }
}

// The inside of the page's [deck] element as { record, doc }. It never refuses a deck: what this file
// cannot model, it keeps as it was written.
export function read(body) {
  let record;
  let people = null;
  const [before, slides, after] = [[], [], []];
  const top = solid(nodes(String(body).replace(/\r\n?/g, "\n")));
  const frame = top.findIndex((node) => node.tag === "main");
  // The commit record and the names are the deck's own, also in a <main> that nobody closed.
  const claimed = (node) => {
    if (record === undefined && node.tag === "script" && node.attrs.has("deck-commit")) {
      record = recordOf(node);
      return true;
    }
    const names = people || node.type !== "element" ? null : namesOf(node);
    people = names ?? people;
    return Boolean(names);
  };
  top.forEach((node, at) => {
    if (claimed(node)) return;
    if (at === frame) slides.push(...solid(nodes(node.inner)).filter((kid) => !claimed(kid)));
    // A slide somebody put outside <main>, or a deck with no <main>.
    else if (frame < 0 || node.tag === "section") slides.push(node);
    else (at < frame ? before : after).push(node);
  });
  const { things, rest } = apart(slides);
  return {
    record: record ?? null,
    doc: {
      props: frame < 0 ? { "@class": "deck" } : propsOf(top[frame].attrs),
      people: people ?? {},
      slides: keep(things, readSlide),
      rest,
      before: loose(before),
      after: loose(after),
    },
  };
}

// ---- writing: one exact form ----

// The attributes of an element as [name, value], in the order they are written.
export function attributeList(props, id = null) {
  const out = id === null ? [] : [["data-id", id]];
  if (props.pos !== undefined) out.push(["data-pos", props.pos]);
  const keys = Object.keys(props).sort();
  for (const key of keys) if (key[0] === "@") out.push([key.slice(1), props[key]]);
  const box = Object.keys(BOX).filter((key) => props[key] !== undefined).map((key) => BOX[key] + ":" + props[key] + (key === "r" ? "deg" : "%"));
  const names = keys.filter((key) => key.startsWith("css:")).map((key) => key.slice(4)).sort(byStyle);
  // all and inset would take back a place that stands before them.
  const first = names.filter((name) => name === "all" || name.startsWith("inset"));
  const css = (list) => list.map((name) => name + ":" + props["css:" + name]);
  const style = [...css(first), ...box, ...css(names.slice(first.length))];
  if (style.length) out.push(["style", style.join(";")]);
  return out;
}
const attributes = (props, id) => attributeList(props, id).map(([name, value]) => " " + name + '="' + encodeAttribute(value) + '"').join("");
const element = (tag, props, id, inner) => "<" + tag + attributes(props, id) + ">" + (VOID.has(tag) ? "" : inner + "</" + tag + ">");
const lines = (text) => (text ? text + "\n" : "");

export const insideOf = (node) => (node.text === undefined ? (node.html ?? "") : wordsHtml(node));
export const paragraphHtml = (id, node) => element(node.props.tag, node.props, id, insideOf(node));
export const colHtml = (id, col) => element("col", col.props, id, "");
// order is the ids of the columns, as they stand.
export const rowHtml = (id, row, order) => element("tr", row.props, id, order.map((col) => paragraphHtml(null, row.cells[col])).join(""));
// The parts of a table, as they stand in it: [the element, what its rows say].
export const TABLE_PARTS = [["thead", "head"], ["tbody", undefined], ["tfoot", "foot"]];
function gridHtml(grid) {
  const cols = inOrder(grid.cols);
  const order = cols.map(([id]) => id);
  const part = ([tag, name]) => {
    const rows = rowsOf(grid).filter(([, row]) => row.props.part === name);
    return rows.length ? "<" + tag + ">" + rows.map(([id, row]) => rowHtml(id, row, order)).join("") + "</" + tag + ">" : "";
  };
  return "<colgroup>" + cols.map(([id, col]) => colHtml(id, col)).join("") + "</colgroup>" + TABLE_PARTS.map(part).join("");
}
export function contentHtml(obj) {
  if (obj.paras) return inOrder(obj.paras).map(([id, para]) => (para.props.above ?? "") + paragraphHtml(id, para)).join("");
  if (!obj.grid) return insideOf(obj);
  return obj.art === undefined ? gridHtml(obj.grid) : element("table", obj.grid.props, null, gridHtml(obj.grid)) + obj.art;
}
export const objectHtml = (id, obj) => element(obj.props.tag, obj.props, id, contentHtml(obj));
function slideText(id, slide) {
  if (!slide.objs) return element(slide.props.tag, slide.props, id, slide.html ?? "");
  return element("section", slide.props, id, "\n" + inOrder(slide.objs).map(([key, obj]) => lines(obj.props.above) + objectHtml(key, obj) + "\n").join("") + lines(slide.rest));
}

// A slide is never changed in place, so its text is worked out once.
const known = new WeakMap();
export function slideHtml(id, slide) {
  const kept = known.get(slide);
  if (kept?.id === id) return kept.html;
  const html = slideText(id, slide);
  known.set(slide, { id, html });
  return html;
}

export const peopleHtml = (people) => Object.keys(people).sort().map((id) => '<data value="' + id + '">' + encodeText(people[id]) + "</data>").join("");

export function write(doc, record) {
  const people = peopleHtml(doc.people);
  return (
    lines(doc.before) +
    "<main" + attributes(doc.props) + ">\n" + inOrder(doc.slides).map(([id, slide]) => lines(slide.props.above) + slideHtml(id, slide) + "\n").join("") + lines(doc.rest) + "</main>\n" +
    lines(people && '<div clay-people="" hidden="">' + people + "</div>") +
    lines(doc.after) +
    (record ? '<script type="application/json" deck-commit="">' + JSON.stringify(record).replaceAll("<", "\\u003c") + "</script>" : "")
  );
}
