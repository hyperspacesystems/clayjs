import { spotOf, typing } from "./deck-codec.js";
import { LAST, inOrder } from "./deck-doc.js";
import { BREAK } from "./deck-words.js";
import { newId, placeAfter } from "./make.js";
import { linesIn } from "./paste.js";

// Comments in a deck. One is a thing of its slide that nobody but an editor sees, with a paragraph for each
// thing somebody said: who and when are on the paragraph. It is for the thing that data-on names, or for the
// slide. left and top are where it was when it was written, for when that thing is gone.
const [ON, BY, AT, DONE] = ["@data-on", "@data-by", "@data-at", "@data-done"];
const none = [];

// What somebody typed in a field, as the words of a paragraph.
const clean = (words) => words.replace(/\r\n?/g, "\n").trim().replaceAll("\n", BREAK);

// An AI can write a comment as a list.
const textOf = (one) => one.text ?? linesIn(one).map(({ text }) => text).join("\n");

// The threads of a slide, the oldest first: [{ id, on, x, y, done, said: [{ id, by, at, text }] }]. A slide is
// never changed in place, so they are worked out once.
const known = new WeakMap();
export function threadsOf(slide) {
  if (!slide?.objs) return none;
  if (known.has(slide)) return known.get(slide);
  const threads = Object.entries(slide.objs)
    .filter(([, node]) => node.props["@data-kind"] === "comment" && Object.keys(node.paras ?? {}).length)
    .map(([id, { props, paras }]) => ({
      id,
      on: props[ON] ?? null,
      x: props.x ?? 0,
      y: props.y ?? 0,
      done: props[DONE] === "yes",
      said: inOrder(paras).map(([para, one]) => ({ id: para, by: one.props[BY] ?? null, at: one.props[AT] ?? null, text: textOf(one).replaceAll(BREAK, "\n") })),
    }));
  const since = ({ said, id }) => (said[0].at ?? "") + " " + id;
  threads.sort((a, b) => (since(a) < since(b) ? -1 : 1));
  known.set(slide, threads);
  return threads;
}
export const openThreads = (slide) => threadsOf(slide).filter(({ done }) => !done);

const said = (pos, me, words, now) => ({ props: { tag: "p", pos, ...(me ? { [BY]: me.id } : {}), [AT]: now.toISOString().slice(0, 19) + "Z" }, text: clean(words), marks: [] });
const round = (value) => Math.round(Math.min(100, Math.max(0, value)) * 1000) / 1000;

// The edits. me is { id, name }, or null for somebody with no name. Each answers null when there is nothing to do.

export function startThread({ slide, on = null, x, y }, me, words, now = new Date()) {
  if (!clean(words)) return null;
  const id = newId();
  const props = { tag: "aside", pos: LAST, "@data-kind": "comment", ...(on ? { [ON]: on } : {}), "@hidden": "", x: round(x), y: round(y) };
  return { id, action: { t: "add", slide, obj: id, value: { props, paras: { [newId()]: said("a", me, words, now) } } } };
}

export function replyTo(doc, { slide, obj }, me, words, now = new Date()) {
  const paras = doc.slides[slide]?.objs?.[obj]?.paras;
  if (!paras || !clean(words)) return null;
  const { pos, moves } = placeAfter(paras, inOrder(paras).at(-1)?.[0] ?? null);
  return [...moves.map(([para, to]) => ({ t: "set", slide, obj, para, props: { pos: to } })), { t: "add", slide, obj, para: newId(), value: said(pos, me, words, now) }];
}

export function reword(doc, place, words) {
  const text = doc.slides[place.slide]?.objs?.[place.obj]?.paras?.[place.para]?.text;
  const next = clean(words);
  return text === undefined || !next || next === text ? null : typing(text, 0, text.length, next, spotOf(doc, place), []);
}

export const settle = ({ slide, obj }, done) => ({ t: "set", slide, obj, props: { [DONE]: done ? "yes" : null } });

// Without what it began with, a thread is gone.
export function unsay(doc, { slide, obj, para }) {
  const [first] = threadsOf(doc.slides[slide]).find(({ id }) => id === obj)?.said ?? [];
  return !first ? null : first.id === para ? { t: "del", slide, obj } : { t: "del", slide, obj, para };
}

// The name for an id, for a deck that does not have it yet. It is an edit of its own: in one with a comment,
// taking back somebody's first comment would take the name away from their second.
export const nameFor = (doc, me) => (doc.people[me.id] === me.name ? null : { t: "set", people: true, props: { [me.id]: me.name } });
