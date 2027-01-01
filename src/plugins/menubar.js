// The menubar plugin: a top application menu bar (File, Edit, View...) mounted in
// [clay-menubar-slot], or at the top of document.body when the page has no slot.
// Everything it draws lives inside clay="editor-ui", so nothing enters saved HTML,
// live-sync frames, dirty checks, undo history, or print output.
import { mode as startMode } from "../core/is-edit-mode.js";
import { readItems } from "../appkit/menu-items.js";
import { createMenubar } from "../ui/bevel-menubar.js";
import { resolveTheme } from "../ui/theme.js";
import { themed } from "../ui/theme-parts.js";

const currentMode = () =>
  window.clay && typeof window.clay.mode === "string" ? window.clay.mode : startMode;

export const isEditingMode = () => {
  const m = currentMode();
  return m === "edit" || m === "draft";
};

function idOf(menu) {
  if (!menu || typeof menu !== "object") return "";
  if (menu.id != null && String(menu.id) !== "") return String(menu.id);
  return menu.label != null ? String(menu.label) : "";
}

const cleaned = (menus) => menus.filter((menu) => menu && typeof menu === "object" && menu.label).map((menu) => ({ ...menu }));

function createMenubarController(doc = document) {
  let definitions = []; // the page's own menus, and those that other scripts added
  let own = []; // those of the app whose kit draws the bar
  const places = new WeakMap(); // a menu -> the menu of the app that it stands before
  let barLabel = "Menu bar";
  let barEditOnly = false;
  let bar = null;
  let ui = null;
  let dropdown = null;
  let menuModulePromise = null;
  let activeMenuId = null;
  let openedFrom = null;
  let openSeq = 0;
  let kit = null;

  const slotEditOnly = () =>
    doc.querySelector?.("[clay-menubar-slot]")?.getAttribute("clay-menubar-slot")?.trim() === "edit";

  const isNamed = (menu, name) => idOf(menu) === name || menu.label === name;
  const isCovered = (menu) => own.some((entry) => idOf(entry) === idOf(menu) || entry.label === menu.label);
  function allMenus() {
    const all = [...own];
    for (const menu of definitions.filter((one) => !isCovered(one))) {
      const at = places.has(menu) ? all.findIndex((entry) => isNamed(entry, places.get(menu))) : -1;
      all.splice(at === -1 ? all.length : at, 0, menu);
    }
    return all;
  }
  function visibleMenus() {
    const editing = isEditingMode();
    if (slotEditOnly() && !editing) return [];
    return allMenus().filter((menu) => editing || !(menu.editOnly || (barEditOnly && !own.includes(menu))));
  }

  function loadMenuModule() {
    menuModulePromise ??= import("../ui/bevel-menu.js");
    return menuModulePromise;
  }

  // While an app's kit is on the page (app-kit.js), it draws these menus with its tools, so there is one bar:
  //   draw(menus)   the menus to show now, each with its id, label, disabled and items. The kit asks a disabled that is
  //                 a function, and asks it again when it refreshes
  //   open(id), close(), embedded
  // menus are the app's. They stand before the others, in place of one with the same name, and go with the kit:
  // set(), clear() and removeMenu() are for the others alone. Returns what gives the bar back.
  function drawnBy(next, menus = []) {
    removeBar();
    kit = next;
    own = cleaned(menus);
    definitions.forEach(sayCovered);
    refresh();
    return () => {
      if (kit !== next) return;
      kit = null;
      own = [];
      refresh();
    };
  }

  function close() {
    if (kit) return void kit.close();
    openSeq += 1;
    activeMenuId = null;
    dropdown?.close({ restoreFocus: false });
    bar?.opened(null);
  }

  async function handleOpen(id, anchor, { focusFirst = false } = {}) {
    const menus = visibleMenus();
    const def = menus.find((entry) => idOf(entry) === id);
    if (!def) return false;
    const isDisabled = typeof def.disabled === "function" ? Boolean(def.disabled()) : Boolean(def.disabled);
    if (isDisabled) return false;

    if (dropdown?.isOpen && activeMenuId === id) {
      close();
      anchor?.focus?.();
      return false;
    }

    const seq = ++openSeq;
    const { createMenu } = await loadMenuModule();
    if (seq !== openSeq || !ui) return false;

    const items = readItems(def.items, { ctx: { anchor, menu: id }, editing: isEditingMode() });
    if (!items.length) {
      close();
      return false;
    }

    dropdown ??= createMenu({
      container: ui.shadow,
      theme: resolveTheme({ live: true }),
      getReturnFocus: () => bar?.buttonOf(openedFrom.id) ?? openedFrom.anchor ?? null,
    });
    openedFrom = { id, anchor };

    activeMenuId = id;
    const opened = dropdown.open({
      anchor,
      label: String(def.label),
      items,
      focusFirst,
      onStep: (delta) => bar?.step(delta, { fromId: id, open: true }),
      onClose: () => {
        if (activeMenuId === id) {
          activeMenuId = null;
          bar?.opened(null);
        }
      },
    });
    bar?.opened(opened ? id : null);
    if (!opened) activeMenuId = null;
    return Boolean(opened);
  }

  function ensureMounted() {
    if (bar && ui?.host?.isConnected) return;
    if (bar) {
      bar.dispose();
      bar = null;
      ui = null;
      dropdown = null;
    }
    for (const stale of doc.querySelectorAll?.('clay-editor-ui[data-clay-ui="menubar"]') ?? []) {
      stale.remove();
    }
    const theme = resolveTheme({ live: true });
    const tone = (name, fallback) => (themed(theme) && theme.tokens[name]) || fallback;
    bar = createMenubar({
      doc,
      menus: [],
      theme,
      tone,
      label: barLabel,
      scrollable: true,
      uiName: "menubar",
      onOpenMenu: (id, btn, opts) => {
        handleOpen(id, btn, opts);
      },
    });
    ui = bar.mount({ parent: doc.body, before: doc.body?.firstChild ?? null });
  }

  function removeBar() {
    close();
    dropdown?.dispose();
    bar?.dispose();
    dropdown = bar = ui = null;
  }

  function refresh() {
    close();
    const shown = visibleMenus().map((entry) => ({ id: idOf(entry), label: String(entry.label), disabled: typeof entry.disabled === "function" && !kit ? Boolean(entry.disabled()) : entry.disabled, items: entry.items }));
    if (kit) return void kit.draw(shown);
    if (!definitions.length) return removeBar();
    ensureMounted();
    bar.setLabel(barLabel);
    bar.setMenus(shown);
    bar.setShown(shown.length > 0);
  }

  function sayCovered(menu) {
    if (isCovered(menu)) console.warn(`clay.menubar: "${menu.label}" conflicts with an app menu, so the app's own menu is shown instead while the app is on the page`);
  }

  function set(menus = [], options = {}) {
    if (!Array.isArray(menus)) throw new TypeError("clay.menubar.set: pass an array of menus");
    if (options && typeof options === "object") {
      if (options.label != null) barLabel = String(options.label);
      if ("editOnly" in options) barEditOnly = Boolean(options.editOnly);
    }
    definitions = cleaned(menus);
    definitions.forEach(sayCovered);
    refresh();
    return api;
  }

  function addMenu(menu, { before = null } = {}) {
    if (!menu || typeof menu !== "object" || !menu.label) {
      throw new TypeError("clay.menubar.addMenu: pass a menu object with a label");
    }
    const id = idOf(menu);
    const copy = { ...menu };
    sayCovered(copy);
    if (before != null) places.set(copy, before);
    const existing = definitions.findIndex((entry) => idOf(entry) === id);
    if (existing !== -1) {
      definitions[existing] = copy;
    } else if (before != null) {
      const target = definitions.findIndex((entry) => isNamed(entry, before));
      if (target === -1) definitions.push(copy);
      else definitions.splice(target, 0, copy);
    } else {
      definitions.push(copy);
    }
    refresh();
    return api;
  }

  function removeMenu(id) {
    const key = String(id ?? "");
    const next = definitions.filter((entry) => !isNamed(entry, key));
    if (next.length !== definitions.length) {
      definitions = next;
      refresh();
    }
    return api;
  }

  function clear() {
    definitions = [];
    barEditOnly = false;
    refresh();
    return api;
  }

  async function open(id) {
    const key = String(id ?? "");
    const target = visibleMenus().find((entry) => isNamed(entry, key));
    if (!target || !(kit ?? bar)) return false;
    const menuId = idOf(target);
    if (kit) return kit.open(menuId);
    const btn = bar.buttonOf(menuId);
    if (!btn) return false;
    return handleOpen(menuId, btn, { focusFirst: true });
  }

  doc.addEventListener("clay:modechange", () => {
    if (definitions.length || own.length) refresh();
  });
  doc.addEventListener("clay:sync-applied", () => {
    if (!kit && definitions.length && !ui?.host?.isConnected) refresh();
  });

  const api = {
    set,
    addMenu,
    removeMenu,
    open,
    close,
    clear,
    get embedded() {
      return (kit ?? bar)?.embedded ?? Boolean(doc.querySelector?.("[clay-menubar-slot]"));
    },
  };

  return { api, drawnBy };
}

const controller = createMenubarController();
export const menubar = controller.api;
export const drawnBy = controller.drawnBy;
export default menubar;
