import { bevelBox, bevelText } from "../ui/bevel-controls.js";
import { bevelDialog } from "../ui/bevel-dialog.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "../ui/bevel.js";
import { mountDialog } from "./surfaces.js";

// An app's keys, by group: groups is [{ title, items: [{ label, keys }] }], with the keys as the person
// reads them ("⌘B", "Ctrl+B").
export function openShortcutsDialog({ name, groups, doc, theme, container = null, getReturnFocus, onClose }) {
  const shell = bevelDialog({ zIndex: "2147483001", width: "560px", closable: true, titled: true, theme });
  shell.root.setAttribute(`data-${name}-shortcuts`, "");

  const stack = bevelBox("div", ["display:flex", "flex-direction:column", "gap:16px"], { theme });
  for (const group of groups) {
    const section = bevelBox("section", ["display:flex", "flex-direction:column", "gap:6px"], { theme });
    section.setAttribute("data-shortcut-group", group.title);
    const heading = bevelText(
      "h3",
      ["margin:0", `font:600 13px/1.3 ${FONT_SANS}`, `color:${TOKENS.ink}`],
      group.title,
      { theme },
    );
    const list = bevelBox("div", ["display:flex", "flex-direction:column", "gap:4px"], { theme });
    for (const entry of group.items) {
      const row = bevelBox(
        "div",
        [
          "display:flex",
          "align-items:center",
          "justify-content:space-between",
          "gap:12px",
          "padding:4px 8px",
          `background:${TOKENS.sunk}`,
          `border:1px solid ${TOKENS["line-2"]}`,
        ],
        { theme },
      );
      row.setAttribute("data-shortcut-row", "");
      const label = bevelText("span", [`font:400 12.5px/1.35 ${FONT_SANS}`, `color:${TOKENS["ink-2"]}`], entry.label, { theme });
      const keys = bevelText(
        "kbd",
        [
          `font:600 11.5px/1.2 ${FONT_MONO}`,
          "font-variant-numeric:tabular-nums",
          "white-space:nowrap",
          "padding:2px 6px",
          `background:${TOKENS.surface}`,
          `border:1px solid ${TOKENS["line-2"]}`,
          `color:${TOKENS.ink}`,
        ],
        entry.keys,
        { theme },
      );
      keys.setAttribute("data-shortcut-keys", "");
      row.append(label, keys);
      list.append(row);
    }
    section.append(heading, list);
    stack.append(section);
  }
  shell.body.append(stack);
  // The list is longer than a laptop screen: the body takes focus so the arrow keys scroll it.
  shell.body.tabIndex = 0;

  const handle = mountDialog(doc, shell, { name: `${name}-dialog`, title: "Keyboard shortcuts", onCancel: onClose, getReturnFocus, container });
  handle.cancelBtn.focus();
  return handle;
}
