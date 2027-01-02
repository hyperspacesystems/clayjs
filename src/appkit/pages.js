import { bevelBox, bevelButton, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "../ui/bevel.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { set } from "../lib/hostile-css.js";
import { IN_SIGHT } from "./dock.js";
import { pinStyle } from "./icons.js";
import { createList } from "./list.js";

const answer = (value) => (typeof value === "function" ? value() : value);

// The pages of an app's file, or its lists, chapters or boards: one of them is open. They stand under one
// another at the side, or in a row at the bottom, where a phone always has them. A part of the frame
// (bottomStart), which is away while the list stands at the side.
//   spec.place      "side" or "bottom"
//   spec.items      [{ id, label, detail }], or a function that gives them
//   spec.current    the id of the open one, or a function
//   onSelect(id), onAdd(), onMove(id, index)   index: where it stands afterwards
//   onMenu(item, { anchor, x, y }, moves)      moves: [[words, by]] for the places it can go to
//   workArea        the side list is mounted just before it
export function buildPages({ win, theme, tone, name, spec, workArea, onSelect, onAdd = null, onMove = null, onMenu = null }) {
  const atSide = spec.place !== "bottom";
  const border = `1px solid ${tone("border", TOKENS["line-2"])}`;
  let down = atSide;
  let phone = false;
  let items = [];
  let drawn = "";
  let shown = null; // the open one that was scrolled to
  let entries = new Map(); // which entry, and whether it is open -> { button, say }
  let row = []; // the buttons as they stand

  const strip = bevelBox("nav", ["display:flex", "min-width:0", "min-height:0", "box-sizing:border-box", "flex:1 1 auto", "gap:2px"], { theme });
  strip.setAttribute("aria-label", spec.label ?? "Pages");
  strip.setAttribute(`data-${name}-list`, "");
  const holder = bevelBox("div", ["position:relative", "display:flex", "gap:2px", "min-width:0", "flex:none"], { theme });
  holder.setAttribute("role", "tablist");
  holder.setAttribute("aria-label", spec.label ?? "Pages");
  strip.append(holder);
  const add = onAdd && bevelButton("+", { small: true, variant: "quiet", onClick: () => onAdd(), theme, extra: ["flex:none", "height:28px", "min-width:28px", "padding:0 8px"] });
  if (add) {
    add.setAttribute("aria-label", spec.addLabel ?? "Add");
    add.title = spec.addLabel ?? "Add";
    strip.append(add);
  }

  const place = bevelBox("div", ["display:flex", "min-width:0", "flex:1 1 auto"], { theme });
  const side = bevelBox("div", [
    "display:none",
    "box-sizing:border-box",
    "grid-column:1",
    "width:208px",
    "height:100%",
    `max-height:${IN_SIGHT}`,
    "position:sticky",
    "top:var(--clay-app-top, 0px)",
    "align-self:start",
    "flex-direction:column",
    "padding:8px 6px",
    `color-scheme:${theme.scheme}`,
    `background:${tone("background", TOKENS.ground)}`,
    `color:${tone("text", TOKENS.ink)}`,
    `border-right:${border}`,
  ], { theme });
  const ui = atSide ? mountEditorUI({ name: `${name}-list`, content: side, parent: workArea.parentElement, before: workArea, attributes: { "sap-ignore": "" } }) : null;

  const indexOf = (id) => items.findIndex((item) => String(item.id) === id);
  const list = createList({
    holder, win, theme, tone, scroller: strip,
    attr: "data-entry",
    down: () => down,
    onMove: onMove && ((id, by) => onMove(items[indexOf(id)].id, indexOf(id) + by)),
    onMenu: (id, button, x, y) => openItemMenu(id, x || y ? { x, y } : { anchor: button }),
  });
  function openItemMenu(id, where) {
    const at = indexOf(id);
    const words = down ? ["Move up", "Move down"] : ["Move left", "Move right"];
    // The list can be another one by the time somebody presses a row.
    const move = (by) => {
      const from = indexOf(id);
      if (from !== -1 && items[from + by]) onMove(items[from].id, from + by);
    };
    onMenu?.(items[at], where, onMove ? [[words[0], at > 0 ? -1 : 0], [words[1], at < items.length - 1 ? 1 : 0]].map(([label, by]) => [label, by, () => move(by)]) : []);
  }

  function makeButton(item, now) {
    const button = bevelButton("", {
      small: true,
      variant: "tool",
      theme,
      parts: [`${name}.page`],
      onClick: () => onSelect(item.id),
      extra: ["justify-content:flex-start", "flex:none", "padding:0 10px", "white-space:nowrap", `font:400 13px/1 ${FONT_SANS}`],
      labelExtra: ["display:flex", "align-items:center", "justify-content:space-between", "gap:8px", "width:100%", "min-width:0"],
    });
    const words = bevelText("span", ["overflow:hidden", "text-overflow:ellipsis", "font:inherit", "color:inherit", "line-height:1.4"], "", { theme, role: null });
    const detail = bevelText("span", ["flex:none", `font:500 11px/1 ${FONT_MONO}`, "font-variant-numeric:tabular-nums", `color:${TOKENS.muted}`], "", { theme, role: "mutedText" });
    button.firstChild.append(words, detail);
    button.setAttribute("role", "tab");
    button.setAttribute("data-entry", String(item.id));
    button.setAttribute("aria-selected", String(now));
    button.pin({
      height: phone ? "44px" : down ? "32px" : "28px",
      "max-width": down ? "none" : "200px",
      width: down ? "100%" : "auto",
      color: now ? tone("text", TOKENS.ink) : tone("mutedText", TOKENS.muted),
      ...(now ? { background: tone("surface", TOKENS.surface), "border-color": tone("border", TOKENS["line-2"]), "font-weight": "600" } : {}),
    });
    return {
      button,
      say(entry) {
        for (const [el, text] of [[words, entry.label], [detail, entry.detail]]) if (el.textContent !== String(text ?? "")) el.textContent = String(text ?? "");
        setShown(detail, detail.textContent !== "", "inline");
      },
    };
  }

  const holdsKeys = () => holder.contains(holder.getRootNode().activeElement);
  function sync(force = false) {
    items = answer(spec.items) ?? [];
    const current = String(answer(spec.current) ?? "");
    const key = JSON.stringify([current, items.map(({ id, label, detail }) => [id, label, detail])]);
    if (key === drawn && !force) return;
    drawn = key;
    const had = holdsKeys();
    // A button stays while only its words change, such as a clock's: somebody can be pressing or dragging it.
    const before = force ? new Map() : entries;
    const stood = row;
    entries = new Map();
    row = items.map((item) => {
      const open = String(item.id) === current;
      let which = JSON.stringify([item.id, open]);
      while (entries.has(which)) which += " again";
      const made = before.get(which) ?? makeButton(item, open);
      made.say(item);
      entries.set(which, made);
      return made.button;
    });
    if (row.length === stood.length && row.every((button, at) => button === stood[at])) return;
    list.cancel();
    holder.replaceChildren(...row);
    const now = row.find((button) => button.getAttribute("aria-selected") === "true") ?? row[0];
    for (const button of row) button.tabIndex = button === now ? 0 : -1;
    if (!now) return;
    if (had) now.focus({ preventScroll: true });
    if (shown !== current) now.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    shown = current;
  }

  holder.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const at = indexOf(event.target.closest?.("[data-entry]")?.getAttribute("data-entry"));
    const to = { ArrowUp: at - 1, ArrowLeft: at - 1, ArrowDown: at + 1, ArrowRight: at + 1, Home: 0, End: items.length - 1 }[event.key];
    if (at === -1 || to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (items[to] && to !== at) onSelect(items[to].id);
  });

  return {
    el: place,
    host: ui?.host ?? null,
    get away() {
      return down;
    },
    sync,
    setLayout(layout) {
      phone = layout === "narrow";
      down = atSide && !phone;
      (down ? side : place).append(strip);
      if (ui) setShown(side, down, "flex");
      set(strip, "flex-direction", down ? "column" : "row");
      set(strip, "align-items", down ? "stretch" : "center");
      set(strip, "overflow", down ? "hidden auto" : "auto hidden");
      set(holder, "flex-direction", down ? "column" : "row");
      if (add) pinStyle(add, { height: phone ? "44px" : "28px", "min-width": phone ? "44px" : "28px", "align-self": down ? "flex-start" : "center" });
      sync(true);
    },
    dispose() {
      list.dispose();
      ui?.remove();
    },
  };
}
