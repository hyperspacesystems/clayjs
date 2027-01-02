/**
 * @jest-environment jsdom
 */
// Videos and sounds (src/slides/media.js, media-dialog.js, and what stage.js and show.js do with them). What a
// person can run into: a film that is on the slide and never plays, an upload that ends with no word, a film that
// is added to a slide that is gone, and one that is heard in a show before it is seen.
import { jest } from "@jest/globals";
import { TEXT, createMedia, mediaThing } from "../../../src/slides/media.js";
import { TEXT as DIALOG, fileAddress, openMediaDialog } from "../../../src/slides/media-dialog.js";
import { thingsOut } from "../../../src/slides/clipboard.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { createDeck } from "../../../src/slides/deck.js";
import { startShow } from "../../../src/slides/show.js";
import { box, clipboard, fillBrowser, settle, slide, startEditor } from "../../helpers/slides-app.js";
import { until } from "../../helpers/until.js";

const FILM = (id, pos, more = "") => '<video class="obj" data-id="' + id + '" data-pos="' + pos + '" data-kind="video" src="/_/uploads/' + id + '.mp4" controls="" preload="none"' + more + ' style="left:20%;top:20%;width:60%;height:60%"></video>';
const film = (name = "walk.mp4", type = "video/mp4") => new File(["film"], name, { type });

// jsdom opens no film. Here one opens when its address is not in broken, once somebody looks at the tab, and plays when it
// is told to. One in
// unseen has a sound and no picture, and one in waiting gives its picture only after somebody presses Play.
let broken = new Set();
let unseen = new Set();
let waiting = new Set();
let app = null;
let deck = null;
let show = null;
beforeAll(() => {
  fillBrowser();
  const proto = HTMLMediaElement.prototype;
  Object.defineProperty(proto, "src", { configurable: true, get() { return this.getAttribute("src"); }, set(src) {
    this.setAttribute("src", src);
    const load = () => {
      setTimeout(() => this.dispatchEvent(new Event(broken.has(src) ? "error" : "loadedmetadata")));
      if (!broken.has(src) && !waiting.has(src)) setTimeout(() => this.dispatchEvent(new Event("loadeddata")));
    };
    document.hidden ? document.addEventListener("visibilitychange", load, { once: true }) : load();
  } });
  Object.defineProperty(proto, "currentTime", { configurable: true, get: () => 0, set() { setTimeout(() => this.dispatchEvent(new Event("seeked"))); } });
  Object.defineProperty(proto, "paused", { configurable: true, get() { return !this.plays; } });
  proto.load = () => {};
  proto.play = async function () { this.plays = true; };
  proto.pause = function () { this.plays = false; };
  for (const [side, size] of [["videoWidth", 1920], ["videoHeight", 1080]]) Object.defineProperty(HTMLVideoElement.prototype, side, { configurable: true, get() { return unseen.has(this.getAttribute("src")) ? 0 : size; } });
  HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,AAAA";
  URL.createObjectURL = (file) => "blob:" + file.name;
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  show?.stop();
  app?.dispose();
  app = show = null;
  [broken, unseen, waiting] = [new Set(), new Set(), new Set()];
});

const things = (id = "s1") => inOrder(deck.view().slides[id]?.objs ?? {});
// clay.upload.start with an answer that the test gives.
function uploads(...answers) {
  const tasks = [];
  return {
    tasks,
    start(file) {
      let tell = null;
      const task = {
        file,
        subscribe(fn) { tell = fn; fn({ state: "uploading", percent: null }); return () => (tell = null); },
        say: (percent) => tell?.({ state: "uploading", percent }),
        result: new Promise((resolve) => (task_ = resolve)),
        cancel: () => task.answer({ ok: false, code: "aborted" }),
        dispose: () => (task.gone = true),
      };
      task.answer = task_;
      tasks.push(task);
      if (answers.length) task.answer(answers.shift());
      return task;
    },
  };
}
let task_ = null;
function media(hosts) {
  ({ app, deck } = startEditor(slide("s1", "a", box("one", "a", "left:0%;top:0%;width:20%;height:20%", "Words")) + slide("s2", "b", "")));
  return createMedia({ deck, stage: app.stage, uploads: hosts, notice: app.frame.notice });
}
const notice = () => (app.frame.notice.el.hidden ? null : app.frame.notice.el.textContent);
const STORED = { ok: true, uploads: [{ url: "/_/uploads/walk-1.mp4" }] };

test("a film goes to the host, and the deck keeps its address, its shape and one picture", async () => {
  const hosts = uploads(STORED);
  await media(hosts).addFiles([film()]);
  const [, [id, { props }]] = things();
  expect(props).toMatchObject({ tag: "video", "@src": "/_/uploads/walk-1.mp4", "@poster": "data:image/jpeg;base64,AAAA", "@controls": "" });
  expect(props.w / props.h).toBeCloseTo(1, 2); // percents of a slide with the same shape as the film
  expect(app.stage.selection.ids()).toEqual([id]);
  expect(notice()).toBeNull();
  expect(deck.serialize({ purpose: "save" })).not.toContain("blob:");
});

// Bug it catches: a film lies on the words "Add text", or a sound takes half a slide.
test("a film takes the place of an empty box, and a sound leaves it there", async () => {
  const some = media(uploads(STORED, STORED));
  deck.edit({ t: "add", slide: "s1", obj: "empty", value: { props: { tag: "div", "@class": "obj", "@data-kind": "box", "@data-role": "body", x: 10, y: 20, w: 80, "css:min-height": "60%", pos: "m" }, paras: {} } });
  unseen = new Set(["blob:talk.mp3"]);
  await some.addFiles([film("talk.mp3", "audio/mpeg")]);
  expect(things().map(([id, { props }]) => [id === "empty", props.tag])).toEqual([[false, "div"], [true, "div"], [false, "audio"]]);
  await some.addFiles([film()]);
  const { tag, x, y, w, h } = things()[1][1].props;
  expect([things().length, tag, x + w / 2, y + h / 2, h]).toEqual([3, "video", 50, 50, 60]);
});

// Bug it catches: a minute of uploading, and then a black box on the slide.
test("a file this browser can't play is not sent at all", async () => {
  broken.add("blob:walk.mov");
  const hosts = uploads();
  await media(hosts).addFiles([film("walk.mov", "video/quicktime")]);
  expect(hosts.tasks).toHaveLength(0);
  expect(things()).toHaveLength(1);
  expect(notice()).toBeTruthy();
});

// Bug it catches: a film of an iPhone is on the slide as a bar with buttons, because this browser can't show its picture.
test("a film with no picture here is refused, and a sound is a sound", async () => {
  unseen = new Set(["blob:walk.mov", "blob:talk.mp3", "blob:talk.ogg"]);
  const some = media(uploads(STORED, STORED));
  await some.addFiles([film("walk.mov", "video/quicktime")]);
  expect([things().length, notice()]).toEqual([1, expect.stringContaining(TEXT.cantPlay)]);
  await some.addFiles([film("talk.mp3", "audio/mpeg"), film("talk.ogg", "video/ogg")]);
  expect(things().slice(1).map(([, { props }]) => props.tag)).toEqual(["audio", "audio"]);
});

// An iPhone gives the picture of a film only after a press, and its size before that.
test("a film that gives no picture yet is added without one", async () => {
  waiting.add("blob:walk.mp4");
  const some = media(uploads(STORED));
  jest.useFakeTimers();
  try {
    const done = some.addFiles([film()]);
    await jest.advanceTimersByTimeAsync(30000);
    await done;
  } finally {
    jest.useRealTimers();
  }
  const [, [, { props }]] = things();
  expect([props.tag, props["@poster"], props["@preload"]]).toEqual(["video", undefined, "metadata"]);
});

// Bug it catches: somebody chooses a film and reads their email while it is opened, and back in the tab they read that this
// browser can't play it. A browser opens no film in a tab that nobody looks at.
test("a film waits for somebody to look at the tab", async () => {
  const look = (hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const some = media(uploads(STORED));
  jest.useFakeTimers();
  try {
    look(true);
    const done = some.addFiles([film()]);
    await jest.advanceTimersByTimeAsync(300000);
    expect(notice()).toContain(TEXT.opening("walk.mp4"));
    look(false);
    await jest.advanceTimersByTimeAsync(1000);
    await done;
  } finally {
    jest.useRealTimers();
    delete document.hidden;
  }
  expect([things().length, notice()]).toEqual([2, null]);
});

// Bug it catches: the next file's progress takes the place of what went wrong with the one before it.
test("with several files, what went wrong is said after the last one, by name, and only what can be tried again is", async () => {
  broken.add("blob:one.mov");
  const hosts = uploads({ ok: false, code: "network" }, STORED, STORED);
  await media(hosts).addFiles([film("one.mov"), film("two.mp4"), film("three.mp4")]);
  expect(things()).toHaveLength(2);
  expect(notice()).toContain("one.mov: " + TEXT.cantPlay);
  expect(notice()).toContain("two.mp4: " + TEXT.failed);
  expect(notice()).not.toContain("three.mp4");
  app.frame.notice.el.querySelector("[data-slides-notice-action]").click();
  await until(() => things().length === 3);
  expect(hosts.tasks.map(({ file }) => file.name)).toEqual(["two.mp4", "three.mp4", "two.mp4"]);
  expect(notice()).toBeNull();
});

test("the address of a film that has no picture here is not added", async () => {
  ({ app, deck } = startEditor(slide("s1", "a", "")));
  unseen.add("https://example.com/walk.mp4");
  const added = [];
  const handle = openMediaDialog({ doc: document, theme: app.frame.theme, container: app.frame.topRoot, getReturnFocus: () => null, canStore: async () => false, onFiles() {}, onAddress: (src) => added.push(src) });
  const root = app.frame.topRoot;
  const input = root.querySelector("[data-media-address]");
  const line = () => root.querySelector('[role="dialog"] [aria-live]').textContent;
  input.value = "https://example.com/walk.mp4";
  handle.confirmBtn.click();
  await until(() => line() === DIALOG.cantPlay);
  input.value = "https://example.com/talk.mp4";
  input.dispatchEvent(new Event("input"));
  handle.confirmBtn.click();
  await until(() => added.length);
  expect(added).toEqual(["https://example.com/talk.mp4"]);
});

test("every refusal of a host has words of its own, and only a lost connection offers to try again", async () => {
  const said = new Set();
  for (const code of ["unsupported", "forbidden", "payment-required", "too-large", "unsupported-type"]) {
    const some = media(uploads({ ok: false, code }));
    await some.addFiles([film()]);
    said.add(notice());
    expect(app.frame.notice.el.querySelector("[data-slides-notice-action]").hidden).toBe(true);
    app.dispose();
  }
  expect(said.size).toBe(5);
  const hosts = uploads({ ok: false, code: "network" }, STORED);
  await media(hosts).addFiles([film()]);
  app.frame.notice.el.querySelector("[data-slides-notice-action]").click();
  await until(() => things().length === 2);
  expect(hosts.tasks).toHaveLength(2);
  expect(notice()).toBeNull();
});

test("while a film is on its way a line says how far it is, and Cancel ends it without a word", async () => {
  const hosts = uploads();
  const done = media(hosts).addFiles([film()]);
  // Bug it catches: the box closed, and nothing said that the file was being looked at.
  expect(notice()).toContain("Checking ");
  const [task] = await until(() => hosts.tasks.length && hosts.tasks);
  task.say(40);
  expect(notice()).toContain("40%");
  app.frame.notice.el.querySelector("[data-slides-notice-action]").click();
  await done;
  expect([notice(), things().length, task.gone]).toEqual([null, 1, true]);
});

test("a film that arrives goes on the slide it was for, or nowhere when that one is gone", async () => {
  const hosts = uploads();
  const some = media(hosts);
  const first = some.addFiles([film()]);
  await until(() => hosts.tasks.length === 1);
  app.stage.show("s2");
  hosts.tasks[0].answer(STORED);
  await first;
  expect([things("s1").length, things("s2").length, app.stage.now]).toEqual([2, 0, "s2"]);
  app.stage.show("s1");
  const second = some.addFiles([film()]);
  await until(() => hosts.tasks.length === 2);
  deck.edit({ t: "del", slide: "s1" });
  hosts.tasks[1].answer(STORED);
  await second;
  expect(things("s2")).toHaveLength(0);
});

test.each([
  ["https://example.com/a.mp4", "https://example.com/a.mp4"],
  ["example.com/films/a.mp4", "https://example.com/films/a.mp4"],
  ["/_/uploads/a.mp4", "/_/uploads/a.mp4"],
  ["https://www.youtube.com/watch?v=abc", null], ["https://youtu.be/abc", null], ["https://vimeo.com/123", null],
  ["javascript:alert(1)", null], ["file:///Users/a/film.mp4", null], ["a film", null], ["", null],
])("%j as the address of a film is %p", (text, src) => {
  const answer = fileAddress(text);
  expect(answer.src ?? null).toBe(src);
  if (src === null) expect(answer.why).toBeTruthy();
});

test("a page where films are watched gets other words than an address that is none", () => {
  expect(fileAddress("https://vimeo.com/123").why).not.toBe(fileAddress("a film").why);
});

// A copied file brings its name along as text.
test("a film that is pasted from a folder is added, and its name is no text on the slide", async () => {
  ({ app, deck } = startEditor(slide("s1", "a", ""), "", { ready: { upload: { upload: uploads(STORED) } } }));
  app.stage.focus();
  const { event } = clipboard("paste", { "text/plain": "walk.mp4" }, [film()]);
  expect(event.defaultPrevented).toBe(true);
  await until(() => things().length);
  expect(things().map(([, { props }]) => props["@data-kind"])).toEqual(["video"]);
});

test("a press on a film chooses it, also where a box is under it, and a double click plays it", () => {
  ({ app, deck } = startEditor(slide("s1", "a", box("under", "a", "left:0%;top:0%;width:100%;height:100%", "Words") + FILM("f", "b") + box("top", "c", "left:40%;top:40%;width:10%;height:10%", "Over")) + slide("s2", "b", "")));
  const at = (x, y) => ({ clientX: x * app.stage.scale, clientY: y * app.stage.scale, bubbles: true, composed: true, cancelable: true });
  const press = (x, y, target) => {
    target.dispatchEvent(new MouseEvent("pointerdown", at(x, y)));
    window.dispatchEvent(Object.assign(new MouseEvent("pointerup", at(x, y))));
  };
  press(300, 200, app.stage.elementOf("under"));
  expect(app.stage.selection.ids()).toEqual(["f"]);
  press(50, 50, app.stage.elementOf("under"));
  expect(app.stage.selection.ids()).toEqual(["under"]);
  press(520, 300, app.stage.elementOf("top"));
  expect(app.stage.selection.ids()).toEqual(["top"]);
  app.stage.selection.set(["f"]);
  app.commands.run("open-thing");
  const el = app.stage.elementOf("f");
  expect(el.paused).toBe(false);
  app.stage.show("s2");
  expect(el.paused).toBe(true);
});

test("the file keeps the buttons of a film, though the editor shows none", () => {
  ({ app, deck } = startEditor(slide("s1", "a", FILM("f", "a"))));
  expect(app.stage.elementOf("f").controls).toBe(false);
  app.stage.selection.set(["f"]);
  app.look.setProp({ "@data-play": "auto", "@loop": "" });
  expect(deck.serialize({ purpose: "save" })).toMatch(/<video[^>]*controls[^>]*>/);
  expect(app.stage.elementOf("f").controls).toBe(false);
  // The room can pause it.
  app.commands.run("present");
  expect(document.querySelector('[slides-picture="show"] video').controls).toBe(true);
});

test("a film from another page keeps its address and its choices, and one that is nowhere to be found is left out", () => {
  const found = mediaThing("https://example.com/a.mp4", { kind: "video", width: 16, height: 9, still: null });
  found.props["@data-play"] = "auto";
  const clip = thingsOut([["a", found], ["b", mediaThing("blob:https://example.com/1", { kind: "audio" })]]);
  ({ app, deck } = startEditor(slide("s1", "a", "")));
  app.stage.focus();
  clipboard("paste", { "text/plain": clip.text, "text/html": clip.html });
  expect(things().map(([, { props }]) => [props["@src"], props["@data-play"]])).toEqual([["https://example.com/a.mp4", "auto"]]);
  expect(notice()).toBeTruthy();
});

// ---- in the show ----

const THEME = { scheme: "light", tokens: {}, parts: {} };
function present(slides) {
  document.body.innerHTML = '<div id="work"><div deck><main class="deck">' + slides + "</main></div></div>";
  deck = createDeck(document.querySelector("[deck]"));
  show = startShow({ root: document.querySelector("[deck]"), theme: THEME });
}
const shown = () => document.querySelector('[data-clay-ui="slides-show"] [slides-picture="show"]:last-child video');

// Bug it catches: the sound of a film that waits for a click is heard as soon as its slide is there.
test("a film that starts by itself starts when it is seen, and stops with its slide", () => {
  present(slide("s1", "a", box("one", "a", "", "Words") + FILM("f", "b", ' data-step="1" autoplay=""')) + slide("s2", "b", box("two", "a", "", "Next")));
  const el = shown();
  expect(el.hasAttribute("autoplay")).toBe(false);
  expect(el.paused).toBe(true);
  show.next();
  expect(el.paused).toBe(false);
  show.back();
  expect(el.paused).toBe(true);
  show.next();
  expect(el.paused).toBe(false);
  show.next();
  expect(el.paused).toBe(true);
});

test("a film that waits for a press stays still, and one somebody stopped does not start again with the next click", () => {
  present(slide("s1", "a", FILM("f", "a") + box("one", "b", "", "Words").replace("<div", '<div data-step="1"')));
  expect(shown().paused).toBe(true);
  show.stop();
  present(slide("s1", "a", FILM("f", "a", ' data-play="auto"') + box("one", "b", "", "Words").replace("<div", '<div data-step="1"')));
  expect(shown().paused).toBe(false);
  shown().pause();
  show.next();
  expect(shown().paused).toBe(true);
});

test("a film that was made silent is silent in the show", () => {
  present(slide("s1", "a", FILM("f", "a", ' data-play="auto" muted=""')) + slide("s2", "b", FILM("g", "a", ' data-play="auto"')));
  expect([shown().paused, shown().muted]).toEqual([false, true]);
  show.next();
  expect(shown().muted).toBe(false);
});

// Bug it catches: somebody drags along the line of a film to go back in it, and the next slide comes.
test("a swipe over the buttons of a film is the film's, and one beside it goes to the next slide", () => {
  present(slide("s1", "a", box("one", "a", "", "Words") + FILM("f", "b")) + slide("s2", "b", ""));
  const swipe = (target) => {
    const at = (type, clientX) => Object.assign(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, clientX, clientY: 300 }), { pointerType: "touch" });
    target.dispatchEvent(at("pointerdown", 600));
    target.dispatchEvent(at("pointerup", 300));
  };
  swipe(shown());
  expect(show.at).toBe("s1");
  swipe(shown().previousElementSibling);
  expect(show.at).toBe("s2");
});

test("a film that can't be reached says so in a line, which goes with the next step", () => {
  present(slide("s1", "a", FILM("f", "a")) + slide("s2", "b", ""));
  const alert = () => document.querySelector('[data-clay-ui="slides-show"]').shadowRoot.querySelector('[role="alert"]');
  expect(alert().hidden).toBe(true);
  shown().dispatchEvent(new Event("error"));
  expect(alert().hidden).toBe(false);
  show.next();
  expect(alert().hidden).toBe(true);
});
