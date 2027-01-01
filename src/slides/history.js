import { cutRuns, runsOf, stable, tidy } from "./deck-words.js";

// What one person can undo in a deck: a list of the actions that take their edits back. The codec makes
// each one so that it changes only what still is what the edit left. So many steps and bytes stay in each
// of the two lists, and always the last step: pictures that wait for a redo never cost somebody their undo.
const STEPS = 200;
const BYTES = 64 * 1024 * 1024;

const samePlace = (a, b) => ["slide", "obj", "para", "row", "col"].every((key) => a[key] === b[key]);
const newWord = (before, after) => /\S$/.test(before) && /^\s/.test(after);

// The undo of two edits of typing as one, when the second goes on where the first was; null when it
// does not. first and second are the undos: del is what the edit put in, and ins what it took out.
// loose is for two that are one step already, when the room put a coworker's edit before one of them.
export function joined(first, second, { loose = false } = {}) {
  if (first.t === "set" || first.t === "batch") return joinedMoves(first, second, loose);
  if (first.t !== "type" || second.t !== "type" || !samePlace(first, second)) return null;
  if (Boolean(first.del) !== Boolean(second.del)) return null;
  const [a, b] = [first.at, second.at];
  const [aEnd, bEnd] = [a + first.del.length, b + second.ins.length];
  if (b > aEnd || a > bEnd) return null;
  // Both tell of the words between the two edits. Where they do not agree, a coworker's edit came between, and a
  // place in the one is another place in the other.
  const [one, two] = [(first.pre ?? "") + first.del + (first.post ?? ""), (second.pre ?? "") + second.ins + (second.post ?? "")];
  const [oneAt, twoAt] = [a - (first.pre ?? "").length, b - (second.pre ?? "").length];
  const [from, to] = [Math.max(oneAt, twoAt), Math.min(oneAt + one.length, twoAt + two.length)];
  if (one.slice(from - oneAt, to - oneAt) !== two.slice(from - twoAt, to - twoAt)) return null;
  const word = first.del ? newWord(first.del, second.del) : bEnd === a ? /^\s/.test(first.ins) && /\S$/.test(second.ins) : newWord(first.ins, second.ins);
  if (word) return null;
  const [left, right] = [Math.max(0, a - b), Math.max(0, bEnd - aEnd)];
  const runs = (step, start, end) => cutRuns(runsOf({ text: step.ins, marks: step.marks ?? [] }), start, end);
  return {
    ...second,
    at: Math.min(a, b),
    del: first.del.slice(0, Math.max(0, b - a)) + second.del + (aEnd > bEnd ? first.del.slice(bEnd - a) : ""),
    ins: second.ins.slice(0, left) + first.ins + second.ins.slice(second.ins.length - right),
    marks: tidy([...runs(second, 0, left), ...runs(first, 0, first.ins.length), ...runs(second, second.ins.length - right, second.ins.length)]),
    pre: b <= a ? second.pre : first.pre,
    post: bEnd >= aEnd ? second.post : first.post,
  };
}

// The same for values, such as the places of things that somebody moves with the arrow keys.
function joinedMoves(first, second, loose) {
  if (first.t !== second.t) return null;
  if (first.t === "batch") {
    const parts = first.actions.length === second.actions.length ? first.actions.map((one, at) => joined(one, second.actions[at], { loose })) : [null];
    return parts.every(Boolean) ? { ...second, actions: parts } : null;
  }
  if (first.t !== "set" || !samePlace(first, second) || !first.was || !second.was) return null;
  const goesOn = (key) => !Object.hasOwn(second.props, key) || stable(first.was[key]) === stable(second.props[key]);
  if (!loose && !Object.keys(first.was).every(goesOn)) return null;
  // What a coworker put there between the two is what was there before.
  const kept = Object.entries(first.props).filter(([key]) => goesOn(key));
  return { ...first, props: { ...second.props, ...Object.fromEntries(kept) }, was: { ...first.was, ...second.was } };
}

// Whether an edit left the deck as it was. The codec makes new objects also for words that end up as they
// were, such as bold on what is bold already. What it did not touch is the same object, so this is quick.
export function unchanged(next, now) {
  if (Object.is(next, now)) return true;
  if (!next || !now || typeof next !== "object" || typeof now !== "object") return false;
  const keys = Object.keys(next);
  return keys.length === Object.keys(now).length && keys.every((key) => Object.hasOwn(now, key) && unchanged(next[key], now[key]));
}

// A step of several parts takes back those that still can be: a box a coworker deleted since does not
// keep the other four where they are.
const ALONE = new Set(["set", "add", "del"]);
const WORDS = new Set(["type", "mark"]);
// Words in one place depend on each other, and on the paragraph that comes back with them.
function inParts({ t, actions }) {
  if (t !== "batch") return false;
  const words = actions.filter((one) => WORDS.has(one.t));
  const others = actions.filter((one) => !WORDS.has(one.t));
  if (!words.length) return others.every((one) => ALONE.has(one.t));
  return others.every((one) => one.t === "set") && words.every((one, at) => !words.some((two, other) => other > at && samePlace(one, two)));
}
function standing(codec, doc, step) {
  const stands = (one) => codec.fits(doc, one) && !codec.unseen(doc, one, null).length;
  if (stands(step)) return step;
  if (!inParts(step)) return null;
  const actions = step.actions.filter(stands);
  const left = actions.length ? { ...step, actions } : null;
  return left && codec.validate(left) && stands(left) ? left : null;
}

// A step of several edits as one again, after the room changed what takes one of them back, or null.
const asOne = (parts) => parts.slice(1).reduce((all, { step }) => all && joined(all, step, { loose: true }), parts[0].step);

const sizeOf = (step) => JSON.stringify(step).length * 2;
const partOf = (id, step) => ({ id, step, bytes: sizeOf(step) });

//   view()                the deck as it is now
//   send(action, entry)   makes an edit: { id, inverse }, or null when it is too large to be sent. entry is the step that
//                         is taken back or made again, when all of it is. held in the answer is kept with the
//                         step, and was is the step that is there again.
//   open(id)              whether the room can still change or refuse this edit
// undo and redo answer { ok, action } or { ok: false, why }: "empty", "changed" (somebody else changed
// it since) or "too-large". Such a step is gone.
export function createHistory({ codec, view, send, open = () => false, bytes = BYTES }) {
  // A step: { step, parts }, the action that takes it back, and the same for each edit in it that is still open.
  const lists = { done: [], undone: [] };

  function setStep(list, entry, step) {
    entry.step = step;
    entry.bytes = entry.parts.length > 1 ? entry.parts.reduce((sum, one) => sum + one.bytes, sizeOf(step)) : entry.parts[0].bytes;
    let held = list.reduce((sum, one) => sum + one.bytes, 0);
    while (list.length > 1 && (list.length > STEPS || held > bytes)) held -= list.shift().bytes;
  }

  function put(list, entry, step) {
    list.push(entry);
    setStep(list, entry, step);
  }

  const doesNothing = (step) => {
    const now = view();
    const next = { ...now };
    return codec.apply(next, step).out === "applied" && unchanged(next, now);
  };

  function move(from, to) {
    const entry = lists[from].pop();
    if (!entry) return { ok: false, why: "empty" };
    const step = standing(codec, view(), entry.step);
    if (!step || doesNothing(step)) return { ok: false, why: "changed" };
    const sent = send(step, step === entry.step ? entry : null);
    if (!sent) return { ok: false, why: "too-large" };
    const next = sent.was ?? { parts: [partOf(sent.id, sent.inverse)], held: sent.held };
    put(lists[to], Object.assign(next, { open: false }), next.step ?? sent.inverse);
    return { ok: true, action: step };
  }

  const pause = () => {
    const last = lists.done.at(-1);
    if (last) last.open = false;
  };

  // Edits that are in the file for good need no undo of their own. A letter in a line with a picture in it holds
  // the whole picture.
  function fold({ parts }) {
    for (let at = 0; at < parts.length - 1 && !open(parts[at].id); ) {
      const both = open(parts[at + 1].id) ? null : joined(parts[at].step, parts[at + 1].step, { loose: true });
      if (both) parts.splice(at, 2, partOf(parts[at + 1].id, both));
      else at += 1;
    }
  }

  return {
    // The undo of an edit just made. With typing, letters that go on where the last ones were are one
    // step with them, up to the next word. One that ends where it began is no step.
    push({ id, inverse }, { typing = false } = {}) {
      lists.undone.length = 0;
      const last = lists.done.at(-1);
      const both = typing && last?.open ? joined(last.step, inverse) : null;
      if (!both) {
        if (last) last.open = false;
        put(lists.done, { parts: [partOf(id, inverse)], open: typing }, inverse);
      } else if (doesNothing(both)) lists.done.pop();
      else {
        last.parts.push(partOf(id, inverse));
        fold(last);
        setStep(lists.done, last, both);
      }
    },
    // The room put a coworker's edit before this one, so what takes it back is another value.
    replace(id, inverse) {
      const has = ({ parts }) => parts.some((one) => one.id === id);
      const entry = [lists.done.at(-1)].filter(Boolean).find(has) ?? lists.done.find(has);
      const part = entry?.parts.find((one) => one.id === id);
      if (!part || stable(part.step) === stable(inverse)) return;
      Object.assign(part, partOf(id, inverse));
      const step = asOne(entry.parts);
      if (step) setStep(lists.done, entry, step);
    },
    // An edit the room refused never happened. The others of its step stay.
    forget(id) {
      for (const [name, list] of Object.entries(lists)) {
        lists[name] = [];
        for (const entry of list) {
          const parts = entry.parts.filter((one) => one.id !== id);
          const step = parts.length === entry.parts.length ? entry.step : parts.length ? asOne(parts) : null;
          if (step) put(lists[name], Object.assign(entry, { parts }), step);
          else for (const one of parts) put(lists[name], { parts: [one], open: false }, one.step);
        }
      }
    },
    // The next letter starts a step of its own.
    pause,
    // An edit that nothing takes back. What was undone before it is not made again after it.
    skip() {
      lists.undone.length = 0;
      pause();
    },
    undo: () => move("done", "undone"),
    redo: () => move("undone", "done"),
    canUndo: () => lists.done.length > 0,
    canRedo: () => lists.undone.length > 0,
  };
}
