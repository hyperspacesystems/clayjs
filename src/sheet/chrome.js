import { createCommands } from "../appkit/commands.js";
import { createAppFrame } from "../appkit/frame.js";
import { sheetParts } from "./parts/kit.js";

export { COMPACT_MAX, NARROW_MAX, layoutFor } from "../appkit/frame.js";

// The frame around the grid, on the app kit (appkit/frame.js). The menus, toolbar, formula bar,
// tabs and status line are plugins of their own (parts/), and any of them can be missing. This
// file is what Sheet adds to the shared frame: which rows it has, and the names the rest of the
// sheet calls them by. `menus` are the menu bar's menus, each with the items it lists when opened.
// `activeAnchor` gives the active cell, where a panel hangs when the page has no button for it.
export function createChrome({
  scrollBox,
  commands = {},
  menus = [],
  openMenu,
  onSelectTab,
  onTabMenu,
  onMoveTab,
  onHiddenTabs,
  onRenameTab,
  onRenameTabStart,
  onGoTo,
  onCancelGoTo,
  onCommit,
  onCancel,
  onQuickKey,
  onLayoutChange,
  activeAnchor,
} = {}) {
  const list = createCommands();
  for (const [id, fn] of Object.entries(commands)) list.set(id, fn);
  const frame = createAppFrame({
    name: "sheet",
    workArea: scrollBox,
    commands: list,
    parts: sheetParts,
    rows: { top: ["menus", "toolbar", "formulaBar"], strips: ["find"], bottomStart: "tabs", bottomEnd: ["status"] },
    options: {
      formulaBar: { onGoTo, onCancelGoTo, onCommit, onCancel, onQuickKey },
      tabs: { onSelectTab, onTabMenu, onMoveTab, onHiddenTabs, onRenameTab, onRenameTabStart },
    },
    menus,
    openMenu,
    fallbackAnchor: activeAnchor,
    onLayoutChange,
  });
  const toolbar = frame.part("toolbar");
  const formulaBar = frame.part("formulaBar");
  const tabs = frame.part("tabs");
  const status = frame.part("status");

  return {
    theme: frame.theme,
    has: (part) => frame.part(part) !== null,
    topRoot: frame.topRoot,
    topHost: frame.topHost,
    bottomHost: frame.bottomHost,
    topShadow: frame.topShadow,
    bottomShadow: frame.bottomShadow,
    // The editor writes every edit to both of its fields. With no formula bar the second one is
    // never on the page.
    formulaInput: formulaBar?.input ?? frame.doc.createElement("textarea"),
    nameBox: formulaBar?.nameBox ?? null,
    findSlot: frame.strip("find"),
    noticeBar: frame.notice.el,
    tabStrip: tabs?.el ?? null,
    statusText: status?.el ?? null,
    roomChipSlot: frame.roomChipSlot,
    setRoomChip: frame.setRoomChip,
    setRoomMenu: (items) => toolbar?.setMoreItems(items),
    showNotice: frame.notice.show,
    hideNotice: frame.notice.hide,
    setEditing(editing) {
      formulaBar?.setEditing(editing);
      toolbar?.setEditing(editing);
    },
    layout: frame.layout,
    setLayout: frame.setLayout,
    docked: () => formulaBar?.docked() ?? false,
    setTouch: (next) => formulaBar?.setTouch(next),
    setCoord: (area) => formulaBar?.setCoord(area),
    setStatus: (text, short) => status?.set(text, short),
    focusNameBox: () => formulaBar?.focusNameBox(),
    setButtonPressed: list.setChecked,
    setButtonText: (id, text, label) => toolbar?.setValue(id, text, label),
    setButtonColor: (id, color) => toolbar?.setColor(id, color),
    setAlignIcon: (align) => toolbar?.setAlign(align),
    getButton: frame.anchorFor,
    menubar: frame.part("menus")?.menubar ?? null,
    setFormulaBarShown: (shown) => formulaBar?.setWanted(shown),
    isOn: list.isChecked,
    can: list.can,
    run: list.run,
    mountTabRename: (tabId, buildInput) => tabs?.mountRename(tabId, buildInput) ?? null,
    startRenameTab: (tabId) => onRenameTabStart?.(tabId),
    commitRename: () => tabs?.commitRename() ?? false,
    renderTabs: (shown, activeId, hidden) => tabs?.render(shown, activeId, hidden),
    registerCommand: list.set,
    registerDoubleCommand: list.setDouble,
    dispose: frame.dispose,
  };
}
