import { createReferenceHost } from "../live-room/host/reference-host.mjs";
import { createFileClient, createRoomClient } from "../../src/live-room/room-client.js";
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
//   byFile    the host has no rooms, and each tab saves the whole file
export function roomOf(inner, { theirs = codec, byFile = false } = {}) {
  let ids = 0;
  const limits = labLimits({ actionBytes: 4096 });
  const host = createReferenceHost({ codecs: { deck: theirs }, codec: "deck", room: !byFile, rooms: { limits, newId: () => 1000 * ++ids } });
  useCodec(codec);
  host.put("doc", serialize(byFile ? { ...RECORD, room: null, mode: "file" } : RECORD, { wb: codec.read(inner).doc, seen: {}, lineage: [], cut: null, floor: -1 }));
  let count = 0;
  const lines = new Map();
  const client = (own = codec) => {
    const line = { up: true, deaf: false, asked: 0, hear: null, stop: null };
    const fetch = async (...asked) => {
      line.asked = Date.now();
      // A network takes its time. An answer that comes at once leaves the page no turn between one try and the next.
      await new Promise((resolve) => setTimeout(resolve));
      if (!line.up) throw new TypeError("no connection");
      return host.fetch(...asked);
    };
    const subscribe = (page, id, listener) => {
      line.hear = () => (line.stop = host.subscribe(page, id, (event) => line.deaf || listener(event)));
      line.tell = () => listener({ type: "file", etag: host.file(page).etag });
      line.hear();
      return () => line.stop();
    };
    const one = (byFile ? createFileClient : createRoomClient)({ page: "doc", codec: own, clientId: "tab" + ++count, fetch, subscribe, limits, firstId: 10_000 * count, idleMs: 5, maxMs: 20, waitMs: 20 });
    lines.set(one, line);
    opened.push(one);
    return one;
  };
  // Takes the connection of a tab away. The answer gives it back.
  const offline = (one) => {
    const line = lines.get(one);
    line.up = false;
    line.stop();
    return () => {
      line.up = true;
      line.hear();
      line.tell();
    };
  };
  // The tab hears of nothing any more, and its requests still get through. With gone, the host knows that.
  const deafen = async (one, { gone = false } = {}) => {
    const line = lines.get(one);
    // What it still asks for would tell it too.
    await until(() => Date.now() - line.asked > 60);
    line.deaf = true;
    if (gone) line.stop();
  };
  const file = () => {
    useCodec(codec);
    return parse(host.file("doc").bytes).state.wb;
  };
  // Somebody puts another deck in the place of this one, an earlier version for example.
  const replace = (inner) => host.outside("doc", serialize(RECORD, { wb: codec.read(inner).doc, seen: {}, lineage: [], cut: null, floor: -1 }), "restore");
  // So many saves do not get to the host, and what somebody types is only in the room.
  const holdSaves = (count) => {
    for (let n = 0; n < count; n++) host.fault("drop", (request) => request.method === "POST" && request.url.includes("/_/save"));
  };
  const settle = async (...clients) => {
    await Promise.all(clients.map((one) => one.flush()));
    await until(() => clients.every((one) => bytes(one.view()) === bytes(file())));
  };
  return { host, client, offline, deafen, file, settle, replace, holdSaves };
}
