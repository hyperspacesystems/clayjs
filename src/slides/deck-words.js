// Words and how they look, for the deck codec: the inside of a paragraph or of a table cell.
//   text    the characters. A line break is one character, U+2028.
//   marks   [[length, { name: value }], ...] over the whole text, or [] when nothing is marked.
//           b, i, u, s, code, kbd, sub, sup, small and mark hold "". a holds a link's address and
//           a:name another attribute of the link. css:name holds a style declaration, and class the
//           class of a span.
// Typing travels as a splice with the characters on both sides of its spot, so it finds its spot
// again after a coworker's typing moved it.
import { UNKNOWN, byStyle, declarationOk, declarations, decode, encodeAttribute, encodeText, nodes } from "./deck-html.js";

export const BREAK = "\u2028";
// How many characters on each side of its spot an edit carries.
export const CONTEXT = 12;
const PLAIN = ["b", "i", "u", "s", "code", "kbd", "sub", "sup", "small", "mark"];
export const TAGS = { ...Object.fromEntries(PLAIN.map((name) => [name, name])), strong: "b", em: "i", strike: "s", del: "s" };
const LINK = /^a:[a-z][a-z0-9-]*$/;

export const isText = (value) => typeof value === "string" && !/\p{Surrogate}/u.test(value);
// Words are what a person sees. A character only its name is known of (&nosuchname;) is not among them, and neither is a
// line feed: a page gives the same one for a line break somebody typed and for the end of a line in the file.
export const isWords = (value) => isText(value) && !value.includes(UNKNOWN) && !value.includes("\n");

export function stable(value) {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (!value || typeof value !== "object") return JSON.stringify(value ?? null);
  return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + stable(value[key])).join(",") + "}";
}

const markOk = (name, value) => {
  if (PLAIN.includes(name)) return value === "";
  if (name === "a" || name === "class" || LINK.test(name)) return isText(value);
  return name.startsWith("css:") && isText(value) && declarationOk(name.slice(4), value);
};
const looksOk = (marks) => Object.entries(marks).every(([name, value]) => markOk(name, value)) && (marks.a !== undefined || !Object.keys(marks).some((name) => LINK.test(name)));

// ---- marks ----

// The marks of a text as one exact list: no empty run, no two alike side by side, and none at all
// when nothing is marked.
export function tidy(runs) {
  const out = [];
  for (const [length, marks] of runs) {
    if (!length) continue;
    if (out.length && stable(out.at(-1)[1]) === stable(marks)) out[out.length - 1] = [out.at(-1)[0] + length, marks];
    else out.push([length, marks]);
  }
  return out.every(([, marks]) => !Object.keys(marks).length) ? [] : out;
}
export const runsOf = ({ text, marks }) => (marks.length || !text ? marks : [[text.length, {}]]);

export function cutRuns(runs, from, to) {
  const out = [];
  let at = 0;
  for (const [length, marks] of runs) {
    const a = Math.max(from, at);
    const b = Math.min(to, at + length);
    if (b > a) out.push([b - a, marks]);
    at += length;
  }
  return out;
}

const inPair = (text, at) => at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]) && /[\udc00-\udfff]/.test(text[at]);
// The runs go over the whole text and none ends in the middle of an emoji.
function covers(runs, text) {
  let at = 0;
  return runs.every(([length]) => !inPair(text, (at += length))) && at === text.length;
}
const runOk = (run) => Array.isArray(run) && run.length === 2 && Number.isInteger(run[0]) && run[0] > 0 && Boolean(run[1]) && typeof run[1] === "object" && !Array.isArray(run[1]);
export const wordsOk = ({ text, marks }) => isWords(text) && Array.isArray(marks) && marks.every((run) => runOk(run) && looksOk(run[1])) && (!marks.length || covers(marks, text)) && stable(tidy(marks)) === stable(marks);
// Marks to put on or to take off (null) over some words.
export const changeOk = (runs, text) => Array.isArray(runs) && runs.every((run) => runOk(run) && Object.entries(run[1]).every(([name, value]) => (value === null ? PLAIN.includes(name) || name === "a" || name === "class" || LINK.test(name) || name.startsWith("css:") : markOk(name, value)))) && covers(runs, text);

// ---- reading and writing ----

// A paragraph is read as words only when the same words written again look the same. What marks a box
// around words (a class, a background, a link) is lost when two such boxes become one, or when one
// inside another becomes flat. A color or a size only styles letters.
const LETTERS = /^css:(?:color|font(?:-.*)?|letter-spacing|word-spacing|line-height|text-transform)$/;
const RELATIVE = /\d(?:em|ex|ch|lh|cap|ic|%)|smaller|larger|bolder|lighter/i;
const isBox = (name) => !PLAIN.includes(name) && !LETTERS.test(name);
const fused = (own, before) => (own.a === undefined ? Object.keys(own).some((name) => isBox(name) && own[name] === before[name]) : stable(own) === stable(before));
const flattened = (own, outer) => Object.keys(own).some((name) => outer[name] !== undefined && (isBox(name) || RELATIVE.test(own[name])));

// Words this deep in marks are kept as they were written.
const DEEP = 32;

function scan(html, look, depth = 0) {
  let text = "";
  let before = {};
  const runs = [];
  const put = (more) => {
    text += more;
    if (more) runs.push([more.length, look]);
    before = {};
  };
  for (const node of nodes(html)) {
    if (node.type === "text") {
      const words = decode(node.raw).replaceAll("\n", BREAK);
      if (!isWords(words)) return null;
      put(words);
    } else if (node.tag === "br" && !node.attrs.size) put(BREAK);
    else {
      const own = node.type === "element" && depth < DEEP ? lookOf(node) : null;
      if (!own || fused(own, before) || flattened(own, look)) return null;
      const inside = scan(node.inner, { ...look, ...own }, depth + 1);
      // A colored dot or a bar is a box with no words in it.
      if (!inside || (!inside.text && Object.keys(own).some(isBox))) return null;
      text += inside.text;
      runs.push(...inside.runs);
      if (inside.text) before = own;
    }
  }
  return { text, runs };
}

// The inside of a paragraph as words, or null when it holds something that is not words, or a label
// that would be written as several.
const boxesIn = (html) => (html.match(/<(?:a|span|code|kbd|mark)\b/gi) ?? []).length;
export function readWords(html) {
  const found = scan(html, {});
  const words = found && { text: found.text, marks: tidy(found.runs) };
  return words && boxesIn(wordsHtml(words)) > boxesIn(html) ? null : words;
}

function lookOf({ tag, attrs }) {
  const names = [...attrs.keys()];
  if (Object.hasOwn(TAGS, tag)) return names.length ? null : { [TAGS[tag]]: "" };
  if (tag === "span") {
    if (names.some((name) => name !== "style" && name !== "class")) return null;
    return { ...(attrs.has("class") ? { class: attrs.get("class") } : {}), ...Object.fromEntries(declarations(attrs.get("style") ?? "").map(([name, value]) => ["css:" + name, value])) };
  }
  if (tag !== "a" || !attrs.has("href")) return null;
  const look = Object.fromEntries([...attrs].map(([name, value]) => [name === "href" ? "a" : "a:" + name, value]));
  return looksOk(look) ? look : null;
}

// Runs are [words, look] here. The words side by side that get the same tag are put in one element,
// with what is inside it written by inside.
function wrapped(runs, tagOf, inside) {
  let out = "";
  for (let from = 0, to; from < runs.length; from = to) {
    const tag = tagOf(runs[from][1]);
    for (to = from + 1; to < runs.length && tagOf(runs[to][1]) === tag; ) to++;
    const html = inside(runs.slice(from, to));
    out += tag ? "<" + tag + ">" + html + "</" + /^[a-z]+/.exec(tag)[0] + ">" : html;
  }
  return out;
}
const plain = (runs, at = 0) => (at === PLAIN.length ? encodeText(runs.map(([text]) => text).join("")).replaceAll(BREAK, "<br>") : wrapped(runs, (look) => (look[PLAIN[at]] === undefined ? "" : PLAIN[at]), (some) => plain(some, at + 1)));

const spanOf = (look) => Object.keys(look).filter((name) => name === "class" || name.startsWith("css:"));
// What words side by side share is said once, around all of them, so a label with a colored word in it
// stays one label.
function spans(runs) {
  let out = "";
  for (let from = 0, to; from < runs.length; from = to) {
    let shared = spanOf(runs[from][1]);
    const look = runs[from][1];
    for (to = from + 1; to < runs.length; to++) {
      const next = shared.length ? shared.filter((name) => runs[to][1][name] === look[name]) : spanOf(runs[to][1]);
      if (Boolean(next.length) !== Boolean(shared.length)) break;
      shared = next.length ? next : shared;
    }
    const some = runs.slice(from, to);
    if (!shared.length) {
      out += plain(some);
      continue;
    }
    const style = shared.filter((name) => name !== "class").map((name) => name.slice(4)).sort(byStyle).map((name) => name + ":" + look["css:" + name]).join(";");
    const inside = some.map(([text, own]) => [text, Object.fromEntries(Object.entries(own).filter(([name]) => !shared.includes(name)))]);
    out += "<span" + (shared.includes("class") ? ' class="' + encodeAttribute(look.class) + '"' : "") + (style ? ' style="' + encodeAttribute(style) + '"' : "") + ">" + spans(inside) + "</span>";
  }
  return out;
}
const linkOf = (look) => (look.a === undefined ? "" : 'a href="' + encodeAttribute(look.a) + '"' + Object.keys(look).filter((name) => LINK.test(name)).sort().map((name) => " " + name.slice(2) + '="' + encodeAttribute(look[name]) + '"').join(""));

export function wordsHtml(words) {
  let at = 0;
  return wrapped(runsOf(words).map(([length, look]) => [words.text.slice(at, (at += length)), look]), linkOf, spans);
}

// ---- finding a spot again ----

function starts(text, needle) {
  const hits = [];
  if (!needle) return hits;
  // A long run of one letter is found at every place in a longer one, so the looking has an end.
  for (let i = text.indexOf(needle); i !== -1 && hits.length * needle.length < 1e7; i = text.indexOf(needle, i + 1)) hits.push(i);
  return hits;
}
const inWord = (a, b) => /[\p{L}\p{N}]/u.test(a ?? "") && /[\p{L}\p{N}]/u.test(b ?? "");
const nearest = (hits, at) => hits.reduce((best, hit) => (best === -1 || Math.abs(hit - at) < Math.abs(best - at) ? hit : best), -1);

// This many characters that still stand around a spot say that it is the same spot.
export const SURE = 8;

// Where { at, del, pre, post, own } goes in the text as it is now. exact: the characters its author had
// around the spot are still together. Otherwise it goes where most of them still are, and with too few
// left, to the same distance from the start. own says how many of the letters before the spot its
// author has just typed: the next letter goes right after them, also when somebody else types at the
// same spot, so two words stay two words. Words are taken out only when what stood beside them still
// does, so a letter two people deleted at once does not take another one along, and never out of the
// middle of another word. The start and the end of the text stand around a spot too, because a short
// title has few letters.
export function locate(text, { at, del, pre, post, own = 0 }) {
  const around = pre.length + post.length;
  const here = { at, cut: del.length, exact: true, score: around };
  if (at >= pre.length && text.startsWith(pre + del + post, at - pre.length) && at + del.length <= text.length && !inPair(text, at)) return here;
  const found = nearest(starts(text, pre + del + post), at - pre.length);
  if (found !== -1) return { ...here, at: found + pre.length };
  const mine = Math.min(own, pre.length);
  const splitsWord = (from, to) => (inWord(text[from - 1], del[0]) && !inWord(pre.at(-1), del[0])) || (inWord(del.at(-1), text[to]) && !inWord(del.at(-1), post[0]));
  const best = (spots, cut, enough) => {
    let top = null;
    for (const spot of spots) {
      if (inPair(text, spot) || (cut && splitsWord(spot, spot + cut))) continue;
      let before = 0;
      let after = 0;
      while (before < pre.length && before < spot && pre.at(-1 - before) === text[spot - 1 - before]) before++;
      while (after < post.length && post[after] === text[spot + cut + after]) after++;
      const edges = (before === pre.length && before === spot ? CONTEXT - before : 0) + (after === post.length && spot + cut + after === text.length ? CONTEXT - after : 0);
      const next = { at: spot, cut, exact: false, score: before + after + edges, follows: Math.min(before, mine) };
      if (next.score < enough && !next.follows) continue;
      if (!top || (next.follows - top.follows || next.score - top.score || Math.abs(top.at - at) - Math.abs(spot - at)) > 0) top = next;
    }
    return top;
  };
  const spot = Math.min(at, text.length);
  return (del && best(starts(text, del), del.length, Math.min(SURE, around))) || best(Array(text.length + 1).keys(), 0, Math.min(3, Math.ceil(around / 2))) || { at: inPair(text, spot) ? spot + 1 : spot, cut: 0, exact: false, score: 0 };
}

// Where some words are now that no longer stand together, because somebody typed between them or took
// some out: the place of each of the edges, which are counted from the first word. null when one of
// them is not surely found.
export function edgesOf(text, { at, words, pre, post }, edges) {
  const out = [];
  for (const edge of edges) {
    const sides = { pre: (pre + words.slice(0, edge)).slice(-CONTEXT), post: (words.slice(edge) + post).slice(0, CONTEXT) };
    const found = locate(text, { at: at + edge, del: "", ...sides });
    if (!found.exact && found.score < Math.min(SURE, sides.pre.length + sides.post.length)) return null;
    if (found.at < (out.at(-1) ?? 0)) return null;
    out.push(found.at);
  }
  return out;
}

// What changed between two texts, as one splice: length characters out at a spot, and ins in. at is
// where the caret stands after it, for letters that are like the ones beside them.
export function difference(before, after, caret = after.length) {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  start = Math.min(start, Math.max(0, caret - Math.max(0, after.length - before.length)));
  if (inPair(before, start) || inPair(after, start)) start--;
  let end = 0;
  while (end < most - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (inPair(before, before.length - end) || inPair(after, after.length - end)) end--;
  return { at: start, length: before.length - end - start, ins: after.slice(start, after.length - end) };
}

// The characters around a spot, never half of an emoji.
export function around(text, at, length = 0) {
  const from = Math.max(0, at - CONTEXT);
  const to = Math.min(text.length, at + length + CONTEXT);
  return { pre: text.slice(inPair(text, from) ? from + 1 : from, at), post: text.slice(at + length, inPair(text, to) ? to - 1 : to) };
}

// What a tab sends for a keystroke, from the text it shows: length characters out at a spot, and
// words in. marks says how the new words look ([] is plain); without it they look like the words
// before them.
export function typing(text, at, length, ins, target, marks = null) {
  return { t: "type", ...target, at, del: text.slice(at, at + length), ins, ...around(text, at, length), ...(marks ? { marks } : {}) };
}

// What a tab sends to change how some words look: { b: "" } makes them bold, { b: null } takes it off.
export function marking(text, at, length, look, target) {
  return { t: "mark", ...target, at, words: text.slice(at, at + length), ...around(text, at, length), to: length ? [[length, look]] : [] };
}

// What a tab sends for Enter: everything after the spot goes on to the new paragraph into.
export const splitting = (text, at, into, props, target) => ({ t: "split", ...target, at, ...around(text, at), into, props });

// ---- changing words ----

export function splice(words, at, cut, ins, marks = null) {
  const runs = runsOf(words);
  const gone = cutRuns(runs, at, at + cut);
  // Typed words look like the words before them, or like what they replace, unless the action says.
  const beside = (gone[0] ?? cutRuns(runs, at - 1, at)[0])?.[1] ?? {};
  const look = marks?.length ? marks : [[ins.length, marks ? {} : beside]];
  return {
    next: { text: words.text.slice(0, at) + ins + words.text.slice(at + cut), marks: tidy([...cutRuns(runs, 0, at), ...look, ...cutRuns(runs, at + cut, words.text.length)]) },
    gone: { text: words.text.slice(at, at + cut), marks: gone },
  };
}

// The marks at one place after another, for runs that begin at start.
function lookAt(runs, start) {
  let i = 0;
  let end = start + (runs[0]?.[0] ?? 0);
  return (at) => {
    while (i < runs.length && at >= end) end += runs[++i]?.[0] ?? 0;
    return (at >= start && runs[i]?.[1]) || {};
  };
}

// Puts marks on length characters from at, or takes them off. With was, a mark changes only where
// it is still what was says. back is the change that undoes it.
export function restyle(words, at, length, to, was = null) {
  const runs = runsOf(words);
  const edges = new Set([at, at + length]);
  for (const [list, start] of [[runs, 0], [to, at], [was ?? [], at]]) {
    let edge = start;
    for (const [n] of list) if ((edge += n) > at && edge < at + length) edges.add(edge);
  }
  const points = [...edges].sort((a, b) => a - b);
  const [olds, asked, thens] = [lookAt(runs, 0), lookAt(to, at), lookAt(was ?? [], at)];
  const middle = [];
  const back = [];
  const left = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const old = olds(points[i]);
    const look = { ...old };
    const then = was && thens(points[i]);
    for (const [name, value] of Object.entries(asked(points[i]))) {
      if (then && (old[name] ?? null) !== (then[name] ?? null)) continue;
      if (value === null) delete look[name];
      else look[name] = value;
    }
    if (look.a === undefined) for (const name of Object.keys(look)) if (LINK.test(name)) delete look[name];
    const changed = [...new Set([...Object.keys(old), ...Object.keys(look)])].filter((name) => old[name] !== look[name]).sort();
    middle.push([points[i + 1] - points[i], look]);
    back.push([points[i + 1] - points[i], Object.fromEntries(changed.map((name) => [name, old[name] ?? null]))]);
    left.push([points[i + 1] - points[i], Object.fromEntries(changed.map((name) => [name, look[name] ?? null]))]);
  }
  return { marks: tidy([...cutRuns(runs, 0, at), ...middle, ...cutRuns(runs, at + length, words.text.length)]), back, left };
}
