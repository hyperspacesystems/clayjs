/**
 * @jest-environment jsdom
 */
// Two people in one deck (src/slides/together.js, presence.js), against the small host with real rooms. What a
// person can lose here: an edit that did not get in and nobody said so, and a coworker's name in the file.
import "../../helpers/simple-fetch.js";
import { expect, jest, test } from "@jest/globals";
import { createDeck } from "../../../src/slides/deck.js";
import { spotOf, typing } from "../../../src/slides/deck-codec.js";
import { startThread } from "../../../src/slides/comments.js";
import { askHost, startTogether } from "../../../src/slides/together.js";
import { PresenceStore, presence } from "../../../src/sync/presence-store.js";
import { closeRooms, roomOf, until } from "../../helpers/deck-room.js";
import { box, fillBrowser, press, settle, slide, startEditor, type } from "../../helpers/slides-app.js";

const SAM = { id: "BBBBBBBBBBBBBBBBBBBBBB", name: "Sam Ortiz" };
const SLIDES = slide("s1", "a", box("one", "a", "left:10%;top:10%;width:20%;height:20%", "First") + box("two", "b", "left:50%;top:10%;width:20%;height:20%", "Second")) + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "Third"));
const INNER = '<main class="deck">' + SLIDES + "</main>";

beforeAll(fillBrowser);
let app = null;
let deck = null;
let together = null;
afterEach(async () => {
  together?.stop();
  app?.dispose();
  app = together = null;
  presence.receive({ people: [] });
  await closeRooms();
});
const everywhere = (selector, root = document) => [...root.querySelectorAll("*")].flatMap((el) => [...(el.matches(selector) ? [el] : []), ...(el.shadowRoot ? everywhere(selector, el.shadowRoot) : [])]);
const chip = () => everywhere("[data-live-room-chip]")[0] ?? null;
const notice = () => everywhere("[data-slides-notice]")[0];
const clayOf = (room) => ({ liveRoom: () => room.client(), registerUnsavedState: jest.fn(() => ({ dispose() {} })), getHTML: () => "<main></main>" });

// The buttons of the notice.
const offered = () => [...notice().querySelectorAll("button")].filter((el) => !el.hidden).map((el) => el.textContent);

async function start(room, { clay = clayOf(room), extensions = null, roundMs } = {}) {
  const host = askHost({ everyMs: roundMs && roundMs / 10 });
  ({ app, deck } = startEditor(SLIDES, "", { extensions: extensions ?? host.meta.then((meta) => meta.extensions) }));
  together = await startTogether({ deck, app, clay, host, roundMs });
  return clay;
}
// A coworker: the same deck in a tab of their own.
async function coworker(room) {
  const page = document.implementation.createHTMLDocument("");
  page.body.innerHTML = "<div deck>" + INNER + "</div>";
  const theirs = createDeck(page.querySelector("[deck]"));
  const live = room.client();
  await theirs.join(live);
  return { deck: theirs, live };
}
const textOf = (id) => Object.values(deck.view().slides.s1.objs[id].paras)[0].text;

test("a coworker's words and comment show here, with the name, and the chip says when all is saved", async () => {
  const room = roomOf(INNER);
  await start(room);
  const sam = await coworker(room);
  sam.deck.edit({ t: "set", people: true, props: { [SAM.id]: SAM.name } }, { quiet: true });
  sam.deck.edit(startThread({ slide: "s1", on: "two", x: 1, y: 1 }, SAM, "Shorter?").action);
  sam.deck.edit(typing("First", 5, 0, " of all", spotOf(sam.deck.view(), { slide: "s1", obj: "one", para: "onep" })));
  await until(() => textOf("one") === "First of all" && everywhere(".pin").length);
  await settle(3);
  expect(app.stage.elementOf("one").textContent).toBe("First of all");
  expect(document.querySelector("[deck] [clay-people] data").textContent).toBe("Sam Ortiz");
  expect(everywhere(".pin")[0].getAttribute("aria-label")).toContain("Sam Ortiz");
  await until(() => chip().getAttribute("data-save-state") === "saved");
});

// Bugs it catches: two people start the speaker notes of a slide in the same moment, and everything the second one wrote is
// gone, with no word about it. Or there is a line of the one, a line of the other, and so on.
test.each([["types", "Ask for help"], ["pastes", ""]])("when two people start the notes of a slide at once, and one of them %s, both keep their words", async (_, typed) => {
  const room = roomOf(INNER);
  await start(room);
  const sam = await coworker(room);
  const notes = (one) => Object.values(Object.values(one.view().slides.s1.objs).find((obj) => obj.props["@data-kind"] === "notes")?.paras ?? {}).sort((a, b) => (a.props.pos < b.props.pos ? -1 : 1)).map((para) => para.text).join("|");
  const line = (pos, text) => ({ props: { tag: "p", pos }, text, marks: [] });
  app.notes.field.focus();
  if (typed) type(typed);
  sam.deck.edit({ t: "add", slide: "s1", obj: app.notes.place.obj, value: { props: { tag: "aside", pos: "~", "@data-kind": "notes", "@hidden": "" }, paras: { q1: line("h", "Thank the cook"), q2: line("k", "Stop at ten") } } });
  app.notes.field.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: (kind) => (kind === "text/plain" ? "Ask for help with the chairs\nBring tape\nBring glue".slice(typed.length) : "") } }));
  app.stage.leaveText();
  const both = ["Ask for help with the chairs|Bring tape|Bring glue", "Thank the cook|Stop at ten"];
  const everywhereNow = () => [deck, sam.deck, { view: () => room.file() }].map(notes);
  await until(() => everywhereNow().every((said) => both.every((lines) => said.includes(lines))));
  expect(new Set(everywhereNow()).size).toBe(1);
  expect(everywhereNow()[0].split("|")).toHaveLength(5);
  for (const line of both.join("|").split("|")) expect(app.notes.field.textContent).toContain(line);
});

// Bugs it catches: in a room, words go away by an undo on a slide that nobody sees, and a letter takes half a second in
// a deck of forty slides, because the deck is made again for each look at it.
test("in a room, an undo shows the slide it changed, and a letter makes that slide again and no other", async () => {
  const room = roomOf(INNER);
  const live = room.client();
  live.view = jest.fn(live.view);
  await start(room, { clay: { ...clayOf(room), liveRoom: () => live } });
  await settle(3);
  app.stage.openText("one", "end");
  const sent = async (words) => {
    live.view.mockClear();
    type(words);
    await until(() => !deck.pending);
    await settle(3);
  };
  await sent(" of all");
  expect(live.view.mock.calls.length).toBeLessThan(50);
  const { s1, s2 } = deck.view().slides;
  await sent("!");
  expect([deck.view().slides.s1 === s1, deck.view().slides.s2 === s2]).toEqual([false, true]);
  app.stage.show("s2");
  app.commands.run("undo");
  expect([app.stage.now, textOf("one")]).toEqual(["s1", "First"]);
});

// Bug it catches: a coworker's edit draws the slide again in the middle of a drag, and the drag is over or lands elsewhere.
test("what this person drags goes where they let go, also when a coworker moves it or edits beside it", async () => {
  const room = roomOf(INNER);
  await start(room);
  const sam = await coworker(room);
  const { scale } = app.stage;
  const send = (type, target, x, y) => target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, ctrlKey: type !== "pointerdown" }), { pointerId: 1, pointerType: "mouse" }));
  const placeOf = (view, id) => [view().slides.s1.objs[id].props.x, view().slides.s1.objs[id].props.y];
  send("pointerdown", app.stage.elementOf("one"), 0, 0);
  send("pointermove", window, 60, 0);
  sam.deck.edit({ t: "set", slide: "s1", obj: "one", props: { y: 60 } });
  sam.deck.edit({ t: "set", slide: "s1", obj: "two", props: { x: 70 } });
  await until(() => placeOf(deck.view, "two")[0] === 70);
  const right = Math.round(0.3 * 1280 * scale);
  send("pointermove", window, right, 0);
  send("pointerup", window, right, 0);
  await settle(2);
  const [x, y] = placeOf(deck.view, "one");
  expect(Math.abs(x - 40)).toBeLessThan(0.3);
  // This person moved it only sideways.
  expect(y).toBe(60);
  await until(() => placeOf(sam.deck.view, "one")[0] === x);
  expect(placeOf(sam.deck.view, "one")).toEqual(placeOf(deck.view, "one"));
  expect(placeOf(deck.view, "two")).toEqual([70, 10]);
});

test("an edit that came too late is told, and closing the tab is stopped only while something is not saved", async () => {
  const room = roomOf(INNER);
  const clay = await start(room);
  const [{ isPending }] = clay.registerUnsavedState.mock.calls[0];
  const leaves = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return !event.defaultPrevented;
  };
  await until(() => !isPending());
  expect(leaves()).toBe(true);
  const sam = await coworker(room);
  sam.deck.edit({ t: "del", slide: "s1", obj: "two" });
  deck.edit({ t: "set", slide: "s1", obj: "two", props: { x: 30 } });
  expect([isPending(), leaves()]).toEqual([true, false]);
  await until(() => !notice().hidden);
  expect(notice().textContent).toMatch(/wasn't saved/);
  expect(app.commands.can("undo")).toBe(false);
  await until(() => leaves());
});

test("a host without rooms shows no chip, and its page saves the edits", async () => {
  await start(null, { clay: { liveRoom: () => ({ ready: Promise.resolve(), status: { mode: "unavailable" }, view: () => null, subscribe: () => () => {}, close() {} }) } });
  deck.edit({ t: "set", slide: "s1", obj: "two", props: { x: 30 } });
  expect([chip(), together.joined, deck.serialize().includes("left:30%"), app.commands.can("recovered-edits")]).toEqual([null, false, true, false]);
});

// Bug it catches: the tab is alone, its saves are refused as soon as a coworker edits, and nobody said so.
test("a tab that does not get into the room says so, with a copy to download", async () => {
  await start(null, { roundMs: 2, clay: { liveRoom: () => ({ ready: new Promise(() => {}), status: { mode: "connecting" }, view: () => null, subscribe: () => () => {}, close() {} }) } });
  expect([together.joined, notice().hidden]).toEqual([false, false]);
  expect(offered()).toEqual(["Download a copy", "Reload", "Dismiss"]);
});

// Bug it catches: the network is away for a little more than a minute, and the tab is alone for good when it is back.
test("the time for the room counts only while the host answers, and a host that failed is asked for its rooms again", async () => {
  const room = roomOf(INNER);
  let back = 0;
  window.fetch = globalThis.fetch = jest.fn(async () => {
    back ||= Date.now() + 120;
    const status = Date.now() < back ? 502 : 200;
    return { ok: status === 200, status, text: async () => JSON.stringify({ spec: 1, extensions: ["ordered-room:deck", "deck-awareness-v1"] }) };
  });
  let extensions = null;
  const live = room.client();
  const late = Object.create(live, { ready: { value: (async () => {
    await until(() => extensions !== null);
    return live.ready;
  })() } });
  await start(room, { roundMs: 20, clay: { ...clayOf(room), liveRoom(name, { discover }) {
    discover().then((meta) => (extensions = meta.extensions));
    return late;
  } } });
  expect([extensions.length, together.joined]).toEqual([2, true]);
  // Who is where is asked of the same answer.
  presence.receive({ people: [person(SAM.id, SAM.name, at("s1", ["two"]))] });
  await until(() => everywhere(".ring").length === 1);
  delete globalThis.fetch;
});

// Bug it catches: the editor is there before the tab asks for the room, and what somebody types in between is gone
// from the slide when the room comes.
test("what is typed the moment the editor is there gets into the room, once", async () => {
  const room = roomOf(INNER);
  document.body.innerHTML = '<div id="work"><div deck>' + INNER + "</div></div>";
  window.clay = { ready: Promise.resolve(), isEditMode: true, region: { own: () => ({ notify() {} }) }, ...clayOf(room) };
  jest.resetModules();
  const { slides } = await import("../../../src/slides/slides.js");
  for (let turn = 0; !slides.app && turn < 1000; turn++) await Promise.resolve();
  ({ app, deck } = slides);
  deck.edit(typing("First", 5, 0, " of all", spotOf(deck.view(), { slide: "s1", obj: "one", para: "onep" })));
  await until(() => room.file().slides.s1.objs.one.paras.onep.text !== "First");
  expect([room.file().slides.s1.objs.one.paras.onep.text, textOf("one")]).toEqual(["First of all", "First of all"]);
  delete window.clay;
});

// Bug it catches: the tab edits on with an old program, and its words never get to the others.
test("when the host was updated, the page asks for a reload and keeps what is not saved", async () => {
  const room = roomOf(INNER);
  const live = room.client();
  const clay = { ...clayOf(room), liveRoom: () => live };
  await start(room, { clay });
  const { status } = live;
  Object.defineProperty(live, "status", { get: () => ({ ...status, pending: 1, error: new Error("deck codec: the room reads version 2 and this page reads version 1") }) });
  deck.edit({ t: "set", slide: "s1", obj: "two", props: { x: 30 } });
  await until(() => !notice().hidden);
  expect(offered()).toEqual(["Download a copy", "Reload", "Dismiss"]);
  expect(chip()).toBe(null);
  expect(deck.serialize()).toContain("left:30%");
});

const person = (id, name, target, more = {}) => ({ id, name, ...more, sessions: [{ id: id + "s", n: 1, editing: target }] });
const at = (slideId, ids, more = {}) => ({ kind: "deck", v: 1, slide: slideId, ids, ...more });

test("a ring is around what a coworker chose, a dot on the slide they are on, and neither is in the file", async () => {
  ({ app, deck } = startEditor(SLIDES, "", { extensions: ["deck-awareness-v1"] }));
  await settle(2);
  presence.receive({ people: [person(SAM.id, SAM.name, at("s1", ["two"], { edit: true })), person("C".repeat(22), "Ada Chen", at("s2", []))] });
  await settle(2);
  const [ring, ...more] = everywhere(".ring");
  expect([more.length, ring.textContent, ring.hasAttribute("data-edit"), ring.hasAttribute("data-named")]).toEqual([0, "Sam Ortiz", true, true]);
  // 50% of the slide, less the 3 pixels that the ring is around it.
  expect(parseFloat(ring.style.left)).toBeCloseTo(0.5 * 1280 * app.stage.scale - 3, 1);
  expect(everywhere("[data-presence-dots]").map((el) => el.children.length)).toEqual([1, 1]);
  expect(document.querySelector("[deck]").outerHTML).not.toContain("Sam Ortiz");
  presence.receive({ people: [person(SAM.id, SAM.name, at("s1", ["gone"]))] });
  await settle(2);
  expect(everywhere(".ring")).toEqual([]);
});

test("this tab says where it is, and on a host that would refuse that it says nothing", async () => {
  const sent = jest.spyOn(PresenceStore.prototype, "setTarget");
  ({ app, deck } = startEditor(SLIDES, "", { extensions: Promise.resolve(["deck-awareness-v1"]) }));
  await settle(3);
  app.stage.selection.set(["one"]);
  await settle(2);
  app.stage.openText("one", "end");
  await settle(2);
  press("Escape");
  await settle(2);
  app.stage.show("s2");
  await settle(2);
  expect(sent.mock.calls.map(([target]) => target)).toEqual([at("s1", []), at("s1", ["one"]), at("s1", ["one"], { edit: true }), at("s1", ["one"]), at("s2", [])]);
  app.dispose();
  expect(sent.mock.calls.at(-1)).toEqual([null]);
  sent.mockClear();
  ({ app, deck } = startEditor(SLIDES, "", { extensions: ["grid-awareness-v1"] }));
  await settle(3);
  app.stage.selection.set(["one"]);
  await settle(2);
  expect(sent).not.toHaveBeenCalled();
  sent.mockRestore();
});
