import { pageCss } from "../ui/page-css.js";
import { LAYER_CSS, createObjectLayer } from "../appkit/objects/layer.js";
import { changeOf } from "../appkit/objects/geometry.js";
import { TOKENS } from "../ui/bevel.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { BOX, LAST, inOrder, own } from "./deck-doc.js";
import { isEmpty, newId, placeAfter } from "./make.js";
import { isMedia } from "./media.js";
import { drawingOf, isChart } from "./charts.js";
import { SLIDE, boxOf, isLine, placing } from "./place.js";
import { RAILS_CSS, createRails } from "./rails.js";
import { MOST as FULL, addRow, beside, cellOf, cellsOf, colsOf, draft, isTable, rowIds } from "./tables.js";

// The slide somebody works on: which one it is, how large it is shown, and choosing, moving and typing in
// its things. The slides stay in the page where the file has them. This one is shown at 1280 pixels wide,
// scaled to fit, and the others are hidden. All of that is in a style sheet of the editor's own.
export const PROMPTS = {
  title: "Add a title",
  subtitle: "Add a subtitle",
  "left-heading": "Add a heading",
  "right-heading": "Add a heading",
  number: "Add a number",
  caption: "Add a caption",
  picture: "Add an image",
  text: "Add text",
};
const LABEL = "Current slide";

const PAD = { wide: 40, compact: 32, phone: 14 };
const AREAS = {
  wide: '"list stage dock" minmax(0, 1fr) "list notes dock" auto / auto minmax(0, 1fr) auto',
  phone: '"stage" minmax(0, 1fr) "notes" auto "list" auto / minmax(0, 1fr)',
};
AREAS.compact = AREAS.wide;
const LEAST = 0.1;
const MOST = 4;

const css = ({ layout, scale, ground }) => `@media screen {
  :has(> [deck]) { position: relative; display: grid; flex: 1 1 auto; min-width: 0; min-height: 0; grid-template: ${AREAS[layout]}; }
  [deck] { grid-area: stage; position: relative; display: grid; grid-template: minmax(100%, auto) / minmax(100%, auto); min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; background: ${ground}; }
  [deck] > main { grid-area: 1 / 1; display: grid; place-content: center; box-sizing: border-box; margin: 0; padding: ${PAD[layout]}px; outline: none; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  [deck] > main > * { display: none; }
  [deck] > main > [slides-now] { grid-area: 1 / 1; display: block; box-sizing: border-box; width: ${SLIDE.w}px; height: ${SLIDE.h}px; margin: 0 ${SLIDE.w * (scale - 1)}px ${SLIDE.h * (scale - 1)}px 0; transform: scale(${scale}); transform-origin: 0 0; }
  [slides-now] > * { cursor: default; }
  [slides-now] > [data-kind="line"]::before { content: ""; position: absolute; inset: -10px 0; }
  [slides-now] :is(p, h1, h2, h3, h4, h5, h6)::after { content: none; }
  [slides-now] > :is(video, audio) { pointer-events: none; }
  [slides-now] > [slides-empty] { outline: 1px dashed color-mix(in srgb, currentColor 35%, transparent); }
  [slides-now] [slides-prompt]::before { content: attr(slides-prompt); display: block; position: static; height: 0; margin: 0; opacity: .55; pointer-events: none; }
  [slides-now] > [slides-prompt]::before { position: absolute; inset: 0; display: grid; place-items: center; height: auto; text-align: center; }
  [slides-now] [slides-chosen] { box-shadow: inset 0 0 0 999px color-mix(in srgb, ${TOKENS.teal} 22%, transparent); }
  [slides-now] table:has([slides-chosen]) ::selection { background: transparent; }
  [slides-now] [contenteditable="true"], [slides-now] > [contenteditable="true"] { cursor: text; outline: none; touch-action: auto; user-select: text; -webkit-user-select: text; }
}`;
const OVER_CSS = `.over { grid-area: 1 / 1; position: relative; z-index: 1; pointer-events: none; }${LAYER_CSS}${RAILS_CSS}`;

export const canType = (node) => Boolean(node?.paras || node?.text !== undefined) && node.props["@data-role"] !== "picture";
// Words with nothing around them: with no words, there is nothing to see.
const isBare = ({ props }) => props["@data-kind"] === "box" && !props["@data-role"] && !props["@data-shape"] && !Object.keys(props).some((name) => /^css:(?:background|border|box-shadow|outline)/.test(name));

//   deck, view, typing, commands   deck.js, view.js, text.js and the app's list of commands
//   onSlide()          another slide is shown
//   onChoose()         something else is chosen
//   onOpen(id, node)   a double click or Enter on something with no words in it
//   onRefused()        an edit was not taken
//   onSilent()         a film or a sound does not play
//   ground()           the color around the slide
//   marks              what else lies over the slide, each as { css, create({ over, rectOf, pointOf }) }, where create
//                      answers { draw, dispose }. rectOf(id) is where a thing is and pointOf(x, y) a place on the
//                      slide in percent, both in pixels of the element over it. boxOf(id) is where it would be
//                      if it were not turned, with its turn in r
export function createStage({ deck, view, typing, commands, marks = [], ground = () => undefined, onSlide = () => {}, onChoose = () => {}, onOpen = () => {}, onRefused = () => {}, onSilent = () => {} }) {
  const { root } = deck;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const styles = pageCss(doc);
  let layout = "wide";
  let zoom = "fit";
  let scale = 1;
  let now = null; // the slide that is shown
  let order = []; // the slides as they last stood, to know which one is beside one that goes away
  let layer = null;
  let over = null;
  let rails = null;
  let marked = [];
  let press = null; // the last press on the stage

  // ---- the slides ----

  const slides = () => inOrder(deck.view().slides).filter(([, slide]) => slide.objs).map(([id]) => id);
  const slide = () => own(deck.view().slides, now) ?? null;
  const section = () => (now === null ? null : view.elementOf({ slide: now }));
  const elementOf = (obj) => view.elementOf({ slide: now, obj });
  const nodeOf = (obj) => own(slide()?.objs, obj) ?? null;
  // Notes and comments are in the slide, and not on it.
  const shownOn = (page) => inOrder(page?.objs ?? {}).filter(([, node]) => node.props.pos !== LAST);
  // Asked for many times between two draws.
  let list = null;
  const things = () => (list ??= shownOn(slide()).filter(([id]) => elementOf(id)));
  let layerList = null;
  const objects = () => (layerList ??= things().map(([id, node]) => {
    const { "@data-lock": lock, "@data-group": group = null, "@data-kind": kind } = node.props;
    return {
      id, el: elementOf(id), locked: lock === "yes", group, ratio: kind === "image" || kind === "video", line: isLine(node), through: isMedia(node),
      get open() {
        return typing.place?.slide === now && typing.place.obj === id;
      },
    };
  }));
  const forget = () => (list = layerList = null);
  const drawMarks = () => marked.forEach((mark) => mark.draw());
  function refresh() {
    layer?.refresh();
    rails?.draw();
    drawMarks();
  }
  const box = (id) => boxOf(nodeOf(id), elementOf(id));

  function toStage(x, y) {
    const { left, top, width } = section()?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0 };
    const unit = SLIDE.w / (width || SLIDE.w * scale);
    return { x: (x - left) * unit, y: (y - top) * unit };
  }

  // ---- how large ----

  function fitting() {
    const room = PAD[layout] * 2;
    const [w, h] = [root.clientWidth - room, root.clientHeight - room];
    return w > 0 && h > 0 ? Math.floor(Math.min(w / SLIDE.w, h / SLIDE.h) * 1000) / 1000 : scale;
  }
  // at is a place on the screen that stays where it is, else the middle.
  function resize(at = null) {
    const next = Math.min(MOST, Math.max(LEAST, zoom === "fit" ? Math.max(fitting(), closer()) : zoom));
    const rect = root.getBoundingClientRect();
    const spot = at ?? { x: rect.left + root.clientWidth / 2, y: rect.top + root.clientHeight / 2 };
    const held = toStage(spot.x, spot.y);
    scale = next;
    styles.set(css({ layout, scale, ground: ground() ?? TOKENS.sunk }));
    if (zoom !== "fit") {
      const moved = toStage(spot.x, spot.y);
      root.scrollLeft += (held.x - moved.x) * scale;
      root.scrollTop += (held.y - moved.y) * scale;
    }
    refresh();
  }
  // On a phone a slide is too small to type in, so it comes closer: the box in use is as wide as the screen.
  function closer() {
    const { slide: page, obj } = typing.place ?? {};
    const node = layout === "phone" && page === now ? nodeOf(obj) : null;
    return node && node.props.pos !== LAST ? Math.min(1, (root.clientWidth - PAD.phone * 2) / box(obj).w) : 0;
  }
  function fit() {
    if (zoom !== "fit") return;
    resize();
    const el = closer() && view.elementOf(typing.place);
    if (!el) return;
    const [around, one] = [root.getBoundingClientRect(), el.getBoundingClientRect()];
    const range = one.height > around.height && doc.getSelection().rangeCount ? doc.getSelection().getRangeAt(0).getBoundingClientRect() : null;
    const line = range?.height ? range : one;
    root.scrollLeft += (one.left + one.right - around.left - around.right) / 2;
    root.scrollTop += (line.top + line.bottom - around.top - around.bottom) / 2;
  }
  const Observer = win.ResizeObserver;
  const watch = typeof Observer === "function" ? new Observer(fit) : null;
  watch?.observe(root);
  // Two fingers on a trackpad.
  function onWheel(event) {
    if (!event.ctrlKey) return;
    event.preventDefault();
    api.setZoom(Math.min(MOST, Math.max(LEAST, scale * Math.exp(-event.deltaY / 100))), { x: event.clientX, y: event.clientY });
  }

  // ---- two fingers ----

  // They make the slide larger and smaller, and move it. What lies between them stays between them.
  const fingers = new Map();
  let pinch = null;
  function between() {
    const [a, b] = fingers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, far: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
  function onFinger(event) {
    // In words that somebody types in, they are the browser's.
    if (event.pointerType !== "touch" || event.target.isContentEditable) return;
    if (event.isPrimary && fingers.size) {
      layer.cancel();
      fingers.clear();
      pinch = null;
    }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size < 2) return;
    event.stopImmediatePropagation();
    layer.cancel();
    pinch = fingers.size === 2 ? { ...between(), from: scale } : null;
  }
  function onFingerMove({ pointerId, clientX, clientY }) {
    if (!fingers.has(pointerId)) return;
    fingers.set(pointerId, { x: clientX, y: clientY });
    if (!pinch) return;
    const { x, y, far } = between();
    api.setZoom(Math.min(MOST, Math.max(LEAST, (pinch.from * far) / pinch.far)), pinch);
    root.scrollLeft -= x - pinch.x;
    root.scrollTop -= y - pinch.y;
    Object.assign(pinch, { x, y });
  }
  function onFingerUp({ pointerId }) {
    if (!fingers.delete(pointerId) || !pinch) return;
    pinch = null;
    if (scale <= fitting() * 1.02) api.setZoom("fit");
  }

  // ---- things shown elsewhere, while a person drags ----

  const rest = new Map();
  const CSS_UNIT = (key) => (key === "r" ? "deg" : "%");
  function preview(boxes) {
    if (Object.keys(boxes).length) rails?.hide();
    for (const id of [...rest.keys()]) {
      if (nodeOf(id)) view.restore({ slide: now, obj: id }, deck.view());
      if (!boxes[id]) rest.delete(id);
    }
    const shown = Object.entries(boxes).filter(([id]) => nodeOf(id) && elementOf(id));
    for (const [id] of shown) if (rest.get(id)?.node !== nodeOf(id)) rest.set(id, { node: nodeOf(id), box: box(id) });
    for (const [id, to] of shown) {
      const { node, box: from } = rest.get(id);
      const { style } = elementOf(id);
      for (const [key, value] of Object.entries(placing(node, from, changeOf(from, to) ?? {}))) {
        if (key.startsWith("css:")) style.setProperty(key.slice(4), value);
        else if (value === null) style.removeProperty(BOX[key]);
        else style.setProperty(BOX[key], value + CSS_UNIT(key));
      }
    }
    drawMarks();
    // A box of words is as high as its words, so a narrower one can come out higher.
    return Object.fromEntries(shown.map(([id, to]) => [id, isLine(nodeOf(id)) || nodeOf(id).props.h !== undefined ? to : { ...to, h: Math.max(to.h, elementOf(id).offsetHeight) }]));
  }

  // ---- what the layer hands over ----

  let nudged = 0;
  function commit(changes, how) {
    const objs = { ...slide()?.objs };
    const actions = [];
    const put = (obj, props) => {
      actions.push({ t: "set", slide: now, obj, props });
      objs[obj] = { ...objs[obj], props: { ...objs[obj].props, ...props } };
    };
    for (const { id, box: change, group, locked, after } of changes) {
      if (!own(objs, id)) continue;
      const props = change ? placing(nodeOf(id), box(id), change) : {};
      if (group !== undefined) props["@data-group"] = group;
      if (locked !== undefined) props["@data-lock"] = locked ? "yes" : null;
      if (after !== undefined) {
        const { [id]: moved, ...others } = objs;
        const { pos, moves } = placeAfter(others, after);
        for (const [one, to] of moves) put(one, { pos: to });
        props.pos = pos;
      }
      if (Object.keys(props).length) put(id, props);
      // A chart of another size is another drawing.
      if (isChart(objs[id]) && (props.w ?? props.h) !== undefined) actions.push({ t: "set", slide: now, obj: id, props: drawingOf(objs[id]) });
    }
    // An arrow key that is held down is one step to undo.
    const nudge = how === "nudge";
    if (nudge && Date.now() - nudged > 1000) deck.pause();
    if (nudge) nudged = Date.now();
    if (!deck.edit(actions, { typing: nudge })) onRefused();
  }

  // ---- films and sounds ----

  // Here they have no buttons of their own to press, because a press chooses them.
  const playing = () => [...(view.main()?.querySelectorAll("video, audio") ?? [])].filter((el) => !el.paused);
  function hush(except = null) {
    for (const el of playing()) if (el !== except) el.pause();
  }
  function play(id) {
    const el = elementOf(id);
    if (!el.paused) return el.pause();
    hush();
    el.muted = nodeOf(id).props["@muted"] !== undefined;
    el.play()?.catch?.((error) => error.name !== "AbortError" && onSilent());
  }

  // ---- typing ----

  function pointIn({ x, y }) {
    const at = doc.caretPositionFromPoint?.(x, y);
    const range = at ? null : doc.caretRangeFromPoint?.(x, y);
    const node = at?.offsetNode ?? range?.startContainer;
    return node ? view.where(node, at?.offset ?? range.startOffset) : null;
  }

  // to is "all", "end", a caret, or the place of a press. null leaves the caret to the browser.
  function begin(place, to) {
    if (typing.place && typing.place.obj !== place.obj) leaveText();
    if (!layer.selection.has(place.obj)) layer.selection.set([place.obj]);
    const pressed = to?.x !== undefined;
    typing.open(view.elementOf(place), place, pressed ? "end" : to);
    const spot = pressed && pointIn(to);
    if (spot && ["obj", "row", "col"].every((key) => spot[key] === place[key])) view.select({ anchor: spot });
    track();
    if (layout === "phone") fit();
    refresh();
    onChoose();
  }
  function openText(id, to = "all") {
    const node = nodeOf(id);
    if (!node || node.props["@data-lock"] === "yes") return;
    if (isTable(node)) {
      const pressed = to?.x === undefined ? null : view.cellOn(doc.elementFromPoint(to.x, to.y));
      return openCell(pressed?.obj === id && pressed.slide === now ? pressed : { obj: id, ...cellsOf(node)[0] }, to);
    }
    if (!canType(node)) return onOpen(id, node);
    begin({ slide: now, obj: id }, to);
  }

  // ---- the cells of a table ----

  function openCell({ obj, row, col }, to = "all") {
    // A cell somebody filled by hand, with more in it than words, stays as it is.
    if (cellOf(nodeOf(obj), { row, col })?.text !== undefined) begin({ slide: now, obj, row, col }, to);
  }
  // Where the cell in use is in its table, for when its row or its column goes away.
  let spot = null;
  function track() {
    const { obj, row, col } = typing.place ?? {};
    const grid = row === undefined ? null : nodeOf(obj)?.grid;
    spot = grid ? { obj, row: rowIds(grid).indexOf(row), col: colsOf(grid).indexOf(col) } : null;
  }
  // The caret goes to the cell that is there now, or nowhere when a coworker took the old one away: what is typed
  // next was not for that one. The table does not stay chosen, because the next Backspace would take it away.
  function lostCell(mine) {
    const was = spot;
    const grid = was && nodeOf(was.obj)?.grid;
    if (!grid) return;
    const near = (ids, at) => ids[Math.min(at, ids.length - 1)];
    if (mine) openCell({ obj: was.obj, row: near(rowIds(grid), was.row), col: near(colsOf(grid), was.col) }, "end");
    if (!typing.place) layer.selection.clear();
  }
  // A menu in a table is for the cell under it, unless that is one of those in use.
  function menuCell(target) {
    const cell = view.cellOn(target);
    const [id, ...others] = layer.selection.ids();
    if (cell?.slide !== now || cell.obj !== id || others.length || nodeOf(id).props["@data-lock"] === "yes") return;
    if (typing.ranges().some(({ place }) => place.row === cell.row && place.col === cell.col)) return;
    openCell(cell, null);
    const at = { row: cell.row, col: cell.col };
    if (typing.place?.obj === id) typing.setCells({ from: at, to: at });
  }
  // A press in the table that is open goes to its cell, and a drag from there, or a press with Shift, chooses
  // several.
  let taken = false; // the browser does nothing with this press
  function pressCell(event, { obj, row, col }) {
    const { place } = typing;
    // Inside the cell in use, a press with Shift selects words.
    taken = event.shiftKey && (Boolean(typing.cells) || row !== place.row || col !== place.col);
    if (taken) {
      event.preventDefault();
      event.stopPropagation();
      return typing.setCells({ from: typing.cells?.from ?? { row: place.row, col: place.col }, to: { row, col } });
    }
    typing.setCells(null);
    if (row !== place.row || col !== place.col) openCell({ obj, row, col }, null);
    if (event.pointerType === "touch") return;
    const from = { row, col };
    const stop = () => {
      win.removeEventListener("pointermove", onDrag);
      win.removeEventListener("pointerup", stop);
      win.removeEventListener("pointercancel", stop);
    };
    function onDrag({ buttons, clientX, clientY }) {
      const over = buttons & 1 && typing.place?.obj === obj ? view.cellOn(doc.elementFromPoint(clientX, clientY)) : null;
      if (!(buttons & 1)) return stop();
      if (over?.obj !== obj) return;
      typing.setCells(over.row === row && over.col === col ? null : { from, to: { row: over.row, col: over.col } });
    }
    win.addEventListener("pointermove", onDrag);
    win.addEventListener("pointerup", stop);
    win.addEventListener("pointercancel", stop);
  }
  function onMouse(event) {
    if (!taken) return;
    taken = false;
    event.preventDefault();
    event.stopPropagation();
  }
  // Tab and Shift Tab. After the last cell comes a new row.
  function nextCell(by) {
    const { slide: page, obj, row, col } = typing.place ?? {};
    if (row === undefined) return false;
    const node = nodeOf(obj);
    let to = beside(node, { row, col }, by);
    while (to && to.node.text === undefined) to = beside(node, to, by);
    if (!to && by > 0 && rowIds(node.grid).length < FULL.rows) {
      const more = draft(deck);
      const fresh = addRow(more, { slide: page, obj }, rowIds(node.grid).at(-1));
      if (!deck.edit(more.actions)) onRefused();
      else to = { row: fresh, col: colsOf(node.grid)[0] };
    }
    if (to) openCell({ obj, ...to });
    return true;
  }

  // Typing ends. A box of words that somebody left empty goes away, because nobody could find it again.
  function leaveText() {
    const { place } = typing;
    if (!place) return;
    typing.close();
    const node = own(own(deck.view().slides, place.slide)?.objs, place.obj);
    if (node && node.props.pos !== LAST && isBare(node) && isEmpty(node)) deck.edit({ t: "del", ...place });
    if (layout === "phone") fit();
    refresh();
    onChoose();
  }

  function onPress(event) {
    const { place } = typing;
    press = { x: event.clientX, y: event.clientY, open: place?.obj ?? null };
    taken = false;
    if (!place || over?.host.contains(event.target)) return;
    const cell = place.row === undefined ? null : view.cellOn(event.target);
    const same = cell?.slide === place.slide && cell?.obj === place.obj;
    // The other button, or Ctrl and a click on a Mac, opens a menu. That is for the cells that are chosen, so they
    // and the caret stay.
    const asks = event.button || (event.ctrlKey && commands.mac);
    if (same && asks) taken = Boolean(typing.cells) || !event.target.isContentEditable;
    else if (same) pressCell(event, cell);
    else if (!same && !view.elementOf(place)?.contains(event.target)) leaveText();
  }
  // One click is enough to type in a box that asks for words.
  function onClick(event) {
    const [id] = layer.selection.ids();
    if (!press || typing.place || layer.selection.ids().length !== 1 || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
    if (nodeOf(id).props["@data-role"] && isEmpty(nodeOf(id)) && elementOf(id).contains(event.target)) openText(id, "end");
  }
  // A letter takes the place of the words in the chosen box, as in other apps for slides.
  function onKey(event) {
    if (event.key.length !== 1 || event.key === " " || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || typing.place || event.defaultPrevented) return;
    const ids = layer.selection.ids();
    if (ids.length === 1 && canType(nodeOf(ids[0]))) openText(ids[0], "all");
  }

  // ---- the page ----

  function paint() {
    for (const one of view.main().children) if (one.hasAttribute("slides-now") !== (one === section())) one.toggleAttribute("slides-now");
    for (const [id, node] of things()) {
      const el = elementOf(id);
      if (el.localName === "video" && el.controls) {
        el.controls = false;
        el.setAttribute("slides-controls", "");
      }
      const role = node.props["@data-role"];
      const asks = Boolean(role) && isEmpty(node);
      const words = asks ? (PROMPTS[role] ?? PROMPTS.text) : null;
      const [first, ...others] = node.paras ? [...el.children] : [];
      el.toggleAttribute("slides-empty", asks);
      const say = (one, text) => (text === null ? one.removeAttribute("slides-prompt") : one.getAttribute("slides-prompt") !== text && one.setAttribute("slides-prompt", text));
      say(el, first ? null : words);
      if (first) say(first, words);
      for (const one of others) say(one, null);
    }
  }

  function choose(id) {
    now = id;
    forget();
    rest.clear();
    paint();
    root.scrollTo?.(0, 0);
    if (zoom !== "fit") resize();
  }

  function build() {
    const main = view.main();
    main.setAttribute("tabindex", "0");
    main.setAttribute("aria-label", LABEL);
    const content = doc.createElement("div");
    content.className = "over";
    over = mountEditorUI({ name: "slides-handles", content, css: [OVER_CSS + marks.map(({ css: one }) => one).join("")], parent: root, attributes: { "slides-own": "", "sap-ignore": "" } });
    layer = createObjectLayer({
      stage: main,
      overlay: content,
      objects,
      box,
      frame: () => ({ x: 0, y: 0, ...SLIDE }),
      toStage,
      preview,
      commit,
      commands,
      newGroup: newId,
      open: (id) => openText(id, press?.twice ? press : "all"),
      onChange() {
        rails?.draw();
        if (layer) onChoose();
      },
    });
    rails = createRails({
      over: content,
      table() {
        const [id, ...others] = layer.selection.ids();
        const node = id !== undefined && !others.length ? nodeOf(id) : null;
        return isTable(node) && node.props["@data-lock"] !== "yes" && elementOf(id) ? { el: elementOf(id), node, place: { slide: now, obj: id } } : null;
      },
      commit: (actions) => deck.edit(actions) || onRefused(),
    });
    const inside = ({ left, top, width, height }) => {
      const zero = content.getBoundingClientRect();
      return { left: left - zero.left, top: top - zero.top, width, height };
    };
    const geometry = {
      over: content,
      rectOf: (id) => (nodeOf(id) && elementOf(id) ? inside(elementOf(id).getBoundingClientRect()) : null),
      pointOf(x, y) {
        const page = inside(section()?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0 });
        return { left: page.left + (page.width * x) / 100, top: page.top + (page.height * y) / 100 };
      },
      boxOf(id) {
        if (!nodeOf(id) || !elementOf(id)) return null;
        const { x, y, w, h, r } = box(id);
        const { left, top } = geometry.pointOf(0, 0);
        return { left: left + x * scale, top: top + y * scale, width: w * scale, height: h * scale, r };
      },
    };
    marked = marks.map(({ create }) => create(geometry));
    main.addEventListener("click", onClick);
    main.addEventListener("keydown", onKey);
    main.addEventListener("focus", leaveText);
  }
  function takeDown() {
    const main = view.main();
    rails?.dispose();
    for (const mark of marked) mark.dispose();
    marked = [];
    layer?.dispose();
    main?.removeEventListener("click", onClick);
    main?.removeEventListener("keydown", onKey);
    main?.removeEventListener("focus", leaveText);
    layer = rails = null;
    over?.remove();
  }
  // The second click of a double click says where the caret goes, and Enter does not.
  const onDouble = (event) => {
    press = { x: event.clientX, y: event.clientY, twice: true };
    win.setTimeout(() => (press = null));
  };
  const listeners = [
    [root, "pointerdown", onFinger, true],
    [root, "pointerdown", onPress, true],
    [root, "mousedown", onMouse, true],
    [root, "dblclick", onDouble, true],
    [root, "wheel", onWheel, { passive: false }],
    [win, "pointermove", onFingerMove],
    [win, "pointerup", onFingerUp],
    [win, "pointercancel", onFingerUp],
  ];
  for (const [target, type, fn, how] of listeners) target.addEventListener(type, fn, how);

  const api = {
    root,
    // The current slide, by id, and as the deck has it.
    get now() {
      return now;
    },
    slide,
    slides,
    get selection() {
      return layer.selection;
    },
    // A tap adds to what is chosen.
    get adding() {
      return layer.adding;
    },
    // [[id, node]], from the back to the front
    chosen: () => layer.selection.ids().map((id) => [id, nodeOf(id)]),
    box,
    toStage,
    elementOf,
    // What lies over the slide looks again.
    drawMarks,
    openText,
    openCell,
    nextCell,
    menuCell,
    play,
    hush,
    leaveText,
    focus: () => view.main().focus({ preventScroll: true }),
    get hasFocus() {
      return doc.activeElement === view.main();
    },
    show(id) {
      if (id === now || !own(deck.view().slides, id)?.objs) return;
      leaveText();
      hush();
      layer.selection.clear();
      choose(id);
      refresh();
      onSlide();
    },
    // Changes as the layer makes them: [{ id, box, group, locked, after }].
    commit,
    // Puts new things on top of the slide as one step, and chooses them: [[id, value]]. gone are things that
    // go away with it, and the first new one stands where the first of those stood.
    add(entries, { gone = [], slide: page = now } = {}) {
      const objs = { ...own(deck.view().slides, page)?.objs };
      const ids = shownOn({ objs }).map(([id]) => id);
      const actions = [];
      let after = (gone.length ? ids[ids.indexOf(gone[0]) - 1] : ids.at(-1)) ?? null;
      for (const [id, value] of entries) {
        const { pos, moves } = placeAfter(objs, after);
        for (const [one, to] of moves) {
          actions.push({ t: "set", slide: page, obj: one, props: { pos: to } });
          objs[one] = { ...objs[one], props: { ...objs[one].props, pos: to } };
        }
        objs[id] = { ...value, props: { ...value.props, pos } };
        actions.push({ t: "add", slide: page, obj: id, value: objs[id] });
        after = id;
      }
      for (const id of gone) if (own(objs, id)) actions.push({ t: "del", slide: page, obj: id });
      if (!deck.edit(actions)) return onRefused();
      if (page === now) layer.selection.set(entries.map(([id]) => id));
    },
    // The slide after or before this one, or the first or last.
    step(by) {
      const all = slides();
      const at = Math.min(all.length - 1, Math.max(0, all.indexOf(now) + by));
      if (all[at]) api.show(all[at]);
    },
    // After the view drew the deck. lost: the place somebody typed in is gone. mine: by an edit of this tab.
    drawn({ lost = false, mine = true } = {}) {
      forget();
      const all = slides();
      const was = now;
      if (!all.includes(now)) {
        const at = order.indexOf(now);
        choose(order.slice(at + 1).find((id) => all.includes(id)) ?? order.slice(0, Math.max(0, at)).findLast((id) => all.includes(id)) ?? all[0] ?? null);
      } else paint();
      order = all;
      refresh();
      if (lost) lostCell(mine);
      if (lost && layout === "phone") fit();
      track();
      if (now !== was) onSlide();
    },
    // "fit", or a number, and what is shown now
    get zoom() {
      return zoom;
    },
    get scale() {
      return scale;
    },
    setZoom(next, at = null) {
      zoom = next;
      resize(at);
      onChoose();
    },
    setLayout(next) {
      layout = next;
      resize();
    },
    // The page has other elements than before, after something else wrote the deck into it.
    restart(work) {
      typing.close();
      takeDown();
      work();
      build();
      api.drawn();
      resize();
    },
    dispose() {
      watch?.disconnect();
      takeDown();
      for (const [target, type, fn, how] of listeners) target.removeEventListener(type, fn, how);
      view.main()?.removeAttribute("tabindex");
      styles.remove();
    },
  };

  build();
  order = slides();
  choose(order[0] ?? null);
  resize();
  return api;
}
