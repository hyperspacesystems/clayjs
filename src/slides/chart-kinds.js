// What a chart is, for the parts that draw none. The drawing is in charts.js, which is fetched for a deck that has one.
export const CHARTS = ["column", "bar", "line", "area", "pie"];
export const CHART_NAMES = { column: "Column", bar: "Bar", line: "Line", area: "Area", pie: "Pie" };
export const LEGENDS = ["right", "bottom", "top", "none"];
export const isChart = (node) => Boolean(node?.grid) && node.art !== undefined && CHARTS.includes(node.props["@data-chart"]);
export const hasChart = ({ objs = {} }) => Object.values(objs).some(isChart);
