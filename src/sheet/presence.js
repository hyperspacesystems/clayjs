/**
 * presence.js — where coworkers are in this sheet.
 *
 * This tab publishes its cursor as a grid target (`{kind:"grid", v:1, tab, anchor, head,
 * edit?}`, ids only, never what is typed) through the one presence store live sync already
 * connected, and draws every coworker's cursor on the shown tab: an outline and a tint in
 * their colour with their name. The marks live in the overlays' shadow root, so no name
 * ever reaches the workbook, a save or a snapshot.
 *
 * Gated on the host: one that does not announce `grid-awareness-v1` gets nothing published
 * and nothing drawn, because its relay would refuse the target on every move.
 */

import { hostMeta } from "../core/host-meta.js";
import { personColor } from "../lib/person-face.js";
import { presence as presenceStore } from "../sync/presence-store.js";
import { PRESENCE_VERSION } from "../sync/presence-target.js";

export const MAX_SHOWN = 8;

const CSS = `
.sheet-presence-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  overflow: visible;
  pointer-events: none;
}
.sheet-presence-box {
  position: absolute;
  pointer-events: none;
  border: 2px solid var(--sheet-presence-color);
  background: color-mix(in srgb, var(--sheet-presence-color) 8%, transparent);
  z-index: 1;
}
.sheet-presence-box[data-editing="true"] {
  background: color-mix(in srgb, var(--sheet-presence-color) 18%, transparent);
}
.sheet-presence-name {
  position: absolute;
  left: -2px;
  bottom: 100%;
  max-width: 160px;
  padding: 0 4px;
  border-radius: 2px 2px 2px 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font: 500 11px/16px system-ui, sans-serif;
  color: #F6F7F9;
  background: var(--sheet-presence-color);
}
`;

export function gridTargetOf(selection, editing = false) {
  if (!selection?.tab || !selection.anchor?.row || !selection.anchor?.col || !selection.focus?.row || !selection.focus?.col) return null;
  const target = {
    kind: "grid",
    v: PRESENCE_VERSION,
    tab: selection.tab,
    anchor: [selection.anchor.row, selection.anchor.col],
    head: [selection.focus.row, selection.focus.col],
  };
  if (editing) target.edit = true;
  return target;
}

export function peerCursors(snapshot, tab) {
  const cursors = [];
  for (const person of snapshot?.people ?? []) {
    const name = typeof person.name === "string" && person.name.trim() ? person.name.trim() : "Someone";
    for (const session of person.sessions ?? []) {
      const target = session.editing;
      if (session.you || !target || target.kind !== "grid" || target.v !== PRESENCE_VERSION || target.tab !== tab) continue;
      cursors.push({ name, color: personColor(person.you ? session.id : person.id), target });
    }
  }
  return cursors;
}

const keyOf = (target) => (target ? `${target.tab}|${target.anchor}|${target.head}|${target.edit ? 1 : 0}` : "");

export function createGridPresence({ ui, first, store = presenceStore, max = MAX_SHOWN, win = window }) {
  let layer = null;
  let sent = null;
  let disposed = false;
  const instance = () => {
    const workbook = first();
    return workbook ? ui.of(workbook) : null;
  };

  function layerIn(overlays) {
    if (layer?.parentNode === overlays.root) return layer;
    layer?.remove();
    const doc = overlays.root.ownerDocument;
    if (!overlays.shadow.querySelector("style[data-sheet-presence]")) {
      const style = doc.createElement("style");
      style.setAttribute("data-sheet-presence", "");
      style.textContent = CSS;
      overlays.shadow.prepend(style);
    }
    layer = doc.createElement("div");
    layer.className = "sheet-presence-layer";
    overlays.root.prepend(layer);
    return layer;
  }

  function publish(inst) {
    const target = gridTargetOf(inst.selection, inst.editor?.editing === true);
    const key = keyOf(target);
    if (key === sent) return;
    sent = key;
    store.setTarget(target);
  }

  function draw(inst) {
    const into = layerIn(inst.overlays);
    const tab = inst.tabs.activeId;
    let shown = 0;
    for (const cursor of peerCursors(store.getSnapshot(), tab)) {
      if (shown === max) break;
      const box = inst.cellsBox(tab, cursor.target.anchor, cursor.target.head);
      if (!box) continue;
      let mark = into.children[shown];
      if (!mark) {
        mark = into.ownerDocument.createElement("div");
        mark.className = "sheet-presence-box";
        mark.setAttribute("aria-hidden", "true");
        const name = into.ownerDocument.createElement("span");
        name.className = "sheet-presence-name";
        mark.append(name);
        into.append(mark);
      }
      shown += 1;
      mark.style.setProperty("--sheet-presence-color", cursor.color);
      mark.setAttribute("data-editing", cursor.target.edit ? "true" : "false");
      if (mark.firstChild.textContent !== cursor.name) mark.firstChild.textContent = cursor.name;
      inst.overlays.place(mark, box);
    }
    while (into.children.length > shown) into.lastElementChild.remove();
  }

  function sync() {
    if (disposed) return;
    const inst = instance();
    if (!inst) return;
    publish(inst);
    draw(inst);
  }

  const offSync = ui.onSync((workbook) => {
    if (workbook === first()) sync();
  });
  const offStore = store.subscribe(() => {
    if (disposed) return;
    const inst = instance();
    if (inst) draw(inst);
  });
  const onHide = () => {
    sent = keyOf(null);
    store.setTarget(null);
  };
  win.addEventListener("pagehide", onHide);
  sync();

  return {
    sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      offSync();
      offStore();
      win.removeEventListener("pagehide", onHide);
      layer?.remove();
      layer = null;
      store.setTarget(null);
      store.releaseTarget();
    },
  };
}

export async function startGridPresence({ ui, first, store = presenceStore, meta = null, max = MAX_SHOWN, win = window } = {}) {
  if (!ui || typeof first !== "function") return null;
  const answer = meta ?? (await hostMeta());
  const extensions = Array.isArray(answer?.extensions) ? answer.extensions : [];
  if (!extensions.includes("grid-awareness-v1")) return null;
  return createGridPresence({ ui, first, store, max, win });
}
