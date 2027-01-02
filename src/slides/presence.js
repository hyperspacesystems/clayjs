import { initialsOf } from "../lib/person-face.js";
import { MAX_SHOWN, NAME_MS, createMoves, dotsOf, peersOf } from "../sync/peers.js";
import { presence as presenceStore } from "../sync/presence-store.js";
import { MAX_SELECTION_IDS, PRESENCE_VERSION } from "../sync/presence-target.js";

// Where coworkers are in the deck: a ring in their color around what each has chosen on this slide, with their
// name for two seconds after they move and while the pointer is over it, and a dot on the slide they are on.
// This tab says where it is in ids, and never what somebody types. It is for a host that says deck-awareness-v1: any
// other one would refuse every place.
//   stage, typing
//   showing()     { slide, click, leads } while this tab shows the deck: see follow.js
//   onChange()    somebody came, went or moved
const keyOf = (target) => (target ? [target.slide, target.ids, target.edit ? 1 : 0, target.show].join("|") : "");

export function createPresence({ stage, typing, showing = () => null, onChange, store = presenceStore, win = window, clock = () => Date.now() }) {
  let sent = null;
  let peers = [];
  let dots = new Map();
  const moves = createMoves(keyOf, clock);

  function say(target) {
    const key = keyOf(target);
    if (key === sent) return;
    sent = key;
    store.setTarget(target);
  }
  function sync() {
    if (stage.now === null) return;
    const shown = showing();
    if (shown) return say({ kind: "deck", v: PRESENCE_VERSION, slide: shown.slide, ids: [], ...(shown.leads ? { show: shown.click } : {}) });
    const typed = typing.place?.slide === stage.now ? typing.place.obj : null;
    const ids = typed ? [typed] : stage.selection.ids().slice(0, MAX_SELECTION_IDS);
    say({ kind: "deck", v: PRESENCE_VERSION, slide: stage.now, ids, ...(typed ? { edit: true } : {}) });
  }
  function hear(snapshot) {
    const before = peers;
    peers = peersOf(snapshot, "deck");
    moves.track(peers);
    peers = moves.newest(peers);
    dots = dotsOf(peers, ({ slide }) => slide);
    if (before.length || peers.length) onChange();
  }
  const onHide = () => say(null);
  const onShow = () => sync();
  const stopHearing = store.subscribe(hear);
  win.addEventListener("pagehide", onHide);
  win.addEventListener("pageshow", onShow);
  sync();

  return {
    sync,
    // Who is on a slide: [{ name, color, initials }].
    dots: (slide) => (dots.get(slide) ?? []).map((one) => ({ ...one, initials: initialsOf(one.name) })),
    // Who shows the deck to a room: [{ id, person, name, slide, click }].
    presenters: () => peers.filter(({ target }) => target.show !== undefined).map(({ id, person, name, target }) => ({ id, person, name, slide: target.slide, click: target.show })),
    isHere: (id) => peers.some((peer) => peer.id === id),
    // For the rings on this slide: [{ id, name, color, ids, edit, left }], where left is how long the name still shows.
    here: () => peers.filter(({ target }) => target.slide === stage.now).slice(0, MAX_SHOWN).map(({ id, name, color, target }) => ({ id, name, color, ids: target.ids, edit: Boolean(target.edit), left: NAME_MS - (clock() - moves.at({ id })) })),
    dispose() {
      stopHearing();
      win.removeEventListener("pagehide", onHide);
      win.removeEventListener("pageshow", onShow);
      store.setTarget(null);
      store.releaseTarget();
    },
  };
}

const AROUND = 3;

// The rings, over the slide and under what this person does there.
export const rings = ({ peers }) => ({
  css: RINGS_CSS,
  create({ over, boxOf }) {
    const doc = over.ownerDocument;
    const win = doc.defaultView;
    const box = doc.createElement("div");
    box.setAttribute("aria-hidden", "true");
    over.prepend(box);
    let timer = 0;
    let pointer = null;

    function name() {
      let next = Infinity;
      for (const el of box.children) {
        const left = Number(el.dataset.until) - Date.now();
        if (left > 0) next = Math.min(next, left);
        const at = pointer && el.getBoundingClientRect();
        const hit = at && pointer.x >= at.left && pointer.x <= at.right && pointer.y >= at.top && pointer.y <= at.bottom;
        el.toggleAttribute("data-named", el.hasAttribute("data-first") && (left > 0 || Boolean(hit)));
      }
      win.clearTimeout(timer);
      timer = next === Infinity ? 0 : win.setTimeout(name, next + 10);
    }
    function draw() {
      const all = peers().flatMap((peer) => peer.ids.map((id) => ({ ...peer, at: boxOf(id) })).filter(({ at }) => at).map((one, n) => ({ ...one, first: n === 0 })));
      while (box.children.length > all.length) box.lastChild.remove();
      all.forEach(({ name: who, color, edit, at, first, left }, n) => {
        let el = box.children[n];
        if (!el) {
          el = box.appendChild(doc.createElement("div"));
          el.className = "ring";
          el.append(doc.createElement("span"));
        }
        el.style.cssText = "left:" + (at.left - AROUND) + "px;top:" + (at.top - AROUND) + "px;width:" + (at.width + 2 * AROUND) + "px;height:" + (at.height + 2 * AROUND) + "px;--ring:" + color + (at.r ? ";rotate:" + at.r + "deg" : "");
        el.toggleAttribute("data-first", first);
        el.toggleAttribute("data-edit", edit);
        el.dataset.until = Date.now() + left;
        if (el.firstChild.textContent !== who) el.firstChild.textContent = who;
      });
      name();
    }
    const onMove = ({ pointerType, clientX, clientY }) => {
      pointer = pointerType === "touch" ? null : { x: clientX, y: clientY };
      if (box.children.length) name();
    };
    // On a phone, a tap shows who is there.
    const onDown = ({ pointerType, clientX, clientY }) => {
      if (pointerType === "touch" && box.children.length) {
        pointer = { x: clientX, y: clientY };
        name();
      }
    };
    win.addEventListener("pointermove", onMove, { passive: true });
    win.addEventListener("pointerdown", onDown, true);
    draw();
    return {
      draw,
      dispose() {
        win.clearTimeout(timer);
        win.removeEventListener("pointermove", onMove);
        win.removeEventListener("pointerdown", onDown, true);
        box.remove();
      },
    };
  },
});

const RINGS_CSS = `
.ring { position: absolute; box-sizing: border-box; border: 2px solid var(--ring); pointer-events: none; }
.ring[data-edit] { background: color-mix(in srgb, var(--ring) 10%, transparent); }
.ring > span { display: none; position: absolute; left: -2px; bottom: 100%; max-width: 160px; padding: 0 5px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; background: var(--ring); color: #F6F7F9; font: 500 11px/17px system-ui, sans-serif; }
.ring[data-named] > span { display: block; }
`;
