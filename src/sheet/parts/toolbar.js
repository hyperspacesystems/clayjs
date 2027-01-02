import { line } from "../../appkit/icons.js";
import { buildToolbar } from "../../appkit/toolbar.js";
import { sheetParts } from "./kit.js";

// Sheet's own drawings; Undo, Bold and the other tools every app shares are in appkit/icons.js.
const ICONS = {
  paint: line('<rect x="4" y="4" width="13" height="5" rx="1"/><path d="M17 6.5h2a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-7a1 1 0 0 0-1 1v1.5"/><rect x="9.5" y="14" width="3" height="6" rx="1"/>'),
  currency: line('<path d="M12 3.5v17"/><path d="M15.8 7.5c-.5-1.3-1.9-2-3.8-2-2.2 0-3.7 1.1-3.7 2.6 0 3.3 7.7 2.1 7.7 5.6 0 1.6-1.6 2.8-4 2.8-2 0-3.5-.8-4-2.2"/>'),
  percent: line('<path d="M18 6 6 18"/><circle cx="7.5" cy="7.5" r="2"/><circle cx="16.5" cy="16.5" r="2"/>'),
  decLess: line('<circle cx="4.5" cy="13.5" r="1.1" fill="currentColor" stroke="none"/><rect x="8" y="4" width="7.5" height="11" rx="3.75"/><path d="M19.5 19.5H9m0 0 2.5-2.5M9 19.5l2.5 2.5"/>'),
  decMore: line('<circle cx="2.8" cy="13.5" r="1.1" fill="currentColor" stroke="none"/><rect x="5.5" y="4" width="6.5" height="11" rx="3.25"/><rect x="14" y="4" width="6.5" height="11" rx="3.25"/><path d="M8 19.5h11.5m0 0L17 17m2.5 2.5L17 22"/>'),
  borders: line('<rect x="4.5" y="4.5" width="15" height="15"/><path d="M12 4.5v15M4.5 12h15"/>'),
  merge: line('<rect x="3.5" y="5" width="17" height="14" rx="1.2"/><path d="M6.8 12h3.7m0 0-1.9-1.9M10.5 12l-1.9 1.9M17.2 12h-3.7m0 0 1.9-1.9M13.5 12l1.9 1.9"/>'),
  wrap: line('<path d="M4 6.5h16M4 12h11.5a3 3 0 0 1 0 6H12m0 0 2-2m-2 2 2 2M4 17.5h4.5"/>'),
  rotate: line('<path d="M6 18 18 6m0 0h-4.5M18 6v4.5M6.5 12.5l1-5.5 4.5 3.3"/>'),
  filter: line('<path d="M4 5.5h16l-6.2 7v5l-3.6 1.8v-6.8L4 5.5Z"/>'),
  sort: line('<path d="M7 5v14m0 0-3-3m3 3 3-3M13.5 6.5h6.5M13.5 11h4.5M13.5 15.5h2.8"/>'),
  checkbox: line('<rect x="4.5" y="4.5" width="15" height="15" rx="2"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/>'),
  chart: line('<path d="M4 19.5h16M7.5 19.5V12M12 19.5V6M16.5 19.5v-5.5"/>'),
  addRow: line('<rect x="3.5" y="12.5" width="17" height="6.5" rx="1"/><path d="M12 4.5v5.5M9.2 7.2h5.6"/>'),
};
const ALIGNS = { left: "align-left", center: "align-center", right: "align-right" };

// Undo, Redo, Bold, Italic and Strikethrough have the drawings every app shares. A minWidth keeps a
// button from jumping as the active cell changes.
const GROUPS = [
  { name: "history", tools: [
    { command: "undo", label: "Undo" },
    { command: "redo", label: "Redo" },
    { command: "paint-format", label: "Paint format", icon: ICONS.paint },
  ] },
  { name: "number", tools: [
    { command: "number-format", label: "Number format", kind: "value", value: "Automatic", narrowValue: "$%", minWidth: "84px" },
    { command: "currency", label: "Format as currency", icon: ICONS.currency },
    { command: "percent", label: "Format as percent", icon: ICONS.percent },
    { command: "decimals-less", label: "Fewer decimal places", icon: ICONS.decLess },
    { command: "decimals-more", label: "More decimal places", icon: ICONS.decMore },
  ] },
  { name: "font", tools: [
    { command: "font-family", label: "Font", kind: "value", value: "Default", minWidth: "84px" },
    { command: "font-size", label: "Font size", kind: "value", value: "10", minWidth: "40px" },
  ] },
  { name: "text", tools: [
    { command: "bold", label: "Bold" },
    { command: "italic", label: "Italic" },
    { command: "strikethrough", label: "Strikethrough" },
    { command: "text-color", label: "Text color", kind: "menu" },
    // An empty fill shows as an outlined bar, not the ink.
    { command: "fill-color", label: "Fill color", kind: "menu", emptyColor: "transparent" },
  ] },
  { name: "cell", tools: [
    { command: "borders", label: "Borders", kind: "menu", icon: ICONS.borders },
    { command: "merge", label: "Merge cells", icon: ICONS.merge },
    { command: "align", label: "Align", kind: "menu", icon: ALIGNS.left },
    { command: "wrap", label: "Text wrapping", icon: ICONS.wrap },
    { command: "rotate", label: "Text rotation", kind: "menu", icon: ICONS.rotate },
  ] },
  { name: "data", tools: [
    { command: "filter", label: "Filter", icon: ICONS.filter },
    { command: "sort", label: "Sort", kind: "menu", icon: ICONS.sort },
    { command: "checkbox", label: "Insert checkbox", icon: ICONS.checkbox },
    { command: "chart", label: "Insert chart", icon: ICONS.chart },
    { command: "find", label: "Find and replace", icon: "search" },
    { command: "insert-row", label: "Insert row", icon: ICONS.addRow, narrowOnly: true },
  ] },
];

const PHONE_ORDER = ["undo", "bold", "number-format", "filter", "insert-row"];
// When the bar is too narrow, tools move into More in this order: the least used first.
const FOLD_ORDER = [
  "find", "chart", "checkbox", "sort", "filter", "rotate", "wrap", "merge", "decimals-more", "decimals-less",
  "strikethrough", "paint-format", "borders", "align", "percent", "currency", "fill-color", "text-color",
  "font-family", "font-size", "italic", "redo",
];

const TOOLBAR = { label: "Formatting and sheet tools", groups: GROUPS, foldOrder: FOLD_ORDER, narrowOrder: PHONE_ORDER };

sheetParts.set("toolbar", (kit) => {
  const bar = buildToolbar({ ...kit, spec: TOOLBAR });
  return {
    ...bar,
    // The align tool shows the active cell's alignment.
    setAlign: (align) => bar.setIcon("align", ALIGNS[align] ?? ALIGNS.left),
  };
});
