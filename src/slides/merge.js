import { DRAWN_FOR, afterAll, areNotes, emptyCell, own } from "./deck-doc.js";
import { cutRuns, runsOf, stable, tidy } from "./deck-words.js";

// Two versions of one deck that started from the same one, for a host with no live room: a second tab,
// a phone or an AI agent saved the page while this tab has edits of its own. Each value, paragraph and
// thing that only one side changed is taken from that side, and typing in two places of one paragraph
// stays on both. When both changed one value, it throws: nobody's work is chosen over somebody else's.
const MAPS = new Set(["props", "people", "slides", "objs", "paras", "rows", "cols", "cells"]);
const isPlain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => a === b || stable(a) === stable(b);
const shape = (node) => Object.keys(node).sort().join();

function clash(path) {
  throw new Error("the presentation changed here and in the version that arrived, in the same place: " + path.join("/"));
}

// What a side changed in a text, as one stretch of it: base's letters from one place to another, and
// what stands there now. A letter that only looks different has changed too.
function changeOf(base, next) {
  const [before, after] = [base, next].map((words) => {
    const looks = runsOf(words).flatMap(([length, marks]) => Array(length).fill(stable(marks)));
    return looks.map((look, at) => words.text[at] + look);
  });
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  let end = 0;
  while (end < most - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return { from: start, to: before.length - end, ...part(next, start, after.length - end) };
}
const part = (words, from, to) => ({ text: words.text.slice(from, to), runs: cutRuns(runsOf(words), from, to) });

// Both changes stay when a letter that neither touched stands between them. Side by side they may be one
// thought, such as a new line that one wrote and the end that the other put on the old one.
function mergeWords(base, ours, theirs, path) {
  const [first, last] = [ours, theirs].map((side) => changeOf(base, side)).sort((a, b) => a.from - b.from);
  if (first.to >= last.from) clash(path);
  const parts = [part(base, 0, first.from), first, part(base, first.to, last.from), last, part(base, last.to, base.text.length)];
  return { text: parts.map(({ text }) => text).join(""), marks: tidy(parts.flatMap(({ runs }) => runs)) };
}

const sizeOf = ({ text, html = "" }) => (text ?? html).length;
// Enter in one place on both sides: each has the end of the line in a new paragraph, and it would be there twice.
function cutTwice(base, ours, theirs) {
  const isNew = (side) => Object.keys(side).some((id) => !Object.hasOwn(base, id));
  const isCut = (side, id) => Object.hasOwn(side, id) && sizeOf(side[id]) < sizeOf(base[id]);
  return isNew(ours) && isNew(theirs) ? Object.keys(base).find((id) => isCut(ours, id) && isCut(theirs, id)) : undefined;
}

// The drawing of a chart is made from its numbers, and made again when it shows others. So with two of them,
// either one will do.
function oneDrawing(base, ours, theirs) {
  if ([base, ours, theirs].some((node) => node.art === undefined) || same(ours.art, base.art)) return theirs;
  const { [DRAWN_FOR]: _, ...props } = theirs.props;
  const mark = own(ours.props, DRAWN_FOR);
  return { ...theirs, art: ours.art, props: mark === undefined ? props : { ...props, [DRAWN_FOR]: mark } };
}

// When each side started the notes of a slide, its notes are the lines of both, whatever they are called: those that came
// stand after ours.
function oneNotes(base, ours, other) {
  const [was, mine, theirs] = [base, ours, other].map((objs) => Object.keys(objs).find((id) => areNotes(objs[id])));
  if (was !== undefined || mine === undefined || theirs === undefined || (mine !== theirs && Object.hasOwn(other, mine))) return [base, other];
  const { [theirs]: notes, ...others } = other;
  const isNew = ([id]) => !Object.hasOwn(ours[mine].paras, id);
  const [fresh, both] = [Object.entries(notes.paras).filter(isNew), Object.entries(notes.paras).filter((line) => !isNew(line))].map(Object.fromEntries);
  return [{ ...base, [mine]: { ...ours[mine], paras: {} } }, { ...others, [mine]: { ...notes, paras: { ...both, ...afterAll(ours[mine].paras, fresh) } } }];
}

function merge(was, ours, came, key, path) {
  const [base, other] = key === "objs" && [was, ours, came].every(isPlain) ? oneNotes(was, ours, came) : [was, came];
  if (same(ours, other) || same(other, base)) return ours;
  if (same(ours, base)) return other;
  if (![base, ours, other].every(isPlain)) clash(path);
  const twice = key === "paras" ? cutTwice(base, ours, other) : undefined;
  if (twice !== undefined) clash([...path, twice]);
  const theirs = MAPS.has(key) ? other : oneDrawing(base, ours, other);
  const out = {};
  if (!MAPS.has(key)) {
    if (shape(ours) !== shape(base) || shape(theirs) !== shape(base)) clash(path);
    if (ours.text !== undefined) {
      const words = ({ text, marks }) => ({ text, marks });
      const [b, o, t] = [base, ours, theirs].map(words);
      Object.assign(out, same(o, t) || same(t, b) ? o : same(o, b) ? t : mergeWords(b, o, t, path));
    }
  }
  for (const name of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    if (Object.hasOwn(out, name)) continue;
    const next = merge(own(base, name), own(ours, name), own(theirs, name), MAPS.has(key) ? "" : name, [...path, name]);
    if (next !== undefined) out[name] = next;
  }
  return key === "grid" ? squared(out, path) : out;
}

// A row from one side has a cell for each column of the other.
function squared(grid, path) {
  const cols = Object.keys(grid.cols);
  const rows = Object.fromEntries(Object.entries(grid.rows).map(([id, row]) => {
    if (Object.entries(row.cells).some(([col, cell]) => !cols.includes(col) && (cell.text || cell.html))) clash([...path, id]);
    return [id, { ...row, cells: Object.fromEntries(cols.map((col) => [col, own(row.cells, col) ?? emptyCell()])) }];
  }));
  return { ...grid, rows };
}

export const mergeDecks = (base, ours, theirs) => merge(base, ours, theirs, "", []);
