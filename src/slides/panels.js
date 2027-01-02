import { mountDialog } from "../appkit/surfaces.js";
import { bevelBox, bevelButton, bevelInput, bevelText, setShown } from "../ui/bevel-controls.js";
import { bevelDialog } from "../ui/bevel-dialog.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { isMedia } from "./files.js";
import { canFit, fitOf, fits, fitting } from "./fit.js";
import { THEMES, themeProps } from "./themes.js";
import { isYouTube } from "./youtube.js";

// What stands in the docked panel at the right (a theme, and the place of a thing in numbers), and the
// dialog for a link.

export const column = (theme, gap = "10px") => bevelBox("div", ["display:flex", "flex-direction:column", `gap:${gap}`], { theme });
export const quiet = (theme, text) => bevelText("p", ["margin:0", `font:400 12.5px/1.45 ${FONT_SANS}`, `color:${TOKENS.muted}`], text, { theme, role: "mutedText" });
export function field(theme, label, attr, rules = []) {
  const wrap = bevelText("label", ["display:flex", "flex-direction:column", "gap:4px", "min-width:0", `font:500 12px/1.3 ${FONT_SANS}`, `color:${TOKENS["ink-2"]}`], undefined, { theme });
  const input = bevelInput(rules.includes("resize:vertical") ? "textarea" : "input", { theme, rules: [`font:400 13px/1.4 ${FONT_SANS}`, "width:100%", "min-width:0", ...rules] });
  input.setAttribute(attr, "");
  input.setAttribute("autocomplete", "off");
  wrap.append(bevelText("span", ["font:inherit", "color:inherit"], label, { theme, role: null }), input);
  return { wrap, input };
}

// ---- themes ----

// Each theme as a small slide: its ground, its words and its two colors.
export function themePanel({ theme, deck, onRefused }) {
  const el = column(theme, "8px");
  const cards = Object.entries(THEMES).map(([name, one]) => {
    const card = bevelButton("", {
      theme,
      onClick: () => deck.edit({ t: "set", props: themeProps(name) }) || onRefused(),
      extra: ["display:block", "width:100%", "height:76px", "padding:10px 12px", "text-align:left", "box-shadow:none"],
      labelExtra: ["display:flex", "align-items:center", "justify-content:space-between", "width:100%", "height:100%"],
    });
    const words = bevelText("span", [`font:400 21px/1.2 ${one.head}`, `color:${one.ink}`], one.title, { theme, role: null });
    const dots = bevelBox("span", ["display:inline-flex", "gap:4px"], { theme });
    for (const color of [one.accent, one.second]) dots.append(bevelBox("span", ["display:block", "width:16px", "height:16px", `background:${color}`], { theme }));
    card.firstChild.append(words, dots);
    card.setAttribute("aria-label", one.title);
    card.setAttribute("data-theme-card", name);
    el.append(card);
    return [name, card];
  });
  function sync() {
    const now = deck.view().props["@data-theme"];
    for (const [name, card] of cards) {
      card.setAttribute("aria-pressed", String(name === now));
      card.pin({ "background": THEMES[name].bg, "outline": name === now ? `2px solid ${TOKENS.brass}` : "none", "outline-offset": "1px" });
    }
  }
  sync();
  return { el, sync };
}

// ---- the place of a thing, in numbers ----

const MEDIA_TEXT = {
  play: "Play or pause",
  auto: "Start automatically",
  loop: "Repeat",
  muted: "Muted",
  about: "Description for screen readers",
};
// What a film or a sound can do, as the values to set for it: [name, attribute, its value]
const PLAYS = [["auto", "@data-play", "auto"], ["loop", "@loop", ""], ["muted", "@muted", ""]];
// How small it made them goes behind it.
const FIT_TEXT = (percent) => "Shrink text to fit" + (percent < 100 ? " · " + percent + "%" : "");
const PICTURE_TEXT = "Image description for screen readers";
const PLACES = [["x", "Left"], ["y", "Top"], ["w", "Width"], ["h", "Height"], ["r", "Rotation"], ["opacity", "Opacity"]];

export function formatPanel({ theme, stage, look, onRefused, deck }) {
  const el = column(theme, "14px");
  const empty = quiet(theme, "Select an item on the slide to change its size and position.");
  const grid = bevelBox("div", ["display:grid", "grid-template-columns:1fr 1fr", "gap:10px 12px"], { theme });
  const fields = Object.fromEntries(PLACES.map(([key, label]) => {
    const { wrap, input } = field(theme, label, "data-place-" + key, ["font-variant-numeric:tabular-nums"]);
    input.inputMode = "decimal";
    grid.append(wrap);
    return [key, input];
  }));
  const alt = field(theme, PICTURE_TEXT, "data-place-alt", ["resize:vertical", "min-height:64px"]);
  const plays = bevelBox("div", ["display:flex", "flex-wrap:wrap", "gap:6px"], { theme });
  const toggle = (name, run) => {
    const button = bevelButton(MEDIA_TEXT[name], { theme, onClick: run, extra: ["min-height:30px"] });
    button.setAttribute("data-media", name);
    plays.append(button);
    return button;
  };
  const media = () => stage.chosen().filter(([, node]) => isMedia(node) || isYouTube(node));
  toggle("play", () => stage.play(media()[0][0]));
  const choices = PLAYS.map(([name, prop, value]) => [prop, toggle(name, () => look.setProp({ [prop]: media()[0][1].props[prop] === undefined ? value : null }))]);
  const boxes = () => stage.chosen().filter(([, node]) => node.props["@data-kind"] === "box" && canFit(node));
  const shrink = bevelButton(FIT_TEXT(100), { theme, onClick: () => look.setProp(fitting(!boxes().every(([, node]) => fits(node)))), extra: ["min-height:30px"] });
  shrink.setAttribute("data-shrink", "");
  el.append(empty, grid, shrink, plays, alt.wrap);
  const pictures = () => stage.chosen().filter(([, node]) => node.props["@data-kind"] === "image" || isMedia(node));
  const aboutOf = (node) => (isMedia(node) ? "@aria-label" : "@alt");

  // The field that holds something nobody applied yet.
  let typed = null;
  // A press somewhere else ends it, and can choose another thing. So it is applied before that.
  const outside = (event) => typed && !event.composedPath().includes(fields[typed]) && apply(typed);
  const show = (input, value) => input.value !== value && (input.value = value);

  function valueOf(key) {
    const all = stage.chosen().map(([id]) => (key === "opacity" ? look.read().opacity * 100 : stage.box(id)[key]));
    const [first] = all;
    return all.length && all.every((one) => Math.abs(one - first) < 0.5) ? String(Math.round(first)) : "";
  }
  function apply(key) {
    typed = null;
    if (fields[key].value === valueOf(key)) return;
    const value = Number(fields[key].value.trim().replace(",", ".").replace(/(?:px|%|°)$/, ""));
    if (fields[key].value.trim() === "" || !Number.isFinite(value)) return sync();
    if (key === "opacity") look.setProp({ "css:opacity": value >= 100 ? null : String(Math.max(0, Math.round(value)) / 100) });
    else stage.commit(stage.chosen().filter(([, node]) => node.props["@data-lock"] !== "yes").map(([id]) => ({ id, box: { [key]: key === "w" || key === "h" ? Math.max(1, value) : value } })), "place");
    sync();
  }
  for (const [key, input] of Object.entries(fields)) {
    input.addEventListener("focus", () => input.ownerDocument.addEventListener("pointerdown", outside, true));
    input.addEventListener("blur", () => input.ownerDocument.removeEventListener("pointerdown", outside, true));
    input.addEventListener("input", () => (typed = key));
    input.addEventListener("change", () => typed === key && apply(key));
    input.addEventListener("keydown", (event) => {
      const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (event.key === "Enter" || (event.key === "s" && (event.metaKey || event.ctrlKey))) apply(key);
      if (!by || input.value === "") return;
      event.preventDefault();
      input.value = String(Number(input.value) + by * (event.shiftKey ? 10 : 1));
      apply(key);
    });
  }
  // Each letter is in the deck at once, and all of them are one step to undo.
  alt.input.addEventListener("focus", () => deck.pause());
  alt.input.addEventListener("input", () => {
    if (deck.edit(pictures().map(([obj, node]) => ({ t: "set", slide: stage.now, obj, props: { [aboutOf(node)]: alt.input.value } })), { typing: true })) return;
    onRefused();
    sync();
  });

  function sync() {
    const some = stage.chosen().length > 0;
    empty.style.setProperty("display", some ? "none" : "block", "important");
    grid.style.setProperty("display", some ? "grid" : "none", "important");
    const [first, ...others] = pictures();
    alt.wrap.style.setProperty("display", first && !others.length ? "flex" : "none", "important");
    if (first) show(alt.input, first[1].props[aboutOf(first[1])] ?? "");
    alt.wrap.firstChild.textContent = first && isMedia(first[1]) ? MEDIA_TEXT.about : PICTURE_TEXT;
    const words = boxes();
    setShown(shrink, some && words.length === stage.chosen().length, "inline-flex");
    const isOn = words.every(([, node]) => fits(node));
    shrink.setLabel(FIT_TEXT(Math.min(...words.map(([, node]) => Math.round(fitOf(node) * 100)))));
    shrink.setAttribute("aria-pressed", String(isOn));
    shrink.setOn(isOn);
    const [film, ...more] = media();
    plays.style.setProperty("display", film && !more.length ? "flex" : "none", "important");
    if (film) for (const [prop, button] of choices) {
      setShown(button, isMedia(film[1]) || prop === "@data-play", "inline-flex");
      button.setAttribute("aria-pressed", String(film[1].props[prop] !== undefined));
      button.setOn(film[1].props[prop] !== undefined);
    }
    // The field somebody types in keeps what they typed.
    if (some) for (const [key, input] of Object.entries(fields)) if (key !== typed) show(input, valueOf(key));
  }
  sync();
  return { el, sync };
}

// ---- a link ----

// An address with no scheme gets https://. Null when it is none that a browser opens from a page.
export function addressOf(text) {
  const raw = text.trim();
  if (!raw) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#") ? raw : /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(raw) ? "mailto:" + raw : "https://" + raw;
  return /^(?:https?:\/\/[^\s/]|mailto:\S|tel:\S|#\S)/i.test(full) ? full : null;
}

export function openLinkDialog({ doc, theme, container, getReturnFocus, link = "", onPick }) {
  const shell = bevelDialog({ zIndex: "2147483001", width: "380px", closable: true, titled: true, theme });
  const { wrap, input } = field(theme, "Link", "data-link-url");
  input.value = link;
  input.inputMode = "url";
  input.placeholder = "example.com";
  const message = bevelText("p", ["margin:0", "min-height:16px", `font:400 12px/1.35 ${FONT_SANS}`, `color:${TOKENS.ox}`], "", { theme });
  message.setAttribute("aria-live", "polite");
  const stack = column(theme);
  stack.append(wrap, message);
  shell.body.append(stack);
  // Before the dialog takes it as done: an empty field takes the link away.
  shell.panel.addEventListener("submit", (event) => {
    if (!input.value.trim() || addressOf(input.value)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    message.textContent = "Enter a web or email address, like example.com.";
  }, true);
  const handle = mountDialog(doc, shell, { name: "slides-dialog", title: link ? "Change link" : "Add link", confirmLabel: "Apply", onConfirm: () => onPick(addressOf(input.value)), getReturnFocus, container });
  input.focus();
  input.select();
  return handle;
}
