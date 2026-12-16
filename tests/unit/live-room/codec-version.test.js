/**
 * @jest-environment node
 */
// A room's server names its codec version when a tab joins. A tab that reads another version stops
// with an error naming the codec, which Sheet's binding shows as its Reload banner (room.js
// isCodecMismatchError, sheet.js leaveRoom; the banner itself is room-notices.test.js).
import { expect, test } from "@jest/globals";
import { serialize } from "../../../src/live-room/core/record.js";
import { useCodec } from "../../../src/live-room/core/codec.js";
import { labLimits } from "../../../src/live-room/core/limits.js";
import { createReferenceHost } from "../../live-room/host/reference-host.mjs";
import { createRoomClient } from "../../../src/live-room/room-client.js";
import { codec as tiny } from "../../live-room/lab/codec-tiny/reducer.mjs";

const RECORD = { v: 2, doc: "doc0123456789abc", gen: "0.00000000", epoch: 0, commit: "c00000000000", parent: null, through: 0 };
const START = { wb: { rows: { r1: { pos: "1", cells: {} }, r2: { pos: "2", cells: {} } } }, seen: {}, lineage: [], cut: null, floor: -1 };

function setup(serverCodec) {
  let ids = 0;
  const host = createReferenceHost({ codecs: { tiny: serverCodec }, codec: "tiny", rooms: { limits: labLimits(), newId: () => 1000 * ++ids } });
  useCodec(tiny);
  host.put("doc", serialize(RECORD, START));
  const join = (clientId, own, n) => createRoomClient({ page: "doc", codec: own, clientId, fetch: host.fetch, subscribe: host.subscribe, limits: labLimits(), firstId: 10_000 * n, idleMs: 5, maxMs: 20, waitMs: 20 });
  return { join };
}

// Bug: a tab that loaded an older ClayJS kept editing a room whose server reads a newer codec: it
// skipped the actions it did not know and showed other cells than the room, with no word.
test("a tab on another codec version than the room's server stops with an error that names the codec", async () => {
  const newer = Object.create(tiny, { version: { value: tiny.version + 1 } });
  const { join } = setup(newer);
  const ana = join("ana", newer, 1);
  await ana.ready;
  await ana.submit({ t: "set", row: "r1", col: "c1", value: "a" }).admitted;
  expect(ana.status.error).toBeFalsy();

  const old = join("old", tiny, 2);
  await old.ready;
  expect(old.status.error?.message).toBe(`${tiny.name} codec: the room reads version ${tiny.version + 1} and this page reads version ${tiny.version}`);
  await old.close();
  await ana.close();
});
