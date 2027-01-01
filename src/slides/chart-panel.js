import { isComposing } from "../appkit/keys.js";
import { bevelBox, bevelButton, bevelInput, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { CHARTS, LEGENDS, editChart, isChart } from "./charts.js";
import { column, field, quiet } from "./panels.js";
import { readCells } from "./paste.js";
import { CUT, MOST, addColumn, addRow, cellOf, colsOf, deleteColumns, deleteRows, fillCells, rowIds, wordsInto } from "./tables.js";

// The panel for a chart: its kind, its title, its numbers and what is shown with them. The chart is drawn again
// with every letter.
export const TEXT = {
  nothing: "Select a chart on the slide to change it.",
  type: "Chart type",
  title: "Title",
  numbers: "Data",
  addRow: "Add row",
  addColumn: "Add column",
  deleteRow: "Delete row",
  deleteColumn: "Delete column",
  show: "Display",
  stacked: "Stacked",
  labels: "Values",
  legend: "Legend",
  cell: (row, col) => "Row " + row + ", column " + col,
  legends: { auto: "Automatic", right: "Right", bottom: "Bottom", top: "Top", none: "None" },
};
export const CHART_NAMES = { column: "Column", bar: "Bar", line: "Line", area: "Area", pie: "Pie" };
const STACKS = new Set(["column", "bar", "area"]);

//   onCut()   some pasted cells did not fit
export function chartPanel({ theme, stage, deck, onRefused, onCut }) {
  const el = column(theme, "18px");
  const empty = quiet(theme, TEXT.nothing);
  const body = column(theme, "18px");
  el.append(empty, body);

  const chosen = () => {
    const [one, ...others] = stage.chosen();
    return one && !others.length && isChart(one[1]) ? { place: { slide: stage.now, obj: one[0] }, node: one[1] } : null;
  };
  function edit(change, more) {
    const now = chosen();
    if (now && !editChart(deck, now.place, (draft) => change(draft, now), more)) onRefused();
    sync();
  }
  const set = (props, more) => edit((draft, { place }) => draft.put({ t: "set", ...place, props }), more);
  // Each letter is in the deck at once, and all of them are one step to undo.
  const typed = { typing: true };

  const wrapping = (...inside) => {
    const row = bevelBox("div", ["display:flex", "flex-wrap:wrap", "gap:6px"], { theme });
    row.append(...inside);
    return row;
  };
  const part = (title, ...inside) => {
    const box = column(theme, "8px");
    box.append(bevelText("h3", ["margin:0", `font:600 13px/1.3 ${FONT_SANS}`], title, { theme }), ...inside);
    return box;
  };
  function button(name, text, run) {
    const made = bevelButton(text, { theme, onClick: run, extra: ["min-height:30px"] });
    made.setAttribute("data-chart-set", name);
    return made;
  }
  function turn(made, on) {
    made.setAttribute("aria-pressed", String(on));
    made.setOn(on);
  }

  const types = CHARTS.map((type) => [type, button("type-" + type, CHART_NAMES[type], () => set({ "@data-chart": type }))]);
  const title = field(theme, TEXT.title, "data-chart-title");
  title.input.addEventListener("focus", () => deck.pause());
  title.input.addEventListener("input", () => set({ "@data-title": title.input.value || null }, typed));

  // ---- the numbers ----

  const grid = bevelBox("div", ["display:grid", "gap:2px", "overflow-x:auto", "padding:2px"], { theme });
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", TEXT.numbers);
  let fields = []; // [{ row, col, input }]
  let shape = null; // whose rows and columns the fields are for
  let last = null; // the field somebody was in last: { row, col }

  function fieldFor(row, col, [r, c]) {
    const input = bevelInput("input", { theme, rules: [`font:400 12.5px/1.3 ${FONT_SANS}`, "width:100%", "min-width:64px", "height:28px", "padding:0 6px", "font-variant-numeric:tabular-nums", ...(c ? ["text-align:end"] : []), ...(r && c ? [] : ["font-weight:600"])] });
    input.setAttribute("data-chart-cell", r + "," + c);
    input.setAttribute("aria-label", TEXT.cell(r + 1, c + 1));
    input.setAttribute("autocomplete", "off");
    const at = { row, col };
    input.addEventListener("focus", () => {
      last = at;
      deck.pause();
      keys();
      input.select();
    });
    // In Safari the end of the press puts the caret into the words that the focus has just chosen. A drag that chose
    // some of them stays.
    let pressed = false;
    input.addEventListener("pointerdown", () => (pressed = input.getRootNode().activeElement !== input));
    input.addEventListener("mouseup", (event) => {
      const length = input.selectionEnd - input.selectionStart;
      if (pressed && (length === 0 || length === input.value.length)) {
        event.preventDefault();
        input.select();
      }
      pressed = false;
    });
    input.addEventListener("input", () => edit((draft, { place, node }) => draft.put(...wordsInto(cellOf(node, at), { ...place, ...at }, { text: input.value })), typed));
    input.addEventListener("paste", (event) => {
      const rows = event.clipboardData && readCells(event.clipboardData, { lines: true });
      if (!rows) return;
      event.preventDefault();
      let cut = false;
      edit((draft, { place }) => (cut = fillCells(draft, place, at, rows.map((line) => line.map(({ text }) => ({ text, marks: [] }))))));
      if (cut) onCut();
    });
    input.addEventListener("keydown", (event) => {
      const by = { ArrowUp: -1, ArrowDown: 1, Enter: 1 }[event.key];
      if (!by || isComposing(event)) return;
      event.preventDefault();
      fields.find((one) => one.r === r + by && one.c === c)?.input.focus();
    });
    return { ...at, r, c, input };
  }
  function drawGrid(node) {
    const [rows, cols] = [rowIds(node.grid), colsOf(node.grid)];
    const key = JSON.stringify([chosen().place, rows, cols]);
    if (key !== shape) {
      const had = fields.find(({ input }) => input === input.getRootNode().activeElement);
      shape = key;
      fields = rows.flatMap((row, r) => cols.map((col, c) => fieldFor(row, col, [r, c])));
      grid.style.setProperty("grid-template-columns", `repeat(${cols.length}, minmax(64px, 1fr))`, "important");
      grid.replaceChildren(...fields.map(({ input }) => input));
      const same = had && fields.find(({ row, col }) => row === had.row && col === had.col);
      (same ?? (had && fields[0]))?.input.focus({ preventScroll: true });
      if (last && !fields.some(({ row, col }) => row === last.row && col === last.col)) last = null;
    }
    for (const { row, col, input } of fields) {
      const { text = "" } = cellOf(node, { row, col }) ?? {};
      if (input.value !== text) input.value = text;
    }
  }
  const more = {
    addRow: button("add-row", TEXT.addRow, () => edit((draft, { place, node }) => addRow(draft, place, last?.row ?? rowIds(node.grid).at(-1)))),
    addColumn: button("add-column", TEXT.addColumn, () => edit((draft, { place, node }) => addColumn(draft, place, last?.col ?? colsOf(node.grid).at(-1)))),
    deleteRow: button("delete-row", TEXT.deleteRow, () => edit((draft, { place }) => deleteRows(draft, place, [last.row]))),
    deleteColumn: button("delete-column", TEXT.deleteColumn, () => edit((draft, { place }) => deleteColumns(draft, place, [last.col]))),
  };
  // The names and one series of numbers always stay.
  function keys() {
    const { node } = chosen() ?? {};
    if (!node) return;
    const [rows, cols] = [rowIds(node.grid), colsOf(node.grid)];
    more.addRow.setDisabled(rows.length >= MOST.rows);
    more.addColumn.setDisabled(cols.length >= MOST.cols);
    more.deleteRow.setDisabled(!last || rows.length < 3 || last.row === rows[0]);
    more.deleteColumn.setDisabled(!last || cols.length < 3 || last.col === cols[0]);
  }

  // ---- what is shown with them ----

  const stacked = button("stacked", TEXT.stacked, () => set({ "@data-stacked": chosen().node.props["@data-stacked"] === "yes" ? null : "yes" }));
  const labels = button("labels", TEXT.labels, () => set({ "@data-labels": chosen().node.props["@data-labels"] === "yes" ? null : "yes" }));
  const legends = ["auto", ...LEGENDS].map((where) => [where, button("legend-" + where, TEXT.legends[where], () => set({ "@data-legend": where === "auto" ? null : where }))]);
  body.append(part(TEXT.type, wrapping(...types.map(([, made]) => made))), title.wrap, part(TEXT.numbers, grid, wrapping(...Object.values(more))), part(TEXT.show, wrapping(stacked, labels)), part(TEXT.legend, wrapping(...legends.map(([, made]) => made))));

  function sync() {
    const now = chosen();
    setShown(empty, !now);
    setShown(body, Boolean(now), "flex");
    if (!now) return void (shape = null);
    const { props } = now.node;
    for (const [type, made] of types) turn(made, type === props["@data-chart"]);
    for (const [where, made] of legends) turn(made, where === (LEGENDS.includes(props["@data-legend"]) ? props["@data-legend"] : "auto"));
    const words = props["@data-title"] ?? "";
    if (title.input.value !== words) title.input.value = words;
    setShown(stacked, STACKS.has(props["@data-chart"]), "inline-block");
    turn(stacked, props["@data-stacked"] === "yes");
    turn(labels, props["@data-labels"] === "yes");
    drawGrid(now.node);
    keys();
  }
  sync();
  return { el, sync };
}
