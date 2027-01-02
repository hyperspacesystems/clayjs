// The app-kit plugin: the menus, toolbar, page list, status line, panels and dialogs of Sheet and Slides, for any
// app. One call, clay.appKit.mount({ ... }), says what the app has, and the kit draws it around the app's own
// element. Everything it draws is inside clay="editor-ui", so a save never sees it.
//
// What can change (disabled, checked, value, icon, status, the list's items and its current one) is a value, or a
// function that the kit asks again after everything of the app that it ran, after a sync, and when the app calls
// refresh(). So the app's own state is the only one, and onRefresh is where the app draws its own part of it.
import { createCommands } from "../appkit/commands.js";
import { contentBox, fieldsIn, fillFields, focusedIn, focusFirst, tellOfMoves, valuesOf } from "../appkit/content.js";
import { createAppFrame } from "../appkit/frame.js";
import { ICONS } from "../appkit/icons.js";
import { isComposing, isMacPlatform, KEY_NAMES, keysHere, parseChord } from "../appkit/keys.js";
import { givenTo, readItems } from "../appkit/menu-items.js";
import { pageCss } from "../ui/page-css.js";
import { createSlips, meant } from "../appkit/slips.js";
import { letGo } from "../dom/active-element.js";
import { set } from "../lib/hostile-css.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { bevelBox, bevelText, setShown } from "../ui/bevel-controls.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { standsAnything } from "../ui/standing.js";
import { resolveTheme } from "../ui/theme.js";
import { drawnBy, isEditingMode } from "./menubar.js";

console.info('clayjs: "app-kit" is not released yet');

const NAMES = {
  it: ["id", "workArea", "commands", "menus", "toolbar", "list", "strips", "status", "listenKeys", "signal", "onRefresh", "onLayoutChange"],
  command: ["label", "icon", "keys", "run", "items", "disabled", "checked", "value", "editOnly", "inFields"],
  toolbar: ["label", "groups", "foldOrder", "narrowTools", "narrowPlace"],
  menu: ["id", "label", "items", "disabled", "editOnly"],
  item: ["id", "label", "run", "items", "disabled", "checked", "danger", "font", "editOnly", "keys", "detail", "onSelect"],
  list: ["place", "label", "entries", "current", "onSelect", "onMove", "onAdd", "addLabel", "entryMenu"],
  page: ["id", "label", "detail"],
  strip: ["id", "content", "editOnly"],
  status: ["text", "short"],
  notice: ["type", "actions"],
  action: ["label", "run"],
  openMenu: ["command", "anchor", "x", "y", "label", "items"],
  openPanel: ["command", "anchor", "title", "content", "width", "place", "onClose"],
  openDialog: ["title", "content", "values", "width", "confirmLabel", "danger", "validate", "signal"],
};
const FIELDS = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
// What Enter and Space press when it has the focus.
const PRESSED = "button, a[href], summary, [role='button'], [role='tab'], [role^='menuitem']";
// What has the keys to itself while it is open.
const OVER = "dialog, [role='dialog'], [role='alertdialog'], [role='menu']";
const TOUCHES = ["pointerdown", "keydown", "click"];
// Where Enter sends a form.
const ENTERED = "input:not([type='button'], [type='submit'], [type='reset'], [type='image'], [type='file'], [type='color'])";
const NARROW_TOOLS = 4;
const DRAG = 4; // pixels from where the press began
// ClayJS has these itself while somebody edits: to save, and to go between editing and reading.
const isTaken = ({ key, mod, ctrl, shift, alt }) => (mod || (ctrl && !isMacPlatform())) && !alt && (key === "s" || (key === "e" && shift));

const answer = (value, ...given) => (typeof value === "function" ? value(...given) : value);

const apps = []; // those on the page, in the order they came: { name, hasMenus, hasBar, takeBar, leaveBar, holds, unmount }
let pressed = null; // the id of the app somebody pressed in last

// The app that an event happened in, from the inside out, as one can stand in the element around another.
function appAt(event) {
  for (const el of event.composedPath()) for (const app of apps) if (app.holds(el)) return app;
  return null;
}

// The page has one menu bar. It is for the first app that has menus. While none has any, the first app draws in it what
// other scripts added.
const barOwner = () => apps.find(({ hasMenus }) => hasMenus) ?? apps[0];
function giveBar() {
  const owner = barOwner();
  for (const app of apps) if (app !== owner && app.hasBar) app.leaveBar();
  if (owner && !owner.hasBar) owner.takeBar();
}

async function mount(options = {}) {
  const { id: name, workArea, toolbar = null, list = null, status = null, listenKeys = true, signal = null, onRefresh = null, onLayoutChange = null } = givenTo(options);
  if (!/^[a-z][a-z0-9-]*$/.test(name ?? "")) throw new TypeError('clay.appKit.mount: pass an id of lowercase letters, such as "reading-list"');
  // An element that a sync or the app itself replaced is found again by its id.
  const findArea = () => {
    const el = typeof workArea === "string" ? document.querySelector(workArea) : workArea?.isConnected || !workArea?.id ? workArea : document.getElementById(workArea.id);
    return el?.isConnected && el !== document.body ? el : null;
  };
  if (!findArea()) throw new TypeError("clay.appKit.mount: pass workArea, the element the tools go above, or a selector that finds it");
  if (signal !== null && typeof signal.addEventListener !== "function") throw new TypeError("clay.appKit.mount: pass the signal of an AbortController, controller.signal");

  const doc = document;
  const slips = createSlips("clay.appKit");
  const specs = Object.fromEntries(Object.entries(options.commands ?? {}).filter(([id, spec]) => spec || slips.say(`the command "${id}" is empty`)).map(([id, spec]) => [id, givenTo(spec)]));
  const ids = Object.keys(specs);
  const menus = slips.listOf(options.menus, "menus");
  const strips = slips.listOf(options.strips, "strips").map((strip) => (typeof strip === "string" ? { id: strip } : strip));
  function known(id, where, call) {
    if (Object.hasOwn(specs, id)) return true;
    slips.say(`${where} names the command "${id}", which commands does not have${meant(id, ids)}`, call);
    return false;
  }
  function checkItems(items, call) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (typeof item === "string" || item?.command) known(item.command ?? item, "a menu", call);
      else if (item && !item.type) {
        const where = `the item "${item.label}"`;
        slips.names(item, NAMES.item, where, call);
        if (item.keys) slips.say(`${where} shows keys that nothing listens to; make it a command, and its keys run`, call);
        checkItems(item.items, call);
      }
    }
  }
  slips.names(options, NAMES.it, "it");
  slips.names(toolbar, NAMES.toolbar, "toolbar");
  if (toolbar) slips.oneOf(toolbar.narrowPlace ?? "top", ["top", "bottom"], "toolbar.narrowPlace");
  slips.names(list, NAMES.list, "list");
  if (list) slips.oneOf(list.place ?? "side", ["side", "bottom"], "list.place");
  for (const strip of strips) slips.names(strip, NAMES.strip, `the strip "${strip.id}"`);
  for (const menu of menus) {
    slips.names(menu, NAMES.menu, `the menu "${menu?.label}"`);
    checkItems(menu?.items);
  }
  for (const [id, spec] of Object.entries(specs)) {
    slips.names(spec, NAMES.command, `the command "${id}"`);
    if (!spec.run && !spec.items) slips.say(`the command "${id}" has no run`);
    checkItems(spec.items);
    for (const keys of keysHere(spec.keys, isMacPlatform())) {
      const { unknown, ...chord } = parseChord(keys);
      if (isTaken(chord)) slips.say(`the command "${id}" has the keys "${keys}", which ClayJS has itself (to save, or to change to reading), so they do not run it`);
      if (unknown !== undefined) slips.say(`the command "${id}" has the keys "${keys}", and "${unknown}" is no key${meant(unknown, KEY_NAMES)}`);
    }
  }

  // A width is a number of pixels, also when somebody writes it as "320px".
  function pixels(width, usual, call) {
    const wide = /^\s*[\d.]+(?:px)?\s*$/.test(width) ? parseFloat(width) : 0;
    if (wide > 0) return wide;
    if (width !== undefined) slips.say(`width is "${width}" but must be a number of pixels`, call);
    return usual;
  }

  const failed = new Set();
  // What the app answers about its own state. It can throw, as a list of no books has no first one: then that
  // part is empty, and the rest of the app stays. So it is with an answer that comes later.
  function ask(value, what, fallback) {
    try {
      const said = answer(value) ?? fallback;
      if (typeof said?.then !== "function") return said;
      slips.say(`${what} is a promise, which the kit does not wait for; keep the answer in a variable, and call refresh() when it is there`);
      return fallback;
    } catch (error) {
      if (!failed.has(what)) console.error(`clay.appKit: ${what} did not answer`, error);
      failed.add(what);
      return fallback;
    }
  }
  // Everything of the app that the kit runs goes through here, so what the app changed is on the screen after it.
  function called(fn, ...given) {
    let done = null;
    try {
      done = fn?.(...given);
    } finally {
      look();
    }
    return typeof done?.then === "function" ? Promise.resolve(done).finally(look) : done;
  }
  // The same for what the app is told of something that has happened already.
  function tell(fn, what, ...given) {
    try {
      called(fn, ...given);
    } catch (error) {
      console.error(`clay.appKit: ${what} threw an error, so the kit continued without it`, error);
    }
  }
  // The app's answer is not lost when the kit cannot draw what came of it.
  let pressing = false;
  function look() {
    try {
      refresh();
    } catch (error) {
      console.error("clay.appKit: the app could not be drawn again", error);
    }
  }

  // A press that closes a panel is also one on what is under it. An app that draws its page anew would take that away
  // before it is told of the click, so the kit looks again when the press is over.
  function lookAfterPress(begin) {
    const win = doc.defaultView;
    // A right click on a Mac has no end of its own.
    const ends = ["click", "pointerup", "pointercancel", "contextmenu", "pointermove"];
    let timer = 0;
    function onEnd({ type, clientX, clientY }) {
      // A press that moves is a drag, which the app draws as it goes.
      if (type === "pointermove") return void (Math.hypot(clientX - begin.clientX, clientY - begin.clientY) > DRAG && done());
      win.clearTimeout(timer);
      // What the app does at the click can draw the page: the press has found what is under it by then.
      pressing = type === "pointerup";
      // A finger that goes up sends its click a moment later, and a press that became a drag sends none.
      timer = win.setTimeout(done, type === "pointerup" ? 400 : 0);
    }
    function done() {
      for (const type of ends) win.removeEventListener(type, onEnd, true);
      pressing = false;
      look();
    }
    pressing = true;
    for (const type of ends) win.addEventListener(type, onEnd, true);
  }

  const away = (id) => Boolean(specs[id].editOnly) && !isEditingMode();
  const ofCommand = (id, what, fallback) => ask(specs[id][what], `${what} of the command "${id}"`, fallback);
  const valueOf = (id) => String(ofCommand(id, "value", ""));
  function iconOf(id) {
    const icon = ofCommand(id, "icon", null);
    if (!icon) return Object.hasOwn(ICONS, id) ? id : null;
    if (typeof icon === "string" && (Object.hasOwn(ICONS, icon) || icon.includes("<"))) return icon;
    slips.say(`the command "${id}" has the icon "${icon}", which is no drawing${meant(icon, Object.keys(ICONS))}`);
    return null;
  }

  const [{ createMenu }, { buildMenus }, { contentCss }, toolbarPart, pagesPart, statusPart] = await Promise.all([
    import("../ui/bevel-menu.js"),
    import("../appkit/menus.js"),
    import("../appkit/content-css.js"),
    toolbar && import("../appkit/toolbar.js"),
    list && import("../appkit/pages.js"),
    status !== null && import("../appkit/status.js"),
  ]);
  const rows = new Map(strips.map((strip) => [strip.id, heardIn(tellOfMoves(contentBox(doc, strip.content, "row"), () => slips.say(`the strip "${strip.id}" was given an element of the page, which the file loses with the next save; give it as the strip's content, which is a copy`, "strip")))]));
  const commands = createCommands();
  for (const [id, spec] of Object.entries(specs)) {
    const { label = id, keys, inFields = false, checked, value, items } = spec;
    if (typeof label !== "string") slips.say(`the label of the command "${id}" has to be text; what changes goes in value`);
    commands.define(id, {
      label: typeof label === "string" ? label : id,
      keys: keysHere(keys, isMacPlatform()).filter((each) => !isTaken(parseChord(each))),
      inFields,
      opens: Boolean(items),
      disabled: () => away(id) || Boolean(ofCommand(id, "disabled", false)),
      ...(checked === undefined ? {} : { checked: () => Boolean(ofCommand(id, "checked", false)) }),
      ...(value === undefined ? {} : { kind: "value", value: valueOf(id) }),
      ...(value === undefined && items ? { kind: "menu" } : {}),
      run: spec.run || items ? () => invoke(id) : undefined,
    });
  }

  let gone = false;
  let drawing = false; // the app draws its own part, which can ask for a refresh itself
  let now = null; // what is drawn: { frame, area, styles, ... }
  let panel = null; // the open panel, or the one that is on its way
  let barMenus = []; // the menus clay.menubar shows now
  let last = {}; // the command that ran last, and where it was pressed
  const dialogs = new Set(); // what closes each open dialog

  // What opens over the page is in an element of its own. So the tools can stay in sight without a layer that holds
  // their menus down, and a dialog stays open, with what somebody wrote, when the tools are drawn again.
  const theme = resolveTheme({ live: true });
  const over = bevelBox("div", ["display:block", `color-scheme:${theme.scheme}`, `font:13px/1.4 ${FONT_SANS}`, `color:${TOKENS.ink}`], { theme });
  const overUI = mountEditorUI({ name: `${name}-over`, content: over, parent: doc.body, css: [contentCss(theme)], attributes: { "sap-ignore": "" } });
  let from = null;
  const menu = createMenu({ container: over, theme, getReturnFocus: () => from });
  const openMenuAt = (given) => ((from = given.anchor ?? focusedIn(doc)), menu.open(given));

  const toolOf = (id) => now?.frame.part("toolbar")?.button(id) ?? null;
  // Where a command's menu or panel hangs: its tool, the menu it was picked from, or the kit's own place for it.
  const anchorOf = ({ command = null, anchor = null }) => anchor ?? toolOf(command) ?? (last.id === command ? last.anchor : null) ?? now?.frame.anchorFor(command) ?? null;

  const reader = (ctx) => ({ ctx, editing: isEditingMode(), call: called, ask: (value, what) => ask(value, what, null), rowOf: (id, more) => rowOf(id, more, ctx) });
  // A command's row, wherever it stands. Its menu is a submenu there.
  function rowOf(id, more, { anchor = null, entry, menu: top }) {
    if (!known(id, "a menu") || away(id)) return null;
    const { items, value } = specs[id];
    const at = { anchor, ...(entry === undefined ? {} : { entry }), ...(top === undefined ? {} : { menu: top }) };
    const inner = items ? readItems(items, reader({ id, ...at }), `items of the command "${id}"`) : null;
    const row = commands.row(id, {
      onSelect: () => commands.can(id) && invoke(id, at),
      ...(inner ? { items: inner, onSelect: undefined } : {}),
      ...more,
    });
    return value === undefined || items || row.detail ? row : { ...row, detail: valueOf(id) };
  }

  function invoke(id, { anchor = null, ...at } = {}) {
    last = { id, anchor };
    const place = { id, anchor: anchor ?? toolOf(id), ...at };
    if (specs[id].items) return void showMenu({ anchor: anchorOf({ command: id }), label: commands.label(id), items: specs[id].items, ctx: place });
    return called(specs[id].run, place);
  }

  const inPlace = () => {
    if (findArea() !== (now?.area ?? null)) return false;
    return !now || (now.frame.topHost.isConnected && now.frame.bottomHost.isConnected && overUI.host.isConnected && (!app.hasBar || now.frame.part("menus").menubar.isConnected));
  };
  function refresh() {
    if (gone || pressing) return;
    // The app, or a sync, can draw the page again, and the tools with it.
    if (!inPlace()) return redraw();
    if (!now) return;
    const { frame, tools } = now;
    commands.refresh();
    now.dimBar();
    // A tool looks pressed while its panel is open. An app that says so itself has its own way.
    for (const id of ids) {
      const on = panel?.command === id;
      if (specs[id].checked === undefined && commands.isChecked(id) !== on) commands.setChecked(id, on);
    }
    for (const id of tools) {
      if (specs[id].value !== undefined) frame.part("toolbar").setValue(id, valueOf(id));
      if (typeof specs[id].icon === "function") frame.part("toolbar").setIcon(id, iconOf(id));
    }
    frame.part("list")?.sync();
    if (status !== null) {
      const said = ask(status, "status", "");
      const { text = "", short = text } = givenTo(typeof said === "object" ? said : { text: said });
      if (typeof said === "object") slips.names(said, NAMES.status, "status");
      frame.part("status").set(String(text), String(short));
    }
    layOut();
    if (drawing) return;
    drawing = true;
    ask(onRefresh, "onRefresh", null);
    drawing = false;
  }

  function showMenu({ anchor = null, x, y, label = "", items, ctx }) {
    const shown = readItems(items, reader({ anchor, ...ctx }), `items of the menu "${label}"`);
    return Boolean(now && shown.length && openMenuAt({ anchor, x, y, label, items: shown }));
  }
  function openMenu(given = {}) {
    slips.names(given, NAMES.openMenu, "it", "openMenu");
    const { command = null, x, y, items = [] } = givenTo(given);
    if (command) known(command, "it", "openMenu");
    checkItems(items, "openMenu");
    return showMenu({ anchor: x === undefined ? anchorOf(given) : null, x, y, label: given.label ?? (command ? commands.label(command) : ""), items, ctx: { id: command ?? "" } });
  }

  // ---- the button that a panel belongs to ----

  // Where an element stands: by its id or its data-id, else by its number. A form with a field named "id" or "children"
  // answers with that field when it is asked for its own.
  function placeOf(el, isKnown = false, isExact = false) {
    const [id, dataId] = ["id", "data-id"].map((name) => el.getAttribute(name));
    if (id) return `[id=${JSON.stringify(id)}]`;
    if (!el.parentElement) return el.localName;
    let nth = 1;
    for (let at = el; (at = at.previousElementSibling); ) nth += 1;
    const which = dataId ? `[data-id=${JSON.stringify(dataId)}]` : isKnown && !isExact ? "" : `:nth-child(${nth})`;
    return `${placeOf(el.parentElement, isKnown || Boolean(dataId), isExact)} > ${el.localName.replace(/[^\w-]/g, "\\$&")}${which}`;
  }
  // A page draws its buttons anew, so each is known by where it stands too. Answers the one that is there now.
  function lasting(el) {
    let place = el?.getRootNode() === doc ? placeOf(el) : "";
    // Two lists of the page can use the same data-id.
    if (place && doc.querySelectorAll(place).length > 1) place = placeOf(el, false, true);
    return () => (!place || el.isConnected ? el : doc.querySelector(place));
  }
  // A press on a label is one on its button.
  const buttonIn = (path) => path.map((el) => (el.localName === "label" ? el.control : el)).find((el) => el?.matches?.(PRESSED)) ?? null;
  // What somebody pressed last: the elements under it, and the button among them. A key that only types presses nothing.
  let press = { path: [], places: [], button: () => null };
  function onTouch(event) {
    // A click without a press before it comes from a key or a screen reader.
    if (event.type === "click" && event.detail > 0) return;
    const path = event.type === "keydown" && !["Enter", " "].includes(event.key) ? [] : event.composedPath();
    press = { path, places: path.filter((el) => el.parentElement && el.getRootNode() === doc).map((el) => placeOf(el, false, true)), button: lasting(buttonIn(path)) };
  }
  // An app can draw its page between the press and the panel, and then another element stands where somebody pressed.
  const wasPressed = (el) => press.path.includes(el) || (el?.getRootNode?.() === doc && press.places.includes(placeOf(el, false, true)));
  const isField = (el) => Boolean(el?.matches?.(FIELDS));
  // What was pressed to open a panel: a button, or what the panel hangs from.
  const pressedFor = (from) => press.button() ?? (wasPressed(from) && !press.path.some(isField) ? from : null);

  async function openPanel(given = {}) {
    slips.names(given, NAMES.openPanel, "it", "openPanel");
    const { command = null, title = command ? commands.label(command) : "", content, width, place = "below", onClose = null } = givenTo(given);
    if (command) known(command, "it", "openPanel");
    slips.oneOf(place, ["below", "beside", "dock"], "place", "openPanel");
    // An app can draw its page anew when a panel closes, so what was pressed is looked up before that.
    const was = panel;
    const anchor = given.anchor ?? null;
    const pressed = pressedFor(anchor);
    const again = Boolean(was) && !command && !was.command && was.anchor() === anchor;
    // A second press on its tool closes it, and so does one on the button of the page that opened it. An app that fills its
    // panel again, as somebody types or from a button in it, only does that.
    const isSecond = Boolean(was) && (command ? was.command === command : again && pressed !== null && was.press !== press && (was.by() === pressed || (pressed === anchor && anchor.matches(PRESSED))));
    const stays = again && (pressed === null || press.path.includes(was.inside));
    const hung = lasting(anchor);
    const own = lasting(pressed ?? (isField(anchor) ? null : anchor));
    // The button of a dialog goes with the dialog, and then the panel has the one it had before.
    const by = stays ? was.by : again ? () => (own()?.isConnected ? own() : was.by()) : own;
    was?.close(isSecond || hasKeys(was));
    if (isSecond) return null;
    const tool = anchorOf({ command });
    const mine = {
      command, anchor: hung, from: () => hung() ?? (tool?.isConnected ? tool : anchorOf({ command })), by, press, title, width: pixels(width, undefined, "openPanel"), docked: place === "dock", inside: heardIn(contentBox(doc, content)), close: () => {},
      over() {
        if (panel === mine) panel = null;
        tell(onClose, "onClose of the panel");
      },
    };
    panel = mine;
    await (mine.docked ? openDocked(mine) : openHanging(mine, { beside: place === "beside" }));
    refresh();
    return panel === mine ? { close: () => mine.close(hasKeys(mine)) } : null;
  }
  // An app that fills its panel anew, or closes it, takes the keys from nobody who went on elsewhere in the page.
  function hasKeys({ inside }) {
    const path = [];
    for (let at = focusedIn(doc); at; at = at.parentNode ?? at.host) path.push(at);
    return path.length ? path.some((el) => el === inside || el.matches?.(OVER)) : press.path.includes(inside);
  }

  async function openHanging(mine, { beside }) {
    const [{ anchorRect, guardPanel, placePanel }, { bevelSurface }] = await Promise.all([import("../appkit/surfaces.js"), import("../ui/bevel-controls.js")]);
    if (panel !== mine || gone) return;
    const el = mine.el = bevelSurface("div", ["position:fixed", "box-sizing:border-box", "z-index:2147482500", "overflow:auto", "padding:12px"], { theme });
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", mine.title);
    el.tabIndex = -1;
    el.append(mine.inside);
    over.append(el);
    setShown(el, true, "block");
    placePanel(el, anchorRect(mine.from()) ?? { left: 8, right: 8, top: 8, bottom: 8, width: 0, height: 0 }, { width: mine.width ?? 300, beside, tall: 0 });
    const shut = (back, event = null) => {
      mine.close = () => {};
      if (event?.type === "pointerdown") lookAfterPress(event);
      stop();
      letGo(el);
      el.remove();
      if (back) backFrom(mine)?.focus?.();
      mine.over();
    };
    const isOwn = (path) => [mine.from(), mine.by(), toolOf(mine.command)].some((el) => el && [buttonIn(path), ...path].includes(el));
    const stop = guardPanel(el, { onClose: shut, everyStop: true, isOwn });
    mine.close = shut;
    // Somebody goes on in the field that the panel belongs to.
    if (isField(mine.from()) && focusedIn(doc) === mine.from()) return;
    focusFirst(mine.inside, "input, select, textarea, button, a[href]", el);
  }
  // Where the keys go when a panel closes.
  const backFrom = ({ command, from, by }) => [command ? null : by(), from()].find((el) => el?.isConnected) ?? anchorOf({ command: last.id });

  async function openDocked(mine) {
    const { createDock } = await import("../appkit/dock.js");
    if (panel !== mine || !now) return;
    now.createDock = createDock;
    dock(mine);
  }
  function dock(mine, createDock = now.createDock) {
    const { frame, area } = now;
    now.createDock = createDock;
    now.dock ??= createDock({
      name, parent: area.parentElement, before: area.nextSibling, theme: frame.theme, tone: frame.tone, area: "auto / 3", stick: true, css: [contentCss(theme)],
      getReturnFocus: () => backFrom(now.docked), onChange: layOut,
    });
    now.docked = mine;
    now.dock.setLayout(frame.layout() === "narrow" ? "narrow" : "wide");
    now.dock.open(name, { title: mine.title, content: mine.inside, width: mine.width, onClose: mine.over });
    mine.close = (back) => panel === mine && now?.dock?.close(back);
  }

  // Where the keys go when a dialog closes: back to what had them, or to where its command was pressed.
  function keysBack() {
    const was = focusedIn(doc) ?? last.anchor;
    return () => (was?.isConnected ? was : toolOf(last.id));
  }

  let asked = 0;
  async function openDialog(given = {}) {
    slips.names(given, NAMES.openDialog, "it", "openDialog");
    const { title = "", content, values: filled = {}, width, confirmLabel = null, danger = false, validate = null, signal: until = null } = givenTo(given);
    if (until && typeof until.addEventListener !== "function") slips.say("pass the signal of an AbortController, controller.signal", "openDialog");
    const wide = pixels(width, 420, "openDialog");
    const mine = ++asked;
    const getReturnFocus = keysBack();
    const [{ bevelDialog }, { mountDialog }] = await Promise.all([import("../ui/bevel-dialog.js"), import("../appkit/surfaces.js")]);
    // Two quick presses while this loads open one.
    if (gone || mine !== asked || until?.aborted) return null;
    return new Promise((resolve) => {
      const shell = bevelDialog({ zIndex: "2147482600", width: `${wide}px`, titled: true, theme });
      const inside = contentBox(doc, content);
      if (!confirmLabel && (validate || Object.keys(valuesOf(inside)).length)) slips.say("a dialog with fields or validate needs a confirmLabel; without one it has only Close, and gives null", "openDialog");
      // The dialog is a form, where a plain button would be the one that Enter presses, also one that the app adds later.
      // In a form of the app's own such a button sends that form, as on any page, and never the dialog.
      const plain = () => inside.querySelectorAll("button:not([type])").forEach((button) => !inside.contains(button.form) && (button.type = "button"));
      inside.addEventListener("submit", (event) => event.submitter?.matches("button:not([type])") && event.preventDefault());
      plain();
      const added = new doc.defaultView.MutationObserver(plain);
      added.observe(inside, { childList: true, subtree: true });
      for (const key of fillFields(inside, filled)) slips.say(`values has "${key}", and no field has that name${meant(key, fieldsIn(inside).map((field) => field.getAttribute("name")))}`, "openDialog");
      // Why the app said no, until somebody changes what they wrote.
      const why = bevelText("p", ["margin:0", `font:500 12.5px/1.45 ${FONT_SANS}`, `color:${TOKENS.ox}`], "", { theme, role: null });
      why.setAttribute("role", "alert");
      const explain = (text) => ((why.textContent = text), setShown(why, text !== ""));
      explain("");
      inside.addEventListener("input", () => explain(""));
      // Enter in a form of the app's own is Enter in the dialog, unless that form, or the field, does something with it.
      inside.addEventListener("keydown", (event) => {
        const { form } = event.target;
        if (event.key !== "Enter" || event.defaultPrevented || isComposing(event) || !handle.confirmBtn || !event.target.matches(ENTERED) || !inside.contains(form) || form.querySelector("button:not([type]), [type='submit'], [type='image']")) return;
        event.preventDefault();
        form.requestSubmit();
      });
      shell.body.append(inside, why);
      let values = null;
      const end = (given) => {
        added.disconnect();
        dialogs.delete(handle.close);
        until?.removeEventListener?.("abort", handle.close);
        resolve(given);
        // After the app has done what it does with the answer.
        doc.defaultView.setTimeout(refresh);
      };
      const handle = mountDialog(doc, shell, {
        name: `${name}-dialog`, title, confirmLabel, confirmVariant: danger ? "danger" : "primary", container: over, getReturnFocus,
        async allow() {
          // In a form of the app's own a field without a name is for that form alone, such as one to add a tag with.
          if (!shell.panel.reportValidity() || ![...inside.querySelectorAll("form :is(input, select, textarea)[name]")].every((field) => field.reportValidity())) return false;
          values = valuesOf(inside);
          let said = true;
          try {
            if (validate) said = await called(validate, values);
          } catch (error) {
            console.error("clay.appKit.openDialog: validate threw, so the dialog stays open", error);
            said = "Something went wrong. Try again.";
          }
          explain(typeof said === "string" ? said : "");
          return said !== false && (typeof said !== "string" || said === "");
        },
        onConfirm: () => end(values),
        onCancel: () => end(null),
      });
      dialogs.add(handle.close);
      until?.addEventListener?.("abort", handle.close);
      focusFirst(inside, "input, select, textarea", handle.confirmBtn ?? handle.cancelBtn);
    });
  }

  // The commands a menu names, those of its submenus too.
  function idsIn(items, ctx) {
    return [ask(() => answer(items, ctx), `items of the menu "${ctx.menu}"`, [])].flat().flatMap((item) => {
      const id = typeof item === "string" ? item : item?.command;
      if (!id) return item?.items ? idsIn(item.items, ctx) : [];
      return [id, ...(Array.isArray(specs[id]?.items) ? idsIn(specs[id].items, ctx) : [])];
    });
  }
  async function openShortcuts() {
    const mine = ++asked;
    const getReturnFocus = keysBack();
    const { openShortcutsDialog } = await import("../appkit/shortcuts.js");
    if (gone || mine !== asked) return;
    const keysOf = (id) => commands.row(id).detail;
    const left = new Set(ids.filter((id) => !away(id) && keysOf(id)));
    const groupOf = (title, those) => ({ title, items: those.filter((id) => left.delete(id)).map((id) => ({ label: commands.label(id), keys: keysOf(id) })) });
    const groups = barMenus.map(({ label, items }) => groupOf(label, idsIn(items, { anchor: null, menu: label })));
    const handle = openShortcutsDialog({ name, groups: [...groups, groupOf("Other", [...left])].filter(({ items }) => items.length), doc, theme, container: over, getReturnFocus, onClose: () => dialogs.delete(handle.close) });
    dialogs.add(handle.close);
  }

  let noticed = null; // the notice that is there, for when the tools are drawn again
  const notice = {
    show(text, given = {}) {
      slips.names(given, NAMES.notice, "it", "notice.show");
      const { type = "info", actions: wanted } = givenTo(given);
      const actions = slips.listOf(wanted, "actions", "notice.show");
      slips.oneOf(type, ["info", "error"], "type", "notice.show");
      if (actions.length > 2) slips.say("a notice has room for two actions", "notice.show");
      noticed = [text, given];
      const [first, second] = actions.map((action) => {
        slips.names(action, NAMES.action, `the action "${action.label}"`, "notice.show");
        return { label: action.label, run: () => (notice.hide(), called(action.run)) };
      });
      now?.frame.notice.show(String(text), { ...first, secondary: second, calm: type !== "error", dismiss: true, onHide: () => (noticed = null) });
    },
    hide() {
      noticed = null;
      now?.frame.notice.hide();
    },
  };

  // The kit's rows, the list, the work and a docked panel stand in one grid: the element around the work. It is at
  // least as tall as the screen, so what belongs at the bottom edge is there on a short page too. These rules are
  // in no element.
  function layOut() {
    if (!now) return;
    const { frame, styles, area, boxed } = now;
    const around = area.parentElement;
    const phone = frame.layout() === "narrow";
    const own = (part) => `clay-editor-ui[data-clay-ui="${name}-${part}"]`;
    const parent = `:has(> ${own("top")})`;
    const pages = frame.part("list");
    // On a phone the tools can stand at the bottom edge, and the status line on them.
    const [top, line, low] = [frame.topRoot, frame.bottomRoot, frame.lowRoot].map((el) => el?.offsetHeight ?? 0);
    set(frame.bottomRoot, "bottom", `${low}px`);
    const beside = !phone && Boolean(pages?.away || now.dock?.current);
    const win = doc.defaultView;
    const head = Math.max(0, Math.round(around.getBoundingClientRect().top + win.scrollY));
    const tall = (beside || pages || status !== null || frame.lowRoot) && head < win.innerHeight / 2 ? ` min-height: calc(100dvh - ${head}px);` : "";
    const above = [...around.children].slice(0, [...around.children].indexOf(frame.topHost)).flatMap((el) => (el.shadowRoot ? [...el.shadowRoot.children] : [el]))
      .filter((el) => el.getClientRects().length && !/fixed|absolute/.test(win.getComputedStyle(el).position)).length;
    const grid = beside || boxed || tall
      ? `${parent} { display: grid !important; grid-template-columns: auto minmax(0, 1fr) auto !important; grid-template-rows: ${above ? `repeat(${above}, auto) ` : ""}auto minmax(0, 1fr) !important; gap: 0 !important; place-content: normal !important; place-items: normal !important; box-sizing: border-box;${tall} }
${parent} > :not(clay-editor-ui) { grid-column: 1 / -1; }
${parent} > ${own(pages?.host ? "list" : "top")} + * { grid-column: 2 !important; box-sizing: border-box; min-width: 0; width: 100%; width: -moz-available; width: -webkit-fill-available; width: stretch; }`
      : "";
    const text = `@media screen {
${parent} { --clay-app-top: ${top}px; --clay-app-bottom: ${line + low}px; }
${grid}
}`;
    if (text !== now.css) styles.set((now.css = text));
  }

  // Whether a menu has anything for the person who looks at it. One that is a function is asked when it opens.
  function stands(item) {
    const id = typeof item === "string" ? item : item?.command;
    if (id) return Object.hasOwn(specs, id) && !away(id);
    return Boolean(item) && item.type !== "separator" && (!item.editOnly || isEditingMode());
  }

  const isOff = (menu) => Boolean(ask(menu.disabled, `disabled of the menu "${menu.label}"`, false));

  function buildersFor(area, topMenus) {
    const builders = new Map();
    if (app.hasBar) builders.set("menus", buildMenus);
    const groups = slips.listOf(toolbar?.groups, "toolbar.groups").filter((group) => Array.isArray(group) || slips.say("each of toolbar's groups is a list of command ids"))
      .map((tools, at) => ({ name: String(at + 1), tools: tools.filter((id) => known(id, "toolbar") && !away(id)) })).filter(({ tools }) => tools.length);
    const tools = groups.flatMap((group) => group.tools);
    if (tools.length) {
      const inBar = (given, where) => given ? slips.listOf(given, where).filter((id) => known(id, where) && tools.includes(id)) : undefined;
      const spec = {
        label: toolbar.label ?? "Tools", narrowPlace: toolbar.narrowPlace ?? "top",
        groups: groups.map((group) => ({ ...group, tools: group.tools.map((id) => ({ command: id, icon: iconOf(id) })) })),
        foldOrder: inBar(toolbar.foldOrder, "foldOrder"),
        narrowOrder: inBar(toolbar.narrowTools, "narrowTools") ?? tools.slice(0, NARROW_TOOLS),
      };
      builders.set("toolbar", (kit) => toolbarPart.buildToolbar({ ...kit, spec }));
    }
    if (list) builders.set("list", (kit) => pagesPart.buildPages({ ...kit, ...pagesOf(area) }));
    if (status !== null) builders.set("status", statusPart.buildStatus);
    return { builders, tools };
  }
  function pagesOf(area) {
    const editing = isEditingMode();
    const items = () => {
      const given = slips.listOf(ask(list.entries, "entries of the list", []), "entries of the list");
      for (const entry of given) {
        slips.names(entry, NAMES.page, `the list's entry "${entry?.label}"`);
        if (entry?.id === undefined) slips.say(`the list's entry "${entry?.label}" has no id`);
      }
      return given;
    };
    return {
      spec: { ...list, items, current: () => ask(list.current, "current of the list", "") },
      workArea: area,
      onSelect: (id) => called(list.onSelect, id),
      onAdd: list.onAdd && editing ? () => called(list.onAdd) : null,
      onMove: list.onMove && editing ? (id, index) => called(list.onMove, id, index) : null,
      onMenu(entry, { anchor = null, x, y }, moves) {
        const own = slips.listOf(ask(() => answer(list.entryMenu, entry.id), "entryMenu of the list", []), "entryMenu of the list");
        checkItems(own, "mount");
        const places = moves.map(([label, by, run]) => ({ label, disabled: !by, run }));
        showMenu({ anchor, x, y, label: String(entry.label ?? ""), items: [...own, { type: "separator" }, ...places], ctx: { entry: entry.id } });
      },
    };
  }

  function draw() {
    const area = findArea();
    if (!area) return;
    if (!overUI.host.isConnected) doc.body.append(overUI.host);
    const around = area.parentElement;
    const { display, flexDirection } = doc.defaultView.getComputedStyle(around);
    const boxed = /flex|grid/.test(display);
    if (boxed && !/column/.test(flexDirection) && [...around.children].some((el) => el !== area && el.localName !== "clay-editor-ui" && !/^(?:script|style|template)$/.test(el.localName))) slips.say("the element around the work area stands its children side by side, and the kit gives each a row of its own; put the work area in an element of its own");
    const styles = pageCss(doc);
    const topMenus = [];
    const { builders, tools } = buildersFor(area, topMenus);
    const frame = createAppFrame({
      name, workArea: area, commands, parts: builders, menus: topMenus, openMenu: openMenuAt,
      rows: { top: ["menus", "toolbar"], strips: [...rows.keys()], bottomStart: list ? "list" : null, bottomEnd: ["status"] },
      getReturnFocus: () => from,
      onLayoutChange(layout) {
        now?.dock?.setLayout(layout === "narrow" ? "narrow" : "wide");
        layOut();
        tell(onLayoutChange, "onLayoutChange", layout);
      },
    });
    // The list is beside the work, and the tools are above both.
    const pages = frame.part("list");
    if (pages?.host) area.before(pages.host);
    for (const { id: strip, editOnly } of strips) if (!editOnly || isEditingMode()) frame.strip(strip).append(rows.get(strip));
    const style = doc.createElement("style");
    style.textContent = contentCss(theme);
    frame.topShadow.append(style);
    for (const [el, edge] of [[frame.topRoot, "top"], [frame.bottomRoot, "bottom"], [frame.lowRoot, "bottom"]]) {
      if (el) for (const [prop, value] of Object.entries({ position: "sticky", [edge]: "0", "z-index": "4", "grid-column": "1 / -1" })) set(el, prop, value);
    }
    const Observer = doc.defaultView.ResizeObserver;
    const sizes = typeof Observer === "function" ? new Observer(layOut) : null;
    for (const el of [frame.topRoot, around]) sizes?.observe(el);

    now = {
      frame, styles, tools, area, boxed,
      dock: null,
      fillBar() {
        const bar = frame.part("menus");
        const shown = barMenus.filter(({ items }) => !Array.isArray(items) || items.some(stands)).map((entry) => ({ ...entry, disabled: isOff(entry) }));
        const nameOf = (id) => (frame.layout() === "narrow" && frame.part("toolbar")?.more) || bar.buttonOf(id);
        topMenus.splice(0, topMenus.length, ...shown.map((entry) => ({ ...entry, items: () => readItems(entry.items, reader({ anchor: nameOf(entry.id), menu: entry.id }), `items of the menu "${entry.label}"`) })));
        bar?.setMenus(shown);
        // On a phone More holds the menus.
        frame.part("toolbar")?.fold();
      },
      dimBar() {
        for (const menu of topMenus) {
          menu.disabled = isOff(barMenus.find(({ id }) => id === menu.id));
          frame.part("menus")?.setDisabled(menu.id, menu.disabled);
        }
      },
      remove() {
        sizes?.disconnect();
        frame.dispose();
        styles.remove();
      },
    };
    now.fillBar();
    if (noticed) notice.show(...noticed);
    refresh();
  }

  // Reading has other tools than editing. A panel stays open, unless its tool is one of those that went.
  function redraw() {
    const open = panel;
    const stays = open && !(Object.hasOwn(specs, open.command ?? "") && away(open.command));
    const createDock = now?.createDock;
    if (stays && open.docked) now?.dock?.leave();
    else if (!stays) open?.close(hasKeys(open));
    take();
    draw();
    if (!stays || !open.docked) return;
    if (now && createDock) dock(open, createDock);
    else if (!now) open.over();
  }
  function take() {
    const was = now;
    now = null;
    menu.close();
    was?.dock?.dispose();
    was?.remove();
  }

  // One app has every key of the page. With more of them a key is for the app it was pressed in, and while nothing has
  // the focus, for the one somebody pressed in last. What has the focus outside of them all keeps its keys.
  function isMine(event) {
    if (apps.length === 1) return true;
    const isFree = [doc.body, doc.documentElement].includes(event.composedPath()[0]);
    return (isFree ? (pressed ?? apps[0].name) : appAt(event)?.name) === name;
  }
  function onPress(event) {
    pressed = appAt(event)?.name ?? pressed;
  }
  // A panel beside its tool is a dialog to a screen reader, and to the keys it is a part of the app.
  const isBusy = (event) => event.composedPath().some((el) => el !== panel?.el && el.matches?.(OVER));
  function onKey(event) {
    if (isMine(event) && !event.defaultPrevented) handleKey(event);
  }
  // What is typed in a field of a strip or a panel stays in there, as a copy (editor-ui.js), and a command with
  // inFields hears that.
  function heardIn(box) {
    if (listenKeys) box.addEventListener("keydown", (event) => !event.composed && !event.defaultPrevented && handleKey(event));
    return box;
  }
  function handleKey(event) {
    if (!now || standsAnything(panel?.el) || isBusy(event)) return false;
    const at = event.composedPath()[0];
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (plain && (event.key === "Enter" || event.key === " ") && at?.closest?.(PRESSED)) return false;
    return commands.handleKey(event, { skip: at?.closest?.(FIELDS) ? ids.filter((id) => !specs[id].inFields) : [] });
  }

  const heard = [["clay:modechange", redraw], ["clay:sync-applied", look], ["pointerdown", onPress], ["focusin", onPress], ...(listenKeys ? [["keydown", onKey]] : [])];
  let release = null;
  function unmount() {
    if (gone) return;
    gone = true;
    for (const [type, fn] of heard) doc.removeEventListener(type, fn);
    for (const type of TOUCHES) doc.removeEventListener(type, onTouch, true);
    signal?.removeEventListener("abort", unmount);
    for (const close of [...dialogs]) close();
    panel?.close(hasKeys(panel));
    panel = null;
    take();
    menu.dispose();
    overUI.remove();
    if (app.hasBar) app.leaveBar();
    if (apps.includes(app)) {
      apps.splice(apps.indexOf(app), 1);
      if (pressed === name) pressed = null;
    }
    giveBar();
  }

  // clay.menubar has the list of menus, and the kit draws it.
  const app = {
    name,
    hasMenus: menus.length > 0,
    hasBar: false,
    takeBar() {
      app.hasBar = true;
      release = drawnBy({
        draw(shown) {
          barMenus = shown;
          now?.fillBar();
        },
        open: (id) => now?.frame.openTop(id, { focusFirst: true }) ?? false,
        close: () => menu.close(),
        get embedded() {
          return Boolean(now?.frame.part("menus")?.embedded);
        },
      }, menus);
      if (now) redraw();
    },
    leaveBar() {
      app.hasBar = false;
      release();
      barMenus = [];
      if (now) redraw();
    },
    holds: (el) => el === overUI.host || Boolean(now && [now.area, now.frame.topHost, now.frame.bottomHost, now.area.parentElement, now.frame.part("menus")?.menubar].includes(el)),
    unmount,
  };
  // A script that runs twice leaves one app, in the place of the first.
  const before = apps.find((one) => one.name === name);
  apps.splice(before ? apps.indexOf(before) : apps.length, before ? 1 : 0, app);
  before?.unmount();
  for (const [type, fn] of heard) doc.addEventListener(type, fn);
  for (const type of TOUCHES) doc.addEventListener(type, onTouch, true);
  signal?.addEventListener("abort", unmount, { once: true });
  giveBar();
  if (app.hasMenus && !app.hasBar) slips.say(`a page has one menu bar, and "${barOwner().name}" has it, so "${name}" has no menus until that app is gone`);
  if (signal?.aborted) unmount();
  else {
    try {
      draw();
    } catch (error) {
      unmount();
      throw error;
    }
  }

  return {
    refresh,
    run: (id) => (known(id, "it", "run") ? commands.run(id) : undefined),
    can: (id) => commands.can(id),
    handleKey,
    layout: () => now?.frame.layout() ?? null,
    // The command whose panel is open, "" for a panel without one, and null when none is open.
    panelCommand: () => (panel ? (panel.command ?? "") : null),
    strip(strip) {
      if (!rows.has(strip)) slips.say(`there is no strip "${strip}"${meant(strip, [...rows.keys()])}`, "strip");
      return rows.get(strip) ?? null;
    },
    notice,
    openMenu,
    openPanel,
    openDialog,
    openShortcuts,
    unmount,
  };
}

export const appKit = { mount };
export default appKit;
