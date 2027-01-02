/**
 * @jest-environment jsdom
 */
// Videos on YouTube (src/slides/youtube.js, youtube-html.js, youtube-player.js, and what media.js, stage.js and show.js
// do with them). What a person can run into: a player that is saved into the file, a page that tells YouTube who reads
// it before anybody plays a thing, and a video that stays black with no word.
import { expect, jest, test } from "@jest/globals";
import { codec } from "../../../src/slides/deck-codec.js";
import { thingsOut } from "../../../src/slides/clipboard.js";
import { live } from "../../../src/slides/copies.js";
import { deckData } from "../../../src/slides/deck-data.js";
import { inOrder } from "../../../src/slides/deck-doc.js";
import { TEXT as DIALOG } from "../../../src/slides/media-dialog.js";
import { startShow } from "../../../src/slides/show.js";
import { filmAt } from "../../../src/slides/youtube.js";
import { TEXT } from "../../../src/slides/youtube-player.js";
import { box, clipboard, fillBrowser, press, settle, slide, startEditor } from "../../helpers/slides-app.js";
import { until } from "../../helpers/until.js";

const ID = "aqz-KE-bpKQ";
const PAGE = "https://www.youtube.com/watch?v=" + ID;
const STILL = "data:image/jpeg;base64,AAAA";
const LINK = '<a href="' + PAGE + '"><img src="' + STILL + '" alt="Big &quot;Buck&quot; Bunny"></a>';
const FILM = (id, pos, more = "", inner = LINK) => '<figure class="obj" data-id="' + id + '" data-pos="' + pos + '" data-kind="video"' + more + ' style="left:20%;top:20%;width:60%;height:60%">' + inner + "</figure>";

// What the page asks of YouTube, and its answers: an object for what it says of a video, a number for a refusal. Without
// answers there is no connection.
let asked = [];
let answers = null;
let app = null;
let deck = null;
let show = null;
beforeAll(() => {
  fillBrowser();
  globalThis.fetch = async (address, how) => {
    if (!/^https:\/\/www\.youtube/.test(address)) throw new TypeError("no host");
    asked.push([String(address), how]);
    if (!answers) throw new TypeError("Failed to fetch");
    const answer = answers.shift() ?? {};
    return typeof answer === "number" ? { ok: false, status: answer } : { ok: true, status: 200, json: async () => answer };
  };
  HTMLImageElement.prototype.decode = async function () { this.loads = true; };
  // There is no large picture of this one.
  Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get() { return this.src.includes("maxres") ? 120 : 480; } });
  Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get() { return this.src.includes("maxres") ? 90 : 360; } });
  HTMLCanvasElement.prototype.getContext = function () { return { drawImage: (...how) => drawn.push([how[0].src, ...how.slice(1).map(Math.round)]) }; };
  HTMLCanvasElement.prototype.toDataURL = () => STILL;
});
let drawn = [];
beforeEach(() => ([asked, answers, drawn] = [[], [], []]));
afterEach(() => {
  show?.stop();
  app?.dispose();
  app = show = null;
});
const things = (id = "s1") => inOrder(deck.view().slides[id]?.objs ?? {});
const players = (within = document) => [...within.querySelectorAll("[slides-player] iframe")];

test.each([
  ["https://www.youtube.com/watch?v=" + ID, 0], ["youtube.com/watch?list=PL1&v=" + ID + "&t=1m30s", 90], ["https://youtu.be/" + ID + "?t=45", 45],
  ["https://m.youtube.com/watch?v=" + ID, 0], ["https://www.youtube.com/shorts/" + ID, 0], ["https://www.youtube.com/live/" + ID + "?feature=share", 0],
  ["https://www.youtube-nocookie.com/embed/" + ID + "?start=12", 12],
  ["https://www.youtube.com/playlist?list=PL1", null], ["https://youtube.com.example.com/watch?v=" + ID, null], ["https://www.youtube.com/watch?v=abc", null],
  ["https://vimeo.com/123", null], ["a film", null], ["", null],
])("%j as a video on YouTube starts at %p", (text, start) => {
  const film = filmAt(text);
  expect(film && [film.id, film.start]).toEqual(start === null ? null : [ID, start]);
});

const line = () => app.frame.topRoot.querySelector('[role="dialog"] [aria-live]').textContent;
function add(address) {
  const root = app.frame.topRoot;
  if (!root.querySelector("[data-media-address]")) app.commands.run("media");
  const input = root.querySelector("[data-media-address]");
  input.value = address;
  input.dispatchEvent(new Event("input"));
  [...root.querySelectorAll("button")].find((one) => one.textContent === DIALOG.add).click();
}

// Bug it catches: the file has a player in it, or an address without a title and a picture.
test("the address of a video puts its picture and its title on the slide, in a link to it", async () => {
  ({ app, deck } = startEditor(slide("s1", "a", "")));
  answers = [404, { title: 'Big "Buck" Bunny', width: 200, height: 113 }];
  add("https://youtu.be/" + ID + "?t=90");
  await until(() => line() === DIALOG.kept);
  answers = null;
  add("https://youtu.be/" + ID);
  await until(() => line() === DIALOG.away);
  answers = [{ title: 'Big "Buck" Bunny', width: 200, height: 113 }];
  add("https://youtu.be/" + ID + "?t=90");
  const [[id, node]] = await until(() => things().length && things());
  expect([node.props.tag, node.props["@data-kind"], node.props.w / node.props.h]).toEqual(["figure", "video", 1]);
  expect(node.html).toBe(LINK.replace(ID, ID + "&amp;t=90s"));
  // The bars above and under it in YouTube's picture stay out.
  expect(drawn).toEqual([["https://i.ytimg.com/vi/" + ID + "/hqdefault.jpg", 0, 45, 480, 270, 0, 0, 480, 270]]);
  expect(asked.every(([, { credentials, referrerPolicy }]) => credentials === "omit" && referrerPolicy === "no-referrer")).toBe(true);
  const saved = deck.serialize({});
  expect(codec.read(saved).doc.slides.s1.objs[id].html).toBe(node.html);
  expect(deckData(deck.view()).slides[0].objects[0]).toMatchObject({ kind: "video", src: PAGE + "&t=90s", alt: 'Big "Buck" Bunny' });
});

// Bug it catches: the player is saved with the deck, or stays over the slide and takes every press.
test("in the editor the player comes when somebody plays the video, and goes when they choose something else", async () => {
  ({ app, deck } = startEditor(slide("s1", "a", FILM("f", "a", ' data-play="auto"') + box("one", "b", "left:0%;top:0%;width:10%;height:10%")) + slide("s2", "b", "")));
  await settle(2);
  expect([asked, players()]).toEqual([[], []]);
  const { stage } = app;
  const play = async () => {
    stage.selection.set(["f"]);
    stage.play("f");
    return until(() => players()[0]);
  };
  const { src, referrerPolicy } = await play();
  expect([new URL(src).origin, new URL(src).pathname, new URL(src).searchParams.get("autoplay"), referrerPolicy]).toEqual(["https://www.youtube-nocookie.com", "/embed/" + ID, "1", "strict-origin-when-cross-origin"]);
  expect(deck.serialize({})).not.toContain("iframe");
  deck.edit({ t: "set", slide: "s1", obj: "f", props: { x: 30 } });
  expect(players()).toHaveLength(1);
  expect(live(document.querySelector("[slides-now]").cloneNode(true)).querySelector("iframe")).toBeNull();
  stage.play("f");
  await settle(3);
  expect(players()).toHaveLength(0);
  await play();
  stage.selection.set(["one"]);
  expect(players()).toHaveLength(0);
  await play();
  stage.show("s2");
  expect(players()).toHaveLength(0);
});

// Bug it catches: a video is heard that nobody sees, because its player came after somebody had gone on.
test("the player stays away when somebody went to another slide before it was here", async () => {
  ({ app, deck } = startEditor(slide("s1", "a", FILM("f", "a")) + slide("s2", "b", ""), "", { ready: { youtube: null } }));
  await settle(2);
  app.stage.play("f");
  app.stage.show("s2");
  await settle(20);
  expect(document.querySelector("[slides-player]")).toBeNull();
  app.stage.show("s1");
  app.stage.play("f");
  await until(() => players()[0]);
});

const startPage = (things, main = "") => {
  document.body.innerHTML = '<div deck><main class="deck"' + main + ">" + things + "</main></div>";
  show = startShow({ root: document.querySelector("[deck]"), theme: THEME });
  return document.querySelector("[slides-picture]");
};
let THEME = null;
beforeAll(() => {
  ({ app } = startEditor(slide("s1", "a", "")));
  THEME = app.frame.theme;
});

// Bug it catches: a room hears a video before it sees it, or after its slide is gone.
test("in a show the player comes with its video, starts by itself only when it is told to, and goes with the slide", async () => {
  startPage(slide("s1", "a", FILM("f", "a") + FILM("g", "b", ' data-play="auto" data-step="1"')) + slide("s2", "b", FILM("h", "a")));
  const now = () => [...document.querySelectorAll("[slides-picture] figure")].map((el) => players(el).map(({ src }) => new URL(src).searchParams.get("autoplay"))[0]);
  await until(() => players().length);
  expect(now()).toEqual([null, undefined]);
  show.next();
  await until(() => players().length === 2);
  expect(now()).toEqual([null, "1"]);
  show.back();
  expect(now()).toEqual([null, undefined]);
  show.next();
  show.next();
  await until(() => players().length === 1);
  expect([show.at, now()]).toEqual(["s2", [null]]);
  // The end is a dark screen over the last slide.
  show.next();
  expect([show.at, players()]).toEqual([null, []]);
});

// Bug it catches: a presenter presses Play with the mouse, and their clicker does nothing from then on.
test("after a press in the player the keys are the show's again", async () => {
  startPage(slide("s1", "a", FILM("f", "a")) + slide("s2", "b", ""));
  const [frame] = await until(() => players().length && players());
  frame.focus();
  expect(document.activeElement).toBe(frame);
  window.dispatchEvent(new Event("blur"));
  await until(() => document.activeElement !== frame);
  press("ArrowRight");
  expect(show.at).toBe("s2");
});

// Bug it catches: a black box in a room with no network, or in a file from a disk, where YouTube's player shows an error.
test.each([["without a connection", () => (answers = null)], ["in a file from a disk", () => jest.spyOn(window, "origin", "get").mockReturnValue("null")]])("%s a line says why it does not play, with a link", async (_, lose) => {
  const held = lose();
  const picture = startPage(slide("s1", "a", FILM("f", "a")));
  const said = await until(() => picture.querySelector("[slides-player] [role=alert]"));
  expect(said.textContent).toBe(TEXT.silent + TEXT.link);
  expect([said.querySelector("a").href, said.querySelector("a").target, players()]).toEqual([PAGE, "_blank", []]);
  held?.mockRestore();
});

// Any page can put a slide of its own in a clipboard.
test("a video copied from another page comes in as its link, its title and its picture", async () => {
  ({ app, deck } = startEditor(slide("s1", "a", "")));
  const bad = '<a href="' + PAGE + '" onclick="steal()"><img src="' + STILL + '" alt="Bunny" onerror="steal()"></a><script>steal()<\/script>';
  const { text, html } = thingsOut(Object.entries(codec.read('<main class="deck">' + slide("s1", "a", FILM("f", "a", "", bad)) + "</main>").doc.slides.s1.objs));
  app.stage.focus();
  clipboard("paste", { "text/plain": text, "text/html": html });
  await until(() => things().length);
  expect(things()[0][1].html).toBe('<a href="' + PAGE + '"><img src="' + STILL + '" alt="Bunny"></a>');
});
