import { createReferenceHost } from "../live-room/host/reference-host.mjs";
import { createRoomClient } from "../../src/live-room/room-client.js";
import { parse, serialize } from "../../src/live-room/core/record.js";
import { useCodec } from "../../src/live-room/core/codec.js";
import { labLimits } from "../../src/live-room/core/limits.js";
import { codec } from "../../src/slides/deck-codec.js";

// A host with one deck in it, and the tabs that join its room.
export const RECORD = { v: 2, doc: "doc0123456789abc", gen: "0.00000000", epoch: 0, commit: "c00000000000", parent: null, through: 0 };
export const bytes = (doc) => codec.write(doc, null);

export async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("the condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const opened = [];
export const closeRooms = () => Promise.all(opened.splice(0).map((one) => one.close()));

//   theirs    the codec that the host has, and the tabs that load now: a newer version than this page's, say
export function roomOf(inner, { theirs = codec } = {}) {
  let ids = 0;
  const limits = labLimits({ actionBytes: 4096 });
  const host = createReferenceHost({ codecs: { deck: theirs }, codec: "deck", rooms: { limits, newId: () => 1000 * ++ids } });
  useCodec(codec);
  host.put("doc", serialize(RECORD, { wb: codec.read(inner).doc, seen: {}, lineage: [], cut: null, floor: -1 }));
  let count = 0;
  const client = (own = codec) => {
    const one = createRoomClient({ page: "doc", codec: own, clientId: "tab" + ++count, fetch: host.fetch, subscribe: host.subscribe, limits, firstId: 10_000 * count, idleMs: 5, maxMs: 20, waitMs: 20 });
    opened.push(one);
    return one;
  };
  const file = () => {
    useCodec(codec);
    return parse(host.file("doc").bytes).state.wb;
  };
  const settle = async (...clients) => {
    await Promise.all(clients.map((one) => one.flush()));
    await until(() => clients.every((one) => bytes(one.view()) === bytes(file())));
  };
  return { host, client, file, settle };
}
