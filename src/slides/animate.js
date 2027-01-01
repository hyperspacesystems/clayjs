import { appendSvg, line } from "../appkit/icons.js";
import { bevelBox, bevelButton, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "../ui/bevel.js";
import { ownStep, stepOf } from "./clicks.js";
import { LAST, inOrder } from "./deck-doc.js";

// The panel for what moves while a deck is shown: how the slide comes in, whether the chosen things wait for a
// click, and the order of the clicks. What it changes is in clicks.js and morph.js.
export const TEXT = {
  slide: "Slide transition",
  none: "None",
  fade: "Fade",
  morph: "Morph",
  aboutMorph: "Items that are on both slides move to their new place. Duplicate a slide, then move its items.",
  chosen: "Selected item",
  nothing: "Select an item on the slide to make it appear on a click.",
  onClick: "Appear on click",
  byLine: "One line at a time",
  order: "Click order",
  earlier: "Move earlier",
  later: "Move later",
  remove: "Show from the start",
  kinds: { image: "Image", video: "Video", audio: "Audio", table: "Table", chart: "Chart", line: "Line", shape: "Shape", box: "Text box" },
};
const KINDS = [[null, TEXT.none], ["fade", TEXT.fade], ["morph", TEXT.morph]];
const STEP = "@data-step";
const BY = "@data-step-by";
const ICONS = {
  earlier: line('<path d="m6 14.5 6-6 6 6"/>'),
  later: line('<path d="m6 9.5 6 6 6-6"/>'),
  remove: line('<path d="M7 7l10 10M17 7 7 17"/>'),
};

const wordsOf = (node) => (node.paras ? Object.values(Object.fromEntries(inOrder(node.paras))).map(({ text = "" }) => text).join(" ") : (node.text ?? "")).replace(/\s+/g, " ").trim();
export function nameOf(node) {
  const words = wordsOf(node);
  const kind = node.props["@data-kind"];
  return words.slice(0, 60) || TEXT.kinds[node.props["@data-shape"] ? "shape" : kind] || TEXT.kinds.box;
}

// What waits for a click on a slide, in order: [[{ obj, para, node }, ...], ...]. What is in one list comes together.
export function stepsOf(slide) {
  const groups = new Map();
  const put = (node, place, step) => {
    if (step !== null) groups.set(step, [...(groups.get(step) ?? []), { ...place, node }]);
  };
  for (const [obj, node] of inOrder(slide?.objs ?? {})) {
    if (node.props.pos === LAST) continue;
    const step = stepOf(node.props[STEP]);
    put(node, { obj }, step);
    if (step === null || node.props[BY] !== "line") for (const [para, one] of inOrder(node.paras ?? {})) put(one, { obj, para }, ownStep(step, one.props[STEP]));
  }
  return [...groups].sort(([a], [b]) => a - b).map(([, items]) => items);
}

export function animatePanel({ theme, stage, deck, onRefused }) {
  const column = (gap) => bevelBox("div", ["display:flex", "flex-direction:column", `gap:${gap}`], { theme });
  const quiet = (text) => bevelText("p", ["margin:0", `font:400 12.5px/1.45 ${FONT_SANS}`, `color:${TOKENS.muted}`], text, { theme, role: "mutedText" });
  const heading = (text) => bevelText("h3", ["margin:0", `font:600 13px/1.3 ${FONT_SANS}`], text, { theme });
  const part = (title, ...inside) => {
    const box = column("8px");
    box.append(heading(title), ...inside);
    return box;
  };
  const edit = (actions) => actions.length && (deck.edit(actions) || onRefused());
  const set = (place, props) => ({ t: "set", slide: stage.now, ...place, props });
  function toggle(name, text, run) {
    const button = bevelButton(text, { theme, onClick: run, extra: ["min-height:30px"] });
    button.setAttribute("data-animate", name);
    return button;
  }
  function turn(button, on) {
    button.setAttribute("aria-pressed", String(on));
    button.setOn(on);
  }

  const el = column("20px");

  // ---- how the slide comes in ----
  const kinds = KINDS.map(([kind, text]) => [kind, toggle("in-" + (kind ?? "none"), text, () => edit([set({}, { "@data-transition": kind })]))]);
  const row = bevelBox("div", ["display:flex", "flex-wrap:wrap", "gap:6px"], { theme });
  row.append(...kinds.map(([, button]) => button));
  const aboutMorph = quiet(TEXT.aboutMorph);

  // ---- the chosen things ----
  const free = () => stage.chosen().filter(([, node]) => node.props["@data-lock"] !== "yes");
  const waits = ([, node]) => stepOf(node.props[STEP]) !== null;
  const lines = ([, node]) => Object.values(node.paras ?? {}).filter(({ text }) => text?.trim()).length > 1;
  const onClick = toggle("on-click", TEXT.onClick, () => {
    const all = free();
    if (all.every(waits)) return edit(all.map(([obj]) => set({ obj }, { [STEP]: null, [BY]: null })));
    const last = stepsOf(stage.slide()).at(-1)?.[0].node.props[STEP] ?? 0;
    edit(all.filter((one) => !waits(one)).map(([obj]) => set({ obj }, { [STEP]: String(Number(last) + 1) })));
  });
  const byLine = toggle("by-line", TEXT.byLine, () => {
    const all = free().filter(lines);
    const on = all.every(([, node]) => node.props[BY] === "line");
    edit(all.map(([obj]) => set({ obj }, { [BY]: on ? null : "line" })));
  });
  const nothing = quiet(TEXT.nothing);
  const choices = bevelBox("div", ["display:flex", "flex-wrap:wrap", "gap:6px"], { theme });
  choices.append(onClick, byLine);

  // ---- the order ----
  const list = bevelBox("ol", ["display:flex", "flex-direction:column", "gap:2px", "margin:0", "padding:0", "list-style:none"], { theme });
  const order = part(TEXT.order, list);
  let drawn = null;

  // Two groups change places by changing their numbers.
  function swap(one, other) {
    if (!other) return;
    const [a, b] = [one, other].map(([{ node }]) => node.props[STEP]);
    edit([...one.map(({ obj, para }) => set({ obj, ...(para && { para }) }, { [STEP]: b })), ...other.map(({ obj, para }) => set({ obj, ...(para && { para }) }, { [STEP]: a }))]);
  }
  function small(name, key, run) {
    const button = bevelButton("", { theme, small: true, variant: "quiet", onClick: run, extra: ["display:inline-grid", "place-items:center", "flex:none", "width:28px", "height:28px", "padding:0", "box-shadow:none"], labelExtra: ["display:inline-grid"] });
    appendSvg(button.firstChild, ICONS[name], 16);
    button.setAttribute("aria-label", TEXT[name]);
    button.title = TEXT[name];
    button.setAttribute("data-step-key", name + " " + key);
    return button;
  }
  function drawOrder() {
    const groups = stepsOf(stage.slide());
    setShown(order, groups.length > 0, "flex");
    const look = JSON.stringify([stage.now, groups.map((items) => items.map(({ obj, para, node }) => [obj, para, node.props[STEP], nameOf(node)]))]);
    if (look === drawn) return;
    drawn = look;
    const had = list.getRootNode().activeElement?.getAttribute("data-step-key");
    list.replaceChildren(...groups.map((items, at) => {
      const key = items[0].obj + "/" + (items[0].para ?? "");
      const line_ = bevelBox("li", ["display:flex", "align-items:center", "gap:4px", "min-height:32px"], { theme });
      const number = bevelText("span", ["flex:none", "width:20px", `font:500 12px/1.4 ${FONT_MONO}`, "font-variant-numeric:tabular-nums"], String(at + 1), { theme, role: "mutedText" });
      const name = bevelButton(items.map(({ node }) => nameOf(node)).join(", "), {
        theme, small: true, variant: "quiet",
        onClick: () => stage.selection.set([...new Set(items.map(({ obj }) => obj))]),
        extra: ["flex:1 1 auto", "min-width:0", "height:28px", "padding:0 6px", "text-align:start", "box-shadow:none"],
        labelExtra: ["display:block", "overflow:hidden", "text-overflow:ellipsis", "white-space:nowrap"],
      });
      name.setAttribute("data-step-key", "name " + key);
      const [earlier, later] = [small("earlier", key, () => swap(items, groups[at - 1])), small("later", key, () => swap(items, groups[at + 1]))];
      earlier.setDisabled(at === 0);
      later.setDisabled(at === groups.length - 1);
      const remove = small("remove", key, () => edit(items.map(({ obj, para }) => set({ obj, ...(para && { para }) }, { [STEP]: null, ...(para ? {} : { [BY]: null }) }))));
      line_.append(number, name, earlier, later, remove);
      return line_;
    }));
    if (had) [...list.querySelectorAll("[data-step-key]")].find((button) => button.getAttribute("data-step-key") === had)?.focus({ preventScroll: true });
  }

  const chosenPart = part(TEXT.chosen, nothing, choices);
  el.append(part(TEXT.slide, row, aboutMorph), chosenPart, order);

  function sync() {
    const now = stage.slide()?.props["@data-transition"] ?? null;
    for (const [kind, button] of kinds) {
      turn(button, kind === now);
      button.setDisabled(stage.now === null);
    }
    setShown(aboutMorph, now === "morph");
    const all = free();
    setShown(nothing, !all.length);
    setShown(choices, all.length > 0, "flex");
    const waiting = all.length > 0 && all.every(waits);
    turn(onClick, waiting);
    const some = all.filter(lines);
    setShown(byLine, waiting && some.length > 0, "inline-block");
    turn(byLine, some.length > 0 && some.every(([, node]) => node.props[BY] === "line"));
    drawOrder();
  }
  sync();
  return { el, sync };
}
