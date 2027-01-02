import { removing } from "./deck-codec.js";
import { LAST, inOrder, notesId } from "./deck-doc.js";
import { LAYOUTS } from "./layouts.js";
import { keyBetween, keysFor } from "./order-keys.js";
import { SLIDE } from "./place.js";

// New things for a deck: ids, places in the order of slides, layers and paragraphs, slides from a layout,
// boxes, shapes, lines, pictures, and copies. A thing made here has no pos yet: placeAfter gives it one.

const LETTERS = "0123456789abcdefghijklmnopqrstuvwxyz";
const pick = (length) => Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => LETTERS[n % 36]).join("");
// An id starts with a letter, so it is easy to find in the page.
export const newId = () => "abcdefghijklmnopqrstuvwxyz"[crypto.getRandomValues(new Uint32Array(1))[0] % 26] + pick(7);

// The place right after one of a list, or before all of them (null). Two people who add something at the
// same spot get different places, or nothing would fit between those two later: { pos, moves }. moves are
// new places for the others, [id, pos], which only a list somebody wrote by hand can need.
export function placeAfter(map, id) {
  const list = inOrder(map ?? {}).filter(([, node]) => node.props.pos !== LAST);
  const at = id === null ? 0 : list.findIndex(([one]) => one === id) + 1;
  const [before, after] = [list[at - 1]?.[1].props.pos ?? null, list[at]?.[1].props.pos ?? null];
  const pos = keyBetween(before, after);
  if (pos === null) {
    const keys = keysFor(list.length + 1);
    const [mine] = keys.splice(at, 1);
    return { pos: mine, moves: list.map(([one], n) => [one, keys[n]]) };
  }
  const own = pos + pick(2) + "V";
  return { pos: after === null || own < after ? own : pos, moves: [] };
}

// ---- things ----

const line = (props = {}) => ({ [newId()]: { props: { tag: "p", pos: "a", ...props }, text: "", marks: [] } });
export const thing = (kind, props) => ({ tag: "div", "@class": "obj", "@data-kind": kind, ...props });
const percents = ({ x, y, w, h }) => ({ x, y, w, "css:min-height": h + "%" });

// paragraphs are { text, marks, props } as a clipboard has them, or it has one empty line.
export function textBox(paragraphs = null) {
  const places = keysFor(paragraphs?.length ?? 0);
  const paras = paragraphs?.map(({ text, marks, props }, at) => [newId(), { props: { tag: "p", ...props, pos: places[at] }, text, marks: marks ?? [] }]);
  return { props: thing("box", percents({ x: 30, y: 44, w: 40, h: 8 })), paras: paras ? Object.fromEntries(paras) : line() };
}
// A shape stays as high as somebody made it, and its words are in its middle.
export const SHAPES = ["rect", "round", "ellipse", "triangle", "diamond", "arrow"];
export const shape = (name) => ({
  props: thing("box", { ...(name === "rect" ? {} : { "@data-shape": name }), "@data-middle": "yes", x: 38, y: 32, w: 24, h: 36, "css:background": "var(--slide-accent)", "css:color": "var(--slide-on-accent)" }),
  paras: line({ "@data-align": "center" }),
});
export const straightLine = (end = null) => ({ props: thing("line", { ...(end ? { "@data-end": end } : {}), x: 35, y: 50, w: 30 }), paras: {} });
// A picture at its own shape, at most 60 percent of the slide each way, or inside a box that waits for one.
export function picture({ src, alt = "", width, height }, into = { x: 20, y: 20, w: 60, h: 60 }) {
  const room = { w: (into.w / 100) * SLIDE.w, h: (into.h / 100) * SLIDE.h };
  const scale = Math.min(room.w / width, room.h / height, into.fill ? Infinity : 1);
  const [w, h] = [(width * scale * 100) / SLIDE.w, (height * scale * 100) / SLIDE.h];
  const round = (value) => Math.round(value * 1000) / 1000;
  return { props: { ...thing("image", { x: round(into.x + (into.w - w) / 2), y: round(into.y + (into.h - h) / 2), w: round(w), h: round(h), "@src": src, "@alt": alt }), tag: "img" } };
}

// ---- slides ----

function placeholder({ role, tag = "p", size, list, kind, middle, ...box }) {
  return { props: thing("box", { "@data-role": role, ...(middle ? { "@data-middle": "yes" } : {}), ...(kind ? {} : { "@data-fit": "shrink" }), ...percents(box), ...(size ? { "css:font-size": size + "cqw" } : {}) }), paras: kind ? {} : line({ tag, ...(list ? { "@data-list": list } : {}) }) };
}
export function newSlide(layout) {
  const places = keysFor(LAYOUTS[layout].length);
  const objs = Object.fromEntries(LAYOUTS[layout].map((box, at) => {
    const { props, ...rest } = placeholder(box);
    return [newId(), { props: { ...props, pos: places[at] }, ...rest }];
  }));
  return { props: { "@class": "slide", "@data-layout": layout }, objs, rest: "" };
}

export const isEmpty = (obj) => Boolean(obj.paras) && Object.values(obj.paras).every((para) => para.text === "");
// A new picture, film, chart or table takes the place of a box that waits for a picture, or of an empty one that is
// there for more than a title or a line.
const SMALL = /^(?:title|subtitle|number|caption|.+-heading)$/;
export const hasRoom = (node) => node?.props["@data-role"] !== undefined && node.props["@data-lock"] !== "yes" && node.props["@data-kind"] === "box" && isEmpty(node) && !SMALL.test(node.props["@data-role"]);
// The places of some pictures side by side in one room.
export function shareRoom({ x, y, w, h }, count) {
  const GAP = 2;
  const cols = count > 3 ? Math.ceil(Math.sqrt(count)) : count;
  const rows = Math.ceil(count / cols);
  const [wide, high] = [(w - GAP * (cols - 1)) / cols, (h - GAP * (rows - 1)) / rows];
  return Array.from({ length: count }, (_, at) => ({ x: x + (at % cols) * (wide + GAP), y: y + Math.floor(at / cols) * (high + GAP), w: wide, h: high, fill: true }));
}
const LIKE = { body: "left", left: "body", subtitle: "caption", caption: "subtitle" };

// Another layout for a slide: its boxes go to their new places, the ones it does not have yet are added, and
// empty ones the layout has no place for go away. Everything else stays, and so does what is locked.
export function relayout(place, slide, layout) {
  const things = inOrder(slide.objs);
  const roles = new Set(LAYOUTS[layout].map(({ role }) => role));
  const roleOf = ([, obj]) => obj.props["@data-role"];
  const isMiddle = (role) => LAYOUTS[slide.props["@data-layout"]]?.some((box) => box.role === role && box.middle);
  const used = new Set();
  const take = (role) => {
    const found = things.find((one) => roleOf(one) === role && !used.has(one[0])) ?? things.find((one) => LIKE[role] && roleOf(one) === LIKE[role] && !roles.has(LIKE[role]) && !used.has(one[0]));
    if (found) used.add(found[0]);
    return found;
  };
  const actions = [{ t: "set", ...place, props: { "@data-layout": layout } }];
  let after = things.findLast(([, obj]) => obj.props.pos !== LAST)?.[0] ?? null;
  const objs = { ...slide.objs };
  for (const box of LAYOUTS[layout]) {
    const found = take(box.role);
    if (found?.[1].props["@data-lock"] === "yes") continue;
    if (found) {
      const { x, y, w } = box;
      const high = found[1].props.h === undefined ? { "css:min-height": box.h + "%" } : { h: box.h };
      // A box that somebody centered themselves stays so.
      const middle = box.middle ? { "@data-middle": "yes" } : isMiddle(roleOf(found)) ? { "@data-middle": null } : {};
      actions.push({ t: "set", ...place, obj: found[0], props: { "@data-role": box.role, ...middle, x, y, w, ...high, "css:font-size": box.size ? box.size + "cqw" : null } });
      continue;
    }
    const id = newId();
    const { props, ...rest } = placeholder(box);
    const { pos, moves } = placeAfter(objs, after);
    for (const [one, next] of moves) {
      actions.push({ t: "set", ...place, obj: one, props: { pos: next } });
      objs[one] = { ...objs[one], props: { ...objs[one].props, pos: next } };
    }
    objs[id] = { props: { ...props, pos }, ...rest };
    actions.push({ t: "add", ...place, obj: id, value: objs[id] });
    after = id;
  }
  for (const [id, obj] of things) if (obj.props["@data-role"] && !used.has(id) && isEmpty(obj) && obj.props["@data-lock"] !== "yes") actions.push(removing({ slides: { [place.slide]: { objs } } }, { ...place, obj: id }));
  return actions;
}

// ---- copies ----

// Two with the same place stand in the order of their ids, which a copy does not have. So they get places.
function untied(map) {
  const free = inOrder(map).filter(([, node]) => node.props.pos !== LAST);
  if (free.every(([, node], at) => at === 0 || node.props.pos !== free[at - 1][1].props.pos)) return map;
  const places = keysFor(free.length);
  return { ...map, ...Object.fromEntries(free.map(([id, node], at) => [id, { ...node, props: { ...node.props, pos: places[at] } }])) };
}

// Things with new ids. What names a thing or a group in the copy names the copy's own. ids maps the old
// ones to the new ones, and more are added to it.
function copied(objs, ids, { morph }) {
  const fresh = (id) => ids.get(id) ?? ids.set(id, newId()).get(id);
  // Paragraphs, rows and columns are only known inside their own thing.
  const list = (map, change = (node) => node, names = new Map()) => Object.fromEntries(Object.entries(untied(map)).map(([id, node]) => [names.set(id, newId()).get(id), change(node)]));
  for (const [id] of objs) fresh(id);
  return objs.map(([id, obj]) => {
    const props = { ...obj.props };
    if (!morph) delete props["@data-morph"];
    for (const name of ["@data-on", "@data-group"]) if (props[name] !== undefined) props[name] = name === "@data-on" ? (ids.get(props[name]) ?? props[name]) : fresh(props[name]);
    const copy = { ...obj, props };
    if (obj.paras) copy.paras = list(obj.paras);
    if (obj.grid) {
      const names = new Map();
      const cols = list(obj.grid.cols, undefined, names);
      copy.grid = { ...obj.grid, cols, rows: list(obj.grid.rows, (row) => ({ ...row, cells: Object.fromEntries(Object.entries(row.cells).map(([col, cell]) => [names.get(col), cell])) })) };
    }
    return [ids.get(id), copy];
  });
}
export const copyThings = (objs) => copied(Object.entries(untied(Object.fromEntries(objs))), new Map(), { morph: false });

export const showsNotes = (doc) => doc.props["@data-notes"] === "shown"; // to readers
export const notesOf = (slide) => Object.entries(slide?.objs ?? {}).find(([, obj]) => obj.props["@data-kind"] === "notes") ?? null;

// A copy of a slide, and the edits that make its things the same things as the first slide's for Morph. The comments on
// a slide are about that slide, so they only go along when it was moved.
export function copySlide(place, { objs: all, ...rest }, { moved = false } = {}) {
  const id = newId();
  const slide = all ? { ...rest, objs: moved ? all : Object.fromEntries(Object.entries(all).filter(([, { props }]) => props["@data-kind"] !== "comment")) } : rest;
  const marked = Object.entries(slide.objs ?? {}).filter(([, obj]) => obj.props["@data-morph"] === undefined && obj.props.pos !== LAST).map(([obj]) => ({ t: "set", ...place, obj, props: { "@data-morph": obj } }));
  const names = new Map(marked.map(({ obj }) => [obj, obj]));
  const ids = new Map();
  const notes = notesOf(slide);
  if (notes) ids.set(notes[0], notesId(id));
  if (!slide.objs) return { id, value: slide, actions: [] };
  const objs = Object.entries(untied(slide.objs)).map(([key, obj]) => [key, names.has(key) ? { ...obj, props: { ...obj.props, "@data-morph": key } } : obj]);
  return { id, value: { ...slide, objs: Object.fromEntries(copied(objs, ids, { morph: true })) }, actions: marked };
}
