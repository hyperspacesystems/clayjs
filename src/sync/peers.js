import { personColor } from "../lib/person-face.js";
import { PRESENCE_VERSION } from "./presence-target.js";

// Where coworkers are in a document, for an editor that draws them: a Sheet's cursors, a deck's rings.
export const MAX_SHOWN = 8;
export const MAX_DOTS = 3;
export const NAME_MS = 2000;

// Every other open tab that says it is at a place of this kind: [{ id, person, name, color, target }].
export function peersOf(snapshot, kind) {
  const peers = [];
  for (const person of snapshot?.people ?? []) {
    const name = typeof person.name === "string" && person.name.trim() ? person.name.trim() : "Someone";
    for (const session of person.sessions ?? []) {
      const target = session.editing;
      if (session.you || target?.kind !== kind || target.v !== PRESENCE_VERSION) continue;
      peers.push({ id: session.id, person: person.id, name, color: personColor(person.you ? session.id : person.id), target });
    }
  }
  return peers;
}

// When each of them last went somewhere else. keyOf(target) is a text that says where that is.
export function createMoves(keyOf, clock = () => Date.now()) {
  const moved = new Map();
  const at = (peer) => moved.get(peer.id)?.at ?? 0;
  return {
    track(peers) {
      const now = clock();
      const here = new Set(peers.map(({ id }) => id));
      for (const peer of peers) {
        const key = keyOf(peer.target);
        if (moved.get(peer.id)?.key !== key) moved.set(peer.id, { key, at: now });
      }
      for (const id of [...moved.keys()]) if (!here.has(id)) moved.delete(id);
    },
    at,
    newest: (peers) => [...peers].sort((a, b) => at(b) - at(a)),
  };
}

// The people at each place, the last one to move first: Map of place to [{ name, color }].
export function dotsOf(peers, placeOf) {
  const places = new Map();
  for (const peer of peers) {
    const there = places.get(placeOf(peer.target)) ?? [];
    if (there.length < MAX_DOTS && !there.some(({ person }) => person === peer.person)) there.push(peer);
    places.set(placeOf(peer.target), there);
  }
  return new Map([...places].map(([place, there]) => [place, there.map(({ name, color }) => ({ name, color }))]));
}
