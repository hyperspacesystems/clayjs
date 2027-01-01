import { createMenubar } from "../ui/bevel-menubar.js";

// An app's menu bar, built on the shared Bevel menu bar. A page places it with [clay-menubar-slot],
// beside the file's title; without a slot it sits as the first row above the toolbar.
// `alone`: with no toolbar there is no More button to hold the menus on a phone, so the bar stays
// and scrolls sideways.
export const buildMenus = ({ doc, theme, tone, name, alone, menus, onOpenMenu, label = "Menus" }) =>
  createMenubar({
    doc,
    menus,
    theme,
    tone,
    label,
    scrollable: Boolean(alone),
    partName: `${name}.menu`,
    barAttr: `data-${name}-menubar`,
    uiName: `${name}-menubar`,
    onOpenMenu,
  });
