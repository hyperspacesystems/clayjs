// A deck as the plain data an AI agent or a script reads, and the changes it sends back. Both use the
// same names, and neither holds any HTML or CSS.
//
// deckData(doc) gives { slides: [{ id, layout, skip, transition, notes, objects }] }, in order.
//   An object is { id, kind, role, x, y, w, h, text }. Places are percent of the slide, and null when
//   the file says them another way. text has one line for each paragraph, and U+2028 where a line
//   breaks inside one, or where a list goes on. A turned object has r
//   (degrees), a table and a chart have rows (the text of each cell), and a picture, a video and a
//   sound have src and alt. A picture kept in the file has embedded (its type) in place of src.
//   Comments are left out.
//
// deckPatch(doc, patch) takes a list of changes, made in order:
//   { add: { layout, notes, skip, transition, objects }, after? }    a slide. Its objects fill the
//       layout's boxes by role. after is a slide's id, or null for the first place. Without it, last.
//   { slide, after }    moves a slide.
//   { slide, notes?, skip?, transition? }
//   { slide, delete: true }
//   { slide, add: { kind, x, y, w, h?, r?, text? | rows? | src? alt? } }    kind is box, image or table.
//   { slide, object, text?, x?, y?, w?, h?, r?, src?, alt? }
//   { slide, object, range: "B2", values: [["x"]] }    cells of a table, from the first cell on.
//   { slide, object, append: [["x", 1]] }    rows at the end of a table.
//   { slide, object, delete: true }
// A line or a cell that holds more than words (a list, an icon) reads as its words, and is refused when
// a change would write over it. One with no words in it, such as a picture, is left out and stays.
// It gives { doc, actions, added, changed }: the actions are the codec's own, so a live room can take
// them. It throws DeckRefused, with a code and a sentence for the caller, before anything is changed.
import { codec, spotOf } from "./deck-codec.js";
import { areNotes, boxNumber, boxValue, emptyCell, inOrder, isId, notesId, own, rowsOf } from "./deck-doc.js";
import { decode, nodes } from "./deck-html.js";
import { BREAK, isText, typing } from "./deck-words.js";
import { gridValue } from "./grid.js";
import { LAYOUTS } from "./layouts.js";
import { keyBetween, keysFor } from "./order-keys.js";
import { filmOf } from "./youtube-html.js";
import { pageOf } from "./youtube.js";

export class DeckRefused extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DeckRefused";
    this.code = code;
  }
}
const refuse = (code, message) => {
  throw new DeckRefused(code, message);
};
const quoted = (value) => JSON.stringify(value) ?? String(value);

// ---- reading ----

const KINDS = { div: "box", img: "image", figure: "chart" };
const kindOf = ({ props }) => props["@data-kind"] ?? KINDS[props.tag] ?? props.tag;
const isAside = (obj) => ["notes", "comment"].includes(obj.props["@data-kind"]);

// The words of HTML this file does not model, such as a list, on one line of its own.
const BLOCK = new Set("address blockquote dd div dl dt figcaption figure h1 h2 h3 h4 h5 h6 hr li ol p pre section table td th tr ul".split(" "));
function plain(html) {
  let text = "";
  for (const node of nodes(html)) {
    if (node.type === "text") text += decode(node.raw).replace(/[ \t\n\f\r]+/g, " ");
    else if (node.tag === "br") text += BREAK;
    else if (node.type === "element") text += BLOCK.has(node.tag) ? BREAK + plain(node.inner) + BREAK : plain(node.inner);
  }
  return text.split(BREAK).map((line) => line.trim()).filter(Boolean).join(BREAK);
}
// A line end in the file is a space on the slide. The length stays, so places in the text do too.
const shown = (text) => text.replaceAll("\n", " ");
const wordsIn = (node) => (node.text === undefined ? plain(node.html ?? "") : shown(node.text));
const linesIn = (obj) => inOrder(obj?.paras ?? {}).filter(([, para]) => para.text !== undefined || wordsIn(para));
const linesOf = (obj) => linesIn(obj).map(([, para]) => wordsIn(para));

function placeOf({ props }) {
  const out = {};
  for (const key of ["x", "y", "w", "h"]) out[key] = props[key] ?? null;
  if (out.h === null && props["css:min-height"] !== undefined) out.h = boxValue("height", props["css:min-height"]);
  if (props.r) out.r = props.r;
  return out;
}
function sourceOf({ props }) {
  const src = props["@src"] ?? null;
  const embedded = /^data:([^;,]*)/i.exec(src ?? "");
  return { ...(embedded ? { embedded: embedded[1] || "text/plain" } : { src }), alt: props["@alt"] ?? "" };
}
function objectData(id, obj) {
  const kind = kindOf(obj);
  const out = { id, kind, role: obj.props["@data-role"] ?? null, ...placeOf(obj), text: obj.paras ? linesOf(obj).join("\n") : wordsIn(obj) };
  if (obj.grid) {
    const cols = inOrder(obj.grid.cols).map(([col]) => col);
    out.rows = rowsOf(obj.grid).map(([, row]) => cols.map((col) => wordsIn(row.cells[col])));
  }
  const film = filmOf(obj);
  if (film) return { ...out, src: pageOf(film), alt: film.title };
  return ["image", "video", "audio"].includes(kind) ? { ...out, ...sourceOf(obj) } : out;
}

export function deckData(doc) {
  return {
    slides: inOrder(doc.slides).filter(([, slide]) => slide.objs).map(([id, slide]) => {
      const objs = inOrder(slide.objs);
      return {
        id,
        layout: slide.props["@data-layout"] ?? null,
        skip: slide.props["@data-skip"] === "yes",
        transition: slide.props["@data-transition"] ?? null,
        notes: objs.filter(([, obj]) => kindOf(obj) === "notes").flatMap(([, obj]) => linesOf(obj)).join("\n"),
        objects: objs.filter(([, obj]) => !isAside(obj)).map(([key, obj]) => objectData(key, obj)),
      };
    }),
  };
}

// ---- what is different between two texts ----

// Above this many pairs of words, everything between the first and the last difference is one change.
const PAIRS = 1e6;

// Which of the old lines each new line is, in order (-1: it is new): the pairs that share the most
// words. A line with none of the old words still takes the place, the look and the step of one.
function paired(was, now) {
  const words = (line) => line.match(/[\p{L}\p{N}]+/gu) ?? [];
  const [a, b] = [was.map(words), now.map(words)];
  if (a.length * b.length > PAIRS) return now.map((_, n) => (n < was.length ? n : -1));
  const shared = (some, others) => {
    const left = new Map();
    for (const word of some) left.set(word, (left.get(word) ?? 0) + 1);
    return others.filter((word) => left.get(word) > 0 && left.set(word, left.get(word) - 1)).length;
  };
  const worth = a.map((line, i) => b.map((other, j) => (was[i] === now[j] ? 1e6 : 1000 * shared(line, other)) + 1));
  const best = Array.from({ length: a.length + 1 }, () => new Float64Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j + 1] + worth[i][j], best[i + 1][j], best[i][j + 1]);
  const out = now.map(() => -1);
  for (let [i, j] = [0, 0]; i < a.length && j < b.length; ) {
    if (best[i][j] === best[i + 1][j + 1] + worth[i][j]) out[j++] = i++;
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

// Word by word, so the words in between keep how they look: [[at, length, new words], ...].
function differences(was, now) {
  const [a, b] = [was, now].map((text) => text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*|\s+|./gsu) ?? []);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < Math.min(a.length, b.length) - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  let at = a.slice(0, head).join("").length;
  const [old, fresh] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  if (!old.length && !fresh.length) return [];
  if (old.length * fresh.length > PAIRS) return [[at, old.join("").length, fresh.join("")]];
  // same[i][j]: how many words can stay from old[i] and fresh[j] on.
  const same = Array.from({ length: old.length + 1 }, () => new Uint32Array(fresh.length + 1));
  for (let i = old.length - 1; i >= 0; i--) for (let j = fresh.length - 1; j >= 0; j--) same[i][j] = old[i] === fresh[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  const out = [];
  let open = null;
  for (let [i, j] = [0, 0]; i < old.length || j < fresh.length; ) {
    if (i < old.length && j < fresh.length && old[i] === fresh[j]) {
      open = null;
      at += old[i++].length;
      j++;
      continue;
    }
    if (!open) out.push((open = [at, 0, ""]));
    if (j === fresh.length || (i < old.length && same[i + 1][j] >= same[i][j + 1])) {
      open[1] += old[i].length;
      at += old[i++].length;
    } else open[2] += fresh[j++];
  }
  return out;
}

// ---- what a change may say ----

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function fields(value, allowed, what) {
  if (!isObject(value)) refuse("bad_patch", what + " is an object such as " + allowed.example);
  const extra = Object.keys(value).find((key) => !allowed.keys.includes(key));
  if (extra !== undefined) refuse("bad_patch", what + " has no " + quoted(extra) + ". It takes " + allowed.keys.join(", ") + ".");
}
const PLACE = ["x", "y", "w", "h", "r"];
const SHAPE = {
  slide: { keys: ["layout", "notes", "skip", "transition", "objects"], example: '{ "layout": "title-body", "objects": [{ "role": "title", "text": "Plan" }] }' },
  object: { keys: ["kind", "role", "text", "rows", "src", "alt", ...PLACE], example: '{ "kind": "box", "x": 10, "y": 20, "w": 40, "text": "Hello" }' },
};
const words = (value, name) => (isText(value) && !value.includes("\0") ? value.replace(/\r\n?/g, "\n") : refuse("bad_value", name + " is text"));
const number = (value, name) => (boxNumber(value) && Math.abs(value) <= 1000 ? value : refuse("bad_value", name + " is a number" + (name === "r" ? " of degrees" : ", percent of the slide")));
const cellText = (value) => {
  if (value === null) return "";
  if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return String(value);
  return isText(value) && !value.includes("\0") ? value.replace(/\r\n?|\n/g, BREAK) : refuse("bad_value", "a cell is a number, true, false, text or null");
};
const table = (value, name) => (Array.isArray(value) && value.length && value.every((row) => Array.isArray(row) && row.length) ? value.map((row) => row.map(cellText)) : refuse("bad_patch", name + " is a list of rows, each a list of values"));

// "B2" or "B2:C3" as the first row and column, counted from 0, and how many of each it names.
function rangeOf(range) {
  const found = /^([A-Z]{1,3})([1-9]\d{0,5})(?::([A-Z]{1,3})([1-9]\d{0,5}))?$/.exec(range);
  if (!found) refuse("bad_range", "range " + quoted(range) + " is not a cell or cells such as B2 or A1:C3");
  const column = (letters) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const [row, col] = [Number(found[2]) - 1, column(found[1])];
  return { row, col, size: found[3] ? [Number(found[4]) - row, column(found[3]) + 1 - col] : null };
}

// ---- making things ----

const newIds = () => {
  const letters = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from({ length: 8 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
};
const keyed = (list) => list.map((one, at) => [one, keysFor(list.length)[at]]);
const style = (h) => (h === undefined ? {} : { "css:min-height": h + "%" });

function paragraphs(text, props, newId) {
  return Object.fromEntries(keyed(text.split("\n")).map(([line, pos]) => [newId(), { props: { ...props, pos }, text: line, marks: [] }]));
}

const MADE = {
  box: ({ text = "", h, role }, slot, newId) => ({
    props: { "@class": "obj", tag: "div", ...style(h), ...(slot.size ? { "css:font-size": slot.size + "cqw" } : {}), ...(slot.middle ? { "@data-middle": "yes" } : {}), ...(role ? { "@data-fit": "shrink" } : {}) },
    paras: text || role ? paragraphs(text, { tag: slot.tag ?? "p", ...(slot.list ? { "@data-list": slot.list } : {}) }, newId) : {},
  }),
  image: ({ src, alt = "", h }) => ({ props: { "@class": "obj", tag: "img", "@src": src, "@alt": alt, ...(h === undefined ? {} : { h }) } }),
  table: ({ rows, h }, slot, newId) => ({ props: { "@class": "obj", tag: "table", ...style(h) }, grid: gridValue(rows, newId) }),
};
const NEEDS = { box: "text", image: "src", table: "rows" };

function objectValue(given, slot, pos, newId) {
  fields(given, SHAPE.object, "an object");
  const kind = given.kind ?? slot?.kind ?? "box";
  if (!Object.hasOwn(MADE, kind)) refuse("bad_value", "an object is added as a box, an image or a table, not " + quoted(given.kind));
  const wrong = ["text", "rows", "src", "alt"].find((key) => given[key] !== undefined && key !== NEEDS[kind] && !(kind === "image" && key === "alt"));
  if (wrong) refuse("bad_value", "a new " + kind + " takes no " + wrong);
  const place = {};
  for (const key of PLACE) if ((given[key] ?? slot?.[key]) !== undefined) place[key] = number(given[key] ?? slot[key], key);
  if (["x", "y", "w"].some((key) => place[key] === undefined)) refuse("bad_value", given.role === undefined ? "a new " + kind + " needs x, y and w, percent of the slide" : "this layout has no box for the role " + quoted(given.role) + ", so it needs x, y and w");
  if (given.text !== undefined) words(given.text, "text");
  if (given.alt !== undefined) words(given.alt, "alt");
  if (kind === "image" && (words(given.src, "src") === "")) refuse("bad_value", "a new image needs src, its address");
  const made = MADE[kind]({ ...given, ...(kind === "box" && given.text !== undefined ? { text: words(given.text, "text") } : {}), ...(kind === "table" ? { rows: table(given.rows, "rows") } : {}), h: place.h }, slot ?? {}, newId);
  const { x, y, w, r } = place;
  if (given.role !== undefined && !isId(given.role)) refuse("bad_value", "role is a short word such as title");
  return { ...made, props: { ...made.props, pos, x, y, w, ...(r ? { r } : {}), "@data-kind": kind, ...(given.role ? { "@data-role": given.role } : {}) } };
}

const NOTES = (paras) => ({ props: { "@data-kind": "notes", "@hidden": "", pos: "~", tag: "aside" }, paras });
const WORD = /^[a-z][a-z-]{0,31}$/;
const flag = (value) => (typeof value === "boolean" ? (value ? "yes" : null) : refuse("bad_value", "skip is true or false"));
const transition = (value) => (value === null || (typeof value === "string" && WORD.test(value)) ? value : refuse("bad_value", 'transition is a word such as "morph" or "fade", or null'));

function slideValue(given, id, newId) {
  fields(given, SHAPE.slide, "a new slide");
  const layout = given.layout ?? "blank";
  if (!Object.hasOwn(LAYOUTS, layout)) refuse("bad_value", "there is no layout " + quoted(layout) + ". The layouts are " + Object.keys(LAYOUTS).join(", ") + ".");
  const objects = given.objects ?? [];
  if (!Array.isArray(objects)) refuse("bad_patch", "objects is a list");
  const roles = objects.map((one) => one?.role).filter((role) => role !== undefined);
  if (new Set(roles).size !== roles.length) refuse("bad_value", "two objects of a new slide have the same role");
  const slots = LAYOUTS[layout];
  const list = [
    ...slots.map((slot) => [objects.find((one) => one?.role === slot.role) ?? (slot.kind ? null : { role: slot.role }), slot]).filter(([one]) => one),
    ...objects.filter((one) => !slots.some((slot) => slot.role === one?.role)).map((one) => [one, null]),
  ];
  const objs = Object.fromEntries(keyed(list).map(([[one, slot], pos]) => [newId(), objectValue(one, slot, pos, newId)]));
  if (given.notes) objs[notesId(id, objs)] = NOTES(paragraphs(words(given.notes, "notes"), { tag: "p" }, newId));
  const props = { "@class": "slide", "@data-layout": layout };
  if (given.skip !== undefined && flag(given.skip)) props["@data-skip"] = "yes";
  if (given.transition !== undefined && transition(given.transition)) props["@data-transition"] = given.transition;
  return { props, objs, rest: "" };
}

// ---- applying ----

export function deckPatch(doc, patch, { newId = newIds } = {}) {
  if (!Array.isArray(patch) || !patch.length) refuse("bad_patch", "patch is a list of changes with at least one in it");
  const next = { ...doc };
  const actions = [];
  const added = [];
  const touched = { slides: new Set(), objects: new Set() };
  const run = (action) => {
    if (!codec.validate(action)) refuse("bad_value", "this change does not make a well-formed deck: " + quoted(action).slice(0, 200));
    if (codec.apply(next, action).out !== "applied") refuse("bad_patch", "this change does not fit the deck: " + quoted(action).slice(0, 200));
    actions.push(action);
  };

  // A place after one element of a list (null is before them all). When there is no room, the whole
  // list gets new places first. Notes and comments stay after everything.
  const placeAfter = (map, after, target) => {
    const list = inOrder(map).filter(([, one]) => one.props.pos !== "~");
    const at = after === null ? 0 : list.findIndex(([id]) => id === after) + 1;
    const between = keyBetween(list[at - 1]?.[1].props.pos ?? null, list[at]?.[1].props.pos ?? null);
    if (between !== null) return between;
    const fresh = keysFor(list.length + 1);
    list.forEach(([id], n) => run({ t: "set", ...target(id), props: { pos: fresh[n < at ? n : n + 1] } }));
    return fresh[at];
  };

  const slideOf = (id, name = "slide") => (own(next.slides, id)?.objs ? id : refuse("unknown_slide", name + " " + quoted(id) + " is not a slide of this deck. Read the deck again to see its slides."));
  const lastOf = (map) => inOrder(map).filter(([, one]) => one.props.pos !== "~").at(-1)?.[0] ?? null;
  const target = (after) => (after === null ? null : slideOf(after, "after"));

  // Makes a box say this text. What stays the same keeps its bold, its links and its reveal steps.
  const setText = (place, text) => {
    const [old, lines] = [linesIn(own(next.slides[place.slide].objs, place.obj)), text.split("\n")];
    let [head, tail] = [0, 0];
    while (head < old.length && head < lines.length && wordsIn(old[head][1]) === lines[head]) head++;
    while (tail < old.length - head && tail < lines.length - head && wordsIn(old.at(-1 - tail)[1]) === lines.at(-1 - tail)) tail++;
    const [from, to] = [old.slice(head, old.length - tail), lines.slice(head, lines.length - tail)];
    const pairs = paired(from.map(([, para]) => wordsIn(para)), to);
    from.forEach(([, para], n) => {
      if (para.text === undefined && wordsIn(para) !== to[pairs.indexOf(n)]) refuse("bad_value", "line " + (head + n + 1) + " of this text holds more than words, such as a list or an icon, and new words would take that away. Send the line as it is, or delete the object and add a new one.");
    });
    let before = old[head - 1] ?? null;
    to.forEach((line, n) => {
      const same = from[pairs[n]];
      if (same) {
        if (same[1].text !== undefined) write({ ...place, para: same[0] }, same[1].text, line);
        before = same;
        return;
      }
      const like = before?.[1].props ?? old[0]?.[1].props ?? { tag: "p" };
      const props = Object.fromEntries(Object.entries({ ...like, tag: /^(?:p|h[1-6])$/.test(like.tag) ? like.tag : "p" }).filter(([key]) => !["@data-step", "@id", "above"].includes(key)));
      const pos = placeAfter(own(next.slides[place.slide].objs, place.obj).paras, before?.[0] ?? null, (one) => ({ ...place, para: one }));
      const value = { props: { ...props, pos }, text: line, marks: [] };
      const made = newId();
      run({ t: "add", ...place, para: made, value });
      before = [made, value];
    });
    from.forEach(([id], n) => {
      if (!pairs.includes(n)) run({ t: "del", ...place, para: id });
    });
  };
  // From the last change to the first, so the places of the ones before it still hold.
  const write = (place, was, now) => {
    let text = was;
    for (const [at, length, ins] of differences(shown(was), now).reverse()) {
      run(typing(text, at, length, ins, spotOf(next, place)));
      text = text.slice(0, at) + ins + text.slice(at + length);
    }
  };

  const setNotes = (slide, text) => {
    const found = inOrder(next.slides[slide].objs).filter(([, obj]) => areNotes(obj));
    if (found.length) {
      setText({ slide, obj: found[0][0] }, text);
      for (const [obj] of found.slice(1)) run({ t: "del", slide, obj });
    } else if (text) run({ t: "add", slide, obj: notesId(slide, next.slides[slide].objs), value: NOTES(paragraphs(text, { tag: "p" }, newId)) });
  };

  const setCells = (place, range, values) => {
    const { row, col, size } = rangeOf(range);
    const rows = table(values, "values");
    if (size && (rows.length !== size[0] || rows.some((line) => line.length !== size[1]))) refuse("bad_patch", "values must be " + size[0] + " rows of " + size[1] + " for range " + range);
    const { grid } = own(next.slides[place.slide].objs, place.obj);
    const [ids, cols] = [rowsOf(grid), inOrder(grid.cols)];
    if (row + rows.length > ids.length || rows.some((line) => col + line.length > cols.length)) refuse("outside_table", "range " + range + " reaches past the table's rows or columns; append new rows instead");
    rows.forEach((line, r) => line.forEach((text, c) => {
      const [id, { cells }] = ids[row + r];
      const cell = { ...place, row: id, col: cols[col + c][0] };
      const old = cells[cell.col];
      if (old.text !== undefined) write(cell, old.text, text);
      else if (wordsIn(old) !== text) refuse("bad_value", "a cell in range " + range + " holds more than words, such as a list or an icon, and new words would take that away");
    }));
  };
  const appendRows = (place, values) => {
    for (const line of table(values, "append")) {
      const { grid } = own(next.slides[place.slide].objs, place.obj);
      const cols = inOrder(grid.cols);
      if (line.length > cols.length) refuse("outside_table", "an appended row has more values than the table has columns");
      const pos = placeAfter(grid.rows, lastOf(grid.rows), (row) => ({ ...place, row }));
      run({ t: "add", ...place, row: newId(), value: { props: { pos }, cells: Object.fromEntries(cols.map(([id], n) => [id, { ...emptyCell(), text: line[n] ?? "" }])) } });
    }
  };

  const setObject = (place, change) => {
    const obj = own(next.slides[place.slide].objs, place.obj);
    const kind = kindOf(obj);
    const props = {};
    for (const key of PLACE) {
      if (change[key] === undefined) continue;
      const value = number(change[key], key);
      if (key === "h" && obj.props.h === undefined && (kind === "box" || kind === "table")) props["css:min-height"] = value + "%";
      else props[key] = key === "r" && value === 0 ? null : value;
    }
    for (const key of ["src", "alt"]) {
      if (change[key] === undefined) continue;
      if (!["image", "video", "audio"].includes(kind)) refuse("bad_value", "a " + kind + " has no " + key);
      if (filmOf(obj)) refuse("bad_value", "a video on YouTube keeps its " + key + "; change the link in the file's HTML");
      props["@" + key] = words(change[key], key);
    }
    if (Object.keys(props).length) run({ t: "set", ...place, props });
    if (change.text === undefined) return;
    if (obj.text !== undefined) return write(place, obj.text, words(change.text, "text").replaceAll("\n", BREAK));
    if (!obj.paras) refuse("bad_value", "a " + kind + " has no text to change" + (obj.grid ? "; use range and values" : ""));
    setText(place, words(change.text, "text"));
  };

  const one = (change) => {
    if (!isObject(change)) refuse("bad_patch", "a change is an object such as " + '{ "slide": "k3f9", "object": "t7qa", "text": "New words" }');
    const has = (key) => Object.hasOwn(change, key);
    const only = (...keys) => {
      const extra = Object.keys(change).find((key) => !keys.includes(key));
      if (extra !== undefined) refuse("bad_patch", "this change cannot also hold " + quoted(extra) + ". Here it takes " + keys.join(", ") + ".");
    };
    if (has("delete") && change.delete !== true) refuse("bad_patch", "delete must be exactly true");
    if (!has("slide")) {
      if (!has("add")) refuse("bad_patch", "a change names a slide, or adds one with add");
      only("add", "after");
      const id = newId();
      const value = slideValue(change.add, id, newId);
      const pos = placeAfter(next.slides, has("after") ? target(change.after) : lastOf(next.slides), (slide) => ({ slide }));
      run({ t: "add", slide: id, value: { ...value, props: { ...value.props, pos } } });
      added.push({ slide: id });
      touched.slides.add(id);
      return;
    }
    const slide = slideOf(change.slide);
    touched.slides.add(slide);
    if (has("object")) {
      const obj = own(next.slides[slide].objs, change.object);
      if (!obj || isAside(obj)) refuse("unknown_object", "object " + quoted(change.object) + " is not on slide " + quoted(slide) + ". Read the deck again to see what is on it.");
      const place = { slide, obj: change.object };
      touched.objects.add(slide + "/" + change.object);
      if (has("delete")) {
        only("slide", "object", "delete");
        run({ t: "del", ...place });
      } else if (has("range") || has("values") || has("append")) {
        if (has("append")) only("slide", "object", "append");
        else only("slide", "object", "range", "values");
        if (kindOf(obj) === "chart") refuse("bad_value", "a chart's numbers are changed in the editor, because its drawing is made there");
        if (!obj.grid) refuse("bad_value", "a " + kindOf(obj) + " has no cells to change");
        if (has("append")) appendRows(place, change.append);
        else setCells(place, change.range, change.values);
      } else {
        only("slide", "object", "text", "src", "alt", ...PLACE);
        if (Object.keys(change).length === 2) refuse("bad_patch", "this change names an object and nothing to change on it");
        setObject(place, change);
      }
    } else if (has("delete")) {
      only("slide", "delete");
      if (inOrder(next.slides).filter(([, one]) => one.objs).length === 1) refuse("last_slide", "cannot delete the last slide; keep at least one");
      run({ t: "del", slide });
    } else if (has("add")) {
      only("slide", "add");
      const id = newId();
      const { objs } = next.slides[slide];
      const value = objectValue(change.add, null, "V", newId);
      const pos = placeAfter(objs, lastOf(objs), (obj) => ({ slide, obj }));
      run({ t: "add", slide, obj: id, value: { ...value, props: { ...value.props, pos } } });
      added.push({ slide, object: id });
      touched.objects.add(slide + "/" + id);
    } else {
      only("slide", "after", "notes", "skip", "transition");
      if (Object.keys(change).length === 1) refuse("bad_patch", "this change names a slide and nothing to change on it");
      const props = {};
      if (has("skip")) props["@data-skip"] = flag(change.skip);
      if (has("transition")) props["@data-transition"] = transition(change.transition);
      if (Object.keys(props).length) run({ t: "set", slide, props });
      if (has("notes")) setNotes(slide, words(change.notes, "notes"));
      if (has("after")) {
        const after = target(change.after);
        if (after === slide) refuse("bad_value", "a slide cannot be moved after itself");
        run({ t: "set", slide, props: { pos: placeAfter(next.slides, after, (id) => ({ slide: id })) } });
      }
    }
  };

  patch.forEach(one);
  return { doc: next, actions, added, changed: { slides: touched.slides.size, objects: touched.objects.size } };
}
