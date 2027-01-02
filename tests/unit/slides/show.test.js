/**
 * @jest-environment jsdom
 */
// A deck shown to a room (src/slides/show.js, clicks.js, morph.js, speaker.js, handout.js). Somebody stands in
// front of people with it, so what matters is that each press does what they expect, that a coworker's edit does
// not throw them off their slide, and that nothing of the show gets into the file.
import { jest } from "@jest/globals";
import { createSlidesApp } from "../../../src/slides/app.js";
import { createDeck } from "../../../src/slides/deck.js";
import { PARTS } from "../../helpers/slides-app.js";
import { printWithNotes } from "../../../src/slides/handout.js";
import { startShow } from "../../../src/slides/show.js";

const thing = (id, words, more = "") => '<div class="obj" data-id="' + id + '" data-kind="box"' + more + ">" + (words.startsWith("<") ? words : '<p data-id="' + id + 'p">' + words + "</p>") + "</div>";
const section = (id, things, more = "") => '<section class="slide" data-id="' + id + '" data-pos="' + id + '"' + more + ">" + things + "</section>";
const notes = (words) => '<div data-id="n" data-kind="notes" data-pos="~" data-nosnippet="" hidden=""><p data-id="np">' + words + "</p></div>";
const DECK = [
  section("a", thing("a1", "Title") + thing("a2", "Second", ' data-step="5"') + thing("a3", "First", ' data-step="2"') + thing("a4", "With it", ' data-step="5"') + notes("Say hello")),
  section("b", thing("b1", "Hidden"), ' data-skip="yes"'),
  section("c", thing("c1", '<p data-id="l1">One</p><p data-id="l2"></p><p data-id="l3">Two</p><p data-id="l4">Three</p>', ' data-step="1" data-step-by="line"')),
  section("d", thing("d1", 'See <a href="https://example.com/">this</a>')),
].join("");
const THEME = { scheme: "light", tokens: {}, parts: {} };

// jsdom has no layout.
beforeAll(() => void (Element.prototype.scrollIntoView = () => {}));

let show = null;
let ended = [];
let app = null;
afterEach(() => {
  show?.stop();
  app?.dispose();
  show = app = null;
  delete window.visualViewport;
  delete Range.prototype.getClientRects;
  jest.useRealTimers();
  jest.restoreAllMocks();
});
function page(slides = DECK, attributes = "") {
  document.body.innerHTML = '<div id="work"><div deck><main class="deck"' + attributes + ">" + slides + "</main></div></div>";
  return document.querySelector("[deck]");
}
function start(options = {}, slides = DECK, attributes = "") {
  const root = page(slides, attributes);
  ended = [];
  show = startShow({ root, theme: THEME, onEnd: (id) => ended.push(id), ...options });
  return root;
}
const host = () => document.querySelector('[data-clay-ui="slides-show"]');
const inShow = (selector) => host().shadowRoot.querySelector(selector);
const words = (root) => [...root.querySelectorAll("p")].filter((el) => !el.closest("[slides-hidden]")).map((el) => el.textContent).filter(Boolean);
const seen = () => words(host().querySelector('[slides-picture="show"]:last-child'));
const key = (name, more = {}, at = document.body) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, composed: true, ...more });
  at.dispatchEvent(event);
  return event;
};
const settle = () => new Promise((resolve) => setTimeout(resolve));
function touch(from, to = from, target = inShow("[data-slides-show]")) {
  const at = (type, [x, y]) => Object.assign(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, detail: 1 }), { pointerType: "touch" });
  target.dispatchEvent(at("pointerdown", from));
  target.dispatchEvent(at("pointerup", to));
  target.dispatchEvent(at("click", to));
}

test("goes on click by click, in the order of the numbers, and past a slide that is skipped", () => {
  start();
  expect(seen()).toEqual(["Title"]);
  key("ArrowRight");
  expect(seen()).toEqual(["Title", "First"]);
  key(" ");
  expect(seen()).toEqual(["Title", "Second", "First", "With it"]);
  key("PageDown");
  expect(seen()).toEqual([]);
  key("Enter");
  expect(seen()).toEqual(["One"]);
  key("n");
  expect(seen()).toEqual(["One", "Two"]);
  key("n");
  expect(seen()).toEqual(["One", "Two", "Three"]);
  key("n");
  expect(seen()).toEqual(["See this"]);
});

// Bug it catches: an AI writes the points of a box as a list. The owner sees them come one by one, and a reader gets all of
// them with the first click.
test("the points of a list that somebody wrote come one by one too", () => {
  const list = (more = ["", "", ""]) => "<ul>" + ["One", "Two<ol><li>Half</li></ol>", "Three"].map((one, at) => "<li" + more[at] + ">" + one + "</li>").join("") + "</ul>";
  const points = () => [...host().querySelectorAll('[slides-picture="show"]:last-child li')].filter((el) => !el.closest("[slides-hidden]")).map((el) => el.firstChild.data);
  const all = (slide) => {
    start({}, section("a", slide));
    const out = [points()];
    while (out.at(-1).length < 4) out.push((key("n"), points()));
    return out;
  };
  const ONE_BY_ONE = [["One"], ["One", "Two"], ["One", "Two", "Half"], ["One", "Two", "Half", "Three"]];
  expect(all(thing("a1", "<h2>Plan</h2>" + list(), ' data-step="1" data-step-by="line"')).slice(-4)).toEqual(ONE_BY_ONE);
  show.stop();
  expect(all(thing("a1", list([' data-step="2"', "", ' data-step="1"'])))).toEqual([["Two", "Half"], ["Two", "Half", "Three"], ["One", "Two", "Half", "Three"]]);
});

// Bug it catches: going back to a slide begins it again, so the speaker has to click through all of it once more.
test("goes back to a whole slide, and from there click by click", () => {
  start({ from: "c" });
  key("ArrowLeft");
  expect(seen()).toEqual(["Title", "Second", "First", "With it"]);
  key("ArrowUp");
  expect(seen()).toEqual(["Title", "First"]);
  key("Backspace");
  key(" ", { shiftKey: true });
  expect(seen()).toEqual(["Title"]);
});

test("begins with the open slide, or the next one when that is skipped", () => {
  start({ from: "b" });
  expect(show.at).toBe("c");
  start({ from: "nobody" });
  expect(show.at).toBe("a");
  start({}, section("x", thing("x1", "No"), ' data-skip="yes"'));
  expect(show).toBe(null);
});

test("after the last slide comes one dark screen, and after that the show ends on the last slide", () => {
  start({ from: "d" });
  key("ArrowRight");
  expect(inShow("[data-show-cover]").hidden).toBe(false);
  key("ArrowLeft");
  expect([show.at, inShow("[data-show-cover]").hidden]).toEqual(["d", true]);
  key("ArrowRight");
  key("ArrowRight");
  expect(ended).toEqual(["d"]);
  expect(host()).toBe(null);
  key("ArrowRight");
  expect(ended).toEqual(["d"]);
});

// Bug it catches: a reader types the number that the list leaves out, and reads the price that its author hid, or the room
// sees the count go from 1 to 3.
test("a skipped slide has no number and is never shown", () => {
  start();
  key("End");
  expect(inShow("[role=toolbar] span:not([data-clay-part*=button] *)").textContent).toBe("3 / 3");
  for (const number of ["1", "2", "3", "4"]) {
    key(number);
    key("Enter");
    expect(show.at).not.toBe("b");
  }
});

test("a number and Enter goes to that slide", () => {
  start();
  key("3");
  key("Enter");
  expect(show.at).toBe("d");
  key("2");
  key("Enter");
  key("1");
  key("Backspace");
  key("Enter");
  expect(show.at).toBe("c");
  key("End");
  expect(show.at).toBe("d");
  key("Home");
  expect(show.at).toBe("a");
});

test("B makes the screen dark, and the next key only brings the slide back", () => {
  start({ from: "d" });
  key("b");
  expect(inShow("[data-show-cover]").hidden).toBe(false);
  key("ArrowRight");
  expect([show.at, inShow("[data-show-cover]").hidden]).toEqual(["d", true]);
});

// Bug it catches: a clicker's button for the slideshow loads the page again, and the room sees the editor.
test("the keys of a clicker and of another alphabet do what they say", () => {
  start({ from: "d" });
  expect(key("F5").defaultPrevented).toBe(true);
  expect(show.at).toBe("d");
  key("и", { code: "KeyB" });
  expect(inShow("[data-show-cover]").hidden).toBe(false);
});

// Bug it catches: only the frame of the bar goes away, and its buttons stand on the slide for the whole talk.
test("the bar goes away when nobody moves, and comes back with the pointer", () => {
  jest.useFakeTimers();
  start();
  const bar = inShow("[role=toolbar]");
  expect(bar.style.display).toBe("flex");
  jest.advanceTimersByTime(2600);
  expect(bar.style.display).toBe("none");
  const stage = inShow("[data-slides-show]");
  for (const x of [5, 9]) stage.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x }));
  expect(bar.style.display).toBe("flex");
});

// Bug it catches: a reader on a phone makes a slide larger to read it, moves it, and another slide comes.
test("with the slide made larger, one finger moves it and does not change it", () => {
  window.visualViewport = Object.assign(new EventTarget(), { scale: 1 });
  start({ from: "c" });
  const stage = inShow("[data-slides-show]");
  window.visualViewport.scale = 2;
  stage.dispatchEvent(Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 300, clientY: 300 }), { pointerType: "touch" }));
  stage.dispatchEvent(Object.assign(new MouseEvent("pointerup", { bubbles: true, clientX: 100, clientY: 300 }), { pointerType: "touch" }));
  expect([show.at, seen()]).toEqual(["c", []]);
});

// Bug it catches: a link to another page of the same site takes the whole show away.
test("every link that leads to a page opens beside the show", () => {
  const link = (href) => '<a href="' + href + '">x</a>';
  start({}, section("a", thing("a1", ["pricing.html", "//x.com/", "#more", "mailto:a@b.c"].map(link).join(" "))));
  expect([...host().querySelectorAll("a")].map((one) => one.target)).toEqual(["_blank", "_blank", "", ""]);
});

// Bug it catches: a logo with a color that fades loses it in the show, because the name of that color is gone.
test("a drawing finds its own colors, and no two elements of the page have one name", async () => {
  const logo = '<svg viewBox="0 0 9 9"><defs><linearGradient id="g"></linearGradient></defs><rect fill="url(#g)"></rect><use href="#g"></use></svg>';
  const root = start({}, section("a", '<figure class="obj" data-id="f" id="fig">' + logo + "</figure>" + thing("a1", "Words")));
  const copy = host().querySelector("svg");
  const name = copy.querySelector("linearGradient").id;
  expect([name === "g", copy.querySelector("rect").getAttribute("fill"), copy.querySelector("use").getAttribute("href")]).toEqual([false, "url(#" + name + ")", "#" + name]);
  expect(host().querySelector("figure").id).toBe("");
  root.querySelector('[data-id="a1p"]').textContent = "Other words";
  await settle();
  expect(host().querySelector("svg")).toBe(copy);
});

test("a press goes on, one on a link opens the link, and on a phone the left side goes back", () => {
  start({ from: "c" });
  const stage = inShow("[data-slides-show]");
  stage.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, clientX: 10, detail: 1 }));
  expect(seen()).toEqual(["One"]);
  touch([900, 300]);
  expect(seen()).toEqual(["One", "Two"]);
  touch([100, 300]);
  expect(seen()).toEqual(["One"]);
  touch([300, 300], [600, 310]);
  expect(seen()).toEqual([]);
  touch([600, 300], [300, 310]);
  expect(seen()).toEqual(["One"]);
  key("End");
  const link = host().querySelector("a");
  expect([link.target, link.rel]).toEqual(["_blank", "noopener"]);
  link.addEventListener("click", (event) => event.preventDefault());
  touch([900, 300], [900, 300], link);
  expect(show.at).toBe("d");
});

// Bug it catches: with a thing chosen in the editor, Backspace during the show deletes it.
test("the editor's own keys do nothing during a show, and the editor is on the slide where it ended", async () => {
  const root = page();
  const deck = createDeck(root, { changed: (how) => app?.changed(how) });
  app = createSlidesApp({ deck, ready: PARTS });
  app.stage.selection.set(["a1"]);
  const before = deck.serialize({ purpose: "save" });
  app.commands.run("present");
  for (const [name, more] of [["Backspace"], ["Delete"], ["d", { ctrlKey: true }], ["ArrowRight"], ["ArrowRight"], ["ArrowRight"]]) key(name, more);
  expect(deck.serialize({ purpose: "save" })).toBe(before);
  expect(app.show.at).toBe("c");
  expect(document.querySelectorAll('[data-id="a1"]')).toHaveLength(1);
  key("Escape");
  expect([app.show, app.stage.now, app.stage.hasFocus]).toEqual([null, "c", true]);
});

// Bug it catches: the speaker holds the key a little too long at the end, and the thing that was chosen moves.
test("a key that is held does not end the show, and nothing is chosen after it", () => {
  const root = page();
  const deck = createDeck(root, { changed: (how) => app?.changed(how) });
  app = createSlidesApp({ deck, ready: PARTS });
  app.stage.show("d");
  app.stage.selection.set(["d1"]);
  const before = deck.serialize({ purpose: "save" });
  app.commands.run("present");
  key("ArrowRight");
  for (let i = 0; i < 3; i++) key("ArrowRight", { repeat: true });
  expect(app.show).not.toBe(null);
  key("ArrowRight");
  for (let i = 0; i < 3; i++) key("ArrowRight", { repeat: true });
  expect([app.show, app.stage.selection.ids(), deck.serialize({ purpose: "save" })]).toEqual([null, [], before]);
});

// Bug it catches: the room sees a dot with no words after it, because the slide in the editor has a line break there.
test("an empty line of a list has nothing in it on a picture, as in the file", () => {
  const list = '<div class="obj" data-id="l" data-kind="box"><p data-id="l1" data-pos="a" data-list="bullet">Bread</p><p data-id="l2" data-pos="b" data-list="bullet"><br></p><p data-id="l3" data-pos="c">Two<br>lines</p></div>';
  start({}, section("a", list));
  expect([...host().querySelectorAll("p")].map((el) => el.innerHTML)).toEqual(["Bread", "", "Two<br>lines"]);
  show.stop();
  show = null;
  expect(document.querySelector('[deck] [data-id="l2"]').innerHTML).toBe("<br>");
});

// Bug it catches: a film plays in front of the room, a coworker fixes a typo in the title, and the film stops.
test("somebody else's edit leaves a film alone that is not a part of it", async () => {
  const film = '<video class="obj" data-id="v" src="a.mp4"></video>';
  const root = start({}, section("a", thing("a1", "Title") + film + thing("a2", "Later", ' data-step="1"')));
  const playing = host().querySelector("video");
  const gone = jest.fn();
  new MutationObserver((list) => list.forEach(({ removedNodes }) => [...removedNodes].includes(playing) && gone())).observe(host(), { childList: true, subtree: true });
  root.querySelector('[data-id="a1p"]').textContent = "Better title";
  root.querySelector('[data-id="v"]').insertAdjacentHTML("beforebegin", thing("a3", "New"));
  root.querySelector('[data-id="a"]').setAttribute("style", "background: red");
  await settle();
  expect(seen()).toEqual(["Better title", "New"]);
  expect([host().querySelector("video") === playing, gone.mock.calls.length]).toEqual([true, 0]);
  expect([...host().querySelector("section").children].map((el) => el.localName + el.textContent)).toEqual(["divBetter title", "divNew", "video", "divLater"]);
  expect(host().querySelector("section").getAttribute("style")).toContain("red");
  key("ArrowRight");
  expect(seen()).toEqual(["Better title", "New", "Later"]);
});

// Bug it catches: a coworker fixes a typo, and the speaker's slide starts again with nothing on it.
test("somebody else's edit shows at once, on the same slide and the same click", async () => {
  const root = start();
  key("ArrowRight");
  root.querySelector('[data-id="a3p"]').textContent = "Better";
  await settle();
  expect(seen()).toEqual(["Title", "Better"]);
  const picture = host().querySelector("section");
  root.querySelector('[data-id="d1"] p').textContent = "Other";
  await settle();
  expect(host().querySelector("section")).toBe(picture);
  root.querySelector('[data-id="a"]').remove();
  await settle();
  expect(show.at).toBe("c");
  root.querySelector("main").replaceChildren();
  await settle();
  expect(ended).toEqual(["c"]);
});

test("the room never sees the notes, and sees a box that is written as an aside", () => {
  start({}, section("a", thing("a1", "Title") + '<aside class="obj" data-id="a2" data-kind="box"><p>Our promise</p></aside><aside data-id="a3" data-kind="notes" hidden><p>Say hello</p></aside>'));
  expect(seen()).toEqual(["Title", "Our promise"]);
  expect(host().innerHTML).not.toContain("Say hello");
  key("s");
  expect(inShow('[data-show="speaker"]')).toBe(null);
});

describe("full screen", () => {
  let element = null;
  const change = (next) => {
    element = next;
    document.dispatchEvent(new Event("fullscreenchange"));
  };
  beforeEach(() => {
    element = null;
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => element });
    document.documentElement.requestFullscreen = async () => change(document.documentElement);
    document.exitFullscreen = async () => change(null);
  });
  afterEach(() => {
    show?.stop();
    show = null;
    for (const name of ["fullscreenEnabled", "fullscreenElement", "exitFullscreen"]) delete document[name];
    delete document.documentElement.requestFullscreen;
  });

  // The browser keeps the Escape key for itself then.
  test("Escape in full screen ends the show", async () => {
    start();
    await settle();
    change(null);
    expect(ended).toEqual(["a"]);
  });

  // Bug it catches: the speaker looks something up in another tab, and comes back to the editor on the projector.
  test("another tab, or the full screen of a film, does not end the show", async () => {
    let state = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    const look = (next) => {
      state = next;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    start();
    await settle();
    look("hidden");
    look("visible");
    change(null);
    expect(ended).toEqual([]);
    key("f");
    await settle();
    change(document.createElement("video"));
    change(null);
    expect(ended).toEqual([]);
    key("f");
    await settle();
    change(null);
    expect(ended).toEqual(["a"]);
    delete document.visibilityState;
  });

  // Bug it catches: the full screen takes the one thing a click may open, and the browser blocks the window. A test
  // browser does not block it.
  test("Presenter view from the menu opens its window first, and asks for no full screen", async () => {
    const order = [];
    jest.spyOn(window, "open").mockImplementation(() => {
      order.push("window");
      return { ...window, closed: true };
    });
    document.documentElement.requestFullscreen = async () => void order.push("full screen");
    start({ notes: true, speaker: true });
    expect(order[0]).toBe("window");
    show.stop();
    const frame = document.createElement("iframe");
    document.documentElement.append(frame);
    order.length = 0;
    window.open.mockImplementation(() => (order.push("window"), frame.contentWindow));
    start({ notes: true, speaker: true });
    expect(order).toEqual(["window"]);
    show.stop();
    frame.remove();
  });

  // Bug it catches: Chrome leaves full screen for a new window, and the show ends as the speaker's window opens.
  test("the speaker's window and F take the full screen away, and the show goes on", async () => {
    jest.spyOn(window, "open").mockImplementation(() => (change(null), null));
    start({ notes: true });
    await settle();
    key("s");
    expect(ended).toEqual([]);
    key("f");
    await settle();
    expect(element).toBe(document.documentElement);
    key("f");
    await settle();
    expect([element, ended]).toEqual([null, []]);
  });

  test("a show that ends gives the full screen back", async () => {
    start();
    await settle();
    key("Escape");
    expect(element).toBe(null);
  });
});

describe("from one slide to the next", () => {
  let moves = [];
  beforeEach(() => {
    moves = [];
    Element.prototype.animate = function (frames) {
      const one = { el: this, frames, cancel() {} };
      moves.push(one);
      return one;
    };
  });
  afterEach(() => void delete Element.prototype.animate);
  const at = (left, top, more = "") => ' style="left:' + left + "px;top:" + top + "px;width:100px;height:50px;" + more + '"';
  const two = (kind) => section("a", thing("a1", "Logo", ' data-morph="m"' + at(10, 20)) + thing("a2", "Old words", ' data-morph="w"' + at(0, 0)) + thing("a3", "Only here", at(1, 1))) + section("b", thing("b1", "Logo", ' data-morph="m"' + at(300, 200)) + thing("b2", "New words", ' data-morph="w"' + at(50, 60)) + thing("b3", "Waits", ' data-step="1" data-morph="a3"'), ' data-transition="' + kind + '"');

  test("Morph moves what is on both slides, and what is not the same any more fades on the way", () => {
    start({}, two("morph"));
    key("ArrowRight");
    const move = (text) => moves.filter(({ el }) => el.textContent === text).map(({ frames: [from, to] }) => [from.left, from.top, from.opacity, to.left, to.top, to.opacity]);
    const [logo] = move("Logo");
    expect(move("Logo")).toHaveLength(1);
    expect([logo[0], logo[1], logo[3], logo[4]]).toEqual(["10px", "20px", "300px", "200px"]);
    expect(move("Old words")).toEqual([["0px", "0px", expect.anything(), "50px", "60px", 0]]);
    expect(move("New words")).toEqual([["0px", "0px", 0, "50px", "60px", expect.anything()]]);
    expect(move("Only here")[0].at(-1)).toBe(0);
    expect(seen()).toEqual(expect.arrayContaining(["Logo", "New words", "Old words", "Only here"]));
    moves[0].onfinish();
    expect(seen()).toEqual(["Logo", "New words"]);
  });

  // Bug it catches: a title with two lines on both slides has one word that jumps up a line on the way.
  test("words that break at another place on the next slide fade, also when there are as many lines", () => {
    Range.prototype.getClientRects = function () {
      const width = parseFloat(this.startContainer.parentElement.closest("[style]").style.width);
      const top = Math.floor((this.startOffset * 10) / width) * 20;
      return [{ top, bottom: top + 18 }];
    };
    const title = (id, width) => section(id, thing(id + "1", "Plans for the autumn", ' data-morph="t" style="left:0px;top:0px;width:' + width + 'px;height:50px"'), ' data-transition="morph"');
    const moved = (from, to) => {
      moves = [];
      start({}, title("a", from) + title("b", to));
      key("ArrowRight");
      const found = moves.filter(({ el }) => el.textContent === "Plans for the autumn").length;
      show.stop();
      return found;
    };
    expect([moved(100, 100), moved(100, 130)]).toEqual([1, 2]);
  });

  // Bug it catches: two quick presses leave the things of the old slide on the new one.
  test("a press while things move ends the movement and goes on", () => {
    start({}, two("morph"));
    key("ArrowRight");
    key("ArrowRight");
    expect(seen()).toEqual(["Logo", "New words", "Waits"]);
    expect(host().querySelectorAll('[slides-picture="show"]')).toHaveLength(1);
  });

  test("a fade has both slides until it is over, and with less motion asked for, a slide cuts", () => {
    start({}, two("fade"));
    key("ArrowRight");
    expect(host().querySelectorAll('[slides-picture="show"]')).toHaveLength(2);
    moves[0].onfinish();
    expect(host().querySelectorAll('[slides-picture="show"]')).toHaveLength(1);
    show.stop();
    moves = [];
    window.matchMedia = (query) => ({ matches: query.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} });
    start({}, two("morph"));
    key("ArrowRight");
    delete window.matchMedia;
    expect([moves.length, seen()]).toEqual([0, ["Logo", "New words"]]);
  });
});

describe("the speaker's window", () => {
  let frame = null;
  beforeEach(() => {
    jest.spyOn(window, "open").mockImplementation(() => {
      frame = document.createElement("iframe");
      document.documentElement.append(frame);
      frame.contentWindow.focus = () => {};
      frame.contentWindow.close = () => frame.remove();
      return frame.contentWindow;
    });
  });
  afterEach(() => frame?.remove());
  const there = () => frame.contentDocument.querySelector('[data-clay-ui="slides-speaker"]');
  const picture = (name) => there().querySelector('[slides-picture="' + name + '"]');
  const said = () => there().querySelector("[slides-said]").textContent;

  test("shows what the room sees, what comes with the next click, and the notes", () => {
    start({ notes: true });
    key("s");
    expect([words(picture("now")), words(picture("next")), said()]).toEqual([["Title"], ["Title", "First"], "Say hello"]);
    key("ArrowRight");
    key("ArrowRight", {}, frame.contentDocument.body);
    expect(words(picture("now"))).toEqual(["Title", "Second", "First", "With it"]);
    expect(words(picture("next"))).toEqual([]);
    key("ArrowRight");
    expect(said()).not.toContain("Say hello");
    key("End");
    expect(picture("next")).toBe(null);
    key("ArrowRight");
    expect(picture("now")).toBe(null);
    show.stop();
    expect(frame.isConnected).toBe(false);
  });

  // Bug it catches: on a dark page the window is pale, with the page's pale letters on it.
  test("has the colors of the page", () => {
    const tokens = { background: "rgb(20, 24, 32)", surface: "rgb(30, 34, 42)", text: "rgb(240, 240, 235)", border: "rgb(70, 74, 82)" };
    start({ notes: true, theme: { bevel: false, scheme: "dark", parts: {}, tokens } });
    key("s");
    const { style } = there().shadowRoot.querySelector("main");
    expect([style.background, style.color]).toEqual([tokens.background, tokens.text]);
    expect(there().shadowRoot.querySelector("main > :last-child").style.borderTop).toContain(tokens.border);
    expect([...frame.contentDocument.querySelectorAll("style")].map((el) => el.textContent).join("") + [...(frame.contentDocument.adoptedStyleSheets ?? [])].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("")).toMatch(/slides-said\] \{[^}]*rgb\(240, 240, 235\)/);
  });

  // Bug it catches: the speaker makes the notes larger, and after that the space bar does so again and again.
  test("after a press on one of its buttons, the keys are for the slides, and F and Tab are left alone", () => {
    start({ notes: true });
    key("s");
    const button = there().shadowRoot.querySelector('[data-speaker="larger"]');
    button.focus();
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, detail: 1 }));
    expect(there().shadowRoot.activeElement).toBe(null);
    const body = frame.contentDocument.body;
    key(" ", {}, body);
    expect(words(picture("now"))).toEqual(["Title", "First"]);
    expect([key("Tab", {}, body).defaultPrevented, key("f", {}, body).defaultPrevented]).toEqual([false, false]);
  });

  // Bug it catches: the speaker makes the screen dark by accident, and sees the slide as if nothing was wrong.
  test("says that the room is dark", () => {
    start({ notes: true });
    key("s");
    const shown = () => [...there().shadowRoot.querySelectorAll("span")].filter((el) => /screen is black/.test(el.textContent) && el.style.display !== "none").length;
    expect(shown()).toBe(0);
    key("b");
    expect(shown()).toBe(1);
    key("b");
    expect(shown()).toBe(0);
  });

  test("when the speaker closes it, the show goes on, and it opens again", () => {
    start({ notes: true });
    key("s");
    frame.contentWindow.dispatchEvent(new Event("pagehide"));
    frame.remove();
    key("ArrowRight");
    expect(seen()).toEqual(["Title", "First"]);
    key("s");
    expect(window.open).toHaveBeenCalledTimes(2);
    expect(words(picture("now"))).toEqual(["Title", "First"]);
  });

  test("a browser that opens no window says so in the show", () => {
    window.open.mockImplementation(() => null);
    start({ notes: true });
    key("s");
    expect(inShow('[role="alert"]').hidden).toBe(false);
    key("ArrowRight");
    expect(inShow('[role="alert"]').hidden).toBe(true);
  });
});

test("paper with notes has each slide that is not skipped with its notes, and leaves nothing behind", async () => {
  const root = page();
  let paper = null;
  window.print = () => (paper = document.querySelector("[slides-handout]").cloneNode(true));
  await printWithNotes(root);
  // Bug it catches: Safari does not listen to window.print() on a page with a live connection, and nothing happens.
  window.print = jest.fn();
  document.execCommand = jest.fn(() => true);
  try {
    await printWithNotes(root);
    expect([document.execCommand.mock.calls, window.print.mock.calls]).toEqual([[["print"]], []]);
  } finally {
    delete document.execCommand;
  }
  // Bug it catches: the speaker's paper says "Slide 4" and the show "3 / 3".
  expect([...paper.querySelectorAll("article > p")].map((number) => number.textContent)).toEqual(["1", "2", "3"]);
  expect([...paper.querySelectorAll("article")].map((sheet) => [sheet.querySelector("section").textContent.replace(/\s+/g, " "), sheet.lastElementChild.textContent])).toEqual([["TitleSecondFirstWith it", "Say hello"], ["OneTwoThree", ""], ["See this", ""]]);
  expect(paper.getAttribute("clay")).toContain("no-save");
  window.dispatchEvent(new Event("afterprint"));
  expect(document.querySelector("[slides-handout]")).toBe(null);
});

describe("a reader of the page", () => {
  async function open(attributes) {
    page(DECK, attributes);
    document.body.insertAdjacentHTML("afterbegin", "<header><div clay-present-slot></div></header>");
    jest.resetModules();
    const { slides } = await import("../../../src/slides/slides-view.js");
    return slides;
  }
  const button = () => document.querySelector('[data-clay-ui="slides-present"]').shadowRoot.querySelector("[data-present]");
  // The first press fetches the show.
  async function isShown() {
    for (let turn = 0; turn < 200 && !host(); turn++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(host()).not.toBe(null);
  }

  test("shows the deck with the button, without the speaker's window", async () => {
    await open("");
    button().click();
    button().click();
    await isShown();
    expect([seen(), document.querySelectorAll('[data-clay-ui="slides-show"]').length]).toEqual([["Title"], 1]);
    expect(inShow('[data-show="speaker"]')).toBe(null);
    key("Escape");
    expect(host()).toBe(null);
  });

  // Bug it catches: a reader who presses Play leaves the page, or cannot open the video in a tab of its own.
  test("plays a video on YouTube in its place, and opens its page with the keys for a new tab", async () => {
    await open("");
    const section = document.querySelector("section");
    section.innerHTML = ["aqz-KE-bpKQ", "ScMzIvxBSi4"].map((id) => '<figure class="obj" data-kind="video"><a href="https://www.youtube.com/watch?v=' + id + '">A film</a></figure>').join("");
    window.fetch = async () => ({});
    const press = (link, more = {}) => link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more }));
    const [one, two] = section.querySelectorAll("a");
    const playing = () => [...section.querySelectorAll("iframe")].map((el) => new URL(el.src).pathname);
    const plays = async (path) => {
      for (let turn = 0; turn < 200 && playing()[0] !== path; turn++) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(playing()).toEqual([path]);
    };
    // jsdom opens no page, and says so.
    window.addEventListener("click", (event) => event.preventDefault(), { once: true });
    press(one, { ctrlKey: true });
    await settle();
    expect(playing()).toEqual([]);
    expect(press(one)).toBe(false);
    await plays("/embed/aqz-KE-bpKQ");
    press(two);
    await plays("/embed/ScMzIvxBSi4");
    delete window.fetch;
  });

  // Bug it catches: a formatter wraps the lines of the file, and each line ends there on the slide too, with the spaces
  // that the file has before the next one.
  test("sees words that are wrapped in the file as one line", async () => {
    await open("");
    const section = document.querySelector("section");
    section.innerHTML = '<div class="obj"><p>\n    One long\n    <b>line</b><br>\n    and  more\n  </p></div><table class="obj"><tr><td>\n  Two\n  words </td></tr></table>';
    jest.resetModules();
    await import("../../../src/slides/slides-view.js");
    expect([...section.querySelectorAll("p, td")].map((el) => el.innerHTML)).toEqual(["One long <b>line</b><br>and  more", "Two words "]);
  });

  // Bug it catches: the button does nothing for a deck an AI wrote, or the show leaves out the slides it added.
  test("sees every slide in the show, also the ones with no id or with the id of another", async () => {
    await open("");
    document.querySelector("main").innerHTML = '<section><p>One</p></section><section data-id="a"><p>Two</p></section><section data-id="a"><p>Three</p></section><section><p>Four</p></section>';
    jest.resetModules();
    const { slides } = await import("../../../src/slides/slides-view.js");
    slides.present();
    await isShown();
    const shown = [];
    for (let n = 0; n < 4; n++) {
      shown.push(...seen());
      key("ArrowRight");
    }
    expect(shown).toEqual(["One", "Two", "Three", "Four"]);
    key("Escape");
  });

  test("has the speaker's window where the deck says that readers see the notes", async () => {
    const slides = await open(' data-notes="shown"');
    slides.present();
    await isShown();
    expect(inShow('[data-show="speaker"]')).not.toBe(null);
    key("Escape");
  });
});
