// The deck codec for the ordered live room (src/live-room/codec.js has the contract and its laws).
// Every edit of a deck is one of these actions, with one person or many:
//   set      { t, ...place, props, was? }    named values. null takes one away. With was, a value
//            changes only where it is still what was says, which is how a step is undone.
//   type     { t, ...place, next, own?, at, del, ins, pre, post, marks?, guard? }    a splice in some
//            words. next is the paragraph its author saw after this one (spotOf gives it). own is how
//            many of the letters before the spot its author has just typed. guard: only where the
//            words to take back surely are.
//   mark     { t, ...place, next, at, words, pre, post, to, was? }    bold, a color or a link on words.
//   split    { t, ...place, next, own?, at, pre, post, into, props, back? }    Enter: what follows the spot
//            goes on to the new paragraph into. back: a join undone, so it takes its old place.
//   join     { t, ...place, from }    the paragraph from goes on the end of this one.
//   add      { t, ...place, value, before? }    a slide, a thing, a paragraph, a row or a column. before: the paragraph
//            that a pasted one stands right above, whatever a coworker put around it.
//   del      { t, ...place, was? }    was: how an add left the thing. With it, a thing goes only while it is still that,
//            so undoing the add never takes what a coworker put in it since.
//   batch    { t, actions }    several as one step.
// A place is {} for the deck, { people: true } for the names, { slide }, { slide, obj },
// { slide, obj, para }, { slide, obj, row }, { slide, obj, col } or { slide, obj, row, col }.
// The words a person reads are in WORDS, so nothing else here is on a screen.
import { declarationOk, nodes, whole } from "./deck-html.js";
import { named } from "./twins.js";
import { BOX, FIT, LOOSE, PARAGRAPH, afterAll, areNotes, attributeOk, boxNumber, boxValue, contentHtml, contentOf, emptyCell, fitsInside, inOrder, insideOf, isId, isPlainList, objectHtml, own, paragraphHtml, read, readObject, readSlide, rowsOf, slideHtml, twin, wordsOf, write } from "./deck-doc.js";
import { CONTEXT, SURE, around, changeOk, cutRuns, edgesOf, isText, isWords, locate, restyle, runsOf, splice, stable, tidy, typing, wordsOk } from "./deck-words.js";
import { keyBetween } from "./order-keys.js";

export { BREAK, marking, splitting, typing } from "./deck-words.js";
export { keyBetween, keysFor } from "./order-keys.js";

const WORDS = {
  set: "Changed look or settings",
  type: "Edited text",
  mark: "Formatted text",
  split: "Split paragraph",
  join: "Joined paragraphs",
  add: "Added",
  del: "Deleted",
  batch: "Multiple changes",
  deck: "Presentation",
  people: "Commenter names",
  slide: "Slide",
  row: "row",
  col: "column",
  things: { title: "title", subtitle: "subtitle", body: "body text", box: "text box", line: "line", image: "image", table: "table", chart: "chart", video: "video", audio: "audio", notes: "speaker notes", comment: "comment" },
  thing: "item",
};

// UTF-8 bytes, counted without TextEncoder, which some test environments lack.
function utf8(text) {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0x80) bytes += c < 0x800 || (c >= 0xd800 && c <= 0xdfff) ? 1 : 2;
  }
  return bytes;
}

// A short print of a value, so an action says what its author saw without carrying it.
export function print(value) {
  const text = stable(value);
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return "#" + (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}
const brief = (value) => (typeof value === "string" && value.length > 40 ? print(value) : value);

// ---- places ----

const DECK = "~deck";
const PEOPLE = "~people";
const PLACE = ["people", "slide", "obj", "para", "row", "col"];
const place = (action) => Object.fromEntries(PLACE.filter((key) => action[key] !== undefined).map((key) => [key, action[key]]));

function kindOf(action) {
  if (action.people !== undefined) return "people";
  if (action.slide === undefined) return "deck";
  if (action.obj === undefined) return "slide";
  if (action.para !== undefined) return "para";
  if (action.row === undefined) return action.col === undefined ? "obj" : "col";
  return action.col === undefined ? "row" : "cell";
}

// The ids of a place and of everything it is in. The last one is its own.
function chain(action) {
  const { slide, obj, para, row, col } = action;
  if (slide === undefined) return [action.people ? PEOPLE : DECK];
  if (obj === undefined) return [slide];
  const thing = slide + "/" + obj;
  const out = [slide, thing];
  if (para !== undefined) out.push(thing + "/" + para);
  if (row !== undefined) out.push(thing + "/row:" + row);
  if (col !== undefined) out.push(thing + "/col:" + col);
  if (row !== undefined && col !== undefined) out.push(thing + "/row:" + row + "/col:" + col);
  return out;
}
const keyOf = (action) => chain(action).at(-1);

function placeOf(key) {
  if (key === DECK) return {};
  if (key === PEOPLE) return { people: true };
  const [slide, obj, part, col] = key.split("/");
  const out = { slide };
  if (obj !== undefined) out.obj = obj;
  if (part?.startsWith("row:")) out.row = part.slice(4);
  else if (part?.startsWith("col:")) out.col = part.slice(4);
  else if (part !== undefined) out.para = part;
  if (col !== undefined) out.col = col.slice(4);
  return out;
}

function nodeOf(doc, action) {
  const kind = kindOf(action);
  if (kind === "deck") return doc;
  if (kind === "people") return { props: doc.people };
  const slide = own(doc.slides, action.slide);
  if (kind === "slide") return slide;
  const obj = own(slide?.objs, action.obj);
  if (kind === "obj") return obj;
  if (kind === "para") return own(obj?.paras, action.para);
  if (kind === "col") return own(obj?.grid?.cols, action.col);
  const row = own(obj?.grid?.rows, action.row);
  return kind === "row" ? row : own(row?.cells, action.col);
}

const put = (map, key, value) => {
  const next = { ...map };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
};
const mapCells = (rows, change) => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, { ...row, cells: change(row.cells, id) }]));

// Puts a node in its place, or takes it away. Everything above it is made anew and nothing is
// changed in place, so a view made earlier keeps what it showed.
function replace(doc, action, node) {
  const kind = kindOf(action);
  if (kind === "deck") doc.props = node.props;
  else if (kind === "people") doc.people = node.props;
  else if (kind === "slide") doc.slides = put(doc.slides, action.slide, node);
  else {
    const slide = doc.slides[action.slide];
    const obj = slide.objs[action.obj];
    let next = node;
    if (kind === "para") next = { ...obj, paras: put(obj.paras, action.para, node) };
    else if (kind === "row") next = { ...obj, grid: { ...obj.grid, rows: put(obj.grid.rows, action.row, node) } };
    else if (kind === "col") next = { ...obj, grid: { ...obj.grid, cols: put(obj.grid.cols, action.col, node && { props: node.props }), rows: mapCells(obj.grid.rows, (cells, row) => put(cells, action.col, node && (own(node.cells, row) ?? own(cells, action.col) ?? emptyCell()))) } };
    else if (kind === "cell") next = { ...obj, grid: { ...obj.grid, rows: put(obj.grid.rows, action.row, { ...obj.grid.rows[action.row], cells: put(obj.grid.rows[action.row].cells, action.col, node) }) } };
    doc.slides = put(doc.slides, action.slide, { ...slide, objs: put(slide.objs, action.obj, next) });
  }
}

// What a removal takes: the node, with a column's cells, which sit in the rows.
function takenBy(doc, action) {
  const node = nodeOf(doc, action);
  if (!node || kindOf(action) !== "col") return node;
  return { ...node, cells: Object.fromEntries(Object.entries(nodeOf(doc, { slide: action.slide, obj: action.obj }).grid.rows).map(([id, row]) => [id, row.cells[action.col]])) };
}
// How that is now, to tell later whether it still is. Where a line stands does not count: one that joins the lines of a
// coworker gets another place. Nor does how small the words of a box are, which a page works out by itself.
const unfitted = (node) => (own(node.props, FIT) === undefined ? node : { ...node, props: put(node.props, FIT) });
function stateOf(doc, action) {
  const node = takenBy(doc, action);
  if (!node) return node;
  if (kindOf(action) === "para") return print({ ...node, props: { ...node.props, pos: null } });
  return print(node.objs ? { ...node, objs: Object.fromEntries(Object.entries(node.objs).map(([id, obj]) => [id, unfitted(obj)])) } : unfitted(node));
}

// ---- what an action needs, makes and takes away ----

// Beside the ids of places: "slide/*" says a slide takes things, "slide/obj/*" that a thing takes
// paragraphs, "slide/obj/+" that it has rows and columns, and "key/=" that a place holds words.
const words = (action) => keyOf(action) + "/=";
const isGuarded = (action) => action.t === "del" && action.was !== undefined;
function needs(action) {
  const all = chain(action);
  const kind = kindOf(action);
  if (action.t === "batch") return net(action.actions).needs;
  if (kind === "deck" || kind === "people") return [];
  if (action.t === "type" || action.t === "mark" || action.t === "split") return [...all, words(action)];
  if (action.t === "join") return [...all, words(action), keyOf({ ...action, para: action.from }), words({ ...action, para: action.from })];
  // An undo that takes a thing back is also made when the thing is gone.
  if (isGuarded(action)) return all.slice(0, -1);
  if (action.t !== "add") return all;
  if (kind === "slide") return [];
  return [...all.slice(0, -1), all.at(-2) + (kind === "row" || kind === "col" ? "/+" : "/*")];
}
// Notes that come to a slide with notes add their lines after those, so when two people start them at once, both keep what
// they wrote.
const addsNotes = (action) => action.t === "add" && kindOf(action) === "obj" && areNotes(action.value);
const linesOf = (action) => (addsNotes(action) ? Object.keys(action.value.paras).map((para) => keyOf(action) + "/" + para) : []);
function creates(action) {
  if (action.t === "batch") return net(action.actions).creates;
  if (action.t === "add") return [keyOf(action), ...linesOf(action)];
  return action.t === "split" ? [keyOf({ ...action, para: action.into })] : [];
}
const takes = (action) => (action.t === "del" ? [keyOf(action)] : action.t === "join" ? [keyOf({ ...action, para: action.from })] : []);
// What is gone afterwards, whatever a coworker did.
function removes(action) {
  if (action.t === "batch") return net(action.actions).removes;
  return isGuarded(action) ? [] : takes(action);
}
function targets(action) {
  if (action.t === "batch") return net(action.actions).targets;
  if (action.t === "set") return Object.keys(action.props).sort().map((prop) => keyOf(action) + "#" + prop);
  return action.t === "add" || (action.t === "del" && !isGuarded(action)) ? [] : [keyOf(action)];
}

// Every id an action brings with it, for the actions after it in a batch.
function brings(action) {
  if (action.t === "split") return creates(action).flatMap((key) => [key, key + "/="]);
  if (action.t !== "add") return [];
  const key = keyOf(action);
  const inside = (id, node) => {
    const out = [id];
    if (node?.text !== undefined) out.push(id + "/=");
    if (node?.objs) out.push(id + "/*", ...Object.entries(node.objs).flatMap(([obj, one]) => inside(id + "/" + obj, one)));
    if (node?.paras) out.push(id + "/*", ...Object.entries(node.paras).flatMap(([para, one]) => inside(id + "/" + para, one)));
    if (node?.grid) out.push(id + "/+", ...Object.keys(node.grid.cols).map((col) => id + "/col:" + col), ...Object.entries(node.grid.rows).flatMap(([row, one]) => inside(id + "/row:" + row, one)));
    if (kindOf(action) !== "col" && node?.cells) out.push(...Object.entries(node.cells).flatMap(([col, one]) => inside(id + "/col:" + col, one)));
    return out;
  };
  if (kindOf(action) !== "col") return inside(key, action.value);
  const thing = keyOf({ slide: action.slide, obj: action.obj });
  return [key, ...Object.entries(action.value?.cells ?? {}).flatMap(([row, cell]) => inside(thing + "/row:" + row + "/col:" + action.col, cell))];
}

// What a batch needs, makes and takes away as one step. ok is false when its parts cannot follow
// one another: one uses what an earlier one took away, or takes away what an earlier one made.
function net(actions) {
  const [need, fresh, again, made, gone, sure, aims] = Array.from({ length: 7 }, () => new Set());
  const lost = (id) => id.split("/").some((_, at, parts) => gone.has(parts.slice(0, at + 1).join("/")));
  let ok = true;
  for (const action of actions) {
    for (const id of needs(action)) {
      if (made.has(id)) continue;
      if (lost(id)) ok = false;
      need.add(id);
    }
    for (const id of targets(action)) aims.add(id);
    for (const id of removes(action)) sure.add(id);
    for (const id of takes(action)) {
      const inside = (one) => one === id || one.startsWith(id + "/");
      if ([...fresh, ...again].some(inside)) ok = false;
      for (const one of made) if (inside(one)) made.delete(one);
      gone.add(id);
    }
    for (const id of creates(action)) {
      if (made.has(id)) ok = false;
      if (lost(id)) (aims.add(id), again.add(id));
      else fresh.add(id);
    }
    for (const id of brings(action)) made.add(id);
  }
  return { ok, needs: [...need], creates: [...fresh], removes: [...sure].filter((id) => !made.has(id)), targets: [...aims] };
}

function has(doc, id) {
  if (id === DECK || id === PEOPLE) return true;
  const sign = /\/[*+=]$/.exec(id)?.[0];
  const node = nodeOf(doc, placeOf(sign ? id.slice(0, -2) : id));
  if (!sign) return Boolean(node);
  if (sign === "/=") return node?.text !== undefined;
  return Boolean(sign === "/+" ? node?.grid : (node?.objs ?? node?.paras));
}
const notesIn = (action) => (action.t === "batch" ? action.actions : [action]).filter(addsNotes).map(keyOf);
const isFree = (doc, action, id) => !has(doc, id) || (areNotes(nodeOf(doc, placeOf(id))) && notesIn(action).includes(id));
const fits = (doc, action) => needs(action).every((id) => has(doc, id)) && creates(action).every((id) => isFree(doc, action, id));

// ---- applying ----

// A thing's inside (html), a chart's drawing (art) and a paragraph's element (tag) are set by name
// like everything else. The rest are values in props.
function valueOf(node, prop, kind) {
  if (prop === "html") return kind === "obj" ? contentHtml(node) : insideOf(node);
  if (prop === "art") return node.art ?? null;
  return own(node.props, prop) ?? null;
}
function withValue(node, prop, value, kind, id) {
  const { props } = node;
  if (prop === "art") return node.art === undefined ? node : { ...node, art: value ?? "" };
  if (prop === "html") {
    const tag = props.tag ?? "section";
    if (value === null || (kind === "slide" && node.html === undefined) || !fitsInside(tag, value)) return node;
    if (kind === "slide") return { ...node, html: value };
    return { props, ...(kind === "obj" ? contentOf(props.tag, value, id, props) : wordsOf(props.tag, value)) };
  }
  if (prop === "tag" && node.text === undefined) return node;
  const next = put(props, prop, value ?? undefined);
  if (kind === "para" && isPlainList(next)) return node;
  if (kind === "obj" && value !== null && twin(prop)) delete next[twin(prop)];
  return { ...node, props: next };
}

function set(doc, action) {
  const kind = kindOf(action);
  const before = nodeOf(doc, action);
  let node = before;
  // Left in percent and left in pixels are one value under two names.
  const changed = (prop) => Boolean(prop && action.was && Object.hasOwn(action.was, prop)) && valueOf(before, prop, kind) !== action.was[prop];
  for (const prop of Object.keys(action.props).sort()) {
    if (changed(prop) || changed(kind === "obj" && twin(prop)) || valueOf(node, prop, kind) === action.props[prop]) continue;
    node = withValue(node, prop, action.props[prop], kind, action.obj);
  }
  const props = {};
  const was = {};
  const touched = new Set(Object.keys(action.props).flatMap((prop) => [prop, ...(kind === "obj" && twin(prop) ? [twin(prop)] : [])]));
  for (const prop of [...touched].sort()) {
    const [old, now] = [valueOf(before, prop, kind), valueOf(node, prop, kind)];
    if (old === now) continue;
    props[prop] = old;
    was[prop] = now;
  }
  if (node !== before) replace(doc, action, node);
  return { t: "set", ...place(action), props, was };
}

// Takes an empty thing or line away as somebody sees it now. A coworker can be writing in it at this moment, and then
// it stays.
export const removing = (doc, where) => ({ t: "del", ...where, was: stateOf(doc, { t: "del", ...where }) });

// A place, with the paragraph that comes after it (next, null after the last one). An edit made there
// says it, so the paragraphs of a coworker's Enter can be told from the ones that were always there.
export function spotOf(doc, action) {
  const where = place(action);
  if (where.para === undefined) return where;
  const list = inOrder(nodeOf(doc, { slide: action.slide, obj: action.obj }).paras);
  return { ...where, next: list[list.findIndex(([id]) => id === action.para) + 1]?.[0] ?? null };
}

// Where a splice goes. When its words are not in its paragraph any more, somebody may have pressed
// Enter above them. Then they are in a paragraph between this one and the one its author saw after
// it, and the splice follows them there. No other paragraph is searched, whatever words it holds.
function landing(doc, action) {
  const spot = { at: action.at, del: action.del ?? action.words ?? "", pre: action.pre, post: action.post, own: action.own };
  const node = nodeOf(doc, action);
  const here = { where: place(action), node, ...locate(node.text, spot) };
  if (here.exact || action.next === undefined) return here;
  const list = inOrder(nodeOf(doc, { slide: action.slide, obj: action.obj }).paras);
  const own = list.slice(list.findIndex(([id]) => id === action.para));
  const parts = [];
  let text = "";
  for (const [para, one] of own.slice(0, action.next === null ? own.length : Math.max(0, own.findIndex(([id]) => id === action.next)))) {
    if (one.text === undefined) break;
    parts.push({ para, one, from: text.length });
    text += one.text;
  }
  if (parts.length < 2) return here;
  const far = locate(text, spot);
  // The end of one paragraph is the start of the next. A letter goes on where the one before it is.
  const follows = far.exact ? action.own > 0 : far.follows > 0;
  const { para, one, from } = parts.findLast((part) => part.from < far.at + (follows ? 0 : 1));
  // A few letters that still stand around it are not enough to move an edit to another paragraph.
  if (para === action.para || (far.score < SURE && !far.exact) || far.at + far.cut > from + one.text.length) return here;
  return { ...far, where: { ...place(action), para }, node: one, at: far.at - from };
}

function type(doc, action) {
  const { where, node, at, cut, exact, score } = landing(doc, action);
  // An undo changes nothing when what it would take back is not surely the same words.
  if (action.guard && !exact && !(cut === action.del.length && score >= SURE)) return { ...typing(node.text, at, 0, "", spotOf(doc, where)), guard: true };
  const { next, gone } = splice(node, at, cut, action.ins, action.marks);
  replace(doc, where, { ...node, ...next });
  return { ...typing(next.text, at, action.ins.length, gone.text, spotOf(doc, where), tidy(gone.marks)), guard: true };
}

// The words a mark goes on as they are now, with its looks cut to them. A coworker may have typed
// between them. length is 0 when they are gone.
const FEW = 16;
function marked(doc, action) {
  const { where, node, at, cut } = landing(doc, action);
  const { words, to, was } = action;
  if (cut === words.length) return { where, node, at, length: cut, to, was };
  const lists = [to, was ?? []];
  if (lists.some((runs) => runs.length > FEW)) return { where, node, at, length: 0, to: [], was };
  const ends = lists.map((runs) => runs.map(((sum) => ([n]) => (sum += n))(0)));
  const edges = [...new Set([0, words.length, ...ends.flat()])].sort((a, b) => a - b);
  const places = edgesOf(node.text, action, edges);
  if (!places) return { where, node, at, length: 0, to: [], was };
  const placeAt = new Map(edges.map((edge, n) => [edge, places[n]]));
  const moved = (runs, list) => runs.map(([, look], n) => [placeAt.get(list[n]) - placeAt.get(list[n - 1] ?? 0), look]).filter(([n]) => n > 0);
  return { where, node, at: places[0], length: places.at(-1) - places[0], to: moved(to, ends[0]), was: was && moved(was, ends[1]) };
}

function mark(doc, action) {
  const { where, node, at, length, to, was } = marked(doc, action);
  const { marks, back, left } = restyle(node, at, length, to, was);
  if (length) replace(doc, where, { ...node, marks });
  return { t: "mark", ...spotOf(doc, where), at, words: node.text.slice(at, at + length), ...around(node.text, at, length), to: length ? back : [], was: length ? left : [] };
}

// The place of a line that comes right after another one, or right before it: the one its author's tab gave it, unless a
// coworker's edit put something else there.
function beside(doc, { slide, obj, para }, wanted, { before = false } = {}) {
  const list = inOrder(nodeOf(doc, { slide, obj }).paras);
  const at = list.findIndex(([id]) => id === para) + (before ? 0 : 1);
  const [from, to] = [list[at - 1], list[at]].map((one) => one?.[1].props.pos ?? null);
  return (from === null || from < wanted) && (to === null || wanted < to) ? wanted : (keyBetween(from, to) ?? wanted);
}

function split(doc, action) {
  const { where, node, at: found } = landing(doc, action);
  // Enter at the end of a paragraph starts an empty one, whatever a coworker is typing there.
  const at = action.post === "" && action.at > 0 ? node.text.length : found;
  const runs = runsOf(node);
  // A paragraph that comes back goes where it was, unless a coworker's Enter moved what it follows.
  const pos = action.back && where.para === action.para ? action.props.pos : beside(doc, where, action.props.pos);
  replace(doc, where, { ...node, text: node.text.slice(0, at), marks: tidy(cutRuns(runs, 0, at)) });
  replace(doc, { ...where, para: action.into }, { props: { ...action.props, pos }, text: node.text.slice(at), marks: tidy(cutRuns(runs, at, node.text.length)) });
  return { t: "join", ...where, from: action.into };
}

function join(doc, action) {
  const node = nodeOf(doc, action);
  const from = { ...place(action), para: action.from };
  const gone = nodeOf(doc, from);
  const text = node.text + gone.text;
  replace(doc, action, { ...node, text, marks: tidy([...runsOf(node), ...runsOf(gone)]) });
  replace(doc, from, undefined);
  return { t: "split", ...spotOf(doc, action), at: node.text.length, ...around(text, node.text.length), into: action.from, props: gone.props, back: true };
}

function add(doc, action) {
  let { value } = action;
  if (kindOf(action) === "row") {
    const { cols } = nodeOf(doc, { slide: action.slide, obj: action.obj }).grid;
    value = { ...value, cells: Object.fromEntries(Object.keys(cols).map((col) => [col, own(value.cells, col) ?? emptyCell()])) };
  }
  if (addsNotes(action)) {
    const notes = nodeOf(doc, action);
    const lines = notes ? afterAll(notes.paras, value.paras) : value.paras;
    replace(doc, action, { ...(notes ?? value), paras: { ...notes?.paras, ...lines } });
    // Each line goes back by itself, and then the notes, when nothing is left in them.
    const back = Object.keys(lines).map((para) => ({ t: "del", ...place(action), para, was: stateOf(doc, { ...place(action), para }) }));
    if (!notes) back.push({ t: "del", ...place(action), was: print({ ...value, paras: {} }) });
    return back.length > 1 ? { t: "batch", actions: back } : (back[0] ?? NOTHING);
  }
  const next = { ...place(action), para: action.before };
  if (action.before && nodeOf(doc, next)) value = { ...value, props: { ...value.props, pos: beside(doc, next, value.props.pos, { before: true }) } };
  replace(doc, action, value);
  return { t: "del", ...place(action), was: stateOf(doc, action) };
}

const NOTHING = { t: "set", props: {} };
function del(doc, action) {
  const value = takenBy(doc, action);
  if (isGuarded(action) && stateOf(doc, action) !== action.was) return NOTHING;
  replace(doc, action, undefined);
  return { t: "add", ...place(action), value };
}

// A thing the step added goes away whole, so what the step did inside it needs no undo of its own. A
// split and a join in a new paragraph do: they also make or take away the one beside it. Of notes only the lines they
// came with go.
function batch(doc, action) {
  const back = [];
  for (const one of action.actions) {
    // What a guarded removal left in its place stays there.
    if (!fits(doc, one)) continue;
    const undo = act(doc, one);
    const undos = undo.t === "batch" ? undo.actions : [undo];
    // Words can land in another paragraph than the one they were typed in.
    const touched = [keyOf(one), ...undos.map(keyOf), ...creates(one), ...removes(one)];
    // Words that a line took from another one go back there with what was done to them since.
    // Notes go only when their lines are gone, so each line in them has its own undo.
    const whole = (made) => made.t === "del" && !areNotes(nodeOf(doc, made));
    const goes = (id) => !back.some((one) => one.t === "split" && keyOf(one) === id) && back.some((made) => whole(made) && (id + "/").startsWith(keyOf(made) + "/"));
    if (!touched.every(goes)) back.unshift(...undos);
  }
  const now = { ...doc };
  const actions = back.map((one) => {
    const next = one.t === "del" ? { ...one, was: stateOf(now, one) ?? one.was } : one;
    if (fits(now, next)) act(now, next);
    return next;
  });
  return { t: "batch", actions };
}

const ACTS = { set, type, mark, split, join, add, del, batch };
// Applies an action that fits, and gives the action that takes it back.
const act = (doc, action) => ACTS[action.t](doc, action);

// ---- what the author saw, and what changed since ----

const same = (a, b) => stable(a) === stable(b);
// Runs over a batch's parts, each on the deck as the parts before it leave it.
function overParts(doc, action, each) {
  const now = { ...doc };
  return action.actions.map((one, at) => {
    const out = each(now, one, at);
    if (fits(now, one)) act(now, one);
    return out;
  });
}

function seen(doc, action) {
  if (action.t === "batch") return overParts(doc, action, seen);
  const node = nodeOf(doc, action);
  if (action.t === "set") return Object.keys(action.props).sort().map((prop) => (node ? brief(valueOf(node, prop, kindOf(action))) : null));
  if (action.t === "del") return isGuarded(action) ? null : (stateOf(doc, action) ?? null);
  if (node?.text === undefined || (action.t !== "type" && action.t !== "mark")) return null;
  const { at, cut, exact, node: found } = landing(doc, action);
  if (action.t === "type") return exact ? "=" : print(found.text);
  return print([exact, cutRuns(runsOf(found), at, at + cut)]);
}

// The values that are not what the author's tab showed, for bringing edits back after a room was
// lost. Edits in a live room are never asked about: they apply in the room's order.
function conflicts(doc, action, saw) {
  if (action.t === "batch") return overParts(doc, action, (now, one, at) => conflicts(now, one, saw?.[at] ?? null).map(([target, value]) => [target, value, at])).flat();
  const now = seen(doc, action);
  if (action.t === "set") return targets(action).flatMap((target, at) => (saw && same(now[at], saw[at]) ? [] : [[target, now[at]]]));
  return (action.t === "type" || action.t === "mark") && !same(now, saw) ? [[keyOf(action), now]] : [];
}

function review(action, saw, cells) {
  if (action.t === "batch") return action.actions.map((one, at) => review(one, saw?.[at] ?? null, cells.filter((cell) => cell[2] === at)));
  if (action.t !== "set") return cells.length ? cells[0][1] : (saw ?? null);
  const now = new Map(cells.map(([target, value]) => [target, value]));
  return targets(action).map((target, at) => (now.has(target) ? now.get(target) : (saw?.[at] ?? null)));
}

// The words in a place, each with the id of what holds them.
function wordsIn(key, node) {
  if (!node) return [];
  if (node.text !== undefined) return node.text ? [[key, node.text]] : [];
  const parts = node.objs ?? node.paras ?? {};
  const cells = node.grid ? rowsOf(node.grid).flatMap(([row, { cells: list }]) => Object.entries(list).flatMap(([col, cell]) => wordsIn(key + "/row:" + row + "/col:" + col, cell))) : Object.entries(node.cells ?? {}).flatMap(([, cell]) => wordsIn(key, cell));
  return [...inOrder(parts).flatMap(([id, one]) => wordsIn(key + "/" + id, one)), ...cells];
}

const MANY = 500;
// What a removal takes away that its author did not see: the words in it now, when it is not what
// they saw, or what the add it undoes had left.
function unseen(doc, action, saw) {
  if (action.t === "batch") return overParts(doc, action, (now, one, at) => unseen(now, one, saw?.[at] ?? null)).flat().slice(0, MANY);
  if (action.t !== "del") return [];
  const node = takenBy(doc, action);
  if (!node || stateOf(doc, action) === (action.was ?? saw)) return [];
  const found = wordsIn(keyOf(action), node).slice(0, MANY);
  return found.length ? found : [[keyOf(action), null]];
}

function holds(doc, action) {
  if (action.t === "batch") return action.actions.every((one) => holds(doc, one));
  if (action.t === "add" || action.t === "split") return creates(action).every((id) => has(doc, id));
  const node = nodeOf(doc, action);
  if (isGuarded(action)) return stateOf(doc, action) !== action.was;
  if (action.t === "set") return Boolean(node) && Object.keys(action.props).length > 0 && Object.entries(action.props).every(([prop, value]) => valueOf(node, prop, kindOf(action)) === value);
  if (action.t !== "mark" || node?.text === undefined || !action.words) return false;
  const { node: found, at, length, to, was } = marked(doc, action);
  return length > 0 && same(restyle(found, at, length, to, was).marks, found.marks);
}

// ---- what a well-formed action is ----

const only = (value, keys) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
// HTML as the reader has it: with "\n" for the end of a line.
const isMarkup = (value) => isText(value) && !value.includes("\r");
const isPlace = (value) => isText(value) && value.length > 0 && value.length <= 256;
const TAG = { para: PARAGRAPH, cell: /^t[dh]$/ };

function propOk(kind, key, value) {
  if (kind === "people") return isId(key) && (value === null || (isText(value) && value !== "" && value === value.trim()));
  if (key === "part") return kind === "row" && (value === null || value === "head" || value === "foot");
  if (key === "above") return (kind === "slide" || kind === "obj" || kind === "para") && (value === null || (isMarkup(value) && value !== "" && value === whole(value).trim() && nodes(value).every((node) => node.type === "aside" || !node.raw.trim())));
  if (key === "pos") return kind !== "deck" && kind !== "cell" && isPlace(value);
  if (key === "tag") return Object.hasOwn(TAG, kind) && isText(value) && TAG[kind].test(value);
  if (key === "art") return kind === "obj" && isMarkup(value) && whole(value).trim() === value;
  if (key === "html") return ["slide", "obj", "para", "cell"].includes(kind) && isMarkup(value);
  if (Object.hasOwn(BOX, key)) return kind === "obj" && (value === null || boxNumber(value));
  if (key.startsWith("@")) return attributeOk(key) && (value === null || isText(value));
  if (!key.startsWith("css:")) return false;
  const name = key.slice(4);
  return value === null || (isText(value) && declarationOk(name, value) && !(kind === "obj" && twin(key) && boxValue(name, value) !== null));
}
const propsOk = (kind, props) => only(props, Object.keys(props ?? {})) && Object.entries(props).every(([key, value]) => propOk(kind, key, value));

// What an add brings is well formed when the reader makes the same of its HTML.
const MADE = {
  slide: (id, value) => [slideHtml(id, value), (node) => readSlide(node, id)],
  obj: (id, value) => [objectHtml(id, value), (node) => readObject(node, id)],
  para: (id, value) => [paragraphHtml(id, value), (node) => Object.values(contentOf("div", node.raw).paras ?? {})[0]],
};
const cellOk = (cell) => only(cell, ["props", "text", "marks", "html"]) && propsOk("cell", cell.props) && TAG.cell.test(cell.props.tag) && (cell.html === undefined ? wordsOk(cell) : cell.text === undefined && isMarkup(cell.html) && whole(cell.html) === cell.html && wordsOf("td", cell.html).html === cell.html);
function valueOk(action) {
  const kind = kindOf(action);
  const { value } = action;
  if (!value?.props || !isPlace(value.props.pos)) return false;
  if (kind === "row" || kind === "col") return only(value, ["props", "cells"]) && propsOk(kind, value.props) && only(value.cells, Object.keys(value.cells ?? {})) && Object.entries(value.cells).every(([id, cell]) => isId(id) && cellOk(cell));
  const { above, ...props } = value.props;
  if (LOOSE.has(props.tag) || (above !== undefined && !(above && propOk(kind, "above", above)))) return false;
  try {
    const [html, reader] = MADE[kind](action[kind], value);
    const [node, more] = nodes(html);
    if (more || node?.type !== "element" || !isMarkup(html)) return false;
    const back = reader(node);
    return same({ ...back, props: { ...back.props, pos: props.pos } }, { ...value, props });
  } catch {
    return false;
  }
}

const PLACES = { set: ["deck", "people", "slide", "obj", "para", "row", "col", "cell"], type: ["obj", "para", "cell"], mark: ["obj", "para", "cell"], split: ["para"], join: ["para"], add: ["slide", "obj", "para", "row", "col"], del: ["slide", "obj", "para", "row", "col"], batch: ["deck"] };
const FIELDS = { set: ["props", "was"], type: ["next", "own", "at", "del", "ins", "pre", "post", "marks", "guard"], mark: ["next", "at", "words", "pre", "post", "to", "was"], split: ["next", "own", "at", "pre", "post", "into", "props", "back"], join: ["from"], add: ["value", "before"], del: ["was"], batch: ["actions"] };
const flag = (value) => value === undefined || value === true;
const sideOk = (text) => isText(text) && text.length <= CONTEXT;
const spotOk = (action) => Number.isInteger(action.at) && action.at >= 0 && sideOk(action.pre) && sideOk(action.post) && (action.own === undefined || (Number.isInteger(action.own) && action.own > 0)) && (action.next === undefined || (kindOf(action) === "para" && (action.next === null || isId(action.next))));
const RULES = {
  set: (action) => propsOk(kindOf(action), action.props) && (action.was === undefined || (only(action.was, Object.keys(action.props)) && Object.values(action.was).every((value) => value === null || isText(value) || typeof value === "number"))),
  type: (action) => spotOk(action) && isText(action.del) && isWords(action.ins) && flag(action.guard) && (action.marks === undefined || wordsOk({ text: action.ins, marks: action.marks })),
  mark: (action) => spotOk(action) && isText(action.words) && changeOk(action.to, action.words) && (action.was === undefined || changeOk(action.was, action.words)),
  split: (action) => spotOk(action) && isId(action.into) && action.into !== action.para && flag(action.back) && propsOk("para", action.props) && isPlace(action.props.pos) && isText(action.props.tag) && action.props.html === undefined && !Object.values(action.props).includes(null),
  join: (action) => isId(action.from) && action.from !== action.para,
  add: (action) => (action.before === undefined || (kindOf(action) === "para" && isId(action.before))) && valueOk(action),
  del: (action) => action.was === undefined || isText(action.was),
  batch: ({ actions }) => Array.isArray(actions) && actions.length > 0 && actions.every((one) => one?.t !== "batch" && validate(one) && !(one.t === "set" && one.props.html !== undefined)) && net(actions).ok,
};
function validate(action) {
  if (!only(action, Object.keys(action ?? {})) || !Object.hasOwn(RULES, action.t) || !only(action, ["t", ...PLACE, ...FIELDS[action.t]])) return false;
  if (action.people !== undefined && action.people !== true) return false;
  if (PLACE.slice(1).some((key) => action[key] !== undefined && !isId(action[key]))) return false;
  if (keyOf(place(action)) !== keyOf(placeOf(keyOf(action))) || Object.keys(place(action)).length !== Object.keys(placeOf(keyOf(action))).length) return false;
  return PLACES[action.t].includes(kindOf(action)) && RULES[action.t](action);
}

// ---- saying what an action did ----

const short = (value) => (typeof value === "string" && value.length > 200 ? value.slice(0, 200) + "…" : value);
function nameOf(doc, action) {
  const kind = kindOf(action);
  if (kind === "deck" || kind === "people") return WORDS[kind];
  const order = (map, id) => inOrder(map ?? {}).findIndex(([key]) => key === id) + 1 || "";
  const out = [(WORDS.slide + " " + order(doc?.slides, action.slide)).trim()];
  const obj = action.obj === undefined ? null : (nodeOf(doc ?? {}, { slide: action.slide, obj: action.obj }) ?? (action.t === "add" && kind === "obj" ? action.value : null));
  if (action.obj !== undefined) out.push(WORDS.things[obj?.props["@data-role"]] ?? WORDS.things[obj?.props["@data-kind"]] ?? WORDS.things[obj?.props.tag === "img" ? "image" : obj?.props.tag] ?? WORDS.thing);
  if (action.row !== undefined) out.push((WORDS.row + " " + order(obj?.grid?.rows, action.row)).trim());
  if (action.col !== undefined) out.push((WORDS.col + " " + order(obj?.grid?.cols, action.col)).trim());
  return out.join(", ");
}
const said = (key, node) => wordsIn(key, node).map(([, text]) => text).join(" ");

function describe(action, doc) {
  if (action.t === "batch") return { title: WORDS.batch, cells: overParts(doc, action, (now, one) => describe(one, now).cells).flat() };
  const target = keyOf(action);
  const label = nameOf(doc, action);
  if (action.t === "set") return { title: WORDS.set, cells: targets(action).map((one) => ({ target: one, label: label + ", " + one.slice(one.indexOf("#") + 1).replace(/^(?:@data-|@|css:)/, ""), stored: short(action.props[one.slice(one.indexOf("#") + 1)] ?? "") })) };
  const stored = { type: action.ins, mark: action.words, add: said(target, action.value) }[action.t] ?? "";
  return { title: WORDS[action.t], cells: [{ target, label, stored: short(stored) }] };
}

function current(doc, target) {
  const hash = target.indexOf("#");
  const key = hash < 0 ? target : target.slice(0, hash);
  const node = nodeOf(doc, placeOf(key));
  if (!node) return null;
  return short(hash < 0 ? said(key, node) : valueOf(node, target.slice(hash + 1), kindOf(placeOf(key))));
}

// ---- the codec ----

// An action travels in frames of at most 128 operations. One operation for this many bytes keeps a
// frame under the 64 KiB a host takes, even when every byte is escaped once more.
const OP_BYTES = 224;
const size = (action) => utf8(JSON.stringify(action));
// A text in count pieces that are as long as one another once they are sent.
function evenly(text, count) {
  const all = utf8(JSON.stringify(text));
  const out = [];
  let [from, sent] = [0, 0];
  for (let i = 0; i < text.length && out.length < count - 1; i++) {
    const c = text.charCodeAt(i);
    sent += c === 0x22 || c === 0x5c || (c >= 0xd800 && c <= 0xdfff) || (c >= 0x80 && c < 0x800) ? 2 : c < 0x80 ? 1 : 3;
    if (sent < ((out.length + 1) * all) / count || (c >= 0xd800 && c <= 0xdbff)) continue;
    out.push(text.slice(from, i + 1));
    from = i + 1;
  }
  while (out.length < count - 1) out.push("");
  return [...out, text.slice(from)];
}
const ops = (action) => Math.max(1, targets(action).length, Math.ceil(size(action) / OP_BYTES));

export const codec = {
  name: "deck",
  version: 1,
  room: "ordered-room:deck",
  read,
  write,
  named,
  docBytes: (doc) => utf8(write(doc, null)),
  validate,
  apply: (doc, action) => (fits(doc, action) ? { out: "applied", inverse: act(doc, action) } : { out: "refused", inverse: null }),
  size,
  ops,
  // Any action can be large (a picture kept in the file), so its text is cut into pieces.
  split({ action, saw, reviewed }, { opsPerFrame }) {
    const text = JSON.stringify([action, saw ?? null, reviewed ?? null]);
    const total = ops(action);
    const parts = evenly(text, Math.ceil(total / opsPerFrame)).map((piece, at) => ({ text: piece, n: Math.min(opsPerFrame, total - at * opsPerFrame) }));
    const bare = { t: action.t, ...place(action), ...{ set: { props: {} }, batch: { actions: [] } }[action.t] };
    return { head: { action: bare, saw: saw && true, reviewed: reviewed && true }, parts };
  },
  assemble(head, parts) {
    const [action, saw, reviewed] = JSON.parse(parts.map((part) => part.text).join(""));
    return { action, saw: head.saw && saw, reviewed: head.reviewed && reviewed };
  },
  partOps: (part) => part.n,
  targets,
  creates,
  needs,
  removes,
  has,
  seen,
  fits,
  conflicts,
  unseen,
  review,
  holds,
  describe,
  current,
  preview(doc, actions) {
    const next = { ...doc };
    for (const action of actions) if (fits(next, action)) act(next, action);
    return next;
  },
};
