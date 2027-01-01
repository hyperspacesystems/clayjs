import { openShortcutsDialog } from "../appkit/shortcuts.js";

const isMacPlatform = (platform) => /mac|iphone|ipad|ipod/i.test(String(platform ?? ""));

export function shortcutGroups(platform = "") {
  const mac = isMacPlatform(platform);
  const mod = mac ? "⌘" : "Ctrl+";
  const shift = mac ? "⇧" : "Shift+";
  const alt = mac ? "⌥" : "Alt+";
  // macOS keeps ⌘⇧3, ⌘⇧4 and ⌘⇧5 for screenshots, so on a Mac those formats use ⌃⇧.
  const shot = mac ? "⌃⇧" : "Ctrl+Shift+";

  return [
    {
      title: "Move and select",
      items: [
        { label: "Move one cell", keys: "Arrow keys" },
        { label: "Extend selection", keys: `${shift}Arrow keys` },
        { label: "Jump to data edge", keys: `${mod}Arrow keys` },
        { label: "Select to data edge", keys: `${mod}${shift}Arrow keys` },
        { label: "Move right or left", keys: `Tab / ${shift}Tab` },
        { label: "Move up", keys: `${shift}Enter` },
        { label: "Beginning or end of row", keys: "Home / End" },
        { label: "Select to row edge", keys: `${shift}Home / ${shift}End` },
        { label: "Beginning or end of sheet", keys: `${mod}Home / ${mod}End` },
        { label: "Select to sheet corner", keys: `${mod}${shift}Home / ${mod}${shift}End` },
        { label: "Move one screen up or down", keys: "Page Up / Page Down" },
        { label: "Select one screen up or down", keys: `${shift}Page Up / ${shift}Page Down` },
        { label: "Next sheet", keys: mac ? "⌥↓ / ⌘Page Down" : "Alt+↓ / Ctrl+Shift+Page Down" },
        { label: "Previous sheet", keys: mac ? "⌥↑ / ⌘Page Up" : "Alt+↑ / Ctrl+Shift+Page Up" },
        { label: "Select all", keys: `${mod}A` },
        { label: "Select columns", keys: mac ? "⌃Space" : "Ctrl+Space" },
        { label: "Select rows", keys: `${shift}Space` },
      ],
    },
    {
      title: "Edit",
      items: [
        { label: "Edit cell", keys: "Enter / F2" },
        { label: "Cancel edit", keys: "Escape" },
        { label: "Insert line break in cell", keys: `${alt}Enter` },
        { label: "Fill selection with entry", keys: `${mod}Enter` },
        { label: "Cycle reference lock ($A$1)", keys: "F4" },
        { label: "Clear selected cells", keys: "Delete / Backspace" },
        { label: "Undo", keys: `${mod}Z` },
        { label: "Redo", keys: mac ? "⌘⇧Z / ⌘Y" : "Ctrl+Y / Ctrl+Shift+Z" },
        { label: "Paste values only", keys: `${mod}${shift}V` },
        { label: "Fill down", keys: `${mod}D` },
        { label: "Fill right", keys: `${mod}R` },
        { label: "Insert today's date", keys: `${mod};` },
        { label: "Insert the time", keys: `${mod}${shift};` },
        { label: "Insert link", keys: `${mod}K` },
      ],
    },
    {
      title: "Format",
      items: [
        { label: "Bold", keys: `${mod}B` },
        { label: "Italic", keys: `${mod}I` },
        { label: "Underline", keys: `${mod}U` },
        { label: "Strikethrough", keys: mac ? "⌘⇧X" : "Alt+Shift+5" },
        { label: "Align left", keys: `${mod}${shift}L` },
        { label: "Align center", keys: `${mod}${shift}E` },
        { label: "Align right", keys: `${mod}${shift}R` },
        { label: "Number format", keys: `${mod}${shift}1` },
        { label: "Time format", keys: `${mod}${shift}2` },
        { label: "Date format", keys: `${shot}3` },
        { label: "Currency format", keys: `${shot}4` },
        { label: "Percent format", keys: `${shot}5` },
        { label: "Clear formatting", keys: `${mod}\\` },
      ],
    },
    {
      title: "Rows and columns",
      items: [
        { label: "Insert rows or columns", keys: `${mod}${alt}=` },
        { label: "Delete rows or columns", keys: `${mod}${alt}-` },
        { label: "Hide rows", keys: `${mod}${alt}9` },
        { label: "Unhide rows", keys: `${mod}${shift}9` },
        { label: "Hide columns", keys: `${mod}${alt}0` },
        { label: "Unhide columns", keys: `${mod}${shift}0` },
      ],
    },
    {
      title: "Find and tools",
      items: [
        { label: "Find", keys: `${mod}F` },
        { label: "Find and replace", keys: mac ? "⌘⇧H" : "Ctrl+H" },
        { label: "Go to", keys: `${mod}J` },
        { label: "Context menu", keys: `${shift}F10` },
        { label: "Keyboard shortcuts", keys: `${mod}/` },
      ],
    },
  ];
}

export function showShortcutsDialog(ctx) {
  if (!ctx.ensureReadyForAction()) return null;
  const sel = ctx.getSel();
  const handle = openShortcutsDialog({
    name: "sheet",
    groups: shortcutGroups(ctx.platform ?? ctx.win.navigator?.platform ?? ""),
    doc: ctx.doc,
    theme: ctx.chrome.theme,
    container: ctx.chrome.topRoot,
    getReturnFocus: () => ctx.editor.textarea,
    onClose: () => ctx.clearDialog(),
  });
  return ctx.showDialog(sel?.tab ?? "", handle);
}
