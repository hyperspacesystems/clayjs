// The one Bevel menu: the sheet's menus and the blocks layer's grip menu.
import {
  bevelBox,
  bevelButton,
  bevelSurface,
  bevelText,
  media,
  protectIcon,
} from "./bevel-controls.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "./bevel.js";
import { standOver, wasCovered } from "./standing.js";
import { resolveTheme } from "./theme.js";
import { toneOf } from "./theme-parts.js";
import { set } from "../lib/hostile-css.js";

const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
const SUBMENU_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

// A color in one way of writing it: a style gives rgb(194, 65, 12) for #C2410C. A name that is no color stays as it is.
function sameColor(color) {
  const { style } = document.createElement("i");
  style.color = color;
  return style.color || String(color).toLowerCase();
}

// 10 columns by 3 rows of off-value swatches derived from Bevel tokens (darkest #0B0C13, lightest #F6F7F9).
export const SWATCHES = [
  { hex: "#0B0C13", label: "Night ground" },
  { hex: "#141821", label: "Ledger ink" },
  { hex: "#2B241B", label: "Warm ink" },
  { hex: "#4A4033", label: "Umber" },
  { hex: "#7A2A1F", label: "Deep ox" },
  { hex: "#9A4E1C", label: "Rust" },
  { hex: "#8F6310", label: "Brass" },
  { hex: "#256056", label: "Teal" },
  { hex: "#1D5B79", label: "Ledger blue" },
  { hex: "#6E4076", label: "Plum" },

  { hex: "#323A49", label: "Slate" },
  { hex: "#5B6577", label: "Muted slate" },
  { hex: "#6B5942", label: "Muted warm" },
  { hex: "#8A94A6", label: "Faint slate" },
  { hex: "#A83A2C", label: "Ox" },
  { hex: "#D8844F", label: "Ochre" },
  { hex: "#D9A445", label: "Gold" },
  { hex: "#63AE9E", label: "Sage" },
  { hex: "#5CA8CC", label: "Sky" },
  { hex: "#C388CE", label: "Orchid" },

  { hex: "#C5CCD8", label: "Cool line" },
  { hex: "#D8C8AF", label: "Warm line" },
  { hex: "#ECEFF4", label: "Sunk" },
  { hex: "#F6F7F9", label: "Light ground" },
  { hex: "#F6DED6", label: "Soft ox" },
  { hex: "#F6E6DA", label: "Soft ochre" },
  { hex: "#F0E4CC", label: "Soft brass" },
  { hex: "#DCEBE7", label: "Soft teal" },
  { hex: "#E5F0F6", label: "Soft sky" },
  { hex: "#F1E8F3", label: "Soft plum" },
];

function appendCheck(parent, shown, theme) {
  const box = bevelBox("span", [
    "display:inline-grid",
    "place-items:center",
    "width:14px",
    "height:14px",
    "flex:none",
    `color:${shown ? "inherit" : "transparent"}`,
  ], { theme });
  if (shown) {
    box.innerHTML = CHECK_SVG;
    protectIcon(box.firstElementChild, 12);
  }
  parent.append(box);
}

export function createMenu({ container, theme = resolveTheme(), getReturnFocus = () => null } = {}) {
  const doc = container.ownerDocument ?? document;
  const win = doc.defaultView ?? window;
  let active = null;
  const tone = toneOf(theme);
  // A square of a grid is as wide as its menu can be on a phone, where a finger has to hit one of ten.
  const squareWidth = (cols) => (media("(max-width: 760px)") ? `clamp(20px, calc((100vw - 64px) / ${cols}), 34px)` : media("(pointer: coarse)") ? "28px" : "20px");
  // A button of the page itself is in the file, and so is what is written on it.
  const isOurs = (anchor) => Boolean(anchor) && (anchor.getRootNode?.() !== doc || Boolean(anchor.closest('[clay~="editor-ui"]')));

  function close({ restoreFocus = false } = {}) {
    if (!active) return;
    const { surface, anchor, cleanup, onClose } = active;
    active = null;
    cleanup();
    if (isOurs(anchor)) anchor.removeAttribute("aria-expanded");
    surface.remove();
    onClose?.();
    if (restoreFocus) getReturnFocus()?.focus?.();
  }

  // A menu taller than the room below its top moves up, and one taller than the screen scrolls:
  // on a phone the More menu and the touch cell menu are longer than the screen is tall. A menu
  // wider than the room to its right (the color swatch grids on a phone) moves left.
  function fitInView(surface, top) {
    const maxW = win.innerWidth || 0;
    const box = surface.getBoundingClientRect();
    if (maxW > 220 && box.width > 0 && box.right > maxW - 4) set(surface, "left", `${Math.max(4, maxW - 4 - box.width)}px`);
    const maxH = win.innerHeight || 0;
    const height = box.height;
    if (!(maxH > 160) || !(height > 0)) return;
    const nextTop = Math.max(4, Math.min(top, maxH - 4 - height));
    set(surface, "top", `${nextTop}px`);
    set(surface, "max-height", `${maxH - 8 - nextTop}px`);
  }

  function open({ items = [], anchor = null, x = 0, y = 0, label = "", onClose = null, onStep = null, focusFirst = false } = {}) {
    // Two menus can hang from one place, each with a label of its own.
    if (active && anchor && active.anchor === anchor && active.label === label) {
      close({ restoreFocus: true });
      return null;
    }
    close({ restoreFocus: false });

    const rect = anchor ? anchor.getBoundingClientRect() : null;
    const rawLeft = rect ? rect.left : x;
    const rawTop = rect ? rect.bottom + 2 : y;
    const maxW = win.innerWidth || 0;
    const maxH = win.innerHeight || 0;
    const left = maxW > 220 ? Math.max(4, Math.min(rawLeft, maxW - 200)) : Math.max(0, rawLeft);
    const top = maxH > 160 ? Math.max(4, Math.min(rawTop, maxH - 120)) : Math.max(0, rawTop);

    const surface = bevelSurface("div", [
      "position:fixed",
      `left:${left}px`,
      `top:${top}px`,
      "display:flex",
      "flex-direction:column",
      "gap:2px",
      "min-width:176px",
      "padding:4px",
      "overflow-y:auto",
      "overscroll-behavior:contain",
      `color-scheme:${theme.scheme}`,
      `box-shadow:6px 6px 0 color-mix(in srgb, ${TOKENS.ink} 10%, transparent)`,
    ], { theme });
    const z = standOver(surface, 2147483000);
    set(surface, "z-index", `${z}`);
    surface.setAttribute("role", "menu");
    if (label) surface.setAttribute("aria-label", label);
    surface.tabIndex = -1;

    const entries = [];
    const hasRadio = items.some((it) => typeof it?.checked === "boolean");
    let activeSub = null;
    // A menu beside this one lists plain rows. What it cannot draw, such as colors or one more menu, opens in this one's place.
    const isList = (rows) => !rows.some((it) => it?.type === "swatches" || it?.type === "sizes");
    const inPlace = (it) => ({ ...it, items: undefined, onSelect: () => open({ anchor, x, y, label: it.label, items: it.items, onStep }) });

    function closeSubmenu() {
      if (!activeSub) return;
      const { surface: subSurface, parentBtn, cleanup } = activeSub;
      activeSub = null;
      cleanup();
      parentBtn.setAttribute("aria-expanded", "false");
      // Focus inside the removed submenu would fall to the page body, where the menu's keys stop working.
      const hadFocus = subSurface.contains(subSurface.getRootNode()?.activeElement ?? null);
      subSurface.remove();
      if (hadFocus) parentBtn.focus();
    }

    const choose = (fn) => {
      close({ restoreFocus: true });
      fn?.();
    };

    function buildMenuButton(item, { indentCheck = false, onTrigger } = {}) {
      const isRadio = typeof item.checked === "boolean";
      const hasSub = Array.isArray(item.items);
      const btn = bevelButton(item.label ?? "", {
        small: true,
        variant: "quiet",
        onClick: onTrigger,
        theme,
        extra: [
          "width:100%",
          "height:28px",
          "min-height:28px",
          "padding:0 10px",
          "justify-content:space-between",
          `font:${isRadio && item.checked ? "600" : "500"} 12.5px/1.25 ${FONT_SANS}`,
          ...(item.disabled ? [] : [`color:${TOKENS.ink}`]),
        ],
        labelExtra: [
          "display:inline-flex",
          "align-items:center",
          "justify-content:space-between",
          "gap:14px",
          "width:100%",
        ],
      });
      const span = btn.firstChild;
      span.textContent = "";
      const leftPart = bevelBox("span", ["display:inline-flex", "align-items:center", "gap:6px", "color:inherit"], { theme });
      if (indentCheck) appendCheck(leftPart, Boolean(item.checked), theme);
      const mainText = bevelText("span", ["font:inherit", "color:inherit", ...(item.font ? [`font-family:${item.font}`] : [])], item.label ?? "", { theme, role: null });
      leftPart.append(mainText);
      span.append(leftPart);
      if (hasSub) {
        const arrowBox = bevelBox("span", ["display:inline-grid", "place-items:center", "width:12px", "height:12px", `color:${tone("mutedText", TOKENS.muted)}`], { theme });
        arrowBox.innerHTML = SUBMENU_SVG;
        protectIcon(arrowBox.firstElementChild, 11);
        span.append(arrowBox);
      } else if (item.detail) {
        const detail = bevelText("span", [
          `font:400 11.5px/1 ${FONT_MONO}`,
          "font-variant-numeric:tabular-nums",
          `color:${TOKENS.muted}`,
        ], item.detail, { theme, role: "mutedText" });
        detail.setAttribute("data-menu-detail", "");
        span.append(detail);
      }
      btn.setAttribute("role", isRadio ? "menuitemradio" : "menuitem");
      if (isRadio) btn.setAttribute("aria-checked", item.checked ? "true" : "false");
      if (hasSub) {
        btn.setAttribute("aria-haspopup", "menu");
        btn.setAttribute("aria-expanded", "false");
      }
      if (item.id) btn.setAttribute("data-menu-item", item.id);
      if (item.disabled) btn.setDisabled(true);
      else if (item.danger) btn.pin({ color: tone("danger", TOKENS.ox) });
      btn.tabIndex = -1;
      return btn;
    }

    function openSubmenu(entry, { focusFirst = false } = {}) {
      if (activeSub?.parentBtn === entry.el) {
        if (focusFirst) activeSub.focusFirst();
        return;
      }
      closeSubmenu();
      const pRect = entry.el.getBoundingClientRect();
      const fitsRight = pRect.right + 184 <= maxW;
      const subLeft = fitsRight ? pRect.right + 2 : pRect.left - 180 >= 4 ? pRect.left - 180 : Math.max(4, maxW - 184);
      const subTop = maxH > 160 ? Math.max(4, Math.min(pRect.top, maxH - 120)) : Math.max(0, pRect.top);
      const subSurface = bevelSurface("div", [
        "position:fixed",
        `left:${subLeft}px`,
        `top:${subTop}px`,
        `z-index:${z + 1}`,
        "display:flex",
        "flex-direction:column",
        "gap:2px",
        "min-width:176px",
        "padding:4px",
        "overflow-y:auto",
        "overscroll-behavior:contain",
        `color-scheme:${theme.scheme}`,
        `box-shadow:6px 6px 0 color-mix(in srgb, ${TOKENS.ink} 10%, transparent)`,
      ], { theme });
      subSurface.setAttribute("role", "menu");
      if (entry.label) subSurface.setAttribute("aria-label", entry.label);
      if (entry.id) subSurface.setAttribute("data-submenu", entry.id);
      subSurface.tabIndex = -1;

      const subHasRadio = entry.subItems.some((it) => typeof it?.checked === "boolean");
      const subEntries = [];
      for (const given of entry.subItems) {
        if (!given) continue;
        const subItem = Array.isArray(given.items) ? inPlace(given) : given;
        if (subItem.type === "separator") {
          const sep = bevelBox("div", ["height:1px", "margin:3px 2px", `background:${tone("border", TOKENS["line-2"])}`], { theme });
          sep.setAttribute("role", "separator");
          subSurface.append(sep);
          continue;
        }
        const subBtn = buildMenuButton(subItem, { indentCheck: subHasRadio, onTrigger: () => choose(subItem.onSelect) });
        subEntries.push({ el: subBtn, disabled: Boolean(subItem.disabled), onSelect: subItem.onSelect });
        subSurface.append(subBtn);
      }
      const subEnabled = subEntries.filter((e) => !e.disabled);
      let subFocusIdx = 0;

      const setSubFocus = (nextIdx) => {
        if (subEnabled.length === 0) {
          subSurface.focus();
          return;
        }
        subFocusIdx = ((nextIdx % subEnabled.length) + subEnabled.length) % subEnabled.length;
        subEnabled.forEach((e, i) => {
          e.el.tabIndex = i === subFocusIdx ? 0 : -1;
        });
        subEnabled[subFocusIdx].el.focus();
      };

      const onSubKeyDown = (event) => {
        const key = event.key;
        if (key === "Escape" || key === "Tab") {
          event.preventDefault();
          event.stopPropagation();
          close({ restoreFocus: true });
          return;
        }
        if (key === "ArrowLeft") {
          event.preventDefault();
          event.stopPropagation();
          closeSubmenu();
          entry.el.focus();
          return;
        }
        if (subEnabled.length === 0) return;
        if (key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          setSubFocus(subFocusIdx + 1);
        } else if (key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          setSubFocus(subFocusIdx - 1);
        } else if (key === "Home") {
          event.preventDefault();
          event.stopPropagation();
          setSubFocus(0);
        } else if (key === "End") {
          event.preventDefault();
          event.stopPropagation();
          setSubFocus(subEnabled.length - 1);
        } else if (key === "Enter" || key === " ") {
          event.preventDefault();
          event.stopPropagation();
          const chosen = subEnabled[subFocusIdx];
          if (chosen) choose(chosen.onSelect);
        }
      };

      subSurface.addEventListener("keydown", onSubKeyDown);
      entry.el.setAttribute("aria-expanded", "true");
      container.append(subSurface);
      fitInView(subSurface, subTop);
      activeSub = {
        surface: subSurface,
        parentBtn: entry.el,
        focusFirst: () => setSubFocus(0),
        cleanup() {
          subSurface.removeEventListener("keydown", onSubKeyDown);
        },
      };
      if (focusFirst) setSubFocus(0);
    }

    for (const given of items) {
      if (!given) continue;
      const item = Array.isArray(given.items) && !isList(given.items) ? inPlace(given) : given;
      if (item.type === "separator") {
        const sep = bevelBox("div", [
          "height:1px",
          "margin:3px 2px",
          `background:${tone("border", TOKENS["line-2"])}`,
        ], { theme });
        sep.setAttribute("role", "separator");
        surface.append(sep);
        continue;
      }
      if (item.type === "swatches") {
        const palette = (item.colors ?? SWATCHES).map((color) => (typeof color === "string" ? { hex: color, label: color } : color));
        const current = sameColor(item.current ?? "");
        const cols = 10;
        const grid = bevelBox("div", [
          "display:grid",
          `grid-template-columns:repeat(${cols}, max-content)`,
          "gap:3px",
          "padding:4px",
        ], { theme });
        grid.setAttribute("role", "group");
        if (item.label) grid.setAttribute("aria-label", item.label);
        palette.forEach((swatch, idx) => {
          // A color can have a name of its own (a theme's accent), which is what is chosen then.
          const value = swatch.value ?? swatch.hex;
          const checked = current === sameColor(value);
          const sw = bevelButton("", {
            small: true,
            onClick: () => choose(() => item.onSelect?.(value)),
            theme,
            extra: [`width:${squareWidth(cols)}`, "min-width:20px", "height:20px", "min-height:20px", "padding:0", "forced-color-adjust:none"],
          });
          // Pinned, because a page's theme has a color of its own for every button.
          sw.pin({ background: swatch.hex, border: checked ? `2px solid ${tone("accent", TOKENS.brass)}` : `1px solid ${TOKENS["line-3"]}` });
          sw.setAttribute("role", "menuitemradio");
          sw.setAttribute("aria-label", swatch.label);
          sw.setAttribute("aria-checked", checked ? "true" : "false");
          sw.setAttribute("data-swatch", swatch.hex);
          sw.tabIndex = -1;
          sw.addEventListener("pointerenter", closeSubmenu);
          entries.push({ el: sw, disabled: false, checked, swatchCols: cols, swatchIdx: idx, onSelect: () => item.onSelect?.(value) });
          grid.append(sw);
        });
        surface.append(grid);
        // A line about these colors. The menu stays as wide as its colors are.
        if (item.note) surface.append(bevelText("p", ["margin:0", "padding:2px 6px 4px", "width:0", "min-width:100%", "box-sizing:border-box", `font:400 12px/1.35 ${FONT_SANS}`, `color:${TOKENS.muted}`], item.note, { theme, role: "mutedText" }));
        continue;
      }

      // How large a new table is: the boxes up to the one under the pointer light up.
      if (item.type === "sizes") {
        const { cols = 8, rows = 6 } = item;
        const words = bevelText("div", ["padding:4px 6px 2px", `font:500 12px/1.3 ${FONT_SANS}`, `color:${TOKENS["ink-2"]}`, "font-variant-numeric:tabular-nums"], item.label ?? "", { theme });
        const grid = bevelBox("div", ["display:grid", `grid-template-columns:repeat(${cols}, max-content)`, "gap:3px", "padding:4px"], { theme });
        grid.setAttribute("role", "group");
        if (item.label) grid.setAttribute("aria-label", item.label);
        const boxes = Array.from({ length: cols * rows }, (_, idx) => {
          const [col, row] = [(idx % cols) + 1, Math.floor(idx / cols) + 1];
          const el = bevelButton("", {
            small: true,
            theme,
            onClick: () => choose(() => item.onSelect?.(col, row)),
            extra: [`width:${squareWidth(cols)}`, "min-width:20px", "height:20px", "min-height:20px", "padding:0", "box-shadow:none"],
          });
          el.setAttribute("role", "menuitem");
          el.setAttribute("aria-label", `${col} × ${row}`);
          el.setAttribute("data-size", `${col}x${row}`);
          el.tabIndex = -1;
          const light = () => {
            closeSubmenu();
            boxes.forEach((box, at) => box.pin({ background: at % cols < col && at < row * cols ? TOKENS["teal-soft"] : TOKENS.surface }));
            words.textContent = `${col} × ${row}`;
          };
          el.addEventListener("pointerenter", light);
          el.addEventListener("focus", light);
          entries.push({ el, disabled: false, checked: false, swatchCols: cols, swatchIdx: idx, onSelect: () => item.onSelect?.(col, row) });
          return el;
        });
        grid.append(...boxes);
        surface.append(grid, words);
        continue;
      }

      const hasSub = Array.isArray(item.items);
      let entry = null;
      const btn = buildMenuButton(item, {
        indentCheck: hasRadio,
        onTrigger: () => {
          if (hasSub) openSubmenu(entry, { focusFirst: true });
          else choose(item.onSelect);
        },
      });
      entry = {
        el: btn,
        id: item.id ?? "",
        label: item.label ?? "",
        disabled: Boolean(item.disabled),
        checked: Boolean(item.checked),
        subItems: hasSub ? item.items : null,
        onSelect: item.onSelect,
      };
      btn.addEventListener("pointerenter", () => {
        if (hasSub && !entry.disabled) openSubmenu(entry, { focusFirst: false });
        else closeSubmenu();
      });
      entries.push(entry);
      surface.append(btn);
    }

    const enabled = entries.filter((e) => !e.disabled);
    // A menu whose checked items are settings, not the current choice, opens on its first item.
    let focusIdx = focusFirst ? 0 : Math.max(0, enabled.findIndex((e) => e.checked));

    // The swatch grid around an entry: its first and last index in `enabled`. A menu can hold
    // other entries and other grids before and after it.
    function swatchGrid(idx) {
      const start = idx - enabled[idx].swatchIdx;
      let end = start;
      while (enabled[end + 1]?.swatchCols && enabled[end + 1].swatchIdx === end + 1 - start) end += 1;
      return { start, end };
    }

    function setFocus(nextIdx) {
      if (enabled.length === 0) {
        surface.focus();
        return;
      }
      focusIdx = ((nextIdx % enabled.length) + enabled.length) % enabled.length;
      if (activeSub && activeSub.parentBtn !== enabled[focusIdx].el) closeSubmenu();
      enabled.forEach((e, i) => {
        e.el.tabIndex = i === focusIdx ? 0 : -1;
      });
      enabled[focusIdx].el.focus();
    }

    function onKeyDown(event) {
      const key = event.key;
      if (key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close({ restoreFocus: true });
        return;
      }
      if (key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        close({ restoreFocus: true });
        return;
      }
      if (enabled.length === 0) return;
      const cur = enabled[focusIdx];
      if (key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        if (cur?.swatchCols) {
          const { start, end } = swatchGrid(focusIdx);
          setFocus(focusIdx + cur.swatchCols <= end ? focusIdx + cur.swatchCols : end + 1);
        } else {
          setFocus(focusIdx + 1);
        }
        return;
      }
      if (key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (cur?.swatchCols) {
          const { start } = swatchGrid(focusIdx);
          setFocus(focusIdx - cur.swatchCols >= start ? focusIdx - cur.swatchCols : start - 1);
        } else {
          setFocus(focusIdx - 1);
        }
        return;
      }
      if (key === "ArrowRight" && cur?.subItems) {
        event.preventDefault();
        event.stopPropagation();
        openSubmenu(cur, { focusFirst: true });
        return;
      }
      if (key === "ArrowRight" && cur?.swatchCols) {
        event.preventDefault();
        event.stopPropagation();
        setFocus(focusIdx + 1);
        return;
      }
      if (key === "ArrowLeft" && cur?.swatchCols) {
        event.preventDefault();
        event.stopPropagation();
        setFocus(focusIdx - 1);
        return;
      }
      if (key === "ArrowRight" && typeof onStep === "function") {
        event.preventDefault();
        event.stopPropagation();
        onStep(1);
        return;
      }
      if (key === "ArrowLeft" && typeof onStep === "function") {
        event.preventDefault();
        event.stopPropagation();
        onStep(-1);
        return;
      }
      if (key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        setFocus(0);
        return;
      }
      if (key === "End") {
        event.preventDefault();
        event.stopPropagation();
        setFocus(enabled.length - 1);
        return;
      }
      if (key === "Enter" || key === " ") {
        event.preventDefault();
        event.stopPropagation();
        const chosen = enabled[focusIdx];
        if (chosen?.subItems) openSubmenu(chosen, { focusFirst: true });
        else if (chosen) choose(chosen.onSelect);
      }
    }

    function onDocMouseDown(event) {
      const path = event.composedPath?.() ?? [event.target];
      if (path.includes(surface) || wasCovered(surface)) return;
      if (activeSub && path.includes(activeSub.surface)) return;
      if (anchor && path.includes(anchor)) return;
      close({ restoreFocus: true });
    }

    surface.addEventListener("keydown", onKeyDown);
    doc.addEventListener("mousedown", onDocMouseDown, true);

    if (isOurs(anchor)) anchor.setAttribute("aria-expanded", "true");
    container.append(surface);
    fitInView(surface, top);

    active = {
      surface,
      anchor,
      label,
      onClose,
      cleanup() {
        closeSubmenu();
        surface.removeEventListener("keydown", onKeyDown);
        doc.removeEventListener("mousedown", onDocMouseDown, true);
      },
    };

    setFocus(focusIdx);
    return surface;
  }

  return {
    open,
    close,
    get isOpen() {
      return active !== null;
    },
    get surface() {
      return active?.surface ?? null;
    },
    dispose() {
      close({ restoreFocus: false });
    },
  };
}
