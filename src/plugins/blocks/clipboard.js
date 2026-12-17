// The blocks clipboard: what a copy of a unit writes and what a paste reads back. The
// HTML flavor wraps the unit's saved form in <div data-clay-blocks>, so only blocks
// copied from a blocks page paste as blocks. A table row also travels inside
// <table data-clay-rows>, because the HTML parser drops a <tr> outside a table.
import { host } from "./host.js";
import { atTop, blocksIn } from "./rules.js";

const MARKER = "data-clay-blocks";
const ROWS = "data-clay-rows";

export function clipboardHTML(unit) {
  const doc = unit.ownerDocument;
  const marker = doc.createElement("div");
  marker.setAttribute(MARKER, "");
  let into = marker;
  if (unit.nodeName === "TR") {
    const table = doc.createElement("table");
    table.setAttribute(ROWS, "");
    marker.append(table);
    into = table.createTBody();
  }
  into.append(host.RichClay.savedClone(unit));
  return marker.outerHTML;
}

const textOf = (block) => (block.nodeName === "PRE" ? block.textContent : block.textContent.replace(/\s+/g, " ").trim());

// The plain-text flavor: one paragraph per text block.
export function unitText(unit) {
  const top = atTop(unit);
  return (top ? [top] : blocksIn(unit)).filter((entry) => !entry.media).map((entry) => textOf(entry.block)).filter(Boolean).join("\n\n");
}

// The rows a blocks clipboard holds, or null for any other HTML. Any site can write
// the marker, so the rows are sanitized: they keep the markup a block wears and lose
// scripts, event handlers and javascript: links.
export function rowsFrom(html) {
  if (!html?.includes(MARKER)) return null;
  const fragment = window.DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, ADD_ATTR: ["editable", "clay-editable", "target"], FORBID_TAGS: ["style", "form"] });
  const marker = fragment.querySelector(`[${MARKER}]`);
  if (!marker) return null;
  const table = marker.querySelector(`:scope > table[${ROWS}]`);
  return table ? [...table.rows] : [...marker.children];
}

// Plain text split at its blank lines, or null when it holds one paragraph.
export function paragraphsOf(text) {
  const paragraphs = (text ?? "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/).map((part) => part.trim()).filter(Boolean);
  return paragraphs.length > 1 ? paragraphs : null;
}
