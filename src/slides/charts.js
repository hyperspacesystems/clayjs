import { CHART_COLOURS, chartSvg } from "../lib/chart-svg.js";
import { LEGENDS, isChart } from "./chart-kinds.js";
import { print } from "./deck-codec.js";
import { DRAWN_FOR } from "./deck-doc.js";
import { nodes } from "./deck-html.js";
import { BREAK } from "./deck-words.js";
import { gridValue } from "./grid.js";
import { newId, thing } from "./make.js";
import { SLIDE } from "./place.js";
import { cellOf, colsOf, draft, hasHeader, numberIn, numbersIn, rowIds } from "./tables.js";

// Charts. A chart is a hidden table with its numbers, and the drawing of them. The first row names the series,
// and the first column what each number is for. Both are saved, so a page shows a chart without this file. The
// drawing says what it was made from, in data-for, so one whose numbers somebody changed in the file is drawn
// again when the editor sees it.
const SCALE = 1.6; // a slide is read from farther away than a sheet, so its charts have larger letters
// The colors of the theme first, so a chart changes along with it.
const PALETTE = ["var(--slide-accent)", "var(--slide-second)", ...CHART_COLOURS.slice(2)];

const linesOf = (node) => rowIds(node.grid).map((row) => colsOf(node.grid).map((col) => (cellOf(node, { row, col })?.text ?? "").replaceAll(BREAK, " ").trim()));
// The first row holds names, unless it is no header and has a number in it.
const isNamed = (node, [first = []]) => hasHeader(node) || first.slice(1).every((text) => numberIn(text) === null);

export function modelOf(node) {
  const lines = linesOf(node);
  const named = isNamed(node, lines);
  const rows = named ? lines.slice(1) : lines;
  const { "@data-chart": type, "@data-title": title = "", "@data-stacked": stacked, "@data-labels": labels, "@data-legend": legend = null } = node.props;
  return {
    type,
    title,
    stacked: stacked === "yes",
    labels: labels === "yes",
    legend: LEGENDS.includes(legend) ? legend : null,
    categories: rows.map(([name]) => name),
    series: (lines[0] ?? []).slice(1).map((name, at) => ({ name: named ? name : "", values: numbersIn(rows.map((row) => row[at + 1])) })),
  };
}
function sizeOf({ props }) {
  const high = props.h ?? (Number.parseFloat(props["css:min-height"]) || 50);
  return { width: Math.round(((props.w ?? 50) / 100) * (SLIDE.w / SCALE)), height: Math.round((high / 100) * (SLIDE.h / SCALE)) };
}
// What a drawing was made from: the words in the cells, because "1.250" is another number for a coworker in another country.
function printOf(node) {
  const { series, categories, ...look } = modelOf(node);
  return print([look, hasHeader(node), linesOf(node), sizeOf(node)]);
}

// What stands in a chart beside its drawing, such as a caption somebody wrote, stays there.
const isSvg = (node) => node.type === "element" && node.tag === "svg";
function withDrawing(art, svg) {
  const all = nodes(art);
  const at = all.findIndex(isSvg);
  return at < 0 ? svg + art : all.map((node, n) => (n === at ? svg : node.raw)).join("");
}
// The drawing of a chart, as the two values to set on it.
export const drawingOf = (node) => ({ art: withDrawing(node.art, chartSvg({ ...modelOf(node), palette: PALETTE }, sizeOf(node))), [DRAWN_FOR]: printOf(node) });
const drawn = (node) => {
  const { art, ...props } = drawingOf(node);
  return { ...node, props: { ...node.props, ...props }, art };
};
export const isDrawn = (node) => node.props[DRAWN_FOR] === printOf(node) && nodes(node.art).some(isSvg);

// ---- new ones ----

const SAMPLE = [["", "2025", "2026"], ["Spring", "24", "31"], ["Summer", "38", "42"], ["Autumn", "29", "47"]];
function chart(type, rows, { x, y, w, h } = { x: 20, y: 18, w: 60, h: 64 }) {
  const grid = { ...gridValue(rows, newId, { header: true }), props: { "@hidden": "" } };
  return drawn({ props: { ...thing("chart", { "@data-chart": type, x, y, w, h }), tag: "figure" }, grid, art: "" });
}
// A pie shows one series.
export const newChart = (type, room) => chart(type, type === "pie" ? SAMPLE.map((row) => row.slice(0, 2)) : SAMPLE, room);
// The numbers of a table as a chart, as they are now. One with no names gets an empty row for them, so its first numbers
// stay numbers when somebody empties a cell.
export function chartFrom(table, room) {
  const lines = linesOf(table);
  return chart("column", isNamed(table, lines) ? lines : [lines[0].map(() => ""), ...lines], room);
}
// Slides from a clipboard, whose charts have no drawing yet: [[id, slide]].
export const withDrawings = (slides) => slides.map(([id, slide]) => [id, { ...slide, objs: Object.fromEntries(Object.entries(slide.objs).map(([obj, node]) => [obj, isChart(node) ? drawn(node) : node])) }]);

// ---- edits ----

// Changes a chart, and its drawing with it, as one step. change gets a draft: see tables.js.
export function editChart(deck, place, change, more) {
  const edit = draft(deck);
  change(edit);
  const node = edit.node(place);
  if (isChart(node)) edit.put({ t: "set", ...place, props: drawingOf(node) });
  return deck.edit(edit.actions, more);
}

// Draws every chart again that does not show its numbers. Two tabs with two versions of this file could do
// that in turns for ever, so the same drawing is made a few times at most.
const TIMES = 3;
export function createRedraw(deck) {
  const fine = new WeakSet();
  const times = new Map();
  return function redraw() {
    const actions = [];
    for (const [slide, { objs = {} }] of Object.entries(deck.view().slides)) {
      for (const [obj, node] of Object.entries(objs)) {
        if (!isChart(node) || fine.has(node)) continue;
        fine.add(node);
        const key = [slide, obj, printOf(node)].join("/");
        const count = times.get(key) ?? 0;
        if (isDrawn(node) || count >= TIMES) continue;
        times.set(key, count + 1);
        const action = { t: "set", slide, obj, props: drawingOf(node) };
        if (deck.codec.validate(action)) actions.push(action);
      }
    }
    if (actions.length) deck.edit(actions, { quiet: true });
  };
}
