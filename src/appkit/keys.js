// How a key is written in code ("Mod+Shift+Z": Mod is ⌘ on a Mac and Ctrl elsewhere) and how a person reads it.
export const isMacPlatform = (platform = globalThis.navigator?.platform) => /mac|iphone|ipad|ipod/i.test(String(platform ?? ""));

// A key that an input method for Japanese or Chinese has for itself. Safari sends the one that ends a word after
// the end of it, and says so only with 229.
export const isComposing = (event) => event.isComposing || event.keyCode === 229;

const HELD = { mod: "mod", cmd: "mod", command: "mod", meta: "mod", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", opt: "alt", shift: "shift" };
const NAMED = ["Enter", "Escape", "Tab", "Delete", "Backspace", "Insert", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ContextMenu", ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)];
const KEYS = { ...Object.fromEntries(NAMED.map((name) => [name.toLowerCase(), name])), space: " ", esc: "Escape", return: "Enter", del: "Delete", ins: "Insert", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
export const KEY_NAMES = ["Mod", "Ctrl", "Alt", "Shift", "Space", ...NAMED];

// The last + of "Mod++" is the key itself. `unknown` is a name that is no key: those keys never run anything.
export function parseChord(text) {
  const names = String(text).trim().split(/\+(?=.)/).map((part) => part.trim()).filter(Boolean);
  const last = names.pop() ?? "";
  const held = names.map((part) => HELD[part.toLowerCase()]);
  const key = last.length === 1 ? last.toLowerCase() : KEYS[last.toLowerCase()];
  const unknown = names.find((_, i) => !held[i]) ?? (key === undefined ? last : null);
  return { key: key ?? last, mod: held.includes("mod"), ctrl: held.includes("ctrl"), alt: held.includes("alt"), shift: held.includes("shift"), ...(unknown === null ? {} : { unknown }) };
}

const SHOWN = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", " ": "Space" };

export function chordHint(chord, mac) {
  const key = SHOWN[chord.key] ?? (chord.key.length === 1 ? chord.key.toUpperCase() : chord.key);
  if (mac) return `${chord.ctrl ? "⌃" : ""}${chord.mod ? "⌘" : ""}${chord.alt ? "⌥" : ""}${chord.shift ? "⇧" : ""}${key}`;
  return `${chord.mod || chord.ctrl ? "Ctrl+" : ""}${chord.alt ? "Alt+" : ""}${chord.shift ? "Shift+" : ""}${key}`;
}

// The keys written for this platform, from one, a list, or { mac, other }.
export function keysHere(keys, mac) {
  const mine = keys && typeof keys === "object" && !Array.isArray(keys) ? (mac ? keys.mac : keys.other) : keys;
  return Array.isArray(mine) ? mine : mine ? [mine] : [];
}

// Keys that are only shown. With no Mod in them they stay as they are written.
export function keysHint(keys, mac) {
  const [first] = keysHere(keys, mac);
  return first && /\bmod\b/i.test(first) ? chordHint(parseChord(first), mac) : first;
}
