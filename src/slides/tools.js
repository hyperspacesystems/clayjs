import { COLOR_BAR, line } from "../appkit/icons.js";
import { printPage } from "../dom/print-page.js";
import { inOrder } from "./deck-doc.js";
import { slidesOut, thingsOut } from "./clipboard.js";
import { CHARTS, CHART_NAMES, isChart } from "./chart-kinds.js";
import { copySlide, copyThings, newId, newSlide, placeAfter, relayout, shape, SHAPES, straightLine, textBox } from "./make.js";
import { MOST, addColumn, addRow, cellsOf, colsOf, deleteColumns, deleteRows, draft, emptyTable, hasHeader, isTable, rowIds, setHeader } from "./tables.js";

// Everything a person can do in Slides, each declared once: the menus, the toolbar, More on a phone and the
// keyboard all read this list. A label that Sheet has too is the same here.
const FONTS = ["Arial", "Courier New", "Georgia", "Times New Roman", "Trebuchet MS", "Verdana"];
export const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 128, 160];
const ZOOMS = [0.5, 0.75, 1, 1.5, 2];
const SHAPE_NAMES = { rect: "Rectangle", round: "Rounded rectangle", ellipse: "Oval", triangle: "Triangle", diamond: "Diamond", arrow: "Block arrow" };
const LAYOUT_NAMES = { title: "Title slide", section: "Section header", "title-body": "Title and body", "two-columns": "Two columns", "title-picture": "Title and image", comparison: "Comparison", "big-number": "Big number", blank: "Blank" };
const LINES = { none: "Line", arrow: "Arrow" };
const CHANGED = {
  undo: "Can't undo that. It was changed elsewhere after your edit.",
  redo: "Can't redo that. It was changed elsewhere after your undo.",
};

const RECT = '<rect x="4" y="6" width="16" height="12"/>';
const ICONS = {
  "new-slide": line(RECT + '<path d="M12 9.5v5M9.5 12h5"/>'),
  "text-box": line('<rect x="4" y="5" width="16" height="14"/><path d="M8.5 9h7M12 9v6.5"/>'),
  shape: line('<circle cx="9.5" cy="9.5" r="5.5"/><path d="M12 12h8v8h-8z"/>'),
  line: line('<path d="M5 19 19 5"/>'),
  picture: line('<rect x="4" y="5" width="16" height="14"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17.5 5-4.5 3 2.5 3-3 3.5 3.5"/>'),
  table: line('<rect x="4" y="5" width="16" height="14"/><path d="M4 9.7h16M4 14.3h16M10.7 9.7V19"/>'),
  chart: line('<path d="M4.5 4.5v15h15"/><path d="M8.5 16v-4M12.5 16V8M16.5 16v-6"/>'),
  media: line('<rect x="4" y="5" width="16" height="14"/><path d="m10.2 9 4.8 3-4.8 3z"/>'),
  borders: line('<rect x="4.5" y="4.5" width="15" height="11"/>' + COLOR_BAR),
  arrange: line('<rect x="4" y="4" width="10" height="10"/><path d="M17 10h3v10H10v-3"/>'),
  comment: line('<path d="M4.5 5h15v11.5h-8.5L7 20v-3.5H4.5z"/>'),
  add: line('<path d="M12 5v14M5 12h14"/>'),
  text: line('<path d="M5 6h14M12 6v13"/>'),
};
const ALIGN_ICONS = { start: "align-left", center: "align-center", end: "align-right", justify: "align-left" };

export const TOOLBAR = {
  label: "Toolbar",
  narrowPlace: "bottom",
  groups: [
    { name: "history", tools: ["undo", "redo"] },
    { name: "slide", tools: ["new-slide"] },
    { name: "insert", tools: ["text-box", "shape", "line", "picture", "table", "chart", "media"] },
    { name: "font", tools: ["font-family", "font-size"] },
    { name: "text", tools: ["bold", "italic", "underline", "text-color"] },
    { name: "look", tools: ["fill-color", "borders", "align"] },
    { name: "arrange", tools: ["arrange", "comment", "zoom"] },
    { name: "phone", tools: [{ command: "add", narrowOnly: true }, { command: "text", narrowOnly: true }] },
  ],
  foldOrder: ["comment", "media", "chart", "borders", "fill-color", "underline", "line", "table", "arrange", "zoom", "align", "text-color", "font-family", "italic", "font-size", "bold", "shape", "picture", "text-box", "redo"],
  narrowOrder: ["undo", "arrange"],
};

const SEP = { type: "separator" };
export const SLIDE_LABEL = "Slide";
export const MENUS = [
  ["file", "File", ["pdf", "clean-copy", SEP, "print", "print-notes", SEP, "recovered-edits"]],
  ["edit", "Edit", ["undo", "redo", SEP, "cut", "copy", "paste", "duplicate", "delete-thing", SEP, "select-all", SEP, "find-replace"]],
  ["view", "View", ["present", "present-start", "speaker", "follow", SEP, "zoom", SEP, "notes", "comments", "theme", "format", "animate"]],
  ["insert", "Insert", ["text-box", "shape", "line", "picture", "table", "chart", "media", SEP, "link", "comment"]],
  ["slide", SLIDE_LABEL, ["new-slide", "duplicate-slide", "delete-slide", "skip-slide", SEP, "layout", "slide-color", "theme", "animate", SEP, "slide-up", "slide-down", SEP, "previous-slide", "next-slide"]],
  ["format", "Format", ["bold", "italic", "underline", "strikethrough", SEP, "font-family", "font-size", "text-color", SEP, "align", "bullets", "numbers", "indent", "outdent", SEP, "fill-color", "borders", SEP, "clear-format", "chart-options", "format"]],
  ["arrange", "Arrange", ["order-front", "order-forward", "order-backward", "order-back", SEP, "align-left", "align-center", "align-right", "align-top", "align-middle", "align-bottom", SEP, "distribute-across", "distribute-down", SEP, "select-more", "group", "ungroup", "lock"]],
  ["help", "Help", ["shortcuts"]],
].map(([id, label, items]) => ({ id, label, items }));
const items = (id) => MENUS.find((menu) => menu.id === id).items;
const ADD = ["new-slide", SEP, "text-box", "shape", "line", "picture", "table", "chart", "media"];
// What a table in use can be given.
const TABLE = ["row-above", "row-below", "column-left", "column-right", SEP, "delete-row", "delete-column", SEP, "header-row", "table-chart"];
const THING_MENU = ["cut", "copy", "paste", "duplicate", "delete-thing", SEP, "order-front", "order-forward", "order-backward", "order-back", SEP, "select-more", "group", "ungroup", "lock", SEP, "comment", "format", "animate"];
// The menu of a table or a chart begins with what only it can do.
export const thingMenu = (node) => [...(isTable(node) ? [...TABLE, SEP] : isChart(node) ? ["chart-options", SEP] : []), ...THING_MENU];
export const GROUND_MENU = ["paste", "select-all", SEP, "comment", SEP, "new-slide", "layout", "slide-color", "theme", "animate"];
// The keys of the show itself: see show.js.
const SHOW_LABEL = "Slideshow";
const SHOW_KEYS = [["Next", "→"], ["Previous", "←"], ["Go to a slide", "Number, then Enter"], ["Black screen", "B"], ["Presenter view", "S"], ["Full screen", "F"], ["End slideshow", "Esc"]];
//   [title, commands, more rows as [label, keys]]
export const SHORTCUTS = [
  ["General", ["undo", "redo", "cut", "copy", "paste", "duplicate", "delete-thing", "select-all", "find", "find-replace", "comment", "print", "shortcuts"]],
  ["Slides", ["new-slide", "next-slide", "previous-slide"], [["Select a range of slides", "Shift+click"]]],
  [SHOW_LABEL, ["present", "present-start"], SHOW_KEYS],
  ["Text", ["bold", "italic", "underline", "strikethrough", "link", "clear-format", "larger", "smaller", "text-start", "text-center", "text-end", "text-justify", "bullets", "numbers", "indent", "outdent"], [["Next cell", "Tab"], ["Previous cell", "Shift+Tab"]]],
  ["Items on a slide", ["next-thing", "previous-thing", "open-thing", "leave-thing", "nudge-left", "nudge-left-finely", "order-front", "order-forward", "order-backward", "order-back", "group", "ungroup"]],
];
export const SLIDE_MENU = ["new-slide", "duplicate-slide", "delete-slide", "skip-slide", SEP, "copy-slide", "select-slides", "layout", SEP, "slide-up", "slide-down"];
const FOR_ALL = new Set(["duplicate-slide", "delete-slide", "skip-slide", "copy-slide", "slide-up", "slide-down"]);

//   picked                   the slides that a command is for: picked.js
//   menu(id, label, items)   opens a dropdown at a command's button
//   panel(id)                opens or closes a docked panel, and panel() says which one is open
//   present({ start, speaker })   starts the show
//   colors(id, label, list)  the same for a menu of colors: list gets color-menus.js
//   charts(run)              run gets charts.js
//   pickPicture(), addMedia(), openLink(), openShortcuts(), paste(), printNotes(), comment(),
//   cleanCopy(), find({ replace })
export function defineTools({ commands, deck, stage, picked, look, typing, app }) {
  const { root } = deck;
  const win = root.ownerDocument.defaultView;
  const doc = root.ownerDocument;
  const define = (id, label, run, more = {}) => commands.define(id, { label, run, ...(ICONS[id] ? { icon: ICONS[id] } : {}), ...more });
  const slideAt = () => ({ slide: stage.now });
  const none = () => stage.now === null;
  const noThing = () => !stage.selection.ids().length;
  const noWords = () => !look.canStyleWords();
  const noLines = () => noWords() || (typing.place ? typing.place.row !== undefined : stage.chosen().every(([, node]) => isTable(node)));
  const free = () => stage.chosen().filter(([, node]) => node.props["@data-lock"] !== "yes");
  const edit = (actions, more) => (deck.edit(actions, more) ? true : (app.refused(), false));

  // ---- history ----
  const take = (kind) => () => {
    const { why } = deck[kind]();
    if (why !== "changed" && why !== "too-large") return;
    if (why === "changed") app.notice(CHANGED[kind]);
    else app.refused();
    commands.refresh(["undo", "redo"]);
  };
  define("undo", "Undo", take("undo"), { keys: "Mod+Z", disabled: () => !deck.canUndo() });
  define("redo", "Redo", take("redo"), { keys: { mac: "Mod+Shift+Z", other: ["Mod+Y", "Mod+Shift+Z"] }, disabled: () => !deck.canRedo() });

  // ---- the clipboard ----
  // The browser gives the clipboard only to its own events, and these ask for one.
  define("cut", "Cut", () => doc.execCommand("cut"), { disabled: () => noThing() && !typing.place, hint: "Mod+X" });
  define("copy", "Copy", () => doc.execCommand("copy"), { disabled: () => noThing() && !typing.place, hint: "Mod+C" });
  define("paste", "Paste", () => app.paste(), { hint: "Mod+V" });

  // ---- slides ----
  const slides = () => stage.slides();
  const order = () => inOrder(deck.view().slides);
  const slideOf = (id) => deck.view().slides[id];
  // Puts slides one after another behind `after`: [[id, value]] for new ones, and [[id]] for some that move.
  function putAfter(after, entries) {
    const { slides: before } = deck.view();
    const moved = new Set(entries.map(([id]) => id));
    const map = Object.fromEntries(Object.entries(before).filter(([id]) => !moved.has(id)));
    const put = (id, value, pos) => (map[id] = { ...value, props: { ...value.props, pos } });
    for (const [id, value] of entries) {
      const { pos, moves } = placeAfter(map, after);
      for (const [one, to] of moves) put(one, map[one], to);
      put(id, value ?? before[id], pos);
      after = id;
    }
    const isNew = ([id]) => !Object.hasOwn(before, id);
    const all = Object.entries(map);
    return [
      ...all.filter((one) => !isNew(one) && one[1].props.pos !== before[one[0]].props.pos).map(([slide, { props }]) => ({ t: "set", slide, props: { pos: props.pos } })),
      ...all.filter(isNew).map(([slide, value]) => ({ t: "add", slide, value })),
    ];
  }
  // entries are [[id, value]], and now is the one that opens.
  function addSlides(entries, { now = entries[0][0], actions = [] } = {}) {
    const done = edit([...actions, ...putAfter(picked.ids().at(-1) ?? null, entries)]);
    if (done) picked.choose(entries.map(([id]) => id), now);
    return done;
  }
  const addSlide = (value) => addSlides([[newId(), value]]);
  // Nobody wants a second title slide after the first.
  const ONCE = new Set(["title", "section"]);
  const layoutNow = () => stage.slide()?.props["@data-layout"];
  define("new-slide", "New slide", () => addSlide(newSlide(none() ? "title" : ONCE.has(layoutNow()) || !LAYOUT_NAMES[layoutNow()] ? "title-body" : layoutNow())), { keys: "Ctrl+M" });
  define("duplicate-slide", "Duplicate slide", () => {
    const copies = picked.ids().map((slide) => [slide, copySlide({ slide }, slideOf(slide))]);
    addSlides(copies.map(([, { id, value }]) => [id, value]), { now: copies.find(([slide]) => slide === stage.now)[1].id, actions: copies.flatMap(([, { actions }]) => actions) });
  }, { disabled: none });
  define("delete-slide", "Delete slide", () => edit(picked.ids().map((slide) => ({ t: "del", slide }))), { disabled: () => slides().length <= picked.ids().length });
  const isSkipped = (id) => slideOf(id).props["@data-skip"] === "yes";
  const pickedSkipped = () => !none() && picked.ids().every(isSkipped);
  define("skip-slide", "Skip slide", () => {
    const to = pickedSkipped() ? null : "yes";
    edit(picked.ids().map((slide) => ({ t: "set", slide, props: { "@data-skip": to } })));
  }, { disabled: none, checked: pickedSkipped });
  const pickedOut = (how) => slidesOut(picked.ids().map((id) => [id, slideOf(id)]), how);
  define("copy-slide", "Copy slide", () => app.copy(pickedOut()), { disabled: none });
  if (win.matchMedia?.("(any-pointer: coarse)").matches) define("select-slides", "Select more", () => picked.setAdding(!picked.adding), { disabled: none, checked: () => picked.adding });
  // To where `at` of the others stand before them.
  function moveSlides(ids, at) {
    const isOther = (id) => !ids.includes(id);
    const others = slides().filter(isOther);
    if ([...others.slice(0, at), ...ids, ...others.slice(at)].every((id, place) => id === slides()[place])) return;
    const list = order().map(([id]) => id).filter(isOther);
    const after = others[at] === undefined ? list.at(-1) : list[list.indexOf(others[at]) - 1];
    edit(putAfter(after ?? null, ids.map((id) => [id])));
  }
  // How many of the others stand before the first one chosen, and before the last.
  const before = (which) => slides().slice(0, slides().indexOf(picked.ids().at(which))).filter((id) => !picked.ids().includes(id)).length;
  define("slide-up", "Move slide up", () => moveSlides(picked.ids(), before(0) - 1), { disabled: () => none() || before(0) === 0 });
  define("slide-down", "Move slide down", () => moveSlides(picked.ids(), before(-1) + 1), { disabled: () => none() || before(-1) === slides().length - picked.ids().length });
  const allSkipped = () => slides().every(isSkipped);
  const first = () => none() || slides()[0] === stage.now;
  const last = () => none() || slides().at(-1) === stage.now;
  define("next-slide", "Next slide", () => stage.step(1), { keys: ["PageDown", "ArrowDown", "ArrowRight"], local: true, disabled: last });
  define("previous-slide", "Previous slide", () => stage.step(-1), { keys: ["PageUp", "ArrowUp", "ArrowLeft"], local: true, disabled: first });
  define("first-slide", "First slide", () => stage.step(-Infinity), { keys: "Home", local: true, disabled: first });
  define("last-slide", "Last slide", () => stage.step(Infinity), { keys: "End", local: true, disabled: last });
  const layouts = () => Object.entries(LAYOUT_NAMES).map(([name, label]) => ({ id: "layout-" + name, label, checked: picked.ids().every((slide) => slideOf(slide).props["@data-layout"] === name), run: () => edit(picked.ids().flatMap((slide) => relayout({ slide }, slideOf(slide), name))) }));
  define("layout", "Layout", () => app.menu("layout", "Layout", layouts()), { disabled: none });

  // ---- new things ----
  define("text-box", "Text box", () => {
    const id = newId();
    stage.add([[id, textBox()]]);
    stage.openText(id, "end");
  }, { disabled: none });
  const shapes = () => SHAPES.map((name) => ({ id: "shape-" + name, label: SHAPE_NAMES[name], run: () => stage.add([[newId(), shape(name)]]) }));
  define("shape", "Shape", () => app.menu("shape", "Shape", shapes()), { disabled: none, kind: "menu" });
  const lineKinds = () => Object.entries(LINES).map(([end, label]) => ({ id: "line-" + end, label, run: () => stage.add([[newId(), straightLine(end === "none" ? null : end)]]) }));
  define("line", "Line", () => app.menu("line", "Line", lineKinds()), { disabled: none, kind: "menu" });
  define("picture", "Image", () => app.pickPicture(), { disabled: none });
  // make gets charts.js and answers the chart.
  const addChart = (make) => app.charts((charts) => {
    const room = stage.room() ?? undefined;
    stage.add([[newId(), make(charts, room)]], { room });
    if (app.panel() !== "chart-options") app.panel("chart-options");
  });
  define("chart", "Chart", () => app.menu("chart", "Chart", CHARTS.map((type) => ({ id: "chart-" + type, label: CHART_NAMES[type], run: () => addChart(({ newChart }, room) => newChart(type, room)) }))), { disabled: none, kind: "menu" });
  define("chart-options", "Chart options", () => app.panel("chart-options"), { checked: () => app.panel() === "chart-options", disabled: () => app.panel() !== "chart-options" && !stage.chosen().some(([, node]) => isChart(node)) });
  define("media", "Video or audio", () => app.addMedia(), { disabled: none });

  // ---- the table in use ----
  // { place, node, rows, cols }: the rows and columns of the cells somebody is in, or none of them with the whole
  // table chosen.
  function table() {
    const [one, ...others] = stage.chosen();
    if (!one || others.length || !isTable(one[1]) || one[1].props["@data-lock"] === "yes") return null;
    const [obj, node] = one;
    const { place: at, cells } = typing;
    const inside = at?.row === undefined || at.obj !== obj ? [] : cellsOf(node, cells ?? { from: at });
    return { place: { ...slideAt(), obj }, node, rows: [...new Set(inside.map(({ row }) => row))], cols: [...new Set(inside.map(({ col }) => col))] };
  }
  const inTable = (change) => () => {
    const now = table();
    const more = draft(deck);
    change(more, now);
    edit(more.actions);
  };
  const rowsFull = () => rowIds(table()?.node.grid ?? { rows: {} }).length >= MOST.rows;
  const colsFull = () => colsOf(table()?.node.grid ?? { cols: {} }).length >= MOST.cols;
  define("row-above", "Insert row above", inTable((more, { place, node, rows }) => addRow(more, place, rows[0] ?? rowIds(node.grid)[0], false)), { disabled: () => !table() || rowsFull() });
  define("row-below", "Insert row below", inTable((more, { place, node, rows }) => addRow(more, place, rows.at(-1) ?? rowIds(node.grid).at(-1))), { disabled: () => !table() || rowsFull() });
  define("column-left", "Insert column left", inTable((more, { place, node, cols }) => addColumn(more, place, cols[0] ?? colsOf(node.grid)[0], false)), { disabled: () => !table() || colsFull() });
  define("column-right", "Insert column right", inTable((more, { place, node, cols }) => addColumn(more, place, cols.at(-1) ?? colsOf(node.grid).at(-1))), { disabled: () => !table() || colsFull() });
  define("delete-row", "Delete row", inTable((more, { place, rows }) => deleteRows(more, place, rows)), { disabled: () => !table()?.rows.length });
  define("delete-column", "Delete column", inTable((more, { place, cols }) => deleteColumns(more, place, cols)), { disabled: () => !table()?.cols.length });
  define("header-row", "Header row", inTable((more, { place, node }) => setHeader(more, place, !hasHeader(node))), { disabled: () => !table(), checked: () => Boolean(table() && hasHeader(table().node)) });
  define("table-chart", "Make a chart", () => {
    const { node } = table();
    addChart(({ chartFrom }, room) => chartFrom(node, room));
  }, { disabled: () => !table() });
  function addTable(cols, rows) {
    const [id, room] = [newId(), stage.room()];
    stage.add([[id, emptyTable(cols, rows, room)]], { room });
    stage.openText(id);
  }
  define("table", "Table", () => app.menu("table", "Table", [{ type: "sizes", cols: 8, rows: 6, label: "New table", onSelect: addTable }, SEP, ...TABLE]), { disabled: none, kind: "menu" });

  define("duplicate", "Duplicate", () => {
    if (noThing()) return commands.run("duplicate-slide");
    const copies = copyThings(stage.chosen()).map(([id, node]) => [id, node.props.x === undefined ? node : { ...node, props: { ...node.props, x: node.props.x + 2, y: (node.props.y ?? 0) + 3 } }]);
    stage.add(copies);
  }, { keys: "Mod+D", disabled: none });
  // While somebody types, this is for what they chose in the words, and a caret in a cell is not the whole table.
  const inWords = () => Boolean(typing.place) && (Boolean(typing.cells) || typing.ranges().some(({ from, to }) => to > from));
  define("delete-thing", "Delete", () => (inWords() ? typing.erase() : edit(free().map(([obj]) => ({ t: "del", ...slideAt(), obj })))), { keys: ["Delete", "Backspace"], local: true, disabled: () => !inWords() && (typing.place?.row !== undefined || !free().length) });

  // ---- words ----
  const toggles = { bold: ["Bold", "Mod+B"], italic: ["Italic", "Mod+I"], underline: ["Underline", "Mod+U"], strikethrough: ["Strikethrough", { mac: "Mod+Shift+X", other: "Alt+Shift+5" }] };
  for (const [id, [label, keys]] of Object.entries(toggles)) define(id, label, () => look.toggle(id), { keys, disabled: noWords, checked: () => app.look()[id] });

  // A color of the theme as the deck has it, for a place outside of the deck.
  function colorOf(value) {
    const [, name] = /^var\((--[\w-]+)\)$/.exec(value ?? "") ?? [];
    return name ? win.getComputedStyle(root.querySelector(":scope > main")).getPropertyValue(name).trim() || null : (value ?? null);
  }
  const colors = (id, label, more, list) => define(id, label, () => app.colors(id, label, list), { kind: "menu", ...more });
  colors("text-color", "Text color", { disabled: noWords }, (menus) => menus.colors({ current: app.look().color, pick: (to) => look.setWords("color", to), reset: "Reset" }));
  colors("fill-color", "Fill color", { emptyColor: "transparent", disabled: () => !look.canFill() }, (menus) => menus.colors({ current: app.look().fill, pick: look.setFill, reset: "No fill" }));
  define("slide-color", "Background color", () => app.colors("slide-color", "Background color", (menus) => menus.colors({ current: stage.slide().props["css:background"], pick: (to) => edit(picked.ids().map((slide) => ({ t: "set", slide, props: { "css:background": to } }))), reset: "Reset" })), { disabled: none });
  colors("borders", "Border", { emptyColor: "transparent", disabled: () => !look.canBorder() }, (menus) => menus.borders({ border: app.look().border, set: look.setBorder }));
  define("font-family", "Font", () => app.menu("font-family", "Font", [
    { id: "font-default", label: "Default", checked: !app.look().font, run: () => look.setWords("font", null) },
    SEP,
    ...FONTS.map((name) => ({ id: "font-" + name, label: name, font: name, checked: app.look().font === name, run: () => look.setWords("font", name) })),
  ]), { kind: "value", value: "Default", minWidth: "84px", disabled: noWords });
  define("font-size", "Font size", () => app.menu("font-size", "Font size", SIZES.map((size) => ({ id: "font-size-" + size, label: String(size), checked: app.look().size === size, run: () => look.setWords("size", size) }))), { kind: "value", value: "", minWidth: "40px", disabled: noWords });
  const step = (by) => () => {
    const now = app.look().size ?? 32;
    look.setWords("size", by > 0 ? (SIZES.find((size) => size > now) ?? now) : (SIZES.findLast((size) => size < now) ?? now));
  };
  define("larger", "Increase font size", step(1), { keys: "Mod+Shift+.", disabled: noWords });
  define("smaller", "Decrease font size", step(-1), { keys: "Mod+Shift+,", disabled: noWords });

  const aligns = { start: ["Align left", "L"], center: ["Align center", "E"], end: ["Align right", "R"], justify: ["Justify", "J"] };
  for (const [to, [label, key]] of Object.entries(aligns)) define("text-" + to, label, () => look.setAlign(to), { keys: "Mod+Shift+" + key, disabled: noWords, checked: () => app.look().align === to });
  define("text-middle", "Center text vertically", () => look.setProp({ "@data-middle": app.look().middle ? null : "yes" }), { disabled: () => noThing() || noLines(), checked: () => app.look().middle });
  define("align", "Align", () => app.menu("align", "Align", [...Object.keys(aligns).map((to) => "text-" + to), SEP, "text-middle"]), { kind: "menu", icon: "align-left", disabled: noWords });
  define("bullets", "Bulleted list", () => look.setList("bullet"), { keys: "Mod+Shift+8", disabled: noLines, checked: () => app.look().list === "bullet" });
  define("numbers", "Numbered list", () => look.setList("number"), { keys: "Mod+Shift+7", disabled: noLines, checked: () => app.look().list === "number" });
  define("indent", "Increase indent", () => look.indent(1), { keys: "Mod+]", disabled: () => !app.look().list });
  define("outdent", "Decrease indent", () => look.indent(-1), { keys: "Mod+[", disabled: () => !app.look().list });
  define("link", "Link", () => app.openLink(), { keys: "Mod+K", disabled: () => !look.linkRanges().length });
  define("clear-format", "Clear formatting", () => look.clear(), { keys: "Mod+\\", disabled: noWords });

  // ---- what is shown ----
  define("zoom", "Zoom", () => app.menu("zoom", "Zoom", [
    { id: "zoom-fit", label: "Fit", checked: stage.zoom === "fit", run: () => stage.setZoom("fit") },
    ...ZOOMS.map((zoom) => ({ id: "zoom-" + zoom, label: Math.round(zoom * 100) + "%", checked: stage.zoom === zoom, run: () => stage.setZoom(zoom) })),
  ]), { kind: "value", value: "Fit", minWidth: "52px" });
  define("theme", "Theme", () => app.panel("theme"), { checked: () => app.panel() === "theme" });
  define("format", "Format options", () => app.panel("format"), { checked: () => app.panel() === "format" });
  define("animate", "Animations", () => app.panel("animate"), { checked: () => app.panel() === "animate" });
  define("comment", "Comment", () => app.comment(), { keys: "Mod+Alt+M", disabled: none });
  define("comments", "Comments", () => app.panel("comments"), { checked: () => app.panel() === "comments" });
  define("arrange", "Arrange", () => app.menu("arrange", "Arrange", items("arrange")), { kind: "menu", disabled: noThing });
  define("add", "Insert", () => app.menu("add", "Insert", ADD), { kind: "menu" });
  define("text", "Text", () => app.menu("text", "Text", items("format").slice(0, -2)), { kind: "menu", disabled: noWords });
  define("find", "Find", () => app.find(), { keys: "Mod+F", disabled: none });
  define("find-replace", "Find and replace", () => app.find({ replace: true }), { keys: { mac: "Mod+Shift+H", other: "Mod+H" }, disabled: none });
  define("print", "Print", () => printPage(win), { hint: "Mod+P" });
  // together.js sets what this runs, while there is a room.
  commands.define("recovered-edits", { label: "Recovered edits" });
  commands.define("follow", { label: "Follow the presenter" });
  define("clean-copy", "Download without notes and comments", () => app.cleanCopy());
  define("pdf", "Download as PDF", () => app.pdf(), { disabled: allSkipped });
  define("print-notes", "Print with notes", () => app.printNotes(), { disabled: allSkipped });

  // ---- the show ----
  define("present", "Present", () => app.present(), { keys: "Mod+Enter", disabled: allSkipped });
  define("present-start", "Present from the beginning", () => app.present({ start: true }), { keys: "Mod+Shift+Enter", disabled: allSkipped });
  define("speaker", "Presenter view", () => app.present({ speaker: true }), { disabled: allSkipped });
  define("shortcuts", "Keyboard shortcuts", () => app.openShortcuts(), { keys: "Mod+/" });

  return {
    moveSlides,
    addSlide,
    pickedOut,
    // A menu of slide commands says for how many slides they are: Delete 3 slides.
    forPicked(items) {
      const count = picked.ids().length;
      return count < 2 ? items : items.map((one) => (FOR_ALL.has(one) ? { command: one, label: commands.label(one).replace("slide", count + " slides") } : one));
    },
    alignIcon: (align) => ALIGN_ICONS[align] ?? "align-left",
    colorOf,
    // The things that a copy or a cut takes. A locked one stays, so a cut leaves it out.
    clipped({ cut = false } = {}) {
      const entries = cut ? free() : stage.chosen();
      return entries.length ? thingsOut(entries) : null;
    },
    // Answers the ids of the new ones.
    pasteSlides(entries, { moved = false } = {}) {
      const made = entries.map(([, slide]) => copySlide({}, slide, { moved })).map(({ id, value }) => [id, value]);
      return addSlides(made, { now: made.at(-1)[0] }) ? made.map(([id]) => id) : [];
    },
  };
}
