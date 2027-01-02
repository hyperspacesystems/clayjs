/**
 * @jest-environment jsdom
 */
// Two people in one deck (src/slides/together.js, presence.js), against the small host with real rooms. What a
// person can lose here: an edit that did not get in and nobody said so, and a coworker's name in the file.
import "../../helpers/simple-fetch.js";
import { expect, jest, test } from "@jest/globals";
import { createDeck } from "../../../src/slides/deck.js";
import { splitting, spotOf, typing } from "../../../src/slides/deck-codec.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { relayout } from "../../../src/slides/make.js";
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
  sam.deck.edit({ t: "add", slide: "s1", obj: app.notes.place.obj, value: { props: { tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }, paras: { q1: line("h", "Thank the cook"), q2: line("k", "Stop at ten") } } });
  app.notes.field.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: (kind) => (kind === "text/plain" ? "Ask for help with the chairs\nBring tape\nBring glue".slice(typed.length) : "") } }));
  app.stage.leaveText();
  const both = ["Ask for help with the chairs|Bring tape|Bring glue", "Thank the cook|Stop at ten"];
  const everywhereNow = () => [deck, sam.deck, { view: () => room.file() }].map(notes);
  await until(() => everywhereNow().every((said) => both.every((lines) => said.includes(lines))));
  expect(new Set(everywhereNow()).size).toBe(1);
  expect(everywhereNow()[0].split("|")).toHaveLength(5);
  for (const line of both.join("|").split("|")) expect(app.notes.field.textContent).toContain(line);
});

// Bugs it catches: somebody pastes a few lines while the connection is gone, a coworker puts a line above or under that
// spot, and the pasted lines are in the file in another order, or on both sides of the line they were pasted under.
const PASTED = "Bring cups|Bring plates|Bring ice";
test.each([["above", 0, "twop", "Bring tea|Second|" + PASTED], ["under", 6, "q1", "Second|" + PASTED + "|Bring tea"]])("lines pasted without a connection stay together when a coworker adds a line %s", async (_, at, para, all) => {
  const room = roomOf(INNER);
  const live = room.client();
  await start(room, { clay: { ...clayOf(room), liveRoom: () => live } });
  const sam = await coworker(room);
  const back = room.offline(live);
  const where = { slide: "s1", obj: "two", para: "twop" };
  const lines = (doc) => inOrder(doc.slides.s1.objs.two.paras).map(([, { text }]) => text).join("|");
  sam.deck.edit(splitting("Second", at, "q1", { tag: "p", pos: "zz" }, spotOf(sam.deck.view(), where)));
  sam.deck.edit(typing("", 0, 0, "Bring tea", spotOf(sam.deck.view(), { ...where, para })));
  app.stage.openText("two", "end");
  document.activeElement.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { types: ["text/plain"], getData: (kind) => (kind === "text/plain" ? "\n" + PASTED.replaceAll("|", "\n") : "") } }));
  app.stage.leaveText();
  expect(lines(deck.view())).toBe("Second|" + PASTED);
  await until(() => lines(room.file()).includes("tea"));
  back();
  await until(() => lines(room.file()).includes("ice") && lines(deck.view()) === lines(room.file()));
  expect(lines(room.file())).toBe(all);
});

// Bug it catches: a line or a box looks empty to one person, who takes it away in passing, and what a coworker wrote in
// it a moment ago is gone with it. Nobody is told.
const EMPTY = { props: { tag: "p", pos: "a" }, text: "", marks: [] };
const bare = (props) => ({ props: { tag: "div", "@class": "obj", "@data-kind": "box", x: 10, y: 60, w: 30, pos: "c", ...props }, paras: { ep: EMPTY } });
const back = () => document.activeElement.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
const caretIn = (words) => {
  const line = [...document.activeElement.children].find((one) => one.textContent === words);
  getSelection().collapse(line.firstChild ?? line, 0);
};
const split = (words) => splitting(words, 0, "ep2", { tag: "p", pos: "zz" }, { slide: "s1", obj: "two", para: "twop", next: null });
test.each([
  ["a text box somebody leaves", { t: "add", slide: "s1", obj: "e", value: bare() }, ["e", "ep"], () => (app.stage.openText("e", "end"), () => app.stage.leaveText())],
  ["the place of a layout", { t: "add", slide: "s1", obj: "e", value: bare({ "@data-role": "body" }) }, ["e", "ep"], () => () => deck.edit(relayout({ slide: "s1" }, deck.view().slides.s1, "blank"))],
  ["the place for a picture", { t: "add", slide: "s1", obj: "e", value: bare({ "@data-role": "body" }) }, ["e", "ep"], () => () => app.stage.add([["new", { ...bare({ pos: "" }), paras: { np: { ...EMPTY, text: "New" } } }]], { room: { id: "e" } })],
  ["the line above the caret", split("Second"), ["two", "twop"], () => (app.stage.openText("two", "end"), () => (caretIn("Second"), back()))],
])("%s goes when it is empty, and stays when a coworker is writing in it", async (_, made, [obj, para], begin) => {
  for (const words of ["", "Bring tea"]) {
    const room = roomOf(INNER);
    const live = room.client();
    await start(room, { clay: { ...clayOf(room), liveRoom: () => live } });
    const sam = await coworker(room);
    deck.edit(made);
    const textIn = (doc) => doc.slides.s1.objs[obj]?.paras[para]?.text;
    await until(() => textIn(sam.deck.view()) === "");
    await settle(3);
    const go = begin();
    const online = room.offline(live);
    if (words) sam.deck.edit(typing("", 0, 0, words, spotOf(sam.deck.view(), { slide: "s1", obj, para })));
    await until(() => textIn(room.file()) === words);
    go();
    expect(textIn(deck.view())).toBe(undefined);
    online();
    await until(() => !deck.pending && !sam.deck.pending);
    await settle(3);
    expect([deck.view(), sam.deck.view(), room.file()].map(textIn)).toEqual(Array(3).fill(words || undefined));
    together.stop();
    app.dispose();
    app = together = null;
  }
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
  const live = room.client();
  const clay = await start(room, { clay: { ...clayOf(room), liveRoom: () => live } });
  const [{ isPending }] = clay.registerUnsavedState.mock.calls[0];
  const leaves = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return !event.defaultPrevented;
  };
  await until(() => !isPending());
  expect(leaves()).toBe(true);
  const sam = await coworker(room);
  const back = room.offline(live);
  sam.deck.edit({ t: "del", slide: "s1", obj: "two" });
  await until(() => !room.file().slides.s1.objs.two);
  deck.edit({ t: "set", slide: "s1", obj: "two", props: { x: 30 } });
  expect([isPending(), leaves()]).toEqual([true, false]);
  back();
  await until(() => !notice().hidden);
  expect(notice().textContent).toMatch(/wasn't saved/);
  expect(app.commands.can("undo")).toBe(false);
  await until(() => leaves());
});

// Bug it catches: somebody restores an earlier version or uploads the file while another person types. Their last words go
// from the screen, and the line at the bottom says that everything is saved.
test("when another version takes the place of this one, a line says where the last words are", async () => {
  const room = roomOf(INNER);
  const live = room.client();
  await start(room, { clay: { ...clayOf(room), liveRoom: () => live } });
  await until(() => chip()?.getAttribute("data-save-state") === "saved");
  room.holdSaves(20);
  deck.edit(typing("First", 5, 0, " of all", spotOf(deck.view(), { slide: "s1", obj: "one", para: "onep" })));
  await until(() => live.status.pending === 0 && live.status.unsaved > 0);
  const { backup } = await room.replace(INNER.replace("Second", "Other"));
  await until(() => textOf("two") === "Other");
  await until(() => !notice().hidden);
  expect([backup, textOf("one"), notice().textContent]).toEqual([true, "First", expect.stringContaining("This presentation was replaced with another version.")]);
});

// Bug it catches: a slide goes away under somebody's hands with no word about it, and they think they did it.
test("when a coworker deletes the slide somebody is on, a line says so until it is back", async () => {
  const room = roomOf(INNER);
  await start(room);
  const sam = await coworker(room);
  sam.deck.edit({ t: "del", slide: "s1" });
  await until(() => app.stage.now === "s2");
  expect(notice().hidden).toBe(false);
  sam.deck.undo();
  await until(() => app.stage.slides().length === 2);
  expect(notice().hidden).toBe(true);
  sam.deck.edit({ t: "del", slide: "s1" });
  await until(() => app.stage.slides().length === 1);
  expect(notice().hidden).toBe(true);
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

test("a ring is around what a coworker chose, their initials on the slide they are on, and neither is in the file", async () => {
  ({ app, deck } = startEditor(SLIDES, "", { extensions: ["deck-awareness-v1"] }));
  await settle(2);
  presence.receive({ people: [person(SAM.id, SAM.name, at("s1", ["two"], { edit: true })), person("C".repeat(22), "Ada Chen", at("s2", []))] });
  await settle(2);
  const [ring, ...more] = everywhere(".ring");
  expect([more.length, ring.textContent, ring.hasAttribute("data-edit"), ring.hasAttribute("data-named")]).toEqual([0, "Sam Ortiz", true, true]);
  // 50% of the slide, less the 3 pixels that the ring is around it.
  expect(parseFloat(ring.style.left)).toBeCloseTo(0.5 * 1280 * app.stage.scale - 3, 1);
  // Bug it catches: a dot without a name, and nobody knew who it was.
  expect(everywhere("[data-presence-dots]").map((el) => [...el.children].map((face) => [face.textContent, face.title]))).toEqual([[["SO", "Sam Ortiz"]], [["AC", "Ada Chen"]]]);
  expect(everywhere('[data-slide="s2"]')[0].getAttribute("aria-label")).toContain("on this slide: Ada Chen");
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

describe("a slideshow for coworkers", () => {
  const STEPS = slide("s1", "a", box("one", "a", "left:10%;top:10%;width:20%;height:20%", "First") + box("two", "b", "left:50%;top:10%;width:20%;height:20%", "Second", ' data-step="1"') + box("four", "c", "left:50%;top:50%;width:20%;height:20%", "Fourth", ' data-step="2"')) + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "Third"));
  const open = async () => {
    ({ app, deck } = startEditor(STEPS, "", { extensions: ["deck-awareness-v1"] }));
    await settle(3);
  };
  const sam = (target, id = SAM.id + "s") => presence.receive({ people: [...(target ? [{ ...person(SAM.id, SAM.name, target), sessions: [{ id, n: 1, editing: target }] }] : []), person("me", "Me", at("s1", []), { you: true })] });
  const place = () => app.show && [app.show.at, app.show.click];
  const along = () => everywhere('[data-show="follow"]')[0];
  const line = () => (notice()?.hidden === false ? notice().textContent : "");
  async function follow() {
    sam(at("s1", [], { show: 1 }));
    await settle(3);
    expect(line()).toContain("Sam Ortiz is presenting");
    [...notice().querySelectorAll("button")].find((el) => !el.hidden).click();
    await settle(3);
  }

  // Bug it catches: coworkers see another step than the room, or a tab that only watches counts as a show of its own.
  test("whoever presents says the slide and the click, and whoever follows only the slide", async () => {
    const sent = jest.spyOn(PresenceStore.prototype, "setTarget");
    await open();
    sent.mockClear();
    app.present();
    for (const _ of [1, 2, 3, 4]) app.show.next();
    app.show.stop();
    await settle(2);
    expect(sent.mock.calls.map(([target]) => target)).toEqual([at("s1", [], { show: 0 }), at("s1", [], { show: 1 }), at("s1", [], { show: 2 }), at("s2", [], { show: 0 }), at("s2", [])]);
    sent.mockClear();
    await follow();
    expect(place()).toEqual(["s1", 1]);
    expect(sent.mock.calls.map(([target]) => target)).toEqual([at("s1", [])]);
    sent.mockRestore();
  });

  // Bug it catches: a coworker who looks something up on an earlier slide is pulled away from it, or never gets back.
  test("a screen goes where the presenter goes, until somebody goes on by themselves, and the button brings them back", async () => {
    await open();
    await follow();
    expect([place(), along().textContent, along().getAttribute("aria-pressed")]).toEqual([["s1", 1], "Following Sam Ortiz", "true"]);
    sam(at("s1", [], { show: 2 }));
    expect(place()).toEqual(["s1", 2]);
    sam(at("s2", [], { show: 0 }));
    expect(place()).toEqual(["s2", 0]);
    press("ArrowLeft");
    expect([place(), along().textContent]).toEqual([["s1", 2], "Follow Sam Ortiz"]);
    sam(at("s2", [], { show: 1 }));
    expect(place()).toEqual(["s1", 2]);
    along().click();
    expect([place()[0], along().getAttribute("aria-pressed")]).toEqual(["s2", "true"]);
    press("Escape");
    expect(app.show).toBeNull();
    await settle(2);
    // The line came once. The View menu has the way back.
    expect([line(), app.commands.can("follow")]).toEqual(["", true]);
    app.commands.run("follow");
    expect(place()[0]).toBe("s2");
    sam(at("s2", []));
    expect([app.show, app.commands.can("follow")]).toEqual([null, false]);
    expect(line()).toContain("stopped presenting");
    // A show of one's own has nobody to follow in it.
    app.present();
    expect(getComputedStyle(along()).display).toBe("none");
    app.show.stop();
    // Whoever went on by themselves reads on when the presenter stops.
    sam(at("s2", [], { show: 0 }));
    app.commands.run("follow");
    press("ArrowLeft");
    sam(at("s2", []));
    expect([place(), getComputedStyle(along()).display]).toEqual([["s1", 2], "none"]);
    sam(at("s2", [], { show: 0 }));
    expect(place()).toEqual(["s1", 2]);
  });

  // Bugs it catches: the wifi is gone for a moment, and everybody who follows is back in the editor. A host gives whoever
  // comes back another id. Or the wait for somebody who came back ends the next show that is followed.
  test("a connection that is gone for a moment ends nothing", async () => {
    await open();
    await follow();
    jest.useFakeTimers();
    try {
      sam(null);
      jest.advanceTimersByTime(15_000);
      expect(place()).toEqual(["s1", 1]);
      sam(at("s1", [], { show: 2 }));
      jest.advanceTimersByTime(60_000);
      expect(place()).toEqual(["s1", 2]);
      sam(null);
      jest.advanceTimersByTime(15_000);
      sam(at("s2", [], { show: 0 }), "again");
      jest.advanceTimersByTime(60_000);
      expect([place(), along().getAttribute("aria-pressed")]).toEqual([["s2", 0], "true"]);
      sam(null);
      jest.advanceTimersByTime(15_000);
      sam(at("s1", []), "again");
      expect(app.show).toBeNull();
      jest.advanceTimersByTime(15_000);
      sam(at("s1", [], { show: 1 }), "again");
      app.commands.run("follow");
      jest.advanceTimersByTime(15_000);
      expect(place()).toEqual(["s1", 1]);
      sam(null);
      jest.advanceTimersByTime(25_000);
      expect(app.show).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test("the line about a show goes when the show ends, and a slide that is not here yet is shown when it comes", async () => {
    await open();
    sam(at("s1", [], { show: 0 }));
    await settle(3);
    expect(line()).toContain("is presenting");
    sam(at("s1", []));
    expect(line()).toBe("");
    await follow();
    sam(at("s9", [], { show: 0 }));
    expect(place()).toEqual(["s1", 1]);
    deck.edit({ t: "add", slide: "s9", value: { props: { "@class": "slide", pos: "c" }, objs: {}, rest: "" } });
    await until(() => place()[0] === "s9");
  });
});
