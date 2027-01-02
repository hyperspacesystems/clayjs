/**
 * @jest-environment jsdom
 */
// Comments (src/slides/comments.js, comment-panel.js, pins.js) and the copy without them (clean-copy.js). What a
// person can lose here: what they said, who said it, and a private remark that goes out with a file they share.
import { expect, jest, test } from "@jest/globals";
import { codec } from "../../../src/slides/deck-codec.js";
import { cleanHtml, downloadClean } from "../../../src/slides/clean-copy.js";
import { forOthers } from "../../../src/slides/copies.js";
import { threadsOf } from "../../../src/slides/comments.js";
import { box, fillBrowser, press, settle, slide, startEditor } from "../../helpers/slides-app.js";

const ADA = { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Ada Chen" };
const SAM = { id: "BBBBBBBBBBBBBBBBBBBBBB", name: "Sam Ortiz" };
const said = (id, pos, by, words) => '<p data-id="' + id + '" data-pos="' + pos + '" data-by="' + by + '" data-at="2026-12-30T10:00:00Z">' + words + "</p>";
const thread = (id, words, more = "") => '<div class="obj" hidden data-nosnippet data-id="' + id + '" data-pos="~" data-kind="comment"' + more + ' style="left:50%;top:10%">' + words + "</div>";
const NOTES = '<div class="obj" hidden data-nosnippet data-id="s1n" data-pos="~" data-kind="notes"><p data-id="n1" data-pos="a">Say hello</p></div>';
const NAMES = '<div clay-people hidden><data value="' + SAM.id + '">Sam Ortiz</data></div>';
const DECK = slide("s1", "a", box("one", "a", "left:10%;top:10%;width:20%;height:20%", "First") + box("two", "b", "left:50%;top:10%;width:20%;height:20%", "Second")) + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "Third"));
const TALKED = slide("s1", "a", box("one", "a", "left:10%;top:10%;width:20%;height:20%", "First") + thread("c1", said("c1a", "a", SAM.id, "Too long?"), ' data-on="one"') + NOTES) + slide("s2", "b", thread("c2", said("c2a", "a", SAM.id, "Cut this one")));

beforeAll(fillBrowser);
let app = null;
let deck = null;
let me = ADA; // what somebody answers when they are asked
let who = null;
beforeEach(() => {
  me = ADA;
  who = { currentMe: () => ADA, people: { get: () => null }, identify: async () => me };
});
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = (slides = DECK, { attributes = "", after = "" } = {}) => ({ app, deck } = startEditor(slides, attributes, { after, ready: { people: who } }));
const talked = () => start(TALKED, { after: NAMES });
const saved = () => deck.serialize({ purpose: "save" });
const threads = (id = app.stage.now) => threadsOf(deck.view().slides[id]);
const panel = () => everywhere("[data-slides-dock]")[0];
const field = (key) => panel().querySelector('[data-comment-field="' + key + '"]');
const button = (name, within = panel()) => within.querySelector('[data-comment="' + name + '"]');
const everywhere = (selector, root = document) => [...root.querySelectorAll("*")].flatMap((el) => [...(el.matches(selector) ? [el] : []), ...(el.shadowRoot ? everywhere(selector, el.shadowRoot) : [])]);
const pinned = () => everywhere(".pin");
function write(key, words) {
  const el = field(key);
  el.value = words;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return el;
}
const send = (el) => el.parentElement.querySelector('[data-comment="send"]').click();
const comment = async (words) => {
  app.commands.run("comment");
  send(write("new", words));
  await settle(3);
};
const row = (id) => panel().querySelector('[data-thread="' + id + '"]');
// The menu of what somebody said, by what its rows say.
async function menuOf(id, at = 0) {
  row(id).querySelectorAll('[data-comment="more"]')[at].click();
  await settle(3);
  return everywhere('[role="menu"] [role^="menuitem"]');
}
function coworker(...actions) {
  const pageOf = (inner) => {
    const page = document.implementation.createHTMLDocument("");
    page.body.innerHTML = "<div deck>" + inner + "</div>";
    return page;
  };
  const now = saved();
  const { doc } = codec.read(now);
  for (const action of actions) codec.apply(doc, action);
  deck.merge({ document: pageOf(codec.write(doc, null)), base: pageOf(now) })();
}

test("a comment on the chosen thing is in the file, hidden, with who wrote it, and a mark shows where", async () => {
  start();
  app.stage.selection.set(["two"]);
  press("m", { ctrlKey: true, altKey: true });
  send(write("new", "  Is <b>this</b> right?\nI doubt it  "));
  await settle(3);
  const [one] = threads();
  expect(one).toMatchObject({ on: "two", done: false, said: [{ by: ADA.id, text: "Is <b>this</b> right?\nI doubt it" }] });
  expect(one.said[0].at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const page = new DOMParser().parseFromString(saved(), "text/html");
  const aside = page.querySelector('[data-kind="comment"]');
  expect([aside.hidden, aside.querySelector("b"), page.querySelector("[clay-people] data").textContent]).toEqual([true, null, "Ada Chen"]);
  expect(pinned().map((el) => [el.textContent, el.getAttribute("aria-pressed")])).toEqual([["AC", "true"]]);
  expect(field("new").value).toBe("");
  // What the file says is what the next person's editor reads.
  const again = codec.read(saved());
  expect(threadsOf(again.doc.slides.s1)).toEqual(threads());
});

test("with nothing chosen it is for the slide, and nobody with no name leaves one", async () => {
  start();
  me = null;
  await comment("Hello");
  expect(threads()).toEqual([]);
  expect(field("new").value).toBe("Hello");
  me = ADA;
  send(field("new"));
  await settle(3);
  expect(threads()).toMatchObject([{ on: null, said: [{ text: "Hello" }] }]);
  // Cancel while the name is asked: nothing went wrong, so nothing is said.
  let answer;
  me = new Promise((resolve) => (answer = resolve));
  app.commands.run("comment");
  send(write("new", "Or not"));
  button("cancel").click();
  answer(ADA);
  await settle(3);
  expect([threads().length, everywhere("[data-slides-notice]").every((el) => el.hidden)]).toEqual([1, true]);
});

// Bug it catches: somebody who tries the page alone is asked what name everybody should see.
test("a visitor's own draft asks for no name, and what they said is still theirs to change", async () => {
  who.identify = jest.fn(who.identify);
  ({ app, deck } = startEditor(DECK, "", { alone: true, ready: { people: who } }));
  await comment("Shorter?");
  expect([who.identify.mock.calls.length, threads()[0].said[0].by, deck.view().people]).toEqual([0, null, {}]);
  expect((await menuOf(threads()[0].id)).map((el) => el.textContent)).toContain("Edit");
});

// Bug it catches: the name goes in with the comment, so taking back a first comment leaves a later one by nobody.
test("taking a comment back leaves the name for the others", async () => {
  start();
  await comment("First");
  await comment("Second");
  app.commands.run("undo");
  app.commands.run("undo");
  expect(threads()).toEqual([]);
  expect(app.commands.can("undo")).toBe(false);
  app.commands.run("redo");
  expect(threads()).toHaveLength(1);
  expect(deck.view().people).toEqual({ [ADA.id]: ADA.name });
});

// Bugs it catches: the new name is on the screen and the file has the old one, and two tabs that know different
// names change it back and forth. Or a name that only the deck has is shown as nobody's.
test("a name that somebody changes goes in the deck with what they wrote, and the deck's names are shown", async () => {
  const unknown = (id) => ({ id, name: "Unknown person" });
  who.people.get = unknown;
  start(DECK, { after: NAMES });
  await comment("Shorter?");
  const named = (name) => {
    who.currentMe = () => ({ ...ADA, name });
    document.dispatchEvent(new CustomEvent("clay:people"));
  };
  coworker({ t: "set", people: true, props: { [ADA.id]: "Ada C." } });
  document.dispatchEvent(new CustomEvent("clay:people"));
  expect(deck.view().people).toEqual({ [ADA.id]: "Ada C.", [SAM.id]: SAM.name });
  expect(panel().textContent).toContain("Ada C.");
  named("Ada Lovelace");
  expect(deck.view().people).toEqual({ [ADA.id]: "Ada Lovelace", [SAM.id]: SAM.name });
  expect([panel().textContent.includes("Ada Lovelace"), saved().includes("Ada Lovelace")]).toEqual([true, true]);
  app.commands.run("undo");
  expect([threads().length, deck.view().people[ADA.id]]).toEqual([0, "Ada Lovelace"]);
});

test("a reply comes under what was said, and a resolved comment has no mark until it is opened again", async () => {
  talked();
  app.commands.run("comments");
  send(write("reply c1", "I'll cut it"));
  await settle(3);
  expect(threads()[0].said.map(({ by, text }) => [by, text])).toEqual([[SAM.id, "Too long?"], [ADA.id, "I'll cut it"]]);
  expect(row("c1").textContent).toMatch(/Sam Ortiz.*Too long\?.*Ada Chen.*I'll cut it/);
  button("resolve", row("c1")).click();
  await settle();
  expect([threads()[0].done, pinned().length, Boolean(row("c1"))]).toEqual([true, 0, false]);
  button("resolved").click();
  button("resolve", row("c1")).click();
  await settle();
  expect([threads()[0].done, pinned().length]).toEqual([false, 1]);
  expect(saved()).not.toContain("data-done");
});

test("only the person who said something can change it, and without its beginning a thread is gone", async () => {
  talked();
  app.commands.run("comments");
  send(write("reply c1", "Yes"));
  await settle(3);
  expect(await menuOf("c1", 0)).toHaveLength(1);
  press("Escape");
  await settle(3);
  const mine = await menuOf("c1", 1);
  expect(mine).toHaveLength(2);
  mine[0].click();
  await settle(3);
  const [, reply] = threads()[0].said;
  send(write("edit c1 " + reply.id, "Yes, by Friday"));
  await settle();
  expect(threads()[0].said[1]).toEqual({ ...reply, text: "Yes, by Friday" });
  (await menuOf("c1", 0))[0].click();
  expect(deck.view().slides.s1.objs.c1).toBeUndefined();
  app.commands.run("undo");
  await settle();
  expect(threads()[0].said).toHaveLength(2);
  (await menuOf("c1", 1))[1].click();
  expect(threads()[0].said.map(({ text }) => text)).toEqual(["Too long?"]);
});

// Bug it catches: an AI reviews a deck and writes its comment as a list. Its mark is on the slide and its row in the panel is
// empty, so somebody resolves it unread.
test("a comment that an AI wrote as a list has its words in the panel", async () => {
  start(slide("s1", "a", box("one", "a", "left:10%;top:10%;width:20%;height:20%", "First") + '<aside data-kind="comment" data-id="c1" data-on="one"><ul data-id="u1"><li>Start at <b>six</b>?</li><li>Ask about the pay</li></ul></aside>'));
  app.commands.run("comments");
  await settle(3);
  expect(row("c1").textContent).toMatch(/Start at six\?\s*Ask about the pay/);
});

// Bug it catches: a coworker's edit draws the panel again, and the half-written reply or its caret is gone.
test("what is half written stays when a coworker's comment comes, and when the panel closes", async () => {
  talked();
  app.commands.run("comments");
  const el = write("reply c1", "I was going to");
  el.focus();
  el.setSelectionRange(2, 2);
  coworker({ t: "add", slide: "s1", obj: "c1", para: "c1b", value: { props: { tag: "p", pos: "b", "@data-by": SAM.id, "@data-at": "2026-12-30T11:00:00Z" }, text: "Never mind", marks: [] } });
  expect(threads()[0].said).toHaveLength(2);
  expect([field("reply c1") === el, el.value, el.selectionStart, el.getRootNode().activeElement === el]).toEqual([true, "I was going to", 2, true]);
  app.stage.show("s2");
  app.commands.run("comments");
  app.stage.show("s1");
  app.commands.run("comments");
  expect(field("reply c1").value).toBe("I was going to");
});

// Bugs it catches: a visitor opened the panel on one slide, looked at another, and their remark would have been for the
// first. Or they press "Add comment" on another slide, and the remark they had half written is about that one. Or they
// take those words away there and write new ones, about the slide they look at, and these go to the first.
test("an empty field for a new comment goes along to the next slide, and a written one stays", async () => {
  start();
  app.commands.run("comment");
  expect(panel().textContent).toContain("On slide 1");
  app.stage.show("s2");
  expect(panel().textContent).toContain("On slide 2");
  write("new", "Shorter?");
  app.stage.show("s1");
  expect(panel().textContent).toContain("On slide 2");
  app.commands.run("comment");
  expect([panel().textContent.includes("On slide 2"), field("new").value]).toEqual([true, "Shorter?"]);
  write("new", "");
  expect(panel().textContent).toContain("On slide 1");
  send(write("new", "Longer?"));
  await settle(3);
  expect([threads("s1"), threads("s2")].map((list) => list.length)).toEqual([1, 0]);
});

// Bug it catches: a coworker resolves or deletes the thread, the field that somebody types in goes with it, and the
// next Backspace is for the box on the slide.
test("an answer goes on when a coworker resolves what it is for, and opens it again", async () => {
  talked();
  await settle(3);
  pinned()[0].click();
  expect(app.stage.selection.ids()).toEqual(["one"]);
  const el = write("reply c1", "I was going to");
  el.focus();
  coworker({ t: "set", slide: "s1", obj: "c1", props: { "@data-done": "yes" } });
  await settle(2);
  expect([threads()[0].done, field("reply c1") === el, el.getRootNode().activeElement === el]).toEqual([true, true, true]);
  send(el);
  await settle(3);
  expect(threads()).toMatchObject([{ done: false, said: [{}, { text: "I was going to" }] }]);
});

test("the words of an answer are a new comment when a coworker deletes what they are for", async () => {
  talked();
  await settle(3);
  pinned()[0].click();
  write("reply c1", "I was going to").focus();
  const hasKeys = (el) => el.getRootNode().activeElement === el;
  coworker({ t: "del", slide: "s1", obj: "c1" });
  await settle(2);
  expect([row("c1"), field("new").value, hasKeys(field("new"))]).toEqual([null, "I was going to", true]);
  press("Backspace");
  expect(Object.keys(deck.view().slides.s1.objs)).toContain("one");
  send(field("new"));
  await settle(3);
  expect(threads()).toMatchObject([{ on: "one", said: [{ text: "I was going to" }] }]);
  // A thread that goes with nothing written leaves the keys in the panel too.
  button("resolve").focus();
  button("resolve").click();
  await settle(2);
  expect(hasKeys(button("start"))).toBe(true);
});

// Bug it catches: a coworker moves the slide with Cut and Paste, and the answer somebody is writing there is in no field any more.
test("the words of an answer are a new comment when a coworker takes the whole slide away", async () => {
  talked();
  await settle(3);
  pinned()[0].click();
  write("reply c1", "I was going to").focus();
  coworker({ t: "del", slide: "s1" });
  await settle(2);
  expect([app.stage.now, field("new").value]).toEqual(["s2", "I was going to"]);
  send(field("new"));
  await settle(3);
  expect(threads("s2").at(-1)).toMatchObject({ said: [{ text: "I was going to" }] });
});

// Bug it catches: Escape that turns down a suggestion of a Japanese keyboard closes the panel, or throws the words
// away. Safari sends it after the end of the word, with 229.
test("Escape never throws away what somebody wrote, and an input method has its own", () => {
  start();
  app.commands.run("comment");
  const isOpen = () => app.commands.isChecked("comments");
  write("new", "かな").focus();
  for (const more of [{ isComposing: true }, { keyCode: 229 }]) {
    press("Escape", more);
    expect([more, isOpen(), field("new")?.value]).toEqual([more, true, "かな"]);
  }
  press("Escape");
  expect(isOpen()).toBe(false);
  app.commands.run("comments");
  write("new", "").focus();
  press("Escape");
  expect([isOpen(), button("start").hidden]).toEqual([true, false]);
});

// Bug it catches: a key for the words of a comment works on the slide, and the chosen box is gone.
test("no key in the field of a comment does anything on the slide", async () => {
  start();
  app.stage.selection.set(["one"]);
  app.commands.run("nudge-right");
  app.commands.run("comment");
  const before = saved();
  const el = write("new", "Shorter");
  el.focus();
  for (const [key, more] of [["Delete"], ["Backspace"], ["x"], ["ArrowLeft"], ["Tab"], ["z", { ctrlKey: true }], ["a", { ctrlKey: true }], ["d", { ctrlKey: true }]]) expect([key, press(key, more).defaultPrevented]).toEqual([key, false]);
  expect(saved() === before).toBe(true);
  expect(app.stage.selection.ids()).toEqual(["one"]);
});

test("a comment stays when its thing is gone, and each slide says how many it has", async () => {
  talked();
  await settle(3);
  expect(everywhere("[data-comments]").map((el) => el.textContent)).toEqual(["1", "1"]);
  app.stage.selection.set(["one"]);
  app.commands.run("delete");
  expect(threads()).toHaveLength(1);
  expect(pinned()).toHaveLength(1);
  pinned()[0].click();
  expect(app.commands.isChecked("comments")).toBe(true);
  expect(row("c1")).toBeTruthy();
});

test("the clean copy has the slides, and none of the comments, notes and names", () => {
  talked();
  const html = cleanHtml(deck);
  expect(html).toContain("First");
  for (const secret of ["Too long?", "Cut this one", "Say hello", "Sam Ortiz", SAM.id, "deck-commit"]) expect(html).not.toContain(secret);
  // The one that is open keeps all of them.
  expect(saved()).toContain("Too long?");
});

test("the clean copy keeps the notes that readers see, and a skipped slide", () => {
  start(slide("s1", "a", NOTES + thread("c1", said("c1a", "a", SAM.id, "Secret"))) + slide("s2", "b", box("x", "a", "left:1%;top:1%;width:9%;height:9%", "Later"), " data-skip"), { attributes: ' data-notes="shown"', after: NAMES });
  const html = cleanHtml(deck);
  expect(html).toContain("Say hello");
  expect(html).toContain("Later");
  expect(html).not.toContain("Secret");
});

// Bug it catches: a thing that another program or an AI wrote is kept as it is, with a comment in it.
test("the clean copy takes out what no reader sees, also where the editor does not know what it is", () => {
  start(slide("s1", "a", '<div class="obj" data-id="m" data-pos="a" data-kind="map" style="left:1%;top:1%;width:9%;height:9%"><b>Odd</b><!-- Secret too --><aside data-kind="comment" hidden><p>Secret</p></aside><aside hidden>Secret as well</aside><span data-kind="comment">Secret here</span></div><aside hidden><p>Secrets</p></aside>'));
  expect(saved()).toContain("Secret");
  const html = cleanHtml(deck);
  expect(html).toContain("Odd");
  expect(html).not.toContain("Secret");
  // A copied slide for another presentation goes the same way.
  expect(forOthers("<div>Odd<template><p>Part</p><!-- Secret --><template><aside hidden>Secret</aside></template></template></div>")).toBe("<div>Odd<template><p>Part</p><template></template></template></div>");
  expect(forOthers('<p>Odd<span data-kind="notes">Secret</span></p>')).toBe("<p>Odd</p>");
  expect(forOthers('<p>Odd<span data-kind="notes">Said</span><span data-kind="comment">Secret</span></p>', { notes: true })).toBe('<p>Odd<span data-kind="notes">Said</span></p>');
});

// Bug it catches: another program or an AI tidied the file, the names are not where the editor writes them, and they
// go out with the clean copy.
test("the clean copy has no names and comments that are in the file in another way", () => {
  const again = '<div clay-people hidden class="people"><data value="' + SAM.id + '">Sam Ortiz</data></div>';
  const more = '<div clay-people hidden><data value="' + ADA.id + '">Ada Chen</data></div>';
  start(DECK, { after: NAMES + again + more + thread("c9", said("c9a", "a", SAM.id, "Outside")) });
  for (const secret of ["Sam Ortiz", "Ada Chen", "Outside"]) expect([secret, saved().includes(secret), cleanHtml(deck).includes(secret)]).toEqual([secret, true, false]);
});

// Bug it catches: a visitor got "index-clean.hyperclay", which opened as text on their computer.
test("a visitor's clean copy is a web page with the name of the presentation", async () => {
  talked();
  const names = [];
  const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () { names.push(this.download); });
  Object.assign(URL, { createObjectURL: () => "blob:one", revokeObjectURL: () => {} });
  document.title = "Sundays: yes/no? 日曜";
  await downloadClean({ deck, clay: { isDraftMode: true, getHTML: () => "<p>deck</p>" } });
  document.title = "";
  await downloadClean({ deck, clay: { isDraftMode: true, getHTML: () => "<p>deck</p>" } });
  click.mockRestore();
  expect(names).toEqual(["Sundays yes no 日曜-clean.html", "index-clean.html"]);
});

test("a download takes the clean deck, and a save at the same moment the whole one", () => {
  talked();
  const taken = deck.instead(cleanHtml(deck), () => [deck.serialize({ purpose: "export" }), saved()]);
  expect(taken.map((html) => html.includes("Too long?"))).toEqual([false, true]);
  expect(deck.serialize({ purpose: "export" })).toContain("Too long?");
});
