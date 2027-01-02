/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/talk.html"}
 */
// The name of a shared presentation is a part of the page, and its slides are written by everyone. What a person can lose
// when they give it a new name: a coworker's last edits, or the name. Live sync, the save code, the room and the deck are
// the real ones here, against a host that keeps the page.
import { afterEach, beforeAll, expect, test } from "@jest/globals";
import "../../helpers/simple-fetch.js";
import { RECORD, bytes, closeRooms, roomOf, until } from "../../helpers/deck-room.js";
import { codec } from "../../../src/slides/deck-codec.js";
import { createDeck } from "../../../src/slides/deck.js";
import { findRegion, spliceRegion } from "../../../src/live-room/region.js";
import { labLimits } from "../../../src/live-room/core/limits.js";
import { liveRoom } from "../../../src/live-room/browser.js";

const obj = (id, left) => '<div class="obj" data-id="' + id + '" data-kind="box" data-pos="' + id + '" style="left:' + left + '%;top:10%;width:20%;height:20%"></div>';
const SLIDES = '<main class="deck"><section class="slide" data-id="s1" data-pos="a">' + obj("mine", 10) + obj("theirs", 40) + "</section></main>";
const move = (id, x) => ({ t: "set", slide: "s1", obj: id, props: { x } });
const placesIn = (doc) => Object.values(doc.slides.s1.objs).map(({ props }) => props.x);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (body) =>
  new Promise((resolve) => {
    if (typeof body === "string") return resolve(body);
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(body);
  });

let stream = null;
class FakeEventSource extends EventTarget {
  constructor() {
    super();
    this.readyState = 0;
    stream = this;
  }
  close() {}
}

let LiveSync, save, snapshot, gate, etag, conflicts, setAutosaveActive;
let deck = null;
beforeAll(async () => {
  window.clayEditMode = true;
  globalThis.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  document.documentElement.setAttribute("autosave", "");
  globalThis.fetch = async () => new Response(JSON.stringify({ spec: 1, extensions: ["sync", "conditional"], document: { etag: "E0" } }), { status: 200 });
  const live = await import("../../../src/sync/live-sync.js");
  live.liveSync.stop();
  ({ LiveSync, conflicts } = live);
  for (const part of ["admin-attrs", "persist", "unsaved-warning", "autosave"]) await import("../../../src/core/" + part + ".js");
  [save, snapshot, etag] = [await import("../../../src/core/save.js"), await import("../../../src/core/snapshot.js"), await import("../../../src/core/etag.js")];
  gate = await import("../../../src/lib/dirty-gate.js");
  ({ setAutosaveActive } = await import("../../../src/lib/autosave-state.js"));
  const { own } = await import("../../../src/lib/owned-regions.js");
  own("[deck]", { serialize: (el, { purpose = "save" } = {}) => deck.serialize({ purpose }), revision: () => deck.revision, merge: (incoming) => deck.merge(incoming) });
  await etag.seedEtag({ fresh: true });
});

let close = null;
afterEach(async () => {
  await close?.();
  close = null;
  await closeRooms();
});

// A host that keeps the page around the deck, and Ana's tab on that page.
async function opened({ byFile = false, beside = "" } = {}) {
  const HOLE = "@@deck@@";
  const room = roomOf(SLIDES, { byFile });
  const file = () => room.host.file("doc");
  let page = '<!DOCTYPE html><html><head><title>T</title></head><body><p id="name">Untitled</p><div deck="">' + HOLE + "</div></body></html>";
  const host = { room, isDown: false, isDeaf: false, saves: 0, html: () => page.replace(HOLE, () => file().bytes).replace("</body>", () => beside + "</body>") };
  host.slides = () => file().bytes;
  host.etag = () => file().etag;
  host.name = () => /id="name"[^>]*>([^<]*)</.exec(page)[1];
  const contract = byFile ? ["ordered-file", "ordered-file:deck"] : ["ordered-room", "ordered-room:deck"];
  const meta = { spec: 1, extensions: ["sync", "conditional", ...contract] };
  globalThis.fetch = async (url, { method = "GET", headers = {}, body } = {}) => {
    await pause(1);
    const { pathname, search } = new URL(String(url), location.href);
    if (pathname === "/_/meta") return new Response(JSON.stringify({ ...meta, document: { etag: file().etag } }), { status: 200 });
    if (pathname === "/_/sync/room") return room.host.fetch(pathname + (search ? search + "&" : "?") + "page=doc", { method, headers, body });
    if (pathname === "/_/save") {
      const whole = await textOf(body);
      host.besides = whole.includes(beside);
      const sent = whole.replace(beside, "");
      const region = findRegion(sent);
      const answer = await room.host.fetch("/_/save?page=doc", { method: "POST", headers: { "if-match": new Headers(headers).get("if-match") }, body: region.inner });
      if (answer.status === 200) page = spliceRegion(sent, region, HOLE).replace(/<html[^>]*>/, "<html>");
      return answer;
    }
    if (method !== "GET" || pathname.startsWith("/_/")) return new Response("{}", { status: 200 });
    if (host.isDown) return new Response("", { status: 503 });
    return new Response(host.html().replace("<html>", () => '<html documentetag="' + file().etag.replaceAll('"', "&quot;") + '">'), { status: 200 });
  };

  setAutosaveActive(true);
  document.body.innerHTML = new DOMParser().parseFromString(host.html(), "text/html").body.innerHTML;
  deck = createDeck(document.querySelector("[deck]"));
  const onSnapshot = ({ detail }) => detail?.forSave && deck.captured(detail.captureId);
  const onSaved = ({ detail }) => deck.saved(detail?.captureId);
  document.addEventListener("clay:snapshot-ready", onSnapshot);
  document.addEventListener("clay:save-saved", onSaved);
  etag.recordEtag(file().etag);
  save.setLastSavedContents(snapshot.captureForComparison());
  save.setUnsavedChanges(false);
  await pause(0);
  gate.gateClearIfUnchanged(gate.gateCaptureToken());

  const sync = new LiveSync();
  sync.lane = "live";
  sync.start("talk.html");
  await sync._ready;
  sync._requestFrame = (run) => setTimeout(run);
  await pause(0);
  stream.readyState = 1;
  stream.onopen?.();
  const source = stream;
  host.tell = (more = {}) => source.onmessage?.({ data: JSON.stringify({ etag: file().etag, ...more }) });
  const off = room.host.subscribe("doc", sync.clientId, (event) => {
    if (host.isDeaf) return;
    if (event.type === "room") source.dispatchEvent(new MessageEvent("room", { data: JSON.stringify({ gen: event.gen, at: event.at, frame: event.frame }) }));
    else if (byFile) host.tell();
  });
  const live = liveRoom("deck", { codec, discover: async () => meta, limits: labLimits({ actionBytes: 4096 }), idleMs: 10, maxMs: 40, waitMs: 20, firstId: 900_000 });
  await deck.join(live);
  close = async () => {
    document.removeEventListener("clay:snapshot-ready", onSnapshot);
    document.removeEventListener("clay:save-saved", onSaved);
    await live.close();
    off();
    sync.stop();
    conflicts.acknowledge(conflicts.list().map(({ id }) => id), { reason: "accepted" });
  };
  return host;
}
const rename = (name) => (document.querySelector("#name").textContent = name);

const HOSTS = [["with rooms", {}], ["that saves by file", { byFile: true }]];

// Bug it catches: Ana's tab was asleep while a coworker went on working. She gives the presentation a new name, and the
// slides go back to how her tab last saved them.
test.each(HOSTS)("a new name is saved with the slides as they are in the file, on a host %s", async (_, how) => {
  const host = await opened(how);
  const ben = host.room.client();
  await ben.ready;
  deck.edit(move("mine", 22));
  await deck.flush();
  await until(() => placesIn(host.room.file())[0] === 22);
  host.isDeaf = true;
  for (const x of [51, 52, 53]) {
    ben.submit(move("theirs", x));
    await ben.flush();
  }
  host.isDeaf = false;
  host.tell();
  rename("Our week");
  await until(() => host.name() === "Our week", 6000);
  await until(() => placesIn(deck.view())[1] === 53);
  expect(placesIn(host.room.file())).toEqual([22, 53]);
  expect(save.isSaveConflicted()).toBe(false);
});

// Bug it catches: the tab forgets what its own save of the page held, and the next save a moment later takes the slides
// from before a coworker's edit.
test("a second new name right after the first keeps a coworker's slides too, on a host that saves by file", async () => {
  const host = await opened({ byFile: true });
  const ben = host.room.client();
  await ben.ready;
  host.isDeaf = host.isDown = true;
  ben.submit(move("theirs", 51));
  await ben.flush();
  host.tell({ html: host.html(), sender: "ben", seq: 1 });
  await until(() => etag.lastSeenEtag() === host.etag());
  for (const name of ["Our week", "Our month"]) {
    rename(name);
    await until(() => host.name() === name, 6000);
    expect(placesIn(codec.read(host.slides()).doc)).toEqual([10, 51]);
  }
});

// Bug it catches: an AI writes the presentation anew, as a file that says nothing about who saved what. Ana gives it a new
// name, and her tab puts the old slides over the new ones.
test("a new name leaves the slides alone that an AI wrote into the file, on a host that saves by file", async () => {
  const host = await opened({ byFile: true });
  deck.edit(move("mine", 22));
  await deck.flush();
  await until(() => placesIn(host.room.file())[0] === 22);
  host.isDeaf = true;
  host.room.host.put("doc", SLIDES.replace("left:40%", "left:64%"));
  host.isDeaf = false;
  host.tell();
  rename("Our week");
  await until(() => host.name() === "Our week", 6000);
  expect(placesIn(codec.read(host.slides()).doc)).toEqual([10, 64]);
});

// Bug it catches: the host refuses Ana's new name because a coworker saved first, her tab cannot read the file at that
// moment, and no name she gives from then on is ever saved.
test.each(HOSTS)("a new name that was refused is saved once the file can be read again, on a host %s", async (_, how) => {
  const host = await opened(how);
  const ben = host.room.client();
  await ben.ready;
  host.isDeaf = true;
  ben.submit(move("theirs", 51));
  await ben.flush();
  host.isDeaf = false;
  host.isDown = true;
  rename("Our week");
  await until(() => save.isSaveConflicted(), 6000);
  await pause(100);
  host.isDown = false;
  await until(() => host.name() === "Our week", 6000);
  expect(placesIn(host.room.file())).toEqual([10, 51]);
  expect(save.isSaveConflicted()).toBe(false);
});

// Bug it catches: on a page with a presentation and a budget in a Sheet, the slides vanish when the page opens, and the next
// save writes the budget where the slides were. The page's one room is for the Sheet.
test("slides beside a Sheet stay as they are and are saved with the page", async () => {
  const host = await opened({ beside: '<div sheet-workbook=""><table><tbody><tr><td>Budget</td></tr></tbody></table></div>' });
  expect(placesIn(deck.view())).toEqual([10, 40]);
  expect(deck.edit(move("mine", 22))).toBe(true);
  rename("Our week");
  await until(() => host.name() === "Our week", 6000);
  expect(placesIn(codec.read(host.slides()).doc)).toEqual([22, 40]);
  expect(host.besides).toBe(true);
});
