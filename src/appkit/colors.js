import { bevelBox, bevelInput, bevelText } from "../ui/bevel-controls.js";
import { bevelDialog } from "../ui/bevel-dialog.js";
import { SWATCHES } from "../ui/bevel-menu.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "../ui/bevel.js";
import { resolveTheme } from "../ui/theme.js";
import { mountDialog } from "./surfaces.js";

// Custom colors picked lately, newest first, kept in this browser and never in the file.
const RECENT_KEY = "clay-sheet-recent-colors";
const RECENT_MAX = 10;
const PALETTE = new Set(SWATCHES.map((swatch) => swatch.hex.toLowerCase()));

// "#abc", "abc", "#AABBCC" and "aabbcc" in, "#aabbcc" out; anything else is null.
export function normalHex(raw) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(raw ?? "").trim());
  if (!m) return null;
  const hex = m[1].toLowerCase();
  return `#${hex.length === 3 ? [...hex].map((ch) => ch + ch).join("") : hex}`;
}

export function recentColors(win) {
  try {
    const list = JSON.parse(win.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((hex) => normalHex(hex) === hex).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

// The palette is always one click away, so only a color outside it joins the Recent row.
export function rememberColor(win, raw) {
  const hex = normalHex(raw);
  if (!hex || PALETTE.has(hex)) return;
  try {
    win.localStorage.setItem(RECENT_KEY, JSON.stringify([hex, ...recentColors(win).filter((old) => old !== hex)].slice(0, RECENT_MAX)));
  } catch {
    // Storage can be off (a private window, a sandboxed frame); the color still applies.
  }
}

export function openCustomColorDialog({
  doc = document,
  theme = resolveTheme({ live: true }),
  container = null,
  title = "Custom color",
  initial = null,
  getReturnFocus,
  onConfirm,
  onCancel,
} = {}) {
  const shell = bevelDialog({ zIndex: "2147483001", width: "320px", closable: true, titled: true, theme });
  const row = bevelBox("div", ["display:flex", "align-items:center", "gap:10px"], { theme });
  const start = normalHex(initial) ?? "#1d5b79";

  const picker = bevelInput("input", { theme, rules: ["width:44px", "min-width:44px", "height:32px", "padding:2px", "cursor:pointer"] });
  picker.type = "color";
  picker.value = start;
  picker.setAttribute("aria-label", "Pick a color");
  picker.setAttribute("data-custom-color-picker", "");

  const field = bevelInput("input", { theme, rules: [`font:400 13px/1.4 ${FONT_MONO}`, "flex:1 1 auto", "min-width:0"] });
  field.value = start;
  field.spellcheck = false;
  field.setAttribute("autocomplete", "off");
  field.setAttribute("aria-label", "Hex color");
  field.setAttribute("data-custom-color-hex", "");
  row.append(picker, field);

  const hint = bevelText("p", ["margin:0", `font:500 12px/1.35 ${FONT_SANS}`, `color:${TOKENS.muted}`], "Type # and six digits, like #4a90e2.", { theme, role: "mutedText" });
  hint.hidden = true;
  const stack = bevelBox("div", ["display:flex", "flex-direction:column", "gap:8px"], { theme });
  stack.append(row, hint);
  shell.body.append(stack);

  let handle = null;
  const sync = () => {
    const hex = normalHex(field.value);
    hint.hidden = hex !== null;
    handle?.confirmBtn.setDisabled(hex === null);
    if (hex !== null && picker.value !== hex) picker.value = hex;
  };
  picker.addEventListener("input", () => {
    field.value = picker.value;
    sync();
  });
  field.addEventListener("input", sync);
  shell.panel.addEventListener(
    "submit",
    (event) => {
      if (normalHex(field.value) === null) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );

  handle = mountDialog(doc, shell, {
    name: "app-dialog",
    title,
    confirmLabel: "Apply",
    confirmVariant: "primary",
    onConfirm: () => onConfirm?.(normalHex(field.value)),
    onCancel: () => onCancel?.(),
    getReturnFocus,
    container,
  });
  sync();
  field.focus();
  field.select?.();
  return handle;
}
