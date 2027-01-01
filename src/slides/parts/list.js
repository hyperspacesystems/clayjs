import { createList } from "../../appkit/list.js";
import { pageCss } from "../../ui/page-css.js";
import { bevelBox, bevelButton, bevelText } from "../../ui/bevel-controls.js";
import { FONT_MONO, TOKENS } from "../../ui/bevel.js";
import { mountEditorUI } from "../../ui/editor-ui.js";
import { set } from "../../lib/hostile-css.js";
import { dress, makePicture, pictureCss, still } from "../copies.js";
import { inOrder, slideHtml } from "../deck-doc.js";
import { SLIDE } from "../place.js";

// The slides at the side, or in a row at the bottom of a phone: a small picture of each one, to go to it, move
// it, or open its menu. Nothing in a picture can be reached.
const WIDE = 128;
const ROW = 92;
const USE = "list";
const css = (width) => `@media screen {
  ${pictureCss(USE, width / SLIDE.w)}
  [slides-picture="${USE}"] { pointer-events: none; }
}`;
const LABEL = "Slide list";
const SKIPPED = "skipped";
const COMMENTS = (count) => count + (count === 1 ? " comment" : " comments");

export function buildList({ doc, win, theme, tone, sunk, parent, before, stage, deck, view, commands, moveSlide, onMenu, badge = () => ({}) }) {
  const styles = pageCss(doc);
  const border = `1px solid ${tone("border", TOKENS["line-2"])}`;
  const scroller = bevelBox("nav", ["grid-area:list", "box-sizing:border-box", "min-height:0", "min-width:0", "overscroll-behavior:contain", `color-scheme:${theme.scheme}`, `background:${tone("background", TOKENS.ground)}`], { theme });
  scroller.setAttribute("aria-label", LABEL);
  const holder = bevelBox("div", ["position:relative", "display:flex", "gap:6px"], { theme });
  holder.setAttribute("role", "listbox");
  holder.setAttribute("aria-label", LABEL);
  scroller.append(holder);
  const ui = mountEditorUI({ name: "slides-list", content: scroller, parent, before, attributes: { "sap-ignore": "" } });

  let phone = false;
  let width = WIDE;
  const rows = new Map(); // id -> { button, number, mark, picture, slot, drawn, look, near }

  const list = createList({
    holder, win, theme, tone, scroller,
    attr: "data-slide",
    down: () => !phone,
    onMenu: (id, button, x, y) => (stage.show(id), onMenu({ anchor: x || y ? null : button, x, y })),
    onMove: moveSlide,
  });

  function row(id) {
    const button = bevelButton("", {
      theme,
      variant: "quiet",
      onClick: () => (stage.leaveText(), stage.show(id), button.focus({ preventScroll: true })),
      extra: ["position:relative", "display:flex", "align-items:flex-start", "gap:6px", "flex:none", "width:auto", "height:auto", "padding:4px", "border:1px solid transparent", "box-shadow:none"],
      labelExtra: ["display:flex", "align-items:flex-start", "gap:6px"],
    });
    button.setAttribute("role", "option");
    button.setAttribute("data-slide", id);
    const number = bevelText("span", ["flex:none", "width:18px", "text-align:right", `font:500 11px/1.4 ${FONT_MONO}`, "font-variant-numeric:tabular-nums", `color:${TOKENS.muted}`], "", { theme, role: "mutedText" });
    const frame = bevelBox("span", ["position:relative", "display:block", "flex:none", `border:${border}`, `background:${sunk}`], { theme });
    const mark = bevelBox("span", ["position:absolute", "inset:0", `background:linear-gradient(to top right, transparent calc(50% - 1px), ${TOKENS.ox} calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)), color-mix(in srgb, ${TOKENS.ground} 45%, transparent)`], { theme });
    const slot = doc.createElement("slot");
    slot.name = "slide-" + id;
    const picture = makePicture(doc, USE);
    picture.setAttribute("slot", slot.name);
    picture.setAttribute("aria-hidden", "true");
    picture.inert = true;
    ui.host.append(picture);
    const notes = bevelText("span", ["position:absolute", "top:-5px", "right:-5px", "min-width:16px", "height:16px", "box-sizing:border-box", "padding:0 4px", "border-radius:8px 8px 8px 0", `background:${TOKENS.ink}`, `color:${TOKENS.ground}`, `font:600 10px/16px ${FONT_MONO}`, "text-align:center"], "", { theme, role: null });
    notes.setAttribute("data-comments", "");
    const people = bevelBox("span", ["position:absolute", "bottom:3px", "right:3px", "display:none", "gap:2px"], { theme });
    people.setAttribute("data-presence-dots", "");
    people.setAttribute("aria-hidden", "true");
    frame.append(slot, mark, notes, people);
    button.firstChild.append(number, frame);
    return { button, number, frame, mark, notes, people, picture, drawn: null, look: null, near: !Watcher };
  }

  // Only what is in sight is drawn, and only when its slide changed.
  const Watcher = win.IntersectionObserver;
  const watch = Watcher ? new Watcher((entries) => {
    for (const { target, isIntersecting } of entries) {
      const one = rows.get(target.getAttribute("data-slide"));
      if (one) one.near = isIntersecting;
    }
    drawPictures();
  }, { root: scroller, rootMargin: "300px" }) : null;

  function draw(id, one) {
    const { props, slides } = deck.view();
    if (!slides[id] || (one.drawn === slides[id] && one.look === props)) return;
    dress(one.picture, view.main());
    const template = doc.createElement("template");
    template.innerHTML = slideHtml(id, slides[id]);
    one.picture.replaceChildren(still(template.content));
    one.drawn = slides[id];
    one.look = props;
  }
  function drawPictures() {
    for (const [id, one] of rows) if (one.near) draw(id, one);
  }
  // While somebody types, the picture follows a little later.
  let later = null;
  function soon() {
    later ??= win.setTimeout(() => {
      later = null;
      drawPictures();
    }, 150);
  }

  const holdsKeys = () => holder.contains(ui.shadow.activeElement);
  function sync() {
    const { slides } = deck.view();
    const ids = stage.slides();
    const had = holdsKeys();
    for (const [id, one] of rows) if (!ids.includes(id)) {
      watch?.unobserve(one.button);
      one.button.remove();
      one.picture.remove();
      rows.delete(id);
    }
    ids.forEach((id, at) => {
      let one = rows.get(id);
      if (!one) {
        rows.set(id, (one = row(id)));
        watch?.observe(one.button);
      }
      if (holder.children[at] !== one.button) holder.insertBefore(one.button, holder.children[at] ?? null);
      const now = id === stage.now;
      const skipped = slides[id].props["@data-skip"] === "yes";
      const title = inOrder(slides[id].objs).find(([, node]) => node.props["@data-role"] === "title");
      const words = Object.values(title?.[1].paras ?? {}).map(({ text = "" }) => text).join(" ").trim();
      const number = String(at + 1);
      if (one.number.textContent !== number) one.number.textContent = number;
      const { comments = 0, people = [] } = badge(id);
      if (one.people.getAttribute("data-colors") !== people.join()) {
        one.people.setAttribute("data-colors", people.join());
        one.people.replaceChildren(...people.map((color) => bevelBox("span", ["width:8px", "height:8px", "border-radius:50%", `border:1px solid ${TOKENS.ground}`, `background:${color}`], { theme })));
        set(one.people, "display", people.length ? "flex" : "none");
      }
      const count = comments ? String(comments) : "";
      if (one.notes.textContent !== count) one.notes.textContent = count;
      set(one.notes, "display", comments ? "block" : "none");
      one.button.setAttribute("aria-label", [LABEL_OF(at + 1), words, skipped ? SKIPPED : "", comments ? COMMENTS(comments) : ""].filter(Boolean).join(", "));
      one.button.setAttribute("aria-selected", String(now));
      one.button.tabIndex = now ? 0 : -1;
      one.button.pin({ background: now ? tone("surface", TOKENS.surface) : "transparent", "border-color": now ? tone("accent", TOKENS.brass) : "transparent" });
      set(one.mark, "display", skipped ? "block" : "none");
      set(one.number, "display", phone ? "none" : "block");
      set(one.frame, "width", width + 2 + "px");
      set(one.frame, "height", (width * SLIDE.h) / SLIDE.w + 2 + "px");
    });
    const now = rows.get(stage.now)?.button;
    if (had && !holdsKeys()) now?.focus({ preventScroll: true });
    if (now && shown !== stage.now) now.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    shown = stage.now;
    soon();
  }
  let shown = null;
  const LABEL_OF = (number) => "Slide " + number;

  const KEYS = { ArrowUp: "previous-slide", ArrowLeft: "previous-slide", ArrowDown: "next-slide", ArrowRight: "next-slide", Home: "first-slide", End: "last-slide", Delete: "delete-slide", Backspace: "delete-slide", Enter: "new-slide" };
  const MOVES = { ArrowUp: "slide-up", ArrowDown: "slide-down" };
  holder.addEventListener("keydown", (event) => {
    if (event.altKey || event.shiftKey) return;
    const id = event.metaKey || event.ctrlKey ? MOVES[event.key] : KEYS[event.key];
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    if (commands.can(id)) commands.run(id);
    rows.get(stage.now)?.button.focus({ preventScroll: true });
  });

  return {
    host: ui.host,
    sync,
    get hasFocus() {
      return holdsKeys();
    },
    focus: () => rows.get(stage.now)?.button.focus({ preventScroll: true }),
    setLayout(layout) {
      phone = layout === "phone";
      width = phone ? ROW : WIDE;
      styles.set(css(width));
      set(scroller, "overflow", phone ? "auto hidden" : "hidden auto");
      set(scroller, "width", phone ? "auto" : "168px");
      set(scroller, "padding", phone ? "6px 8px" : "10px 4px 10px 2px");
      set(scroller, "border-right", phone ? "none" : border);
      set(scroller, "border-top", phone ? border : "none");
      set(holder, "flex-direction", phone ? "row" : "column");
      sync();
    },
    dispose() {
      win.clearTimeout(later);
      watch?.disconnect();
      list.dispose();
      styles.remove();
      ui.remove();
    },
  };
}