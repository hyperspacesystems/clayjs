import { createFindBar } from "../appkit/find-bar.js";
import { TOKENS } from "../ui/bevel.js";
import { isChart } from "./chart-kinds.js";
import { LAST, inOrder } from "./deck-doc.js";
import { spotOf } from "./deck-codec.js";
import { typing as retype } from "./deck-words.js";
import { isMedia } from "./files.js";
import { notesOf } from "./make.js";
import { lettersOf, pointAt } from "./paragraph.js";
import { clean } from "./paste.js";
import { cellOf, cellsOf, isTable } from "./tables.js";
import { isYouTube } from "./youtube.js";

// Find and replace: the words on the slides, in their tables and in the speaker notes. What is found has a color behind
// it, and one of them a stronger one.
//   frame, deck, view, stage, typing, notes, commands   the app's
//   notice(text)   the line at the top
//   onRefused()    an edit was not taken
//   back           where the keys go when nothing was found
const COPY = {
  label: "Find in presentation",
  fixed: (count) => (count === 1 ? "1 match wasn't replaced. It's in a locked item or HTML written by hand." : count + " matches weren't replaced. They're in locked items or HTML written by hand."),
  replaced: (count) => "Replaced " + count + (count === 1 ? " match." : " matches."),
};

// What a keyboard types and what a good text has are the same words.
const ALIKE = [" \u00a0", "'‘’", '"“”'];
const letter = (one) => {
  const like = ALIKE.find((all) => all.includes(one));
  return like ? "[" + like + "]" : one.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&");
};
export const patternOf = (query, { matchCase = false } = {}) => new RegExp([...query].map(letter).join(""), matchCase ? "gu" : "giu");

const KEYS = ["slide", "obj", "para", "row", "col"];
const samePlace = (a, b) => KEYS.every((key) => a[key] === b[key]);

export function createFinder({ frame, deck, view, stage, typing, notes, commands, notice, onRefused, back }) {
  const doc = deck.root.ownerDocument;
  const accent = frame.tone("accent", TOKENS.brass);
  let spots = []; // every piece of words in the order somebody reads them: { place, page, node, text }
  let shown = null; // the match that was shown last
  let bar = null;

  function read() {
    spots = [];
    const { slides } = deck.view();
    stage.slides().forEach((slide, page) => {
      const notesId = notesOf(slides[slide])?.[0];
      for (const [obj, node] of inOrder(slides[slide].objs)) {
        if (isChart(node) || isMedia(node) || isYouTube(node) || (node.props.pos === LAST && obj !== notesId)) continue;
        const isLocked = node.props["@data-lock"] === "yes";
        const add = (more, { text }) => {
          const place = { slide, obj, ...more };
          spots.push({ place, page, isNotes: obj === notesId, fixed: isLocked || text === undefined, text: text ?? lettersOf(view.elementOf(place) ?? doc.createElement("p")) });
        };
        if (isTable(node)) for (const { row, col, node: cell } of cellsOf(node)) add({ row, col }, cell);
        else if (node.paras) for (const [para, one] of inOrder(node.paras)) add({ para }, one);
        else add({}, node);
      }
    });
  }
  const nodeAt = ({ slide, obj, para, row, col }, { slides } = deck.view()) => {
    const node = slides[slide].objs[obj];
    return row !== undefined ? cellOf(node, { row, col }) : para === undefined ? node : node.paras[para];
  };
  const placeOf = (place, at) => {
    const n = spots.findIndex((one) => samePlace(one.place, place));
    return n === -1 ? null : [n, at];
  };
  // Where the person is: at the caret, at the box that is chosen, or on the slide that is open.
  function here() {
    const caret = typing.place && typing.selected()?.from;
    const [chosen] = stage.selection.ids();
    const page = stage.slides().indexOf(stage.now);
    const first = (is) => spots.findIndex((one) => one.page >= page && is(one));
    // A picture has no words, and then the slide it is on counts.
    const at = chosen ? first(({ place, page: on }) => on === page && place.obj === chosen) : -1;
    return (caret && placeOf(caret, caret.at)) ?? [Math.max(0, at === -1 ? first(() => true) : at), 0];
  }

  // ---- on the screen ----

  const ends = ({ place, at: [, from], length }) => [from, from + length].map((at) => ({ ...place, at }));
  function rectsOf(match) {
    const el = view.elementOf(match.place);
    if (!el) return [];
    const range = doc.createRange();
    const [from, to] = ends(match);
    range.setStart(...pointAt(el, from.at));
    range.setEnd(...pointAt(el, to.at));
    return [...range.getClientRects()].filter(({ width }) => width);
  }
  function drawIn(box, isNotes) {
    const zero = box.getBoundingClientRect();
    const all = bar?.isOpen ? bar.matches.filter((one) => one.place.slide === stage.now && one.isNotes === isNotes) : [];
    box.replaceChildren(...all.flatMap((match) => rectsOf(match).map(({ left, top, width, height }) => {
      const mark = doc.createElement("div");
      const isNow = samePlace(match.place, bar.match.place) && match.at[1] === bar.match.at[1];
      if (isNow) mark.setAttribute("slides-found-now", "");
      mark.style.cssText = `position:absolute;pointer-events:none;border-radius:2px;left:${left - zero.left}px;top:${top - zero.top}px;width:${width}px;height:${height}px;background:color-mix(in srgb, ${accent} ${isNow ? 55 : 22}%, transparent)`;
      return mark;
    })));
  }
  stage.mark({
    css: "",
    create({ over }) {
      const box = doc.createElement("div");
      box.setAttribute("slides-found", "");
      box.style.cssText = "position:absolute;inset:0;pointer-events:none";
      over.append(box);
      return { draw: () => drawIn(box, false), dispose: () => box.remove() };
    },
  });
  const drawNotes = () => drawIn(notes.over, true);
  notes.field.addEventListener("scroll", drawNotes);
  function draw() {
    stage.drawMarks();
    drawNotes();
  }

  // Brings what was found into view, where the slide or the notes are larger than their place.
  function bring(holder, one) {
    const around = holder.getBoundingClientRect();
    if (one.top < around.top || one.bottom > around.bottom) holder.scrollTop += (one.top + one.bottom - around.top - around.bottom) / 2;
    if (one.left < around.left || one.right > around.right) holder.scrollLeft += (one.left + one.right - around.left - around.right) / 2;
  }
  function select(match) {
    shown = match;
    stage.leaveText();
    stage.show(match.place.slide);
    stage.selection.clear();
    if (match.isNotes && !notes.open) notes.toggle();
    const [rect] = rectsOf(match);
    if (rect) bring(match.isNotes ? notes.field : deck.root, rect);
    draw();
  }

  // ---- other words ----

  // Every match from the last to the first, so that the places of the others stay.
  function edits(matches, words) {
    const next = { ...deck.view() };
    return matches.filter(({ text }) => text !== words).reverse().map(({ place, at: [, from], length }) => {
      const action = retype(nodeAt(place, next).text, from, length, words, spotOf(next, place));
      deck.codec.apply(next, action);
      return action;
    });
  }
  const change = (matches, words) => deck.edit(edits(matches, words)) || (onRefused(), false);

  bar = createFindBar({
    name: "slides",
    label: COPY.label,
    theme: frame.theme,
    container: frame.strip("find"),
    options: [{ id: "matchCase", attr: "case", label: "Match case" }],
    search(how) {
      read();
      const pattern = patternOf(how.query, how);
      return spots.flatMap(({ text, ...spot }, n) => Array.from(text.matchAll(pattern), ({ 0: words, index }) => ({ ...spot, at: [n, index], length: words.length, text: words })));
    },
    from(match) {
      const last = match ?? shown;
      return (last?.place.slide === stage.now && !typing.place && placeOf(last.place, last.at[1])) || here();
    },
    select,
    canReplace: ({ fixed }) => !fixed,
    replace(match, text) {
      const words = clean(text);
      const { at: [n, from], length, fixed } = match;
      if (fixed) notice(COPY.fixed(1));
      return [n, from + (!fixed && change([match], words) ? words.length : length)];
    },
    replaceAll(matches, text) {
      const free = matches.filter(({ fixed }) => !fixed);
      if (!change(free, clean(text))) return;
      const left = matches.length - free.length;
      notice(COPY.replaced(free.length) + (left ? " " + COPY.fixed(left) : ""));
    },
    onKey: (event) => commands.handleKey(event, { local: false, skip: commands.ids().filter((id) => !/^find\b/.test(id)) }),
    onMatches: draw,
    // The words that were found are chosen then, so that somebody can type in their place.
    onClose() {
      const { match } = bar;
      if (!match || match.fixed || match.place.slide !== stage.now || frame.layout() === "narrow") return back.focus();
      const [anchor, focus] = ends(match);
      if (match.isNotes) {
        notes.field.focus();
        return view.select({ anchor, focus });
      }
      const { obj, row, col } = match.place;
      row === undefined ? stage.openText(obj, { anchor, focus }) : stage.openCell({ obj, row, col }, { anchor, focus });
    },
  });

  return {
    open: bar.open,
    refresh: bar.refresh,
    draw,
    // Whether what is shown is in the notes, which a phone has no room for while its keyboard is up.
    get inNotes() {
      return bar.isOpen && Boolean(bar.match?.isNotes);
    },
    dispose() {
      notes.field.removeEventListener("scroll", drawNotes);
      bar.dispose();
    },
  };
}
