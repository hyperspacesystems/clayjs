import { isChart } from "./chart-kinds.js";
import { codec } from "./deck-codec.js";
import { LAST, inOrder, slideHtml } from "./deck-doc.js";
import { copyThings, newId, notesOf, placeAfter } from "./make.js";
import { isMedia } from "./files.js";
import { asClipboard, carriedIn, carry, joinedUp, linesIn, readCarried } from "./paste.js";
import { cellOf, colsOf, isTable, rowIds } from "./tables.js";
import { TAGS, safeMarks, safeProps, safeSlide, sourceHere } from "./trust.js";
import { filmHtml, filmOf } from "./youtube-html.js";

// Whole things and whole slides on their way through the clipboard: { kind, from, html }, where html is what they are
// saved as. How that travels is in paste.js.
const KINDS = ["things", "slides"];
// Speaker notes and comments are not for the readers of a mail, a document or another presentation that somebody
// pastes a slide in, and every page that something is pasted in can read the whole clipboard. So neither is in it: it
// only says that there were some. In the tab they come from they come along.

const shown = (slide) => inOrder(slide.objs ?? {}).filter(([, node]) => node.props.pos !== LAST);
const cellsOf = (node) => ({ rows: rowIds(node.grid).map((row) => colsOf(node.grid).map((col) => cellOf(node, { row, col }))) });
const wordsOf = (objs) => objs.flatMap(([, node]) => (node.paras ? inOrder(node.paras).map(([, para]) => para) : isTable(node) ? [cellsOf(node)] : node.text !== undefined ? [node] : []));
const isBeside = ({ props }) => [props["@src"], props["@poster"]].some((src) => src !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(src));

// kind is "things", with one slide that holds them, or "slides". from is the page that pictures with a relative
// address are beside. cut: the slides go away here. The answer is { text, html } for the clipboard, and the slides as
// they are, for this tab.
function out(kind, slides, { cut = false } = {}) {
  const { protocol, origin, pathname } = globalThis.location;
  const objs = slides.flatMap(([, slide]) => shown(slide));
  const from = /^http/.test(protocol) && objs.some(([, node]) => isBeside(node)) ? origin + pathname : null;
  const html = slides.map(([id, slide]) => slideHtml(id, { ...slide, objs: Object.fromEntries(shown(slide)) })).join("");
  const left = slides.some(([, slide]) => (cut ? shown(slide).length < Object.keys(slide.objs ?? {}).length : notesOf(slide)));
  return { ...carry({ kind, from, ...(left ? { left: cut ? "cut" : "notes" } : {}) }, { text: asClipboard(wordsOf(objs)).text, html }), slides };
}
export const thingsOut = (entries) => out("things", [["s", { props: { "@class": "slide", pos: "a" }, objs: Object.fromEntries(entries), rest: "" }]]);
export const slidesOut = (entries, options) => out("slides", entries, options);

// ---- in ----

const each = (map, make) => Object.fromEntries(Object.entries(map).map(([id, node]) => [id, make(node)]).filter(([, node]) => node));
const safeWords = ({ props, text, marks }) => ({ props: safeProps(props), text, marks: safeMarks(marks) });
// A list in a cell comes in as lines of words.
const safeCell = (cell) => safeWords(cell.text === undefined ? { props: cell.props, ...joinedUp(linesIn(cell).map(({ text, marks }) => ({ text, marks: marks ?? [] }))) } : cell);

// A list that somebody wrote by hand comes in as the lines it shows.
function safeParas(paras) {
  const made = {};
  let after = null;
  for (const [id, para] of inOrder(paras)) {
    const lines = para.text !== undefined ? [[id, safeWords(para)]] : linesIn(para).map(({ text, marks, props }) => [newId(), { props: { tag: "p", ...props }, text, marks: safeMarks(marks) }]);
    for (const [one, node] of lines) {
      made[one] = { ...node, props: { ...node.props, pos: placeAfter(made, after).pos } };
      after = one;
    }
  }
  return made;
}

function safeThing(node, from) {
  const film = filmOf(node);
  if (film) return { props: safeProps(node.props, from), html: filmHtml({ ...film, still: film.still && sourceHere(film.still, from) }) };
  const plays = isMedia(node);
  if ((node.html !== undefined && !plays) || !TAGS.test(node.props.tag)) return null;
  if (node.text !== undefined) return safeWords(node);
  const props = safeProps(node.props, from);
  if ((plays || props.tag === "img") && !props["@src"]) return null;
  if (plays) return { props, html: "" };
  if (node.paras) return { props, paras: safeParas(node.paras) };
  if (!node.grid) return { props };
  const plain = (one) => ({ props: safeProps(one.props) });
  const grid = { props: {}, cols: each(node.grid.cols, plain), rows: each(node.grid.rows, (row) => ({ ...plain(row), cells: each(row.cells, safeCell) })) };
  if (node.art === undefined) return { props, grid };
  // A drawing is markup, so this tab makes its own from the numbers: see charts.js.
  const chart = { props, grid: { ...grid, props: { "@hidden": "" } }, art: "" };
  return isChart(chart) ? chart : null;
}

// { kind, slides: [[id, slide]], lost, left, own } for what this app put in a clipboard as { text, html }, or null
// for anything else. lost is how many things could not come along. left is "notes" when the speaker notes stayed with
// the slide, and "cut" when that slide is gone there, with its notes or comments.
//   mine   what this tab put there last, which can hold what somebody wrote by hand
export function readThings(clip, { mine = null } = {}) {
  const { kind, from = null, html: written, left = null } = readCarried(clip) ?? {};
  if (!KINDS.includes(kind) || typeof written !== "string") return null;
  if (mine?.slides && carriedIn(mine.html) === carriedIn(clip.html)) return { kind, slides: mine.slides.filter(([, slide]) => slide.objs), lost: 0, own: true };
  let lost = 0;
  const safe = (node) => safeThing(node, from) ?? ((lost += 1), null);
  const slides = inOrder(codec.read('<main class="deck">' + written + "</main>").doc.slides)
    .filter(([, slide]) => slide.objs)
    .map(([id, slide]) => [id, { props: safeSlide(slide.props), objs: each(Object.fromEntries(shown(slide)), safe), rest: "" }]);
  return slides.length ? { kind, slides, lost, left } : null;
}

// The things of a clipboard as new things, a little lower and to the right when there is one there already.
export function thingsIn(slides, taken = () => false) {
  const entries = shown(slides[0][1]);
  const by = (steps) => entries.map(([id, node]) => [id, steps && node.props.x !== undefined ? { ...node, props: { ...node.props, x: node.props.x + 2 * steps, y: (node.props.y ?? 0) + 3 * steps } } : node]);
  let steps = 0;
  while (steps < 12 && by(steps).some(([, { props }]) => taken(props))) steps += 1;
  return copyThings(by(steps));
}
