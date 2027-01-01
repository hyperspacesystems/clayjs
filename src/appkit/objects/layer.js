import { TOKENS } from "../../ui/bevel.js";
import { defineArrange } from "./arrange.js";
import { SIDES, angleTo, atStep, bounds, changeOf, corners, endsOf, keepingShape, lineBetween, middle, overlaps, resize, snap, turnBy } from "./geometry.js";
import { createSelection } from "./selection.js";

// Selecting, moving, resizing and turning things on a stage. It knows boxes and ids, never what a
// thing is, and it never writes to the document: while a person drags it asks the app to show the
// things elsewhere, and when they let go it hands over one list of changes.
//   stage      the element the things are in. It has a tabindex, touch-action and user-select none, and
//              -webkit-touch-callout none, or a phone lifts a picture that is pressed for long
//   overlay    one over it for the handles and guides, with pointer-events none
//   objects()  [{ id, el, locked, group, ratio, line, open, through }], from the back to the front. ratio: a corner
//              keeps its shape without Shift, as a picture does. line: it has two ends and nothing else to
//              pull. open: somebody types in it, so no handle lies over its words. through: a press goes through
//              its element, so its place says that it was pressed
//   box(id)    { x, y, w, h, r } in the stage's units, the same across and down
//   frame()    the stage itself as a box, which things snap to and line up with
//   toStage(clientX, clientY)   { x, y }: the app has its own zoom
//   preview(boxes)   show these things there, { id: box }, and all others where they are. It may answer
//              with the boxes as they came out, for a text box that grew with its words
//   commit(changes, how)   once for each thing a person does. A change is { id } with the group, locked,
//              after (arrange.js) or box it gets now, and a box has only the values that changed, so a
//              coworker's resize during a move stands; how is "move", "resize", "turn", "align" ...
//   open(id)   a double click or Enter: the app edits what is in it
//   commands   the app's list (appkit/commands.js), which gets all that menus and keys do here
//   newGroup() an id for a group
const NEAR = 6; // how close, in pixels on the screen, a line pulls
const SLOP = { mouse: 4, pen: 6, touch: 10 }; // a press that moves less is a click: a finger rolls
const LEAST = 8; // no thing gets smaller, in pixels on the screen
const STEP = 15; // degrees, with Shift
const HOLD = 550; // milliseconds after which a finger that stays asks for the menu
const TWICE = { time: 400, far: 24 }; // two taps this close together are a double click
const EDGE = 8; // the round handle is at least this far inside the overlay, in pixels

const CURSORS = ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"];
const DIRECTION = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
// In pixels on the screen: a side shorter than room has no handle in its middle, reach is how far around a
// handle it can be taken, and knob is how far off the round one is. A finger needs 44 pixels.
const MOUSE = { room: 36, reach: 9, knob: 24 };
const FINGER = { room: 66, reach: 22, knob: 46 };

const cursorOf = (handle, turn) => CURSORS[Math.round((((DIRECTION[handle] + turn) % 180) + 180) / 45) % 4];

export function createObjectLayer({ stage, overlay, objects, box, frame, toStage, preview, commit, commands, newGroup, open = () => {}, onChange = () => {} }) {
  const doc = stage.ownerDocument;
  const view = doc.defaultView;
  const selection = createSelection({
    objects,
    onChange() {
      if (!selection.ids().length) adding = false;
      draw();
      onChange();
    },
  });
  let drag = null;
  let clicked = null; // the thing of the last click, which a double click opens
  let byKey = false; // the last thing a person did here was to press a key
  let adding = false; // a tap adds to what is chosen, or takes away from it, as a press with Shift does
  let holding = 0;
  let tap = null; // the last tap of a finger

  // Without what a coworker locked or took away since the drag began.
  const still = (boxes) => Object.fromEntries(objects().filter(({ id, locked }) => !locked && boxes?.[id]).map(({ id }) => [id, boxes[id]]));
  const perPixel = () => toStage(1, 0).x - toStage(0, 0).x;
  // What takes no press of its own, such as a film with its buttons, is found by its place.
  function idAt({ target, clientX, clientY }) {
    const all = objects();
    const at = all.findLastIndex(({ el }) => el === target || el.contains(target));
    const over = all.slice(at + 1).filter(({ through }) => through);
    const point = over.length ? { ...toStage(clientX, clientY), w: 0, h: 0 } : null;
    return (over.findLast(({ id }) => overlaps(point, box(id))) ?? all[at])?.id ?? null;
  }
  // What lies under a handle.
  function under({ clientX, clientY }) {
    const point = { ...toStage(clientX, clientY), w: 0, h: 0 };
    return objects().findLast(({ id }) => overlaps(point, box(id)))?.id ?? null;
  }
  const boxesOf = (ids) => ids.map((id) => ({ id, ...(drag?.shown?.[id] ?? drag?.now?.[id] ?? box(id)) }));
  const isFree = (event) => event.metaKey || event.ctrlKey;

  // ---- drawing ----

  // A place on the stage, in pixels from the overlay's corner.
  function placer() {
    const zero = toStage(0, 0);
    const unit = perPixel();
    const { left, top } = overlay.getBoundingClientRect();
    return (point) => ({ x: (point.x - zero.x) / unit - left, y: (point.y - zero.y) / unit - top });
  }

  function mark(className, { x, y, w, h, r = 0 }) {
    const el = doc.createElement("div");
    el.className = className;
    el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;${r ? `rotate:${r}deg;` : ""}`;
    return el;
  }

  function outline(one, className, at, unit) {
    const from = at(one);
    return mark(className, { ...from, w: one.w / unit, h: one.h / unit, r: one.r });
  }

  // The handles stay the same elements: a finger's press ends when the element it is on goes away.
  const marks = doc.createElement("div");
  const grips = Object.fromEntries([...Object.keys(SIDES), "turn", "start", "end"].map((name) => {
    const el = doc.createElement("div");
    el.className = name === "turn" ? "handle turn" : "handle";
    el.dataset.handle = name;
    el.hidden = true;
    return [name, el];
  }));
  overlay.replaceChildren(marks, ...Object.values(grips));

  // A handle at a place on the overlay. It reaches out as far as a finger needs, and over the thing itself
  // for at most a quarter, so the middle is always there to move it.
  function grip(name, { x, y }, { turn = 0, reach, inside = {} }) {
    const el = grips[name];
    const { top = reach, right = reach, bottom = reach, left = reach } = inside;
    el.hidden = false;
    el.style.cssText = `left:${x}px;top:${y}px;${turn ? `rotate:${turn}deg;` : ""}--reach:${[top, right, bottom, left].map((size) => `-${Math.min(size, reach)}px`).join(" ")};`;
    if (SIDES[name]) el.style.cursor = cursorOf(name, turn);
    return el;
  }

  function handles(around, at, unit) {
    const { room, reach, knob } = view.matchMedia?.("(pointer: coarse)").matches ? FINGER : MOUSE;
    const turn = around.r ?? 0;
    const [w, h] = [around.w / unit, around.h / unit];
    if (around.line) {
      const [start, end] = endsOf(around).map(at);
      return [grip("start", start, { turn, reach, inside: { right: w / 4 } }), grip("end", end, { turn, reach, inside: { left: w / 4 } })];
    }
    const [nw, ne, se, sw] = corners(around).map(at);
    const between = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const small = room === FINGER.room && Math.min(w, h) < room;
    const fits = ([name, [sx, sy]]) => name === drag?.handle || (sx && sy) || (!small && (sx ? h : w) >= room);
    const out = Object.entries(SIDES).filter(fits).map(([name, [sx, sy]]) => {
      const spot = between(between(nw, ne, (sx + 1) / 2), between(sw, se, (sx + 1) / 2), (sy + 1) / 2);
      const inside = { ...(sy <= 0 ? { bottom: h / 4 } : {}), ...(sy >= 0 ? { top: h / 4 } : {}), ...(sx <= 0 ? { right: w / 4 } : {}), ...(sx >= 0 ? { left: w / 4 } : {}) };
      return grip(name, spot, { turn, reach, inside });
    });
    const [top, bottom] = [between(nw, ne, 0.5), between(sw, se, 0.5)];
    const far = Math.hypot(top.x - bottom.x, top.y - bottom.y) || 1;
    const off = (from, by) => ({ x: from.x + ((top.x - bottom.x) / far) * by, y: from.y + ((top.y - bottom.y) / far) * by });
    // Above the thing, or below it or in it where nobody could reach it above. During a turn it stays on its side.
    const knobs = [off(top, knob), off(bottom, -knob), off(top, -knob)];
    const { width, height } = overlay.getBoundingClientRect();
    const free = Math.max(0, knobs.findIndex(({ x, y }) => x >= EDGE && y >= EDGE && x <= width - EDGE && y <= height - EDGE));
    return [...out, grip("turn", knobs[drag?.handle === "turn" ? (drag.side ??= free) : free], { reach })];
  }

  function draw() {
    const at = placer();
    const unit = perPixel();
    const chosen = boxesOf(selection.ids());
    const movable = boxesOf(selection.units().flat());
    const parts = chosen.map((one) => outline(one, movable.some(({ id }) => id === one.id) ? "outline" : "outline locked", at, unit));
    const alone = movable.length === 1 ? objects().find(({ id }) => id === movable[0].id) : null;
    const around = alone ? { ...movable[0], line: alone.line } : bounds(movable);
    if (movable.length > 1) parts.push(outline(around, "outline all", at, unit));
    const shown = around && !alone?.open && drag?.kind !== "move" ? handles(around, at, unit) : [];
    for (const el of Object.values(grips)) el.hidden = !shown.includes(el);
    if (drag?.area) parts.push(outline(drag.area, "area", at, unit));
    for (const { axis, at: line, from, to } of drag?.guides ?? []) {
      const [a, b] = axis === "x" ? [{ x: line, y: from }, { x: line, y: to }] : [{ x: from, y: line }, { x: to, y: line }];
      const [p, q] = [at(a), at(b)];
      parts.push(mark("guide", { ...p, w: Math.max(1, q.x - p.x), h: Math.max(1, q.y - p.y) }));
    }
    marks.replaceChildren(...parts);
  }

  // ---- a drag ----

  const toSnapTo = (ids) => [frame(), ...objects().filter(({ id }) => !ids.includes(id)).map(({ id }) => bounds([box(id)]))];

  const kinds = {
    move(event, by) {
      if (event.shiftKey) by = Math.abs(by.x) > Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y };
      const place = (dx, dy) => drag.start.map((one) => ({ ...one, x: one.x + dx, y: one.y + dy }));
      const pull = isFree(event) ? { dx: 0, dy: 0, guides: [] } : snap(bounds(place(by.x, by.y)), drag.others, NEAR * perPixel());
      const keep = (axis, amount) => (event.shiftKey && by[axis] === 0 ? 0 : amount);
      drag.guides = pull.guides.filter(({ axis }) => !(event.shiftKey && by[axis] === 0));
      return place(by.x + keep("x", pull.dx), by.y + keep("y", pull.dy));
    },
    resize(event, by) {
      const { around, start, handle } = drag;
      const alone = start.length === 1;
      const shape = handle.length === 2 && event.shiftKey !== Boolean(alone && objects().find(({ id }) => id === start[0].id)?.ratio);
      const options = { min: LEAST * perPixel(), fromMiddle: event.altKey, keepRatio: !alone || shape };
      let now = resize(around, handle, by.x, by.y, options);
      drag.guides = [];
      if (!around.r && !isFree(event)) {
        const pull = snap(now, drag.others, NEAR * perPixel(), handle);
        const to = options.keepRatio ? keepingShape(around, handle, now, pull, options) : { x: by.x + pull.dx, y: by.y + pull.dy };
        if (pull.guides.length) now = resize(around, handle, to.x, to.y, options);
        drag.guides = snap(now, drag.others, 0.01, handle).guides;
      }
      if (alone) return [{ id: start[0].id, ...now }];
      const k = now.w / around.w;
      return start.map((one) => {
        const at = middle(one);
        const [w, h] = [one.w * k, one.h * k];
        return { ...one, x: now.x + (at.x - around.x) * k - w / 2, y: now.y + (at.y - around.y) * k - h / 2, w, h };
      });
    },
    // One end of a line. The other end stays.
    end(event, by) {
      const [one] = drag.start;
      const [start, end] = endsOf(one);
      const [from, was] = drag.handle === "start" ? [end, start] : [start, end];
      let to = { x: was.x + by.x, y: was.y + by.y };
      drag.guides = [];
      if (event.shiftKey) to = atStep(from, to, STEP);
      else if (!isFree(event)) {
        const pull = snap({ ...to, w: 0, h: 0 }, drag.others, NEAR * perPixel());
        to = { x: to.x + pull.dx, y: to.y + pull.dy };
        drag.guides = pull.guides;
      }
      if (Math.hypot(to.x - from.x, to.y - from.y) < LEAST * perPixel()) return boxesOf([one.id]);
      return [{ id: one.id, ...(drag.handle === "start" ? lineBetween(to, from, one.h) : lineBetween(from, to, one.h)) }];
    },
    turn(event, by, point) {
      const from = middle(drag.around);
      let degrees = angleTo(from, point) - angleTo(from, drag.from);
      const whole = drag.start.length === 1 ? drag.start[0].r ?? 0 : 0;
      if (event.shiftKey) degrees = Math.round((whole + degrees) / STEP) * STEP - whole;
      return turnBy(drag.start, degrees, from);
    },
    around(event, by) {
      const { from } = drag;
      drag.area = { x: Math.min(from.x, from.x + by.x), y: Math.min(from.y, from.y + by.y), w: Math.abs(by.x), h: Math.abs(by.y), r: 0 };
      const { area } = drag;
      selection.around((id) => overlaps(area, box(id)), { keep: drag.keep });
      return null;
    },
  };

  function begin(event, kind, more = {}) {
    const ids = kind === "around" ? [] : selection.units().flat();
    const start = boxesOf(ids);
    drag = { kind, pointer: event.pointerId, press: { x: event.clientX, y: event.clientY }, from: toStage(event.clientX, event.clientY), start, around: start.length === 1 ? start[0] : bounds(start), others: toSnapTo(ids), moved: false, now: null, shown: null, guides: [], ...more };
    view.addEventListener("pointermove", onMove);
    view.addEventListener("pointerup", onUp);
    view.addEventListener("pointercancel", onLost);
    view.addEventListener("keydown", onEscape, true);
  }

  function end() {
    view.clearTimeout(holding);
    view.removeEventListener("pointermove", onMove);
    view.removeEventListener("pointerup", onUp);
    view.removeEventListener("pointercancel", onLost);
    view.removeEventListener("keydown", onEscape, true);
    const was = drag;
    drag = null;
    return was;
  }

  function onMove(event) {
    if (event.pointerId !== drag.pointer) return;
    // A menu can take the end of a press for itself.
    if (!event.buttons) return cancel();
    if (!drag.moved && Math.hypot(event.clientX - drag.press.x, event.clientY - drag.press.y) < (SLOP[event.pointerType] ?? SLOP.mouse)) return;
    if (!drag.moved) {
      view.clearTimeout(holding);
      stage.setPointerCapture?.(event.pointerId);
      stage.focus({ preventScroll: true });
    }
    drag.moved = true;
    const point = toStage(event.clientX, event.clientY);
    const placed = drag.start.length || drag.kind === "around" ? kinds[drag.kind](event, { x: point.x - drag.from.x, y: point.y - drag.from.y }, point) : null;
    if (placed) {
      drag.now = Object.fromEntries(placed.map(({ id, ...one }) => [id, one]));
      drag.shown = preview(still(drag.now));
    }
    draw();
  }

  function onUp(event) {
    if (event.pointerId !== drag.pointer) return;
    const was = end();
    if (!was.moved) was.click?.();
    clicked = was.moved ? null : (was.pressed ?? null);
    const now = still(was.now);
    const changes = was.start.filter(({ id }) => now[id]).map((one) => ({ id: one.id, box: changeOf(one, now[one.id]) })).filter((change) => change.box);
    if (was.now) preview({});
    if (changes.length) commit(changes, was.kind === "end" ? "resize" : was.kind);
    draw();
    if (event.pointerType === "touch") onTap(event, was);
  }

  function cancel() {
    if (!drag) return;
    const was = end();
    if (was.now) preview({});
    was.restore?.();
    draw();
  }

  // A palm on the screen is another pointer, and the system takes it back.
  function onLost(event) {
    if (event.pointerId === drag.pointer) cancel();
  }

  function onEscape(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }

  // ---- a finger ----

  // Two taps are a double click, also in a browser that makes none of them.
  function onTap({ target, clientX, clientY }, { moved, pressed = null }) {
    if (adding) return;
    const now = Date.now();
    const twice = !moved && tap?.id === pressed && now - tap.time < TWICE.time && Math.hypot(clientX - tap.x, clientY - tap.y) < TWICE.far;
    tap = moved || twice ? null : { id: pressed, x: clientX, y: clientY, time: now };
    if (!twice) return;
    target.dispatchEvent(new view.MouseEvent("dblclick", { bubbles: true, cancelable: true, composed: true, clientX, clientY }));
    // What opened can have moved the stage, so the browser's own clicks for this tap would be on something else.
    passOver(["mousedown", "mouseup", "click", "dblclick"])();
  }

  // What the browser still says about a press that is answered already. The answer is called when the finger has
  // left: then it goes on until the next press, or for half a second.
  function passOver(types) {
    const stop = (event) => (event.preventDefault(), event.stopImmediatePropagation());
    types.forEach((type) => view.addEventListener(type, stop, { capture: true, passive: false }));
    return () => {
      const end = () => {
        view.clearTimeout(late);
        view.removeEventListener("pointerdown", end, true);
        types.forEach((type) => view.removeEventListener(type, stop, true));
      };
      const late = view.setTimeout(end, 500);
      view.addEventListener("pointerdown", end, true);
    };
  }

  // A finger that stays asks for the menu. Chrome on Android says so itself, and Safari on an iPhone does not.
  function hold({ target, pointerType, clientX, clientY }) {
    if (pointerType !== "touch") return;
    holding = view.setTimeout(() => {
      target.dispatchEvent(new view.MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, button: 2, clientX, clientY }));
      // The finger is still down, over the menu that has just opened. Lifting it is no press on that menu.
      const lifted = passOver(["touchend", "contextmenu", "mousedown", "mouseup", "click"]);
      const done = () => {
        view.removeEventListener("pointerup", done, true);
        view.removeEventListener("pointercancel", done, true);
        lifted();
      };
      view.addEventListener("pointerup", done, true);
      view.addEventListener("pointercancel", done, true);
    }, HOLD);
  }

  // ---- the pointer ----

  function onDown(event) {
    byKey = false;
    if (event.button || drag || event.target.isContentEditable) return;
    const handle = event.target.dataset?.handle;
    // While taps add to what is chosen, the handles around all of it lie over some of the things.
    if (handle) return begin(event, handle === "turn" ? "turn" : SIDES[handle] ? "resize" : "end", { handle, click: adding ? () => selection.press(under(event), { add: true }) : null });
    hold(event);
    const id = idAt(event);
    // On a Mac, Ctrl and a click is the right click.
    const keys = event.shiftKey || event.metaKey || (event.ctrlKey && !commands.mac);
    const add = keys || adding;
    // A box can be dragged from an empty spot, and from a locked picture that fills the whole stage.
    if (id === null || objects().find((one) => one.id === id).locked) {
      const keep = add ? selection.ids() : [];
      return begin(event, "around", { keep, pressed: id, restore: selection.keep(), click: () => selection.press(id, { add: keys || (adding && id !== null) }) });
    }
    // Shift on a chosen thing takes it away only when nothing is dragged: Shift also keeps a drag straight.
    const had = selection.has(id);
    if (!had || !add) selection.press(id, { add });
    begin(event, "move", { pressed: id, click: had ? () => (add ? selection.press(id, { add }) : selection.again(id)) : null });
  }

  // The browser would select words or drag a picture, and leave the keys with the field that had them.
  function onMouse(event) {
    if (event.target.isContentEditable) return;
    event.preventDefault();
    stage.focus({ preventScroll: true });
  }

  function onDouble(event) {
    if (!event.target.isContentEditable && selection.has(clicked)) commands.run("open-thing");
  }

  // A right click, Ctrl and a click on a Mac, or a long press: the app opens its menu for what is chosen.
  // The Menu key and Shift+F10 say nothing about a place, and neither does a handle.
  function onContext(event) {
    if (event.target.isContentEditable) return;
    cancel();
    if (!byKey && stage.contains(event.target)) selection.press(idAt(event));
  }

  // A link in the words of a thing is not followed, and a picture is not dragged out of the page.
  function onOwn(event) {
    if (!event.target.isContentEditable) event.preventDefault();
  }

  const listeners = [
    [stage, "pointerdown", onDown],
    [overlay, "pointerdown", onDown],
    [stage, "mousedown", onMouse],
    [overlay, "mousedown", onMouse],
    [stage, "dblclick", onDouble],
    [stage, "contextmenu", onContext],
    [overlay, "contextmenu", onContext],
    [stage, "click", onOwn],
    [stage, "dragstart", onOwn],
    [stage, "keydown", () => (byKey = true)],
  ];
  for (const [el, type, fn] of listeners) el.addEventListener(type, fn);

  const undefine = defineArrange({
    commands, selection, objects, box, frame, open, newGroup,
    commit: (changes, how) => (commit(changes, how), draw()),
    // With a mouse, Shift does it.
    adding: view.matchMedia?.("(any-pointer: coarse)").matches ? { get: () => adding, set: (on) => ((adding = on), onChange()) } : null,
  });
  draw();
  return {
    selection,
    // After the app drew its things again, or zoomed. A drag goes on.
    refresh() {
      selection.refresh();
      if (drag) drag.others = toSnapTo(drag.start.map(({ id }) => id));
      if (drag?.now) drag.shown = preview(still(drag.now));
      draw();
    },
    cancel,
    get adding() {
      return adding;
    },
    dispose() {
      cancel();
      undefine();
      selection.clear();
      for (const [el, type, fn] of listeners) el.removeEventListener(type, fn);
      overlay.replaceChildren();
    },
  };
}

// The look of the handles and guides, for the overlay's own style sheet. Only a handle takes the
// pointer, so everything else under the overlay can still be clicked.
export const LAYER_CSS = `
.outline, .area, .guide, .handle { position: absolute; box-sizing: border-box; pointer-events: none; }
.outline { border: 1px solid ${TOKENS.teal}; }
.outline.locked { border-style: dashed; border-color: ${TOKENS.muted}; }
.area { border: 1px solid ${TOKENS.teal}; background: color-mix(in srgb, ${TOKENS.teal} 10%, transparent); }
.guide { background: ${TOKENS.brass}; }
.handle { width: 0; height: 0; pointer-events: auto; touch-action: none; -webkit-touch-callout: none; }
.handle::before { content: ""; position: absolute; box-sizing: border-box; inset: -5px; background: ${TOKENS.surface}; border: 1px solid ${TOKENS.teal}; }
.handle::after { content: ""; position: absolute; inset: var(--reach); }
.handle.turn { cursor: grab; }
.handle.turn::before { border-radius: 50%; }
`;
