import { bevelBox, bevelButton, bevelSurface, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { set } from "../lib/hostile-css.js";
import { resolveTheme } from "../ui/theme.js";
import { toneOf } from "../ui/theme-parts.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { watchKeyboard } from "./keyboard.js";
import { LAZY_FAIL_MESSAGE, lazyModule } from "./lazy.js";

export const NARROW_MAX = 760;
export const COMPACT_MAX = 960;

// The app's own width picks the layout, so an app in a narrow column acts like one on a phone.
export function layoutFor(width) {
  if (!(width > 0)) return "wide";
  return width < NARROW_MAX ? "narrow" : width < COMPACT_MAX ? "compact" : "wide";
}

// The app's own line to the person: what happened, and up to two things to do about it, each
// { label, run }: show(message, { label, run, secondary, calm, dismiss }).
function buildNotice({ theme, name, tone, sunk }) {
  const warning = tone("danger", TOKENS.ox);
  // On a page with its own colors: a little of its red on its own ground, under its own ink.
  const warningGround = tone("background") && tone("text") ? `color-mix(in srgb, ${warning} 16%, ${tone("background")})` : TOKENS["ox-soft"];
  const text = bevelText("span", ["flex:1 1 auto", `font:500 12.5px/1.4 ${FONT_SANS}`, `color:${TOKENS.ox}`], "", { theme });
  const makeButton = (variant, attr) => {
    let act = null;
    const btn = bevelButton("", { small: true, variant, onClick: () => act?.(), theme });
    btn.setAttribute(attr, "");
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    return {
      btn,
      offer(choice, fallback = "") {
        act = choice?.run ?? choice?.onAction ?? null;
        if (act) btn.setLabel(choice.label || fallback);
        setShown(btn, Boolean(act), "inline-flex");
      },
    };
  };
  const action = makeButton("primary", `data-${name}-notice-action`);
  const secondary = makeButton("default", `data-${name}-notice-secondary`);
  const dismiss = bevelButton("Dismiss", { small: true, variant: "quiet", onClick: () => hide(), theme });
  dismiss.addEventListener("mousedown", (e) => e.preventDefault());
  const bar = bevelSurface("div", [
    "display:none",
    "align-items:center",
    "justify-content:space-between",
    "gap:10px",
    "padding:6px 10px",
    `border:1px solid ${warning}`,
    "box-shadow:none",
  ], { theme });
  bar.setAttribute("role", "alert");
  bar.setAttribute(`data-${name}-notice`, "");
  bar.hidden = true;
  bar.append(text, secondary.btn, action.btn, dismiss);

  // calm is for something that goes on, such as an upload: no warning, not read out with every change, and no button
  // that takes it away, unless dismiss asks for one. onHide is told when it goes away.
  let onHide = null;
  function paint(message, choice) {
    onHide = choice?.onHide ?? null;
    const calm = Boolean(choice?.calm);
    const dismissable = choice?.dismiss ?? !calm;
    bar.setAttribute("role", !calm ? "alert" : dismissable ? "status" : "group");
    set(bar, "background", calm ? sunk : warningGround);
    set(bar, "border-color", calm ? tone("border", TOKENS["line-2"]) : warning);
    set(text, "color", tone("text", calm ? TOKENS.ink : TOKENS.ox));
    setShown(dismiss, dismissable, "inline-flex");
    text.textContent = message;
    action.offer(choice, "Fix");
    secondary.offer(choice?.secondary);
    setShown(bar, message !== "", "flex");
  }
  // With words, only the notice that says them goes away.
  function hide(only) {
    if (only !== undefined && text.textContent !== only) return;
    const told = onHide;
    paint("");
    told?.();
  }
  paint("");

  return { el: bar, show: (message, choice = null) => paint(message, choice), hide };
}

// The frame around an app's work area: a row of menus, a toolbar, the app's own rows and a notice
// line above it, and a strip below it with the app's tabs on one side and its status on the other.
// Each row is a part, built by the builder `parts` holds under its name, and any can be missing. The
// frame keeps what the parts share: the command list, the layout, the notices and the menus.
//   name       names the hosts, the data attributes and the theme parts ("sheet" gives sheet-top)
//   workArea   the app's own element: the frame mounts just above and just below it
//   commands   createCommands()
//   parts      Map of part name to builder. "menus" and "toolbar" (menus.js, toolbar.js) are wired
//              to each other; every other builder is the app's own, or buildStatus (status.js)
//   rows       { top: [names], strips: [names], bottomStart: name, bottomEnd: [names] }. A bottomStart part that
//              says it is `away` stands somewhere else in this layout, and needs no row
//   options    what one part's builder is given beside the shared kit, by part name
//   menus      [{ id, label, items }]: items is a list, or a function giving a list or a promise of
//              one, read each time the menu opens. commands.rows says what a list can hold
//   openMenu   the app's own dropdown, when it has one; else the frame loads Bevel's
//   fallbackAnchor  where a panel hangs when the page has no button for it
//   onKeyboard(up)  given by an app whose page keeps it above a phone's keyboard (keyboard.js): one came up or
//                   went away. The strip below the work is gone as long as it is there
export function createAppFrame({ name, workArea, commands, parts, rows, options = {}, menus = [], openMenu = null, fallbackAnchor = null, getReturnFocus = null, onLayoutChange = null, onKeyboard = null }) {
  const doc = workArea.ownerDocument;
  const win = doc.defaultView;
  const parent = workArea.parentElement ?? doc.body;
  const theme = resolveTheme({ live: true });
  // The page's own colors when it gives a theme, else Bevel's.
  const tone = toneOf(theme);
  // A shade off the background, for the ground that a page or a slide stands on.
  const sunk = tone("background") && tone("text") ? `color-mix(in srgb, ${tone("text")} 6%, ${tone("background")})` : TOKENS.sunk;
  let layout = null;
  let topUI = null;

  const topRoot = bevelBox("div", [
    "display:block",
    "width:100%",
    `color-scheme:${theme.scheme}`,
    `font:13px/1.4 ${FONT_SANS}`,
    `background:${tone("background", TOKENS.ground)}`,
    `color:${tone("text", TOKENS.ink)}`,
  ], { theme });

  const built = new Map();
  const part = (id) => built.get(id) ?? null;
  const build = (id, more) => {
    const made = parts.get(id)?.({ name, doc, win, theme, tone, commands, activeElement: () => topUI?.shadow?.activeElement, ...options[id], ...more });
    if (made) built.set(id, made);
  };

  let ownMenu = null;
  let menuAnchor = null;
  const dropdowns = lazyModule(() => import("../ui/bevel-menu.js"), () => notice.show(LAZY_FAIL_MESSAGE));
  const openDropdown = openMenu ?? (async (menu) => {
    const part = await dropdowns.load();
    if (!part) return false;
    ownMenu ??= part.createMenu({ container: topRoot, theme, getReturnFocus: () => getReturnFocus?.() ?? menuAnchor });
    menuAnchor = menu.anchor;
    return ownMenu.open(menu);
  });
  const after = (value, fn) => (typeof value?.then === "function" ? value.then(fn) : fn(value));

  // A menu is closed before what was chosen in it runs, and what that opens hangs where the menu was.
  let chosenIn = null;
  function topMenuClosed() {
    const bar = part("menus");
    chosenIn = bar?.openButton() ?? null;
    queueMicrotask(() => (chosenIn = null));
    bar?.opened(null);
  }

  // A slow list (one that loads a tool first) gives way to a menu opened after it.
  let asked = 0;
  function openTopMenu(id, btn, { focusFirst = false } = {}) {
    const menu = menus.find((entry) => entry.id === id);
    if (!menu || menu.disabled) return false;
    const mine = ++asked;
    return after(typeof menu.items === "function" ? menu.items() : menu.items, (items) => {
      const shown = items && mine === asked ? commands.rows(items) : [];
      if (!shown.length) return false;
      const opened = openDropdown({
        anchor: btn,
        label: menu.label,
        items: shown,
        focusFirst,
        onStep: (delta) => part("menus")?.step(delta, { fromId: id, open: true }),
        onClose: topMenuClosed,
      });
      return after(opened, (shown) => {
        part("menus")?.opened(shown ? id : null);
        return Boolean(shown);
      });
    });
  }

  // The toolbar first: the menu bar needs to know whether More is there to hold it on a phone.
  build("toolbar", {
    topMenus: parts.has("menus") ? menus : [],
    onTopMenu: openTopMenu,
    onMoreMenu: (items, btn, label) => openDropdown({ anchor: btn, label, items }),
  });
  const toolbar = part("toolbar");
  build("menus", { alone: !toolbar, menus, onOpenMenu: openTopMenu });
  const menubar = part("menus");
  const { top, strips: stripNames = [], bottomStart = null, bottomEnd = [] } = rows;
  for (const id of [...top, bottomStart, ...bottomEnd]) if (id && !built.has(id)) build(id);

  const notice = buildNotice({ theme, name, tone, sunk });
  const strips = new Map(stripNames.map((strip) => [strip, doc.createElement("div")]));
  topRoot.append(...top.map((id) => part(id)?.el).filter(Boolean), ...strips.values(), notice.el);

  const bottomRoot = bevelBox("div", [
    "display:flex",
    "align-items:stretch",
    "justify-content:space-between",
    "gap:8px",
    "min-height:32px",
    "padding:0 8px",
    `color-scheme:${theme.scheme}`,
    `background:${tone("background", TOKENS.ground)}`,
    `border-top:1px solid ${tone("border", TOKENS["line-2"])}`,
    `font:12px/1.3 ${FONT_SANS}`,
    `color:${tone("text", TOKENS.ink)}`,
  ], { theme });

  // Who else is here, once a live room is on.
  const roomChipSlot = bevelBox("div", ["display:none", "align-items:center"], { theme });
  roomChipSlot.setAttribute(`data-${name}-room-slot`, "");

  const start = part(bottomStart);
  const ends = bottomEnd.map(part).filter(Boolean);
  const bottomRight = bevelBox("div", ["display:inline-flex", "align-items:center", "gap:8px", "flex:none"], { theme });
  bottomRight.append(roomChipSlot, ...ends.map((made) => made.el));
  if (start) bottomRoot.append(start.el);
  else set(bottomRight, "margin-inline-start", "auto");
  bottomRoot.append(bottomRight);

  const keyboard = onKeyboard && watchKeyboard({ column: parent, onChange: (up) => (showBottom(), onKeyboard(up)) });
  function showBottom() {
    setShown(bottomRoot, !keyboard?.up && Boolean((start && !start.away) || ends.length || roomChipSlot.firstChild), "flex");
  }
  function setRoomChip(el = null) {
    roomChipSlot.replaceChildren(...(el ? [el] : []));
    setShown(roomChipSlot, Boolean(el), "inline-flex");
    showBottom();
  }
  setRoomChip();

  const attributes = { "sap-ignore": "" };
  topUI = mountEditorUI({ name: `${name}-top`, content: topRoot, parent, before: workArea, attributes });
  const bottomUI = mountEditorUI({ name: `${name}-bottom`, content: bottomRoot, parent, before: workArea.nextSibling, attributes });
  const menubarUI = menubar?.mount() ?? null;
  // The row a phone's tools can have at its bottom edge. Elsewhere they stand where the rows say.
  const lowRow = toolbar?.narrowPlace === "bottom" ? bevelBox("div", ["display:none", `color-scheme:${theme.scheme}`, `background:${tone("background", TOKENS.ground)}`, "padding-bottom:env(safe-area-inset-bottom)"], { theme }) : null;
  const lowUI = lowRow && mountEditorUI({ name: `${name}-tools`, content: lowRow, parent, before: bottomUI.host.nextSibling, attributes });
  const toolbarNext = toolbar?.el.nextSibling;
  function placeToolbar(phone) {
    if (!lowRow) return;
    if (phone) lowRow.append(toolbar.el);
    else topRoot.insertBefore(toolbar.el, toolbarNext);
    setShown(lowRow, phone);
  }

  const laidOut = [...built].filter(([id]) => id !== "menus").map(([, made]) => made);

  function applyLayout(next, notify = true) {
    if (next === layout) {
      toolbar?.fold();
      return;
    }
    layout = next;
    // A phone has no room for both, so its More button opens the menus.
    menubar?.setShown(layout !== "narrow" || !toolbar);
    placeToolbar(layout === "narrow");
    for (const made of laidOut) made.setLayout?.(layout);
    showBottom();
    if (notify) onLayoutChange?.(layout);
  }

  const widthNow = () => layoutFor(parent.clientWidth || win.innerWidth || 0);
  const measure = () => applyLayout(widthNow());
  const Observer = win.ResizeObserver;
  const resizeWatch = typeof Observer === "function" ? new Observer(measure) : null;
  if (resizeWatch) resizeWatch.observe(parent);
  else win.addEventListener("resize", measure);
  applyLayout(widthNow(), false);
  // The bar's width is known once its fonts load; fold again then.
  doc.fonts?.ready?.then?.(() => layout && toolbar?.fold());

  const stopCommands = commands.onChange((id, what) => {
    for (const made of laidOut) made.commandChanged?.(id, what);
  });

  return {
    theme,
    tone,
    sunk,
    doc,
    part,
    strip: (strip) => strips.get(strip),
    topRoot,
    bottomRoot,
    topHost: topUI.host,
    bottomHost: bottomUI.host,
    lowRoot: lowRow,
    topShadow: topUI.shadow,
    bottomShadow: bottomUI.shadow,
    notice,
    roomChipSlot,
    setRoomChip,
    // The app's dropdown, for a tool that opens a menu and for a right click: { anchor, items } or { x, y, items }.
    openMenu: ({ items, ...menu }) => openDropdown({ ...menu, items: commands.rows(items) }),
    // One of the app's menus by its id, from its name in the bar, or from More on a phone.
    openTop: (id, how) => openTopMenu(id, (layout !== "narrow" || !toolbar ? menubar?.buttonOf(id) : null) ?? toolbar?.more ?? topRoot, how),
    layout: () => layout,
    setLayout: (next) => applyLayout(next),
    // Where a command's menu or panel hangs: its button, the open menu's name, More, or the app's own place.
    anchorFor: (id) =>
      toolbar?.button(id) ??
      (layout !== "narrow" || !toolbar ? (menubar?.openButton() ?? chosenIn) : null) ??
      (toolbar?.more.hidden ? null : toolbar?.more) ??
      fallbackAnchor?.() ??
      topRoot,
    dispose() {
      asked += 1;
      stopCommands();
      resizeWatch?.disconnect();
      win.removeEventListener("resize", measure);
      keyboard?.dispose();
      for (const made of built.values()) made.dispose?.();
      ownMenu?.dispose();
      topUI.remove();
      bottomUI.remove();
      lowUI?.remove();
      menubarUI?.remove();
    },
  };
}
