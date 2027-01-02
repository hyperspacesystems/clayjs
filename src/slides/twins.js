import { LAST, areNotes, inOrder, inside, made, notesId } from "./deck-doc.js";
import { keysBetween, keysFor } from "./order-keys.js";

// A file that somebody wrote by hand has no ids, and then each thing gets one from where it stands (deck-doc.js). When
// an AI agent writes that file anew with a slide at the top, each slide would have the id of the one before it, and what
// this tab has not saved yet would land on the wrong slide. So here a thing without an id of its own gets the one of
// its twin in the deck as this tab has it: the one that says the same, wherever it stands now, or else the most like it,
// or else the one at the same place among the rest. Where others of its list have an id, one without is new, unless it
// says much the same. It gets its twin's place too, as far as the order lets it.
// An agent can also write ids of its own as it counts: s1, s2, s3. With a slide put before it, what was s2 is s3 then, and
// so are all after it. There the words say which one it is, and not the id (movedIds).
const ALIKE = 0.3;
// How much alike two are that stand in different places, and how much less any other one is.
const SURE = { alike: 0.5, more: 0.2 };
const ON = "@data-on";
// Above this many pairs, looking at each of them takes too long. Then only the ones that say the same, and those at the
// same place, are twins.
const PAIRS = 1e5;
const tooMany = (count, ...lists) => count * Math.max(...lists.map(({ length }) => length)) > PAIRS;

function wordsIn(node, out = []) {
  if (node.text) out.push(node.text);
  if (node.html) out.push(node.html.replace(/<[^>]*>/g, " "));
  if (node.props?.["@src"]) out.push(node.props["@src"]);
  for (const map of [node.objs, node.paras, node.grid?.rows, node.cells]) for (const kid of Object.values(map ?? {})) wordsIn(kid, out);
  return out;
}
const look = ([id, node], words = wordsIn(node)) => {
  const all = words.join(" ").split(/\s+/).filter(Boolean);
  return { id, node, tag: node.props.tag === "aside" ? "aside " + node.props["@data-kind"] : node.props.tag, text: all.join(" "), words: new Set(all) };
};
const shared = (a, b) => (a.tag === b.tag ? [...a.words].filter((word) => b.words.has(word)).length : 0);
const likeness = (a, b) => shared(a, b) / Math.max(a.words.size, b.words.size, 1);
// One of them says all that the other says: something was joined to it, or cut off.
const holds = (a, b) => a.words.size > 0 && b.words.size > 0 && shared(a, b) === Math.min(a.words.size, b.words.size);

// The longest run of pairs [i, j], sorted by i, in which j goes up too.
function inStep(pairs, before = (a, b) => a < b) {
  const best = pairs.map(() => ({ length: 1, from: -1 }));
  pairs.forEach(([, j], n) => {
    for (let m = 0; m < n; m++) if (before(pairs[m][1], j) && best[m].length >= best[n].length) best[n] = { length: best[m].length + 1, from: m };
  });
  const out = [];
  for (let n = best.reduce((top, { length }, at) => (length > (best[top]?.length ?? 0) ? at : top), -1); n >= 0; n = best[n].from) out.unshift(pairs[n]);
  return out;
}

const placesOfIds = (list) => new Map(list.map(({ id }, at) => [id, at]));
const nearest = (one, list) => list.map((other, at) => [likeness(one, other), at]).sort((a, b) => b[0] - a[0]);
// The one in from that says much the same as the one at j of to, and says it of no other one.
function surest(j, from, to) {
  // Slides that build up a list are all much alike, but each says it in its own words.
  const says = (list) => list.flatMap(({ text, tag }, at) => (text && text === to[j].text && tag === to[j].tag ? [at] : []));
  if (says(from).length === 1 && says(to).length === 1) return says(from)[0];
  const [[alike, i] = [0], [next] = [0]] = nearest(to[j], from);
  if (alike < SURE.alike || alike - next < SURE.more) return null;
  const [[, back], [second] = [0]] = nearest(from[i], to);
  return back === j && alike - second >= SURE.more ? i : null;
}

// The ones of mine whose id says nothing, as their places: what the id stood on in others has another id now, and the id is
// gone or stands on something else. Ids that go up with their places (s1, s2, s3) were counted anew when more of them moved
// than stayed, and then it is all of them. One slide that was cut in two, or two that changed places, say nothing about the
// ids of the others. idOf(i) is the one of others with the same id as mine[i].
const goesUp = (ids) => ids.map((id) => Number(/(\d+)\D*$/.exec(id)?.[1] ?? NaN)).every((number, at, all) => (at ? number > all[at - 1] : number >= 0));
function movedIds(mine, others, idOf) {
  const says = (i, j) => mine[i].text === others[j].text;
  const alike = (i) => likeness(mine[i], others[idOf(i)]) >= ALIKE || holds(mine[i], others[idOf(i)]);
  const stays = (i) => idOf(i) !== undefined && says(i, idOf(i));
  if (tooMany(Math.max(mine.length, others.length) - mine.filter((_, i) => stays(i)).length, mine, others)) return new Set();
  const withId = new Map(mine.flatMap((_, i) => (idOf(i) === undefined ? [] : [[idOf(i), i]])));
  const out = new Set();
  let moved = 0;
  others.forEach((_, j) => {
    const was = withId.get(j);
    if (was !== undefined && stays(was)) return;
    const i = surest(j, mine, others);
    if (i === null || i === was || stays(i)) return;
    if (was === undefined && idOf(i) === undefined ? made.ids.has(mine[i].node) : !says(i, j) && alike(was ?? i)) return;
    moved++;
    for (const at of [i, was]) if (at !== undefined) out.add(at);
  });
  const stayed = mine.filter((_, i) => !out.has(i) && idOf(i) !== undefined && alike(i)).length;
  return moved > stayed && goesUp(mine.filter(({ node }) => !made.ids.has(node)).map(({ id }) => id)) ? new Set(mine.keys()) : out;
}

// The twins among two lists, as [their place in mine, their place in others]. isFree(i) says that an id means nothing.
function twinsOf(mine, others, isFree) {
  const twins = new Map();
  const taken = new Set();
  const pair = (i, j) => (twins.set(i, j), taken.add(j));
  const placeOf = placesOfIds(others);
  const left = () => mine.flatMap((_, i) => (twins.has(i) || !isFree(i) ? [] : [i]));
  const right = () => others.flatMap((_, j) => (taken.has(j) ? [] : [j]));
  mine.forEach(({ id }, i) => !isFree(i) && placeOf.has(id) && pair(i, placeOf.get(id)));

  const once = (list, places) => {
    const seen = new Map();
    for (const at of places) seen.set(list[at].text, seen.has(list[at].text) ? null : at);
    return seen;
  };
  const same = once(others, right());
  for (const [text, i] of once(mine, left())) if (text && i !== null && same.get(text) != null && mine[i].tag === others[same.get(text)].tag) pair(i, same.get(text));

  // Somebody can have moved one and changed a word of it. Slides that are all much alike say nothing about that.
  const lone = left();
  for (const i of tooMany(lone.length, mine, others) ? [] : lone) {
    const j = surest(i, others, mine);
    if (j !== null && !taken.has(j)) pair(i, j);
  }

  const unnamed = mine.every((_, i) => isFree(i));
  // What is left stands between two that have their twins.
  const marks = [[-1, -1], ...inStep([...twins].sort(([a], [b]) => a - b)), [mine.length, others.length]];
  for (let n = 1; n < marks.length; n++) {
    const among = (list, side) => list.filter((at) => at > marks[n - 1][side] && at < marks[n][side]);
    for (const [i, j] of between(among(left(), 0), among(right(), 1), (i, j) => likeness(mine[i], others[j]), (i, j) => unnamed && mine[i].tag === others[j].tag)) pair(i, j);
  }
  return twins;
}

// The pairs of two runs that are most alike and in the same order, and between those the ones at the same place.
function between(left, right, alikeOf, fits) {
  const out = [];
  const byPlace = ([a, b]) => a.length === b.length && a.forEach((i, n) => fits(i, b[n]) && out.push([i, b[n]]));
  if (tooMany(left.length, right)) return byPlace([left, right]), out;
  const alike = left.map((i) => right.map((j) => {
    const part = alikeOf(i, j);
    return part < ALIKE ? 0 : part === 1 ? 2 : part;
  }));
  // best[i][j]: how much the pairs from left[i] and right[j] on can be alike.
  const best = Array.from({ length: left.length + 1 }, () => new Float64Array(right.length + 1));
  const both = (i, j) => (alike[i][j] ? alike[i][j] + best[i + 1][j + 1] : 0);
  for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], both(i, j));
  let rest = [[], []];
  const close = () => {
    byPlace(rest);
    rest = [[], []];
  };
  for (let [i, j] = [0, 0]; i < left.length || j < right.length; ) {
    if (i < left.length && j < right.length && alike[i][j] && best[i][j] === both(i, j)) {
      close();
      out.push([left[i++], right[j++]]);
    } else if (j === right.length || (i < left.length && best[i + 1][j] >= best[i][j + 1])) rest[0].push(left[i++]);
    else rest[1].push(right[j++]);
  }
  close();
  return out;
}

// A map of a deck with the ids and the places of its twins in another one. within is how the ids that were made in it
// begin, and how they have to. each goes on with what an entry holds. What is in a thing whose own id meant nothing has
// ids that mean nothing either (anew).
function renamed(map, like, { within = ["", ""], anew = false, each = (node) => node, words = (node) => wordsIn(node) } = {}) {
  const [mine, others] = [[map, words], [like ?? {}, words]].map(([from, say]) => inOrder(from).map((entry) => look(entry, say(entry[1], entry[0], from === map))));
  const placeOf = placesOfIds(others);
  const moved = anew ? null : movedIds(mine, others, (i) => (made.ids.has(mine[i].node) ? undefined : placeOf.get(mine[i].id)));
  const isFree = (i) => !moved || moved.has(i) || made.ids.has(mine[i].node);
  const twins = twinsOf(mine, others, isFree);
  const used = new Set([...others, ...mine.filter((_, i) => !isFree(i))].map(({ id }) => id));
  const ids = mine.map(({ id, node }, at) => {
    if (twins.has(at)) return others[twins.get(at)].id;
    if (!isFree(at)) return id;
    const base = id.startsWith(within[0]) ? within[1] + id.slice(within[0].length) : id;
    let free = base;
    for (let n = 1; used.has(free); n++) free = base.slice(0, 56) + "_" + n;
    used.add(free);
    return free;
  });
  const places = placesLike(mine, twins, others);
  return [ids, Object.fromEntries(mine.map(({ id, node }, at) => {
    const next = each(node, twins.has(at) ? others[twins.get(at)].node : null, { id: ids[at], within: [inside(id), inside(ids[at])], anew: anew || (!made.ids.has(node) && ids[at] !== id) });
    return [ids[at], places?.[at] ? { ...next, props: { ...next.props, pos: places[at] } } : next];
  }))];
}

function placesLike(mine, twins, others) {
  const free = mine.flatMap(({ node }, at) => (node.props.pos === LAST ? [] : [at]));
  const isMade = (at) => made.places.has(mine[at].node);
  if (!free.some(isMade)) return null;
  const told = free.filter((at) => !isMade(at) || twins.has(at)).map((at) => [at, (isMade(at) ? others[twins.get(at)] : mine[at]).node.props.pos]);
  const kept = new Map(inStep(told.filter(([, pos]) => pos !== LAST)));
  const places = [];
  for (let n = 0; n < free.length; ) {
    if (kept.has(free[n])) places.push(kept.get(free[n++]));
    else {
      let to = n;
      while (to < free.length && !kept.has(free[to])) to++;
      places.push(...keysBetween(places.at(-1) ?? null, kept.get(free[to]) ?? null, to - n));
      n = to;
    }
  }
  const all = places.includes(null) ? keysFor(free.length) : places;
  return Object.fromEntries(free.map((at, n) => [at, all[n]]));
}

function gridLike(grid, like, how) {
  const inColumn = (of) => (_, id) => Object.values(of.rows).flatMap(({ cells }) => wordsIn(cells[id] ?? {}));
  const words = (col, id, isMine) => inColumn(isMine ? grid : like)(col, id);
  const before = inOrder(grid.cols).map(([id]) => id);
  const [ids, cols] = renamed(grid.cols, like?.cols, { ...how, words });
  const nameOf = new Map(before.map((id, at) => [id, ids[at]]));
  const [, rows] = renamed(grid.rows, like?.rows, {
    ...how,
    each: (row) => ({ ...row, cells: Object.fromEntries(Object.entries(row.cells).map(([id, cell]) => [nameOf.get(id), cell])) }),
  });
  return { ...grid, cols, rows };
}

function thingLike(node, twin, how) {
  if (node.paras) return { ...node, paras: renamed(node.paras, twin?.paras, how)[1] };
  return node.grid ? { ...node, grid: gridLike(node.grid, twin?.grid, how) } : node;
}
// A comment says which thing it is about (data-on). When somebody counted the things anew and the comment with them, it
// gets the new name of that thing; one that says the same as before is about the same thing as before.
function slideLike(node, twin, how) {
  if (!node.objs) return node;
  const before = inOrder(node.objs).map(([id]) => id);
  const [ids, objs] = renamed(node.objs, twin?.objs, { ...how, each: thingLike });
  const nameOf = new Map(before.map((id, at) => [id, ids[at]]));
  for (const [id, one] of Object.entries(objs)) {
    const about = one.props[ON];
    if (nameOf.has(about) && about !== twin?.objs?.[id]?.props[ON]) objs[id] = { ...one, props: { ...one.props, [ON]: nameOf.get(about) } };
  }
  return { ...node, objs: twin?.objs ? withItsNotes(objs, twin.objs, how.id) : objs };
}
// The notes of a slide are its notes whatever they are called, so they get the name of those the twin has, or else the one
// that somebody's first notes get there.
function withItsNotes(objs, twins, slide) {
  const notesOf = (map) => Object.keys(map).find((id) => areNotes(map[id]));
  const id = notesOf(objs);
  if (id === undefined) return objs;
  const { [id]: notes, ...others } = objs;
  const name = notesOf(twins) ?? notesId(slide, others);
  return Object.hasOwn(others, name) ? objs : { ...others, [name]: notes };
}

// A deck that was just read from another page, with the ids of this one.
export const named = (doc, like) => ({ ...doc, slides: renamed(doc.slides, like.slides, { each: slideLike })[1] });
