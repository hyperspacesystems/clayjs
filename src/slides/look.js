import { isText, runsOf, cutRuns, stable } from "./deck-words.js";
import { inOrder, own } from "./deck-doc.js";
import { fitOf } from "./fit.js";
import { pointAt } from "./paragraph.js";
import { SLIDE, isLine } from "./place.js";
import { cellOf, cellsOf, isTable } from "./tables.js";

// How the chosen words and things look, and changing it. With words chosen in a box, or the caret in them, a
// change is for those words. With whole things chosen, it is for all of each one, and with a table or some of its
// cells chosen, for those cells.
//   words    { b, i, u, s } on or off, and font, size, color and link
//   lines    align, list and level of each paragraph
//   things   fill, border, opacity and thickness
const MARKS = { bold: "b", italic: "i", underline: "u", strikethrough: "s" };
const ON_BOX = { font: "css:font-family", size: "css:font-size", color: "css:color" };
const CUT_OUT = new Set(["triangle", "diamond", "arrow"]);
const FULL = new Set(["image", "video", "audio"]); // nothing shows behind these
const PER_PIXEL = 100 / SLIDE.w;
// Sizes are in pixels of a slide that is 1280 wide, and in the file in hundredths of the slide's width.
const toCqw = (px) => Math.round(px * PER_PIXEL * 1000) / 1000 + "cqw";
const toPx = (value) => {
  const cqw = /^([\d.]+)cqw$/.exec(value ?? "")?.[1];
  return cqw ? Number(cqw) / PER_PIXEL : null;
};

export function createLook({ deck, view, stage, typing, onRefused = () => {} }) {
  const win = deck.root.ownerDocument.defaultView;
  const edit = (actions) => (actions.length && !deck.edit(actions) ? onRefused() : undefined);
  const place = (obj) => ({ slide: stage.now, obj });
  const holdsWords = (node) => Boolean(node.paras || node.text !== undefined) || isTable(node);
  const cellsIn = ([id, node]) => cellsOf(node).map(({ row, col, node: cell }) => ({ place: { ...place(id), row, col }, node: cell }));

  // What a fill or a border is for: [{ place, node }].
  function painted() {
    const { place: at, cells } = typing;
    if (at?.row !== undefined) return cells ? typing.ranges() : [{ place: at, node: cellOf(own(stage.slide()?.objs, at.obj), at) }];
    return stage.chosen().flatMap((one) => (isTable(one[1]) ? cellsIn(one) : [{ place: place(one[0]), node: one[1] }]));
  }
  // What says how all its words look: the chosen cells, or else the chosen things. inTables are the cells of those.
  const holders = () => (typing.cells ? typing.ranges() : stage.chosen().filter(([, node]) => holdsWords(node) && !isLine(node)).map(([id, node]) => ({ place: place(id), node })));
  const inTables = () => (typing.cells ? [] : stage.chosen().filter(([, node]) => isTable(node)).flatMap(cellsIn));
  const canFill = ({ node }) => !FULL.has(node.props["@data-kind"]);
  const canBorder = ({ node }) => !isLine(node) && !CUT_OUT.has(node.props["@data-shape"]);

  // The words a change is for: [{ place, from, to, node }].
  function ranges() {
    if (typing.place) return typing.ranges().filter(({ node }) => node.text !== undefined);
    return stage.chosen().flatMap(([id, node]) => {
      if (isTable(node)) return cellsIn([id, node]).filter(({ node: cell }) => cell.text !== undefined);
      if (node.text !== undefined) return [{ place: place(id), node }];
      return inOrder(node.paras ?? {}).filter(([, para]) => para.text !== undefined).map(([para, one]) => ({ place: { ...place(id), para }, node: one }));
    }).map((one) => ({ ...one, from: 0, to: one.node.text.length }));
  }
  const some = (list) => list.filter(({ from, to }) => to > from);
  // Bold inside of a link makes it several runs.
  function linkEnd(one, from, a) {
    let [at, to] = [0, from];
    for (const [length, look] of runsOf(one.node)) {
      if (at >= from && look.a !== a) break;
      at += length;
      if (at > from) to = at;
    }
    return [{ ...one, from, to }];
  }

  function lookOf(list) {
    const runs = some(list).flatMap(({ node, from, to }) => cutRuns(runsOf(node), from, to).map(([, look]) => look));
    if (runs.length) return runs;
    // A caret: the next letters look like the one before it, with what was chosen for them since.
    const [{ node, from } = {}] = list;
    const before = node ? (cutRuns(runsOf(node), from - 1, from)[0]?.[1] ?? cutRuns(runsOf(node), from, from + 1)[0]?.[1] ?? {}) : {};
    return [{ ...before, ...typing.look }];
  }
  // What each of the words says about one of these, or its box for it: null is what the theme says.
  function said(list, css) {
    const boxOf = ({ place: { obj, row }, node }) => (row === undefined ? null : node.props[css]) ?? own(stage.slide()?.objs, obj)?.props[css] ?? null;
    const chosen = some(list);
    if (chosen.length) return chosen.flatMap((one) => cutRuns(runsOf(one.node), one.from, one.to).map(([, look]) => look[css] ?? boxOf(one)));
    return list.length ? [lookOf(list)[0][css] ?? boxOf(list[0])] : [];
  }
  // One value for all of them, or null when they differ.
  const same = (values) => (values.length && values.every((one) => stable(one ?? null) === stable(values[0] ?? null)) ? (values[0] ?? null) : null);

  // What the first of the words is drawn with, which the file says in many ways: the theme, the box, a mark.
  function drawn(list) {
    const [first] = list;
    const el = first && view.elementOf(first.place);
    if (!el) return null;
    const [node] = pointAt(el, Math.min(first.from + (first.to > first.from ? 1 : 0), first.node.text.length));
    return win.getComputedStyle(node.nodeType === 1 ? node : node.parentElement);
  }

  // Before the box made it smaller.
  const drawnSize = ([first], style) => parseFloat(style?.fontSize) / fitOf(own(stage.slide()?.objs, first?.place.obj));
  // Words that are all of a box, and not in a cell or in the notes.
  function isWhole(list) {
    const [[id, node] = [], ...others] = stage.chosen();
    const { place: at } = typing;
    return !others.length && at?.obj === id && at.row === undefined && Object.keys(node.paras ?? { one: 1 }).length === list.length && list.every(({ node: one, from, to }) => from === 0 && to === one.text.length) && some(list).length > 0;
  }

  const lines = () => {
    if (typing.place) return typing.ranges();
    return ranges();
  };

  return {
    // What the toolbar and the menus show.
    read() {
      const list = ranges();
      const things = stage.chosen();
      const on = Object.fromEntries(Object.entries(MARKS).map(([name, mark]) => [name, list.length > 0 && lookOf(list).every((look) => look[mark] !== undefined && look[mark] !== null)]));
      const style = drawn(list);
      const looks = list.length ? lookOf(list) : [];
      const sizes = said(list, "css:font-size");
      const [first] = painted();
      const prop = (name) => same(things.map(([, node]) => node.props[name]));
      const paint = (name) => same(painted().map(({ node }) => node.props[name]));
      return {
        ...on,
        words: list.length > 0,
        size: Math.round(toPx(same(sizes)) ?? (sizes.every((one) => one === null) ? drawnSize(list, style) : NaN)) || null,
        font: same(said(list, "css:font-family")),
        color: list.length ? same(said(list, "css:color")) : prop("css:color"),
        link: same(looks.map((look) => look.a)),
        align: same(lines().map(({ node }) => node.props["@data-align"])) ?? "start",
        list: same(lines().map(({ node }) => node.props["@data-list"])),
        middle: prop("@data-middle") === "yes",
        fill: paint(first && isLine(first.node) ? "css:color" : "css:background"),
        border: paint("css:border"),
        opacity: Number(prop("css:opacity") ?? 1),
      };
    },
    canFill: () => painted().some(canFill),
    canBorder: () => painted().some(canBorder),
    canStyleWords: () => Boolean(typing.place) || stage.chosen().some(([, node]) => holdsWords(node)),

    toggle(name) {
      const mark = MARKS[name];
      const list = ranges();
      const change = { [mark]: lookOf(list).every((look) => look[mark] !== undefined && look[mark] !== null) ? null : "" };
      if (some(list).length) return edit(some(list).map((one) => typing.marks(one, change)));
      if (typing.place) typing.setLook(change);
    },

    // font, size (in pixels) or color, or null for what the theme says.
    setWords(name, value) {
      const css = ON_BOX[name];
      const to = value !== null && name === "size" ? toCqw(value) : value;
      if (to !== null && !isText(to)) return;
      // A size for all the words is the box's, so that it can make them smaller.
      if (typing.place && !typing.cells && !(name === "size" && isWhole(ranges()))) {
        const list = some(ranges());
        return list.length ? edit(list.map((one) => typing.marks(one, { [css]: to }))) : typing.setLook({ [css]: to });
      }
      // The box says it for all its words, so new ones have it too, and no word says something else.
      const marked = some(ranges()).filter(({ node }) => runsOf(node).some(([, look]) => look[css] !== undefined));
      const other = inTables().filter(({ node }) => node.props[css] !== undefined);
      edit([...holders().map(({ place: at }) => ({ t: "set", ...at, props: { [css]: to } })), ...other.map(({ place: at }) => ({ t: "set", ...at, props: { [css]: null } })), ...marked.map((one) => typing.marks(one, { [css]: null }))]);
    },
    setLink(href, list = some(ranges())) {
      edit(list.map((one) => typing.marks(one, { a: href })));
    },
    // What a link is for: the chosen words, or the whole link that the caret is in.
    linkRanges() {
      const chosen = some(ranges());
      if (chosen.length || !typing.place) return chosen;
      const [one] = ranges();
      let [from, to, a] = [0, 0, null];
      for (const [length, look] of one ? runsOf(one.node) : []) {
        if (look.a !== a) [from, a] = [to, look.a];
        to += length;
        if (a !== undefined && from <= one.from && one.from <= to) return linkEnd(one, from, a);
      }
      return [];
    },

    // align is "start", "center", "end" or "justify", and list "bullet", "number" or null.
    setAlign: (align) => edit(lines().map(({ place: at }) => ({ t: "set", ...at, props: { "@data-align": align === "start" ? null : align } }))),
    setList(kind) {
      const all = lines().filter(({ place: at }) => at.para !== undefined);
      const to = all.every(({ node }) => node.props["@data-list"] === kind) ? null : kind;
      edit(all.map(({ place: at }) => ({ t: "set", ...at, props: { "@data-list": to, ...(to ? {} : { "@data-level": null }) } })));
    },
    // Tab and Shift Tab in a list: false when there is nothing to move.
    indent(by) {
      const all = lines().filter(({ node }) => node.props["@data-list"]);
      const actions = all.map(({ place: at, node }) => {
        const level = Math.min(5, Math.max(1, (Number(node.props["@data-level"]) || 1) + by));
        return { t: "set", ...at, props: { "@data-level": level === 1 ? null : String(level) } };
      });
      edit(actions);
      return all.length > 0;
    },

    // Words as the theme has them. Links stay.
    clear() {
      const list = some(ranges());
      const without = (node) => Object.fromEntries(runsOf(node).flatMap(([, look]) => Object.keys(look)).filter((name) => name !== "a" && !name.startsWith("a:")).map((name) => [name, null]));
      const marks = list.filter(({ node }) => Object.keys(without(node)).length).map((one) => typing.marks(one, without(one.node)));
      const boxes = (typing.place && !typing.cells ? [] : [...holders(), ...inTables()]).filter(({ node }) => node.props["css:font-family"] ?? node.props["css:color"]).map(({ place: at }) => ({ t: "set", ...at, props: { "css:font-family": null, "css:color": null } }));
      edit([...marks, ...boxes]);
    },

    setFill: (value) => edit(painted().filter(canFill).map(({ place: at, node }) => ({ t: "set", ...at, props: { [isLine(node) ? "css:color" : "css:background"]: value } }))),
    // { color, width, style }: what is not given stays as it is. null takes the border away, and a cell has to say
    // so, because the page gives it one.
    setBorder(change) {
      edit(painted().filter(canBorder).map(({ place: at, node }) => {
        const now = /^(\S+)\s+(solid|dashed|dotted)\s+(.+)$/.exec(node.props["css:border"] ?? "");
        const { width = now?.[1] ?? "0.25cqw", style = now?.[2] ?? "solid", color = now?.[3] ?? "var(--slide-ink)" } = change ?? {};
        return { t: "set", ...at, props: { "css:border": change ? [width, style, color].join(" ") : at.row === undefined ? null : "none" } };
      }));
    },
    setProp: (props) => edit(stage.chosen().map(([id]) => ({ t: "set", ...place(id), props }))),
  };
}
