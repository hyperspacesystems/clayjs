import { appendSvg, line } from "../appkit/icons.js";
import { pageCss } from "../ui/page-css.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { bevelBox, bevelButton, bevelSurface, bevelText, setShown } from "../ui/bevel-controls.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { set } from "../lib/hostile-css.js";
import { clicksOf } from "./clicks.js";
import { dress, live, lookOf, makePicture, pictureCss } from "./copies.js";
import { appear, transition } from "./morph.js";
import { SLIDE } from "./place.js";
import { openSpeaker } from "./speaker.js";
import { playFilm, stopFilms } from "./youtube-player.js";
import { pressedFilm } from "./youtube.js";

// A deck shown to a room: one slide over the whole window, in full screen where the browser allows it, and its
// things click by click. It reads the slides in the page, so it is the same for the person who makes the deck
// and for a reader, and it shows copies of them, so nothing in the deck changes. When the page changes, by a
// coworker's edit, the show follows and stays on its slide and its click.
export const TEXT = {
  show: "Slideshow",
  slide: (number, total) => "Slide " + number + " of " + total,
  end: "End of slideshow. Click to exit.",
  back: "Previous",
  next: "Next",
  speaker: "Presenter view",
  full: "Full screen",
  stop: "End slideshow",
  follow: (name) => "Follow " + name,
  follows: (name) => "Following " + name,
  silent: "This video or audio didn't load. Check your connection.",
  blocked: "Your browser blocked the presenter window. Allow pop-ups for this page, then open Presenter view again.",
};
const END = Symbol("after the last slide");
const USE = "show";
const GROUND = "#0B0C13";
const WORDS = "#ECEFF4";
const REST = 2500; // how long the bar stays after the last movement
const TYPED = 2500; // and the digits of a slide's number
const SWIPE = 40;
// A press on one of these is for it.
const OWN_PRESS = "a[href], button, input, select, textarea, label, summary, video[controls], audio, iframe";
// A drag over these is theirs: along the line of a film, or over the words in a field.
const OWN_DRAG = "input, select, textarea, video[controls], audio";
const ICONS = {
  back: line('<path d="m14.5 6-6 6 6 6"/>'),
  next: line('<path d="m9.5 6 6 6-6 6"/>'),
  speaker: line('<rect x="4" y="5" width="16" height="11"/><path d="M12 5v11M15 9h2.5M15 12h2.5M8 20h8"/>'),
  full: line('<path d="M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4"/>'),
  stop: line('<path d="M7 7l10 10M17 7 7 17"/>'),
};

const css = (scale) => `@media screen {
  html { overflow: hidden !important; }
  ${pictureCss(USE, scale)}
  [slides-picture="${USE}"] { position: absolute; left: calc(50% - ${(SLIDE.w * scale) / 2}px); top: calc(50% - ${(SLIDE.h * scale) / 2}px); }
  [slides-picture="${USE}"] [slides-hidden], [slides-picture="${USE}"] [slides-hidden] * { visibility: hidden !important; }
}`;

//   root       the [deck] element
//   from       the slide to begin with, else the first one
//   notes      the person may see the notes, so there is a speaker's window
//   speaker    begins with the speaker's window
//   onStep()   another slide, or another click: see place
//   onEnd(id)  the show is over, and this slide was the last one on the screen
// Null when there is no slide to show.
export function startShow({ root, theme, from = null, notes = false, speaker: withSpeaker = false, onStep = () => {}, onEnd = () => {} }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const main = () => root.querySelector(":scope > main");
  const skipped = (section) => section.getAttribute("data-skip") === "yes";
  const inDeck = () => [...(main()?.children ?? [])].filter((el) => el.localName === "section" && el.hasAttribute("data-id"));
  // A skipped slide is not in the show at all, and has no number there.
  const sections = () => inDeck().filter((section) => !skipped(section));
  const idOf = (section) => section.getAttribute("data-id");
  const find = (id) => sections().find((section) => idOf(section) === id) ?? null;

  let all = sections();
  const opened = inDeck();
  const begin = opened.findIndex((section) => idOf(section) === from);
  const first = all.find((section) => opened.indexOf(section) >= begin) ?? all.at(-1);
  if (!first) return null;

  let order = []; // the slides as they last stood, to know what is beside one that goes away
  let at = null; // the slide that is shown, or END
  let last = null; // the last slide that was shown
  let click = 0;
  let clicks = [];
  let picture = null;
  let plain = null; // the copy before anything in it was hidden
  let look = "";
  let moving = null;
  let dark = false;
  let typed = "";
  let speaker = null;
  let leader = null; // a coworker who shows this deck too: { name, slide, click }
  let follows = false; // and this screen shows what theirs does
  let over = false;

  // ---- the screen ----

  const styles = pageCss(doc);
  const stage = bevelBox("div", ["display:block", "position:fixed", "inset:0", "z-index:2147483200", "overflow:hidden", "outline:none", `background:${GROUND}`, "user-select:none", "-webkit-user-select:none", "touch-action:pinch-zoom"], { theme });
  stage.setAttribute("role", "dialog");
  stage.setAttribute("aria-modal", "true");
  stage.setAttribute("data-slides-show", "");
  stage.tabIndex = -1;
  const slot = doc.createElement("slot");
  const cover = bevelBox("div", ["display:none", "position:absolute", "inset:0", "place-items:center", "padding:24px", "text-align:center", `background:${GROUND}`, `color:${WORDS}`, `font:400 16px/1.5 ${FONT_SANS}`], { theme });
  cover.setAttribute("data-show-cover", "");
  const bar = bevelSurface("div", ["display:flex", "align-items:center", "gap:2px", "position:absolute", "left:max(12px, env(safe-area-inset-left))", "bottom:max(12px, env(safe-area-inset-bottom))", "padding:3px", "max-width:calc(100% - 24px)", `color-scheme:${theme.scheme}`, `font:500 13px/1.4 ${FONT_SANS}`], { theme });
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", TEXT.show);
  const count = bevelText("span", ["min-width:64px", "padding:0 6px", "text-align:center", "white-space:nowrap", `font:500 13px/1.4 ${FONT_SANS}`, "font-variant-numeric:tabular-nums"], "", { theme });
  const status = bevelText("span", ["position:absolute", "width:1px", "height:1px", "overflow:hidden", "clip-path:inset(50%)"], "", { theme });
  status.setAttribute("aria-live", "polite");
  const note = bevelSurface("div", ["display:none", "position:absolute", "left:max(12px, env(safe-area-inset-left))", "bottom:calc(64px + env(safe-area-inset-bottom))", "max-width:min(420px, calc(100% - 24px))", "padding:8px 12px", `color-scheme:${theme.scheme}`, `font:400 13px/1.45 ${FONT_SANS}`], { theme });
  note.setAttribute("role", "alert");

  function tool(name, run) {
    const button = bevelButton("", {
      theme, variant: "tool",
      onClick(event) {
        run();
        // After a press the keys are the show's again. Somebody who uses the Tab key stays on the button.
        if (event.detail > 0 && !over) stage.focus({ preventScroll: true });
      },
      extra: ["display:inline-grid", "place-items:center", "flex:none", "min-width:36px", "height:34px", "padding:0"],
      labelExtra: ["display:inline-grid", "pointer-events:none"],
    });
    appendSvg(button.firstChild, ICONS[name], 18);
    button.setAttribute("aria-label", TEXT[name]);
    button.title = TEXT[name];
    button.setAttribute("data-show", name);
    return button;
  }
  const canFill = Boolean(doc.fullscreenEnabled);
  const buttons = {
    back: tool("back", back),
    next: tool("next", next),
    ...(notes ? { speaker: tool("speaker", showSpeaker) } : {}),
    ...(canFill ? { full: tool("full", toggleFull) } : {}),
    stop: tool("stop", stop),
  };
  const along = bevelButton("", {
    theme, variant: "tool",
    onClick() {
      follows = !follows;
      if (follows) catchUp();
      paint();
      stage.focus({ preventScroll: true });
    },
    extra: ["height:34px", "max-width:220px", "overflow:hidden", "text-overflow:ellipsis", "white-space:nowrap"],
  });
  along.setAttribute("data-show", "follow");
  bar.append(buttons.back, count, ...Object.values(buttons).slice(1), along);
  stage.append(slot, cover, status, note, bar);
  const ui = mountEditorUI({ name: "slides-show", content: stage, parent: doc.body, attributes: { "sap-ignore": "" } });
  ui.host.addEventListener("error", onSilent, true);

  function fit() {
    const [w, h] = [stage.clientWidth || win.innerWidth, stage.clientHeight || win.innerHeight];
    styles.set(css(Math.min(w / SLIDE.w, h / SLIDE.h)));
  }

  // The bar and the pointer go away when nobody moves.
  let resting = null;
  function wake() {
    set(bar, "display", "flex");
    set(stage, "cursor", "default");
    win.clearTimeout(resting);
    resting = win.setTimeout(rest, REST);
  }
  function rest() {
    win.clearTimeout(resting);
    if (bar.matches(":hover") || bar.contains(ui.shadow.activeElement)) return void (resting = win.setTimeout(rest, REST));
    set(bar, "display", "none");
    set(stage, "cursor", "none");
  }

  function paint() {
    const number = at === END ? null : all.findIndex((section) => idOf(section) === at) + 1;
    const where = number === null ? TEXT.end : TEXT.slide(number, all.length);
    count.textContent = typed || (number === null ? "– / " : number + " / ") + all.length;
    stage.setAttribute("aria-label", TEXT.show);
    if (status.textContent !== where) status.textContent = where;
    buttons.back.setDisabled(at !== END && click === 0 && number === 1);
    setShown(along, Boolean(leader), "inline-flex");
    if (leader) along.setLabel((follows ? TEXT.follows : TEXT.follow)(leader.name));
    along.setOn(follows);
    along.setAttribute("aria-pressed", String(follows));
    setShown(cover, dark || at === END, "grid");
    cover.textContent = at === END && !dark ? TEXT.end : "";
    speaker?.sync();
    onStep();
  }

  // ---- what is shown ----

  const copyOf = (section) => live(section.cloneNode(true));
  const lookNow = () => JSON.stringify(lookOf(main()));
  function hide() {
    clicks.forEach((elements, turn) => {
      for (const el of elements) el.toggleAttribute("slides-hidden", turn >= click);
    });
  }
  // A film or a sound that starts by itself does so when it can be seen, and every one stops when it cannot.
  const films = (within) => within?.querySelectorAll("video, audio") ?? [];
  const linked = (within) => within?.querySelectorAll('figure[data-kind="video"]') ?? [];
  const quiet = (within) => {
    films(within).forEach((el) => !el.paused && el.pause());
    stopFilms(within);
  };
  const begun = new WeakSet();
  function play() {
    if (at === END) return quiet(picture);
    for (const el of films(picture)) {
      if (el.closest("[slides-hidden]")) {
        begun.delete(el);
        if (!el.paused) el.pause();
        continue;
      }
      if (el.preload !== "auto") el.preload = "auto";
      if (begun.has(el) || el.getAttribute("data-play") !== "auto") continue;
      begun.add(el);
      el.play()?.catch?.(() => {});
    }
    // YouTube's player comes with the slide, and has a button of its own.
    for (const el of linked(picture)) {
      if (el.closest("[slides-hidden]")) {
        begun.delete(el);
        stopFilms(el);
      } else if (!begun.has(el)) {
        begun.add(el);
        playFilm(el, { auto: el.getAttribute("data-play") === "auto" });
      }
    }
  }
  // A press in that player takes the keys along, and the next key is for the show.
  const keysBack = () => win.setTimeout(() => {
    if (!over && doc.activeElement?.closest("[slides-player]")) stage.focus({ preventScroll: true });
  });
  function onSilent({ target }) {
    if (!/^(?:video|audio)$/.test(target.localName) || !picture.contains(target) || target.closest("[slides-hidden]")) return;
    note.textContent = TEXT.silent;
    setShown(note, true);
  }
  // Before every step: what still moves is where it goes.
  function settle() {
    moving?.finish();
    moving = null;
    setShown(note, false);
  }
  // to is how many clicks the slide has had: none, or all of them (Infinity).
  function show(section, to = 0, how = null) {
    settle();
    const fresh = makePicture(doc, USE);
    dress(fresh, main());
    look = lookNow();
    const copy = copyOf(section);
    plain = copy.cloneNode(true);
    fresh.append(copy);
    clicks = clicksOf(copy);
    click = Math.min(to, clicks.length);
    hide();
    quiet(picture);
    const old = at === END ? null : picture;
    if (at === END) picture?.remove();
    picture = fresh;
    at = last = idOf(section);
    ui.host.append(fresh);
    moving = old && how ? transition(how, old, fresh, { win, done: () => (moving = null) }) : null;
    if (!moving) old?.remove();
    play();
    paint();
  }
  // The slide that is shown is another one than before. What is the same in it stays where it is, because a film
  // stops when its element goes somewhere else.
  function renew(section) {
    settle();
    dress(picture, main());
    look = lookNow();
    const shown = picture.firstElementChild;
    const fresh = copyOf(section);
    const bare = (node) => [...node.childNodes].filter((one) => one.nodeType === 3).map((one) => one.data.trim()).join("");
    if (bare(fresh) !== bare(plain)) return show(section, click);
    const was = [...shown.children].map((el, n) => [el, plain.children[n]]);
    plain = fresh.cloneNode(true);
    for (const { name } of [...shown.attributes]) if (!fresh.hasAttribute(name)) shown.removeAttribute(name);
    for (const { name, value } of fresh.attributes) if (shown.getAttribute(name) !== value) shown.setAttribute(name, value);
    const next = [...fresh.children].map((el) => {
      const same = was.findIndex(([, before]) => before.isEqualNode(el));
      return same < 0 ? el : was.splice(same, 1)[0][0];
    });
    for (const [el] of was) el.remove();
    let spot_ = shown.firstElementChild;
    for (const el of next) {
      if (el === spot_) spot_ = spot_.nextElementSibling;
      else shown.insertBefore(el, spot_);
    }
    for (const el of shown.querySelectorAll("[slides-hidden]")) el.removeAttribute("slides-hidden");
    clicks = clicksOf(shown);
    click = Math.min(click, clicks.length);
    hide();
    play();
  }
  // The page is not what it was: a coworker's edit, or the next version of the file.
  function follow() {
    if (over) return;
    all = sections();
    if (at !== END && !find(at)) {
      const was = order.indexOf(at);
      const near = order.slice(was + 1).map(find).find(Boolean) ?? order.slice(0, was).map(find).findLast(Boolean) ?? all[0];
      if (!near) return stop();
      show(near);
    } else if (at !== END) {
      const section = find(at);
      if (look !== lookNow() || !copyOf(section).isEqualNode(plain)) renew(section);
    }
    order = all.map(idOf);
    if (follows) catchUp();
    paint();
  }

  // ---- going on ----

  const place = () => all.findIndex((section) => idOf(section) === at);
  function lit() {
    const was = dark;
    dark = false;
    if (was) paint();
    return was;
  }
  // To this click of the slide. The next one comes with its own movement.
  function reach(to) {
    const isNext = to === click + 1;
    click = Math.min(to, clicks.length);
    hide();
    play();
    if (isNext && clicks[click - 1]) appear(clicks[click - 1], win);
    paint();
  }
  // To where the leader is. Their slide may not be here yet: then the page changes soon, and follow() comes back.
  function catchUp() {
    const to = find(leader.slide);
    if (!to) return;
    if (at === leader.slide) {
      if (click === Math.min(leader.click, clicks.length)) return;
      settle();
      return reach(leader.click);
    }
    const isNext = at !== END && all.indexOf(to) === place() + 1;
    show(to, leader.click, isNext ? to.getAttribute("data-transition") : null);
  }
  // Somebody who goes on by themselves no longer follows, and the bar shows the way back.
  function alone() {
    if (!follows) return;
    follows = false;
    wake();
    paint();
  }
  function next() {
    alone();
    if (lit()) return;
    settle();
    if (at === END) return stop();
    if (click < clicks.length) return reach(click + 1);
    const to = all[place() + 1];
    if (to) return show(to, 0, to.getAttribute("data-transition"));
    at = END;
    play();
    paint();
  }
  function back() {
    alone();
    if (lit()) return;
    settle();
    if (at !== END && click > 0) return reach(click - 1);
    const to = at === END ? (find(last) ?? all.at(-1)) : all[place() - 1];
    if (to) show(to, Infinity);
  }
  function go(section) {
    alone();
    lit();
    if (section) show(section);
  }
  function darken() {
    dark = !dark;
    paint();
  }

  // ---- the keys ----

  let forget = null;
  function type(digit) {
    typed = (typed + digit).slice(-4);
    win.clearTimeout(forget);
    forget = win.setTimeout(untype, TYPED);
    wake();
    paint();
  }
  function untype() {
    win.clearTimeout(forget);
    const number = Number(typed);
    if (typed === "") return null;
    typed = "";
    paint();
    return number;
  }
  const KEYS = {
    ArrowRight: next, ArrowDown: next, PageDown: next, " ": next, Enter: next, n: next,
    ArrowLeft: back, ArrowUp: back, PageUp: back, Backspace: back, p: back,
    Home: () => go(all[0]), End: () => go(all.at(-1)),
    b: darken, ".": darken, f: toggleFull, s: showSpeaker, Escape: stop, F5: () => {},
  };
  // The letters by their place on the keyboard, where that has others.
  const letterOf = ({ key, code = "" }) => (key.length > 1 ? key : ((/[^\x00-\x7f]/.test(key) && /^Key(\w)$/.exec(code)?.[1]) || key).toLowerCase());
  // The page's own shortcuts are not for somebody who sees none of the page. Those of the browser work, and the
  // one for a new load does not, because the button for a slideshow on a clicker sends it.
  function onKey(event) {
    event.stopPropagation();
    away = false;
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = letterOf(event);
    // The full screen and the bar are in the other window.
    if (event.currentTarget !== win && (key === "Tab" || key === "f")) return;
    // A key that is held too long would end the show, and then be one for the editor.
    if (event.repeat && at === END) return event.preventDefault();
    if (key === "Tab") return tab(event);
    if ((key === "Enter" || key === " ") && !typed && event.composedPath()[0].closest?.(OWN_PRESS)) return;
    if (/^\d$/.test(key)) return type(key);
    const number = untype();
    if (key === "Enter" && number !== null) {
      event.preventDefault();
      return go(all[number - 1]);
    }
    if (number !== null && (key === "Backspace" || key === "Escape")) return event.preventDefault();
    const run = key === " " && event.shiftKey ? back : Object.hasOwn(KEYS, key) ? KEYS[key] : null;
    if (!run) return;
    event.preventDefault();
    run();
  }
  // The Tab key stays in the show: its bar, and the links on the slide.
  function tab(event) {
    event.preventDefault();
    wake();
    const stops = [...(dark || at === END ? [] : picture.querySelectorAll("a[href], button, input, select, textarea, video[controls], audio[controls]")), ...Object.values(buttons).filter((button) => !button.isDisabled())];
    const now = stops.indexOf(ui.shadow.activeElement ?? doc.activeElement);
    const to = event.shiftKey ? (now <= 0 ? stops.length : now) - 1 : (now + 1) % stops.length;
    stops[to].focus({ preventScroll: true });
  }

  // ---- presses ----

  let down = null;
  let spot = null;
  // With the slide made larger by two fingers, one finger moves it around.
  const isLarge = () => (win.visualViewport?.scale ?? 1) > 1.01;
  const onZoom = () => set(stage, "touch-action", isLarge() ? "manipulation" : "pinch-zoom");
  function onDown(event) {
    away = false;
    down = { x: event.clientX, y: event.clientY, touch: event.pointerType === "touch", own: Boolean(event.composedPath()[0].closest?.(OWN_DRAG)), swiped: false };
    wake();
  }
  function onUp(event) {
    if (!down?.touch || down.own || isLarge()) return;
    const [x, y] = [event.clientX - down.x, event.clientY - down.y];
    if (Math.abs(x) < SWIPE || Math.abs(x) < Math.abs(y) * 1.5) return;
    down.swiped = true;
    if (x < 0) next();
    else back();
  }
  function onMove(event) {
    // A browser tells of a move too when only the page under the pointer changed.
    const moved = spot && (spot.x !== event.clientX || spot.y !== event.clientY);
    spot = { x: event.clientX, y: event.clientY };
    if (moved) wake();
  }
  function onClick(event) {
    const [target] = event.composedPath();
    // The Tab key goes to a video's link, and Enter plays it.
    const film = pressedFilm(target);
    if (film) {
      event.preventDefault();
      return void playFilm(film, { auto: true });
    }
    if (bar.contains(target) || target.closest?.(OWN_PRESS)) return target.closest?.("a[href]") && leaving();
    if (down?.swiped) return;
    // On a screen that is touched there is no other button for the way back.
    if (down?.touch && event.clientX < (stage.clientWidth || win.innerWidth) / 3) back();
    else next();
  }

  // ---- the full screen ----

  const page = doc.documentElement;
  let filled = false; // the full screen is the show's
  let whole = false; // and the whole page is what fills it, not a film
  let away = false; // somebody looked at another tab since the last key or press
  let stays = false; // the browser takes it away by itself now, and the show goes on
  let waiting = null;
  function leaving() {
    stays = true;
    win.clearTimeout(waiting);
    waiting = win.setTimeout(() => (stays = false), 1500);
  }
  async function fill() {
    try {
      await page.requestFullscreen({ navigationUI: "hide" });
      if (over) doc.exitFullscreen();
    } catch {}
  }
  function toggleFull() {
    if (!canFill) return;
    if (!doc.fullscreenElement) return void fill();
    leaving();
    doc.exitFullscreen();
  }
  // In full screen the browser keeps the Escape key for itself, and this is all that tells of it.
  function onFull() {
    fit();
    if (doc.fullscreenElement) {
      whole = doc.fullscreenElement === page;
      filled ||= whole;
      return;
    }
    const was = filled && whole;
    filled = whole = false;
    if (was && !stays && !away) stop();
    stays = false;
  }

  // ---- the speaker's window ----

  // What the room sees now and what it sees after the next click: { section, click }, or null after the last.
  function view() {
    const section = at === END ? null : find(at);
    if (!section) return { now: null, next: null, notes: find(last), dark };
    const then = click < clicks.length ? { section, click: click + 1 } : ((to) => to && { section: to, click: 0 })(all[place() + 1] ?? null);
    return { now: { section, click }, next: then, notes: section, number: place() + 1, total: all.length, dark };
  }
  function showSpeaker() {
    if (!notes) return;
    if (speaker) return speaker.focus();
    // A page that opens a window loses the full screen.
    leaving();
    speaker = openSpeaker({ doc, theme, main, view, onKey, back, next, stop, onClose: () => (speaker = null) });
    setShown(note, !speaker);
    note.textContent = speaker ? "" : TEXT.blocked;
    wake();
  }

  // ---- begin and end ----

  let lock = null;
  async function stayAwake() {
    if (doc.visibilityState !== "visible") return void (away = true);
    try {
      lock = (await win.navigator.wakeLock?.request("screen")) ?? null;
      if (over) lock?.release();
    } catch {}
  }
  const watch = new win.MutationObserver(follow);
  const listeners = [
    [win, "keydown", onKey, true],
    [win, "resize", fit],
    [win, "pagehide", stop],
    [win, "blur", keysBack],
    [doc, "fullscreenchange", onFull],
    [doc, "visibilitychange", stayAwake],
    ...(win.visualViewport ? [[win.visualViewport, "resize", onZoom]] : []),
    [stage, "pointerdown", onDown],
    [stage, "pointerup", onUp],
    [stage, "pointermove", onMove],
    [stage, "click", onClick],
  ];
  function stop() {
    if (over) return;
    settle();
    over = true;
    quiet(picture);
    watch.disconnect();
    for (const [target, type_, run, capture] of listeners) target.removeEventListener(type_, run, capture);
    for (const timer of [resting, forget, waiting]) win.clearTimeout(timer);
    lock?.release();
    speaker?.close();
    if (filled && doc.fullscreenElement) doc.exitFullscreen();
    styles.remove();
    ui.remove();
    onEnd(last);
  }

  for (const [target, type_, run, capture] of listeners) target.addEventListener(type_, run, capture);
  watch.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
  order = all.map(idOf);
  // The first style takes the page's scroll bar away, and the window is wider without it.
  styles.set(css(1));
  fit();
  show(first);
  stage.focus({ preventScroll: true });
  wake();
  onZoom();
  // A browser gives one click one thing: a window, or the full screen.
  if (withSpeaker) showSpeaker();
  if (canFill && !doc.fullscreenElement && !speaker) fill();
  stayAwake();

  return {
    next, back, stop,
    speaker: showSpeaker,
    // A coworker who shows this deck is here now, or nobody does (null). follow: this screen goes where they go.
    lead(to, { follow: on = follows } = {}) {
      leader = to;
      follows = Boolean(to) && on;
      if (follows) catchUp();
      paint();
    },
    // What is on the screen, or was before the end: { slide, click }.
    get place() {
      return { slide: last, click };
    },
    get at() {
      return at === END ? null : at;
    },
    get click() {
      return click;
    },
    // Whether this screen goes where the leader goes.
    get follows() {
      return follows;
    },
  };
}
