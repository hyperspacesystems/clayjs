import { bevelBox, bevelButton, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { set } from "../lib/hostile-css.js";
import { appendSvg, CARET, ICONS, line, pinStyle } from "./icons.js";

// A tool's drawing: the name of a shared one, a whole <svg>, or the inside of a 24 px line drawing.
const drawing = (icon) => ICONS[icon] ?? (icon.startsWith("<svg") ? icon : line(icon));
function makeToolButton({ command, label, kind, icon, opens = true }, { theme, part }, onCommand) {
  // A tool with no drawing shows its name.
  const words = kind === "value" || !icon;
  const btn = bevelButton("", {
    small: true,
    variant: "tool",
    onClick: (event) => onCommand(command, event),
    theme,
    parts: [part],
    extra: words
      ? ["height:30px", "padding:0 6px 0 8px", "gap:4px", `font:400 12.5px/1 ${FONT_SANS}`, "white-space:nowrap", "justify-content:space-between", "flex:none"]
      : kind === "menu"
        ? ["height:30px", "padding:0 3px 0 5px", "gap:1px", "flex:none"]
        : ["width:30px", "height:30px", "padding:0", "display:inline-grid", "place-items:center", "flex:none"],
    labelExtra: ["display:inline-flex", "align-items:center", "gap:inherit", "pointer-events:none"],
  });
  const span = btn.firstChild;
  span.textContent = "";
  let textEl = null;
  let iconEl = null;
  if (words) {
    textEl = bevelText("span", ["font:inherit", "color:inherit", "max-width:112px", "overflow:hidden", "text-overflow:ellipsis"], kind === "value" ? "" : label, { theme, role: null });
    span.append(textEl);
  } else {
    iconEl = appendSvg(span, drawing(icon), 18);
  }
  if (kind !== "button" && opens) {
    appendSvg(span, CARET, 10);
    btn.setAttribute("aria-haspopup", "menu");
  }
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.setAttribute("data-command", command);
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  return { btn, span, textEl, iconEl, icon, display: kind === "button" && !words ? "inline-grid" : "inline-flex" };
}

// An app's toolbar. `spec` says which tools it has and how they give way when the bar is narrow:
//   groups      [{ name, tools: [tool, ...] }, ...], a hairline between groups. A tool is a command's
//               id, or { command, ...more } for what its command does not say
//   foldOrder   when the bar is too narrow, tools move into More in this order: the least used first.
//               With none given, the last tool goes first
//   narrowOrder  the few tools a phone's bar keeps, in order; the rest are in More
//   narrowPlace  "bottom" puts the bar at the bottom edge of a phone, where a thumb reaches it
// How a tool looks, on its command or beside it here:
//   kind        "button", "menu" (an icon that opens a menu) or "value" (a menu that shows a value,
//               such as a font or a zoom level)
//   icon        a drawing: the name of a shared one (icons.js), an <svg>, or the inside of a 24 px
//               line drawing. A tool with none has the shared drawing its command is named for, or
//               shows its name
//   opens       false for a "value" tool whose press changes the value and opens no menu
//   value       what a "value" tool shows until the app sets one
//   narrowValue  a shorter value for a phone
//   minWidth    a width that keeps a "value" tool from jumping as its value changes
//   emptyColor  what a color tool's bar shows with no color set: the ink, unless this says another
//   narrowOnly   only a phone shows it
// `topMenus` are the menus More lists on a phone: none on a page with no menu bar.
export function buildToolbar({ theme, tone, name, commands, topMenus = [], onTopMenu, onMoreMenu, spec }) {
  const { can, run } = commands;
  const {
    label = "Tools",
    moreLabel = "More tools",
    groups,
    narrowOrder = [],
    narrowPlace = "top",
  } = spec;
  const edge = `1px solid ${tone("border", TOKENS["line-2"])}`;
  const look = { theme, part: `${name}.tool` };
  const toolOf = (tool) => {
    const given = typeof tool === "string" ? { command: tool } : tool;
    return { label: given.command, kind: "button", icon: ICONS[given.command] ? given.command : null, ...commands.spec(given.command), ...given };
  };
  const groupList = groups.map((group) => [group.name, group.tools.map(toolOf)]);
  const toolById = new Map(groupList.flatMap(([, tools]) => tools.map((tool) => [tool.command, tool])));
  const foldOrder = spec.foldOrder ?? [...toolById.keys()].reverse();

  const buttons = new Map();
  const buttonMeta = new Map();
  const toolbar = bevelBox("div", [
    "display:flex",
    "align-items:center",
    "flex-wrap:nowrap",
    "gap:2px",
    "min-height:40px",
    "padding:0 8px",
    "overflow:hidden",
    `background:${tone("background", TOKENS.ground)}`,
    `border-bottom:${edge}`,
  ], { theme });
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", label);

  const groupEls = new Map();
  const toolGroup = new Map();
  const values = new Map();
  groupList.forEach(([groupName, items], gIdx) => {
    let sep = null;
    if (gIdx > 0) {
      sep = bevelBox("span", [
        "display:inline-block",
        "width:1px",
        "height:18px",
        "margin:0 5px",
        "flex:none",
        `background:${tone("border", TOKENS["line-2"])}`,
      ], { theme });
      sep.setAttribute("aria-hidden", "true");
      toolbar.append(sep);
    }
    const groupEl = bevelBox("div", ["display:inline-flex", "align-items:center", "gap:2px", "flex:none"], { theme });
    groupEl.setAttribute("data-toolbar-group", groupName);
    for (const tool of items) {
      const id = tool.command;
      const meta = makeToolButton(tool, look, commands.runTool);
      meta.btn.setDisabled(!can(id));
      buttons.set(id, meta.btn);
      buttonMeta.set(id, meta);
      toolGroup.set(id, groupName);
      groupEl.append(meta.btn);
      if (tool.checked !== undefined) setPressed(id, commands.isChecked(id));
      if (tool.value !== undefined) values.set(id, tool.value);
    }
    groupEls.set(groupName, { groupEl, sep });
    toolbar.append(groupEl);
  });

  let layout = null;
  let editing = false;
  // Tools the bar had no room for; More lists them.
  let folded = new Set();
  const shownIn = (id, at = layout) => {
    if (toolById.get(id).narrowOnly) return at === "narrow";
    if (at === "narrow") return narrowOrder.includes(id);
    return !folded.has(id);
  };
  const inMore = (id) => !toolById.get(id).narrowOnly && !shownIn(id);

  let extraMoreItems = [];
  const { btn: moreBtn } = makeToolButton({ command: "more", label: moreLabel, kind: "button", icon: "more" }, look, () => onMoreMenu(moreItems(), moreBtn, moreLabel));
  moreBtn.setAttribute("aria-haspopup", "menu");
  pinStyle(moreBtn, { "margin-inline-start": "auto" });
  toolbar.append(moreBtn);

  function paintMore() {
    const phoneMenus = layout === "narrow" && topMenus.length > 0 && !editing;
    moreBtn.setDisabled(!phoneMenus && extraMoreItems.length === 0 && ![...buttonMeta.keys()].some((id) => inMore(id) && can(id)));
  }

  function moreItems() {
    const items = [];
    for (const [, tools] of groupList) {
      const ids = tools.map((tool) => tool.command).filter(inMore);
      if (ids.length === 0) continue;
      if (items.length) items.push({ type: "separator" });
      items.push(...commands.rows(ids.map((id) => ({ command: id, label: buttonMeta.get(id).btn.getAttribute("aria-label") }))));
    }
    if (extraMoreItems.length > 0) {
      if (items.length) items.push({ type: "separator" });
      items.push(...extraMoreItems);
    }
    // A phone has no room for the menu bar, so More opens each menu.
    if (layout === "narrow" && topMenus.length > 0) {
      if (items.length) items.push({ type: "separator" });
      for (const menu of topMenus) items.push({ id: `menu-${menu.id.toLowerCase()}`, label: menu.label, disabled: Boolean(menu.disabled), onSelect: () => onTopMenu(menu.id, moreBtn) });
    }
    return items;
  }

  function setMoreItems(items = []) {
    extraMoreItems = Array.isArray(items) ? items : [];
    if (layout) paintMore();
  }

  function showTools() {
    const phone = layout === "narrow";
    for (const [id, meta] of buttonMeta) setShown(meta.btn, shownIn(id), meta.display);
    for (const [groupName, { groupEl, sep }] of groupEls) {
      const any = [...toolGroup].some(([id, group]) => group === groupName && shownIn(id));
      setShown(groupEl, phone || any, phone ? "contents" : "inline-flex");
      if (sep) setShown(sep, !phone && any, "inline-block");
    }
    setShown(moreBtn, [...buttonMeta.keys()].some(inMore) || extraMoreItems.length > 0 || (phone && topMenus.length > 0), "inline-grid");
    paintMore();
  }

  // Fold tools into More, least used first, until the bar fits on one row.
  function paintFold() {
    folded = new Set();
    showTools();
    if (layout === "narrow") return;
    for (const id of foldOrder) {
      if (toolbar.scrollWidth <= toolbar.clientWidth) break;
      folded.add(id);
      showTools();
    }
  }

  function setLayout(next) {
    layout = next;
    const phone = layout === "narrow";
    set(toolbar, "justify-content", phone ? "space-between" : "flex-start");
    set(toolbar, "min-height", phone ? "52px" : "40px");
    set(toolbar, "padding", phone ? "0 4px" : "0 8px");
    if (narrowPlace === "bottom") {
      set(toolbar, "border-bottom", phone ? "none" : edge);
      set(toolbar, "border-top", phone ? edge : "none");
    }
    for (const [id, meta] of buttonMeta) {
      const order = phone && narrowOrder.includes(id) ? String(narrowOrder.indexOf(id)) : "0";
      // A finger needs 44 px across as well as down.
      pinStyle(meta.btn, { order, "min-width": phone ? "44px" : (toolById.get(id).minWidth ?? "0"), height: phone ? "44px" : "30px" });
    }
    pinStyle(moreBtn, { order: phone ? "99" : "0", "min-width": phone ? "44px" : "0", height: phone ? "44px" : "30px", "margin-inline-start": phone ? "0" : "auto" });
    paintFold();
    for (const id of values.keys()) paintValue(id);
  }

  function setPressed(id, next) {
    const meta = buttonMeta.get(id);
    const val = next ? "true" : "false";
    if (!meta || meta.btn.getAttribute("aria-pressed") === val) return;
    // A button that is never on is no switch, and a screen reader does not call it one.
    if (!next && !commands.isSwitch(id) && !meta.btn.hasAttribute("aria-pressed")) return;
    meta.btn.setAttribute("aria-pressed", val);
    meta.btn.setOn(next);
  }

  // A color tool's bar shows the color in use; an empty one shows the default ink.
  function setColor(id, color) {
    const bar = buttonMeta.get(id)?.iconEl?.querySelector?.("[data-bar]");
    if (!bar) return;
    const next = color || toolById.get(id).emptyColor || "currentColor";
    if (bar.getAttribute("data-color") === next) return;
    bar.setAttribute("data-color", next);
    set(bar, "fill", next);
    set(bar, "stroke", next === "transparent" ? "currentColor" : "none");
    set(bar, "stroke-width", next === "transparent" ? "0.8" : "0");
  }

  // A tool whose drawing follows what is selected (an align tool shows the alignment in use).
  function setIcon(id, icon) {
    const meta = buttonMeta.get(id);
    // A tool that shows words, or its value, keeps them.
    if (!meta?.iconEl || !icon || meta.icon === icon) return;
    const next = appendSvg(meta.span, drawing(icon), 18);
    meta.iconEl?.replaceWith(next);
    meta.iconEl = next;
    meta.icon = icon;
  }

  function paintValue(id) {
    const meta = buttonMeta.get(id);
    const shown = (layout === "narrow" && toolById.get(id)?.narrowValue) || values.get(id);
    if (meta?.textEl && shown != null && meta.textEl.textContent !== shown) meta.textEl.textContent = shown;
  }
  function setValue(id, next, ariaLabel) {
    const meta = buttonMeta.get(id);
    if (!meta) return;
    const changed = values.get(id) !== next;
    values.set(id, next);
    paintValue(id);
    // A longer label can push the bar past its edge, and a shorter one can make room.
    if (changed && meta.textEl && layout && layout !== "narrow" && (folded.size || toolbar.scrollWidth > toolbar.clientWidth)) paintFold();
    if (ariaLabel && meta.btn.getAttribute("aria-label") !== ariaLabel) {
      meta.btn.setAttribute("aria-label", ariaLabel);
      meta.btn.title = ariaLabel;
    }
  }

  for (const id of values.keys()) paintValue(id);

  return {
    el: toolbar,
    narrowPlace,
    // Where a tool's menu or panel hangs: its button, or More when the button is folded away.
    button: (id) => (buttons.has(id) && inMore(id) ? moreBtn : (buttons.get(id) ?? null)),
    more: moreBtn,
    setLayout,
    fold: paintFold,
    setEditing(next) {
      editing = next;
      if (layout) paintMore();
    },
    commandChanged(id, what) {
      if (what === "state") return setPressed(id, commands.isChecked(id));
      buttons.get(id)?.setDisabled(!can(id));
      if (layout) paintMore();
    },
    setMoreItems,
    setValue,
    setColor,
    setIcon,
  };
}
