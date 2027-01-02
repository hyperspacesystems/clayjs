import { appendSvg, line } from "../appkit/icons.js";
import { pageCss } from "../ui/page-css.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "../ui/bevel.js";
import { bevelBox, bevelButton, bevelText } from "../ui/bevel-controls.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { toneOf } from "../ui/theme-parts.js";
import { clicksOf } from "./clicks.js";
import { dress, makePicture, pictureCss, still } from "./copies.js";
import { SLIDE } from "./place.js";

// The speaker's window: what the room sees, what comes next, the notes, the time and how long it has been. The
// tab with the show draws it, so it needs no server and works for a file that is opened from a disk.
export const TEXT = {
  title: "Presenter view",
  now: "Now",
  next: "Next",
  end: "End of slideshow",
  dark: "The screen is black. Press B to show the slide again.",
  noNotes: "No notes for this slide.",
  back: "Previous",
  on: "Next",
  stop: "End slideshow",
  reset: "Reset",
  elapsed: "Time since start",
  smaller: "Smaller notes",
  larger: "Larger notes",
};
// What of the page's own element its style can ask for.
const ON_PAGE = /^(?:lang|dir|class|style|look|data-.+)$/;
const SIZES = [14, 16, 18, 20, 24, 28, 34, 42];
const BACK = line('<path d="m14.5 6-6 6 6 6"/>');
const ON = line('<path d="m9.5 6 6 6-6 6"/>');

const two = (number) => String(number).padStart(2, "0");
export function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [h, m] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  return (h ? h + ":" + two(m) : m) + ":" + two(seconds % 60);
}

//   view()   { now, next, notes, number, total, dark }: now and next are { section, click } or null, notes is
//            the slide whose notes are shown, and dark is that the room sees a dark screen
// Null when the browser opens no window.
export function openSpeaker({ doc, theme, main, view, onKey, back, next, stop, onClose }) {
  const opener = doc.defaultView;
  const child = opener.open("", "_blank", "popup,width=1080,height=680");
  if (!child || child.closed) return null;
  const page = child.document;
  // Written, and not only filled: an empty page is one with the old rules for layout, and Firefox puts a
  // second empty page in the place of the first a moment later.
  page.open();
  page.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title></title></head><body></body></html>");
  page.close();
  page.title = TEXT.title;
  for (const { name, value } of doc.documentElement.attributes) if (ON_PAGE.test(name)) page.documentElement.setAttribute(name, value);
  const base = page.createElement("base");
  base.href = doc.baseURI;
  page.head.append(base);
  for (const el of doc.querySelectorAll('style, link[rel~="stylesheet"]')) page.head.append(page.importNode(el, true));

  const styles = pageCss(page);
  const tone = toneOf(theme);
  const ink = tone("text", TOKENS.ink);
  const edge = `1px solid ${tone("border", TOKENS["line-2"])}`;
  const content = bevelBox("main", ["display:grid", "position:fixed", "inset:0", "grid-template:minmax(0, 1fr) auto / minmax(0, 5fr) minmax(0, 6fr)", `color-scheme:${theme.scheme}`, `background:${tone("background", TOKENS.ground)}`, `color:${ink}`, `font:400 14px/1.45 ${FONT_SANS}`], { theme });
  content.setAttribute("aria-label", TEXT.title);
  const label = (text) => bevelText("h2", ["display:block", "margin:0 0 6px", `font:600 13px/1.3 ${FONT_SANS}`], text, { theme });
  function frame(name, width) {
    const box = bevelBox("div", ["position:relative", "display:block", `width:${width}`, "aspect-ratio:16 / 9", `border:${edge}`, `background:${tone("surface", TOKENS.sunk)}`, "overflow:hidden"], { theme });
    const slot = doc.createElement("slot");
    slot.name = name;
    const after = bevelText("span", ["display:none", "position:absolute", "inset:0", "place-items:center", "padding:12px", "text-align:center", `background:${tone("surface", TOKENS.sunk)}`, `font:400 14px/1.4 ${FONT_SANS}`], TEXT.end, { theme, role: "mutedText" });
    box.append(slot, after);
    return { name, box, after, drawn: null, picture: null };
  }
  const frames = { now: frame("now", "100%"), next: frame("next", "66%") };
  const left = bevelBox("div", ["display:block", "min-width:0", "min-height:0", "overflow:hidden auto", "padding:14px 16px"], { theme });
  left.append(label(TEXT.now), frames.now.box, bevelBox("div", ["display:block", "height:16px"], { theme }), label(TEXT.next), frames.next.box);
  const right = bevelBox("div", ["display:block", "min-width:0", "min-height:0", "overflow:hidden auto", `border-left:${edge}`, "padding:14px 20px"], { theme });
  const notesSlot = doc.createElement("slot");
  notesSlot.name = "notes";
  right.append(notesSlot);

  const bar = bevelBox("div", ["grid-column:1 / -1", "display:flex", "flex-wrap:wrap", "align-items:center", "gap:8px 10px", `border-top:${edge}`, "padding:8px 16px"], { theme });
  const time = bevelText("time", ["display:block", `font:500 20px/1.3 ${FONT_MONO}`, "font-variant-numeric:tabular-nums"], "", { theme });
  const since = bevelText("span", ["display:block", `font:500 20px/1.3 ${FONT_MONO}`, "font-variant-numeric:tabular-nums"], "", { theme, role: "mutedText" });
  since.title = TEXT.elapsed;
  const count = bevelText("span", ["display:block", "min-width:64px", "text-align:center", `font:500 14px/1.4 ${FONT_SANS}`, "font-variant-numeric:tabular-nums"], "", { theme });
  const press = (name, text, run, icon = null) => {
    // Space and Enter are for the next click, and a button that was pressed would take them.
    const onClick = (event) => {
      run();
      if (event.detail > 0) button.blur();
    };
    const button = bevelButton(icon ? "" : text, { theme, onClick, extra: ["display:inline-grid", "place-items:center", "min-width:36px", "height:34px"], labelExtra: ["display:inline-grid"] });
    if (icon) appendSvg(button.firstChild, icon, 18);
    button.setAttribute("aria-label", text);
    button.title = text;
    button.setAttribute("data-speaker", name);
    return button;
  };
  const gap = bevelBox("span", ["display:block", "flex:1 1 auto"], { theme });
  let size = 3;
  const larger = (by) => () => {
    size = Math.min(SIZES.length - 1, Math.max(0, size + by));
    fit();
  };
  let start = Date.now();
  bar.append(time, since, press("reset", TEXT.reset, () => ((start = Date.now()), tick())), gap, press("smaller", TEXT.smaller, larger(-1)), press("larger", TEXT.larger, larger(1)), press("back", TEXT.back, back, BACK), count, press("on", TEXT.on, next, ON), press("stop", TEXT.stop, stop));
  for (const [name, letter] of [["smaller", "A−"], ["larger", "A+"]]) bar.querySelector(`[data-speaker="${name}"]`).setLabel(letter);
  content.append(left, right, bar);
  const ui = mountEditorUI({ name: "slides-speaker", content, parent: page.body });
  const notes = page.createElement("div");
  notes.setAttribute("slot", "notes");
  notes.setAttribute("slides-said", "");
  ui.host.append(notes);

  const hours = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  function tick() {
    time.textContent = hours.format(new Date());
    since.textContent = clock(Date.now() - start);
  }
  function fit() {
    const scale = (name, share) => (frames[name].box.clientWidth || 440 * share) / SLIDE.w;
    styles.set(`html, body { margin: 0; }
  ${pictureCss("now", scale("now", 1))}
  ${pictureCss("next", scale("next", 0.66))}
  [slides-picture] { pointer-events: none; }
  [slides-picture] [slides-hidden], [slides-picture] [slides-hidden] * { visibility: hidden !important; }
  [slides-said] { max-width: 65ch; color: ${ink}; font: 400 ${SIZES[size]}px/1.5 ${FONT_SANS}; overflow-wrap: anywhere; }
  [slides-said] :is(p, h1, h2, h3, h4, h5, h6) { margin: 0 0 .6em; font: inherit; color: inherit; white-space: pre-wrap; }`);
  }

  // A picture is made again only when it is another one.
  function draw(one, what, dark = false) {
    one.after.style.setProperty("display", what && !dark ? "none" : "grid", "important");
    one.after.textContent = dark ? TEXT.dark : TEXT.end;
    const copy = what && still(what.section.cloneNode(true));
    if (copy) clicksOf(copy).slice(what.click).flat().forEach((el) => el.setAttribute("slides-hidden", ""));
    const fresh = copy && makePicture(page, one.name);
    if (fresh) {
      fresh.setAttribute("slot", one.name);
      fresh.setAttribute("aria-hidden", "true");
      fresh.inert = true;
      dress(fresh, main());
      fresh.append(page.adoptNode(copy));
    }
    if (one.picture && fresh?.isEqualNode(one.picture)) return;
    one.picture?.remove();
    one.picture = fresh;
    if (fresh) ui.host.append(fresh);
  }
  function sync() {
    const seen = view();
    draw(frames.now, seen.now, seen.dark);
    draw(frames.next, seen.next);
    count.textContent = seen.number ? seen.number + " / " + seen.total : "";
    const aside = seen.notes?.querySelector(':scope > aside[data-kind="notes"]');
    const said = aside?.textContent.trim() ? still(aside.cloneNode(true)).innerHTML : "";
    if (notes.said === said) return;
    notes.said = said;
    if (said) notes.innerHTML = said;
    else notes.textContent = TEXT.noNotes;
    right.scrollTop = 0;
  }

  let closed = false;
  function gone() {
    if (closed) return;
    closed = true;
    child.clearInterval(ticking);
    onClose();
  }
  child.addEventListener("keydown", onKey, true);
  child.addEventListener("resize", fit);
  child.addEventListener("pagehide", gone);
  const ticking = child.setInterval(tick, 1000);
  tick();
  fit();
  sync();
  child.focus();

  return {
    sync,
    focus: () => child.focus(),
    close() {
      closed = true;
      child.clearInterval(ticking);
      child.close();
    },
  };
}
