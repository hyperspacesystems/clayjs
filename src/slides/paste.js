import { forOthers } from "./copies.js";
import { LOOSE, PRIVATE } from "./deck-doc.js";
import { encodeAttribute, encodeText } from "./deck-html.js";
import { BREAK, cutRuns, runsOf, tidy, wordsHtml } from "./deck-words.js";
import { needsFiller, wordsOn } from "./paragraph.js";
import { linkOk, safeMarks } from "./trust.js";

// Words on their way through the clipboard: paragraphs in, paragraphs out. A paragraph is { text, marks,
// props }. marks is null for plain text, which then looks like the words it lands in.

// What this app copies travels whole in one attribute, as JSON with its kind: here { kind: "words", html },
// { kind: "cells", html }, and in clipboard.js things and slides, with the HTML they are saved as. What is inside the element is for other apps. Safari rewrites HTML
// that comes from another site: percents and cqw become pixels, and addresses and empty shapes go. It leaves
// attributes as they are.
const OWN = "data-clay-slides";
const parse = (html) => new DOMParser().parseFromString(html, "text/html").body;
const letters = (text) => clean(text).replace(/\s+/g, "");
// Safari leaves out an empty line that comes first, and the element around it goes with it. With a space that
// stays, the line is not empty.
const EMPTY_START = /^(?:\s|<(?!br\b|img\b)[^>]*>)*?(?=<br\b|(?<=<li\b[^>]*>)\s*<\/li>)/;
export function carry(whole, { text, html: all }) {
  const html = forOthers(all);
  return { text, html: '<meta charset="utf-8"><div ' + OWN + '="' + encodeAttribute(JSON.stringify({ ...whole, html, text })) + '">' + html.replace(EMPTY_START, (start) => start + "&nbsp;") + "</div>" };
}
export const carriedIn = (html) => (html?.includes(OWN) ? parse(html).querySelector("[" + OWN + "]")?.getAttribute(OWN) ?? null : null);
// Another app can keep the attribute while somebody changes the words in it. Then it is not what was copied.
export function readCarried({ text, html }) {
  try {
    const whole = JSON.parse(carriedIn(html));
    return typeof whole?.text === "string" && letters(whole.text) === letters(text) ? whole : null;
  } catch {
    return null;
  }
}

export const clean = (text) => text.replace(/[\0-\x08\x0c\x0e-\x1f\ufdd0]|\p{Surrogate}/gu, "");

// Paragraphs as one, with line breaks between them.
export function joinedUp(paragraphs) {
  const text = paragraphs.map((one) => one.text).join(BREAK);
  if (paragraphs.some(({ marks }) => !marks)) return { text, marks: null };
  return { text, marks: tidy(paragraphs.flatMap((one, n) => [...(n ? [[1, {}]] : []), ...runsOf(one)])) };
}

// ---- out ----

// A cell with a tab or a line break in it, as spreadsheets write one.
const forSheet = (text) => (/[\t\n]|^"/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text);
const plainOf = (node) => (node.text === undefined ? linesIn(node) : [node]).map((line) => line.text.replaceAll(BREAK, "\n")).join("\n");
const alignStyle = ({ props }) => (props["@data-align"] ? ' style="text-align:' + encodeAttribute(props["@data-align"]) + '"' : "");
// rows is rows of cells.
const cellParts = (rows) => ({
  text: rows.map((row) => row.map((cell) => forSheet(plainOf(cell))).join("\t")).join("\n"),
  html: "<table><tbody>" + rows.map((row) => "<tr>" + row.map((cell) => "<" + cell.props.tag + alignStyle(cell) + ">" + (cell.text === undefined ? (cell.html ?? "") : wordsHtml(cell)) + "</" + cell.props.tag + ">").join("") + "</tr>").join("") + "</tbody></table>",
});
export function asCells(rows) {
  const parts = cellParts(rows);
  return carry({ kind: "cells" }, parts);
}

// nodes are paragraphs, and a table between them is { rows }.
export function asClipboard(nodes) {
  const text = nodes.map((node) => (node.rows ? cellParts(node.rows).text : plainOf(node))).join("\n");
  let html = "";
  let depth = 0;
  const listOf = ({ props }) => ({ bullet: "ul", number: "ol" })[props["@data-list"]];
  const open = [];
  const down = (to) => {
    while (open.length > to) html += "</" + open.pop() + ">";
  };
  for (const node of nodes) {
    if (node.rows) {
      down(0);
      html += cellParts(node.rows).html;
      continue;
    }
    const list = listOf(node);
    depth = list ? Math.max(1, Number(node.props["@data-level"]) || 1) : 0;
    if (!list || (open.length === depth && open.at(-1) !== list)) down(Math.max(0, depth - 1));
    down(depth);
    while (open.length < depth) html += "<" + open[open.push(list) - 1] + ">";
    // A browser drops a cell that stands outside of a table, and some of its words with it.
    const tag = list ? "li" : /^t[dh]$/.test(node.props.tag) ? "p" : node.props.tag ?? "p";
    html += "<" + tag + alignStyle(node) + ">" + (node.text === undefined ? (node.html ?? "") : wordsHtml(node) + (needsFiller(node.text) ? "<br>" : "")) + "</" + tag + ">";
  }
  down(0);
  return carry({ kind: "words" }, { text, html });
}
// The lines of a paragraph with more in it than words, such as a list somebody wrote by hand.
export const linesIn = ({ props: { tag = "p" }, html = "" }) => fromHtml("<" + tag + ">" + html + "</" + tag + ">", linkOk);

// ---- in ----

const BLOCK = new Set("address article aside blockquote dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody tfoot thead tr ul".split(" "));
const SKIP = new Set([...LOOSE, "title", "head", "button", "select", "textarea", "iframe", "video", "audio", "svg", "img"]);
const PLAIN = { b: "b", strong: "b", i: "i", em: "i", u: "u", ins: "u", s: "s", strike: "s", del: "s", code: "code", kbd: "kbd", sub: "sub", sup: "sup", mark: "mark" };
// On another page, an address without its site leads nowhere.
const isWhole = (href) => /^(?:https?:|mailto:|tel:|#)/i.test(href);

// How words look inside an element. Google Docs puts everything in a <b> that is not bold, and many apps
// say bold with a style. Colors and sizes stay behind: they belong to the page they come from.
function lookIn(el, look, takes) {
  const next = { ...look };
  const { style } = el;
  const href = el.localName === "a" && el.getAttribute("href");
  if (PLAIN[el.localName]) next[PLAIN[el.localName]] = "";
  if (/^h[1-6]$/.test(el.localName)) next.b = "";
  if (href && takes(href)) next.a = href;
  const weight = style?.fontWeight;
  if (weight) (Number(weight) >= 600 || /^bold/.test(weight) ? (next.b = "") : delete next.b);
  if (style?.fontStyle) (style.fontStyle === "italic" ? (next.i = "") : delete next.i);
  const line = style?.textDecorationLine || style?.textDecoration || "";
  if (/underline/.test(line) && next.a === undefined) next.u = "";
  if (/line-through/.test(line)) next.s = "";
  return next;
}

const keepsSpaces = (el) => el.localName === "pre" || /^(?:pre|pre-wrap|break-spaces)$/.test(el.style?.whiteSpace);
const isHidden = (el) => el.hasAttribute("hidden") || el.style?.display === "none" || el.matches(PRIVATE);
const alignOf = (el) => ({ center: "center", right: "end", end: "end", justify: "justify" })[el.style?.textAlign];
const some = (props) => {
  const given = Object.entries(props).filter(([, value]) => value !== undefined);
  return given.length ? Object.fromEntries(given) : null;
};

// What this app put there, exactly.
function fromOwn(root) {
  const out = [];
  const walk = (parent, list, level) => {
    for (const el of parent.children) {
      const kind = { ul: "bullet", ol: "number" }[el.localName];
      if (kind) walk(el, kind, level + 1);
      else {
        const props = some({ "@data-list": list, "@data-level": level > 1 ? String(level) : undefined, "@data-align": alignOf(el), tag: /^h[1-6]$/.test(el.localName) ? el.localName : undefined });
        const words = wordsOn(el);
        // More than words, such as a list in a list or a table, is as many lines as it shows.
        for (const { text, marks, props: own } of words ? [words] : fromNodes(el, {}, linkOk, props)) out.push({ text, marks: safeMarks(marks), props: own ?? props });
      }
    }
  };
  walk(root, undefined, 0);
  return out;
}

const fromHtml = (html, takes) => fromNodes(parse(html), {}, takes);
function fromNodes(root, given, takes = isWhole, like = null) {
  const out = [];
  let now = null;
  const start = (props = null) => (now = { text: "", runs: [], props });
  const end = () => {
    // Spaces and one line break at the end of a block show nothing, and an empty block is an empty line.
    if (now && (now.text || now.kept)) {
      const { text: all, runs, props, pre } = now;
      const text = (pre ? all : all.replace(/ +$/, "")).replace(/\u2028$/, "");
      out.push({ text, marks: tidy(cutRuns(runs, 0, text.length)), props });
    }
    now = null;
  };
  const put = (text, look, props) => {
    if (!text) return;
    now ??= start(props);
    now.text += text;
    now.runs.push([text.length, look]);
  };
  const walk = (parent, look, props, pre) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) {
        let words = clean(node.data);
        words = pre ? words.replace(/\r?\n/g, BREAK) : words.replace(/[ \t\r\n]+/g, " ");
        if (!pre && (!now?.text || /[ \u2028]$/.test(now.text))) words = words.replace(/^ /, "");
        put(words, look, props);
      } else if (node.nodeType !== 1 || SKIP.has(node.localName) || isHidden(node) || node.className === "Apple-interchange-newline") continue;
      else if (node.localName === "br") {
        now ??= start(props);
        now.kept = true;
        put(BREAK, look);
      } else if (/^t[dh]$/.test(node.localName)) {
        if (node.previousElementSibling) put("\t", look);
        walk(node, lookIn(node, look, takes), props, pre);
      } else if (BLOCK.has(node.localName)) {
        end();
        const list = { ul: "bullet", ol: "number" }[node.localName];
        const level = list ? Number(props?.["@data-level"] ?? (props?.["@data-list"] ? 1 : 0)) + 1 : 0;
        const align = alignOf(node);
        const given = some({ ...props, ...(list ? { "@data-list": list, "@data-level": level > 1 ? String(level) : undefined } : {}), ...(align ? { "@data-align": align } : {}) });
        const holds = [...node.children].some((kid) => BLOCK.has(kid.localName));
        if (!holds) start(given);
        if (!holds && (node.localName === "p" || node.localName === "li")) now.kept = true;
        const inPre = pre || keepsSpaces(node);
        if (now) now.pre = inPre;
        walk(node, lookIn(node, look, takes), given, inPre);
        end();
      } else walk(node, lookIn(node, look, takes), props, pre || keepsSpaces(node));
    }
  };
  walk(root, given, like, keepsSpaces(root));
  end();
  return out;
}

// ---- cells ----

const NO_CELL = { text: "", marks: [], props: {} };
const WIDEST = 50; // how far one cell of a page may reach

// A cell that reaches over others comes apart: its words stay in the first one.
function cellsIn(table, read) {
  const lines = [...table.rows].filter((line) => !isHidden(line));
  const rows = lines.map(() => []);
  lines.forEach((line, at) => {
    let to = 0;
    for (const cell of [...line.cells].filter((one) => !isHidden(one))) {
      while (rows[at][to]) to += 1;
      const [across, down] = [Math.min(WIDEST, cell.colSpan), Math.min(lines.length - at, cell.rowSpan || lines.length)];
      for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) rows[at + y][to + x] = x || y ? NO_CELL : read(cell);
      to += across;
    }
  });
  const wide = Math.max(0, ...rows.map((row) => row.length));
  return rows.map((row) => Array.from({ length: wide }, (_, at) => row[at] ?? NO_CELL));
}
function readCell(cell) {
  return { ...joinedUp(fromNodes(cell, lookIn(cell, {}, isWhole))), props: some({ "@data-align": alignOf(cell) ?? alignOf(cell.firstElementChild ?? cell) }) ?? {} };
}
const readOwn = (cell) => {
  const { text, marks } = wordsOn(cell) ?? joinedUp(fromNodes(cell, {}, linkOk));
  return { text, marks: safeMarks(marks), props: some({ "@data-align": alignOf(cell) }) ?? {} };
};
// Lines with tabs, as many in each. A cell in quotes can hold both.
function cellsInText(text) {
  const rows = [[""]];
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const [letter, row] = [text[at], rows.at(-1)];
    if (quoted) {
      if (letter !== '"') row[row.length - 1] += letter;
      else if (text[at + 1] === '"') row[row.length - 1] += text[(at += 1)];
      else quoted = false;
    } else if (letter === '"' && row.at(-1) === "" && /^"(?:[^"]|"")*"(?:[\t\n]|$)/.test(text.slice(at))) quoted = true;
    else if (letter === "\t") row.push("");
    else if (letter === "\n") rows.push([""]);
    else row[row.length - 1] += letter;
  }
  return rows.every((row) => row.length === rows[0].length) ? rows.map((row) => row.map((words) => ({ ...NO_CELL, text: words.replaceAll("\n", BREAK) }))) : [];
}

// The rows of cells in a clipboard that holds one table and nothing else, or null. One cell is words, and so are
// lines with no tab in them, unless lines says that each is a cell.
export function readCells(data, { lines = false } = {}) {
  const html = data.getData("text/html");
  const text = data.getData("text/plain");
  const carried = readCarried({ text, html });
  if (carried?.kind === "words") return null;
  const own = carried?.kind === "cells";
  const root = html ? parse(own ? String(carried.html) : html) : null;
  for (const loose of root?.querySelectorAll("style, script, title") ?? []) loose.remove();
  const [table, more] = root?.querySelectorAll("table") ?? [];
  if (root && (!table || more || letters(root.textContent) !== letters(table.textContent))) return null;
  const rows = table ? cellsIn(table, own ? readOwn : readCell) : cellsInText(clean(text).replace(/\r\n?/g, "\n").replace(/\n$/, ""));
  return rows.length && rows[0].length > (table || lines ? 0 : 1) && rows.length * rows[0].length > 1 ? rows : null;
}

const fromText = (text) => clean(text).replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((line) => ({ text: line.replaceAll("\v", BREAK), marks: null, props: null }));

// Whether the words of this app in a clipboard have something in them that readParagraphs leaves out.
export function leavesOut(data) {
  const own = readCarried({ text: data.getData("text/plain"), html: data.getData("text/html") });
  return own?.kind === "words" && /<(?:img|svg|video|audio|iframe)\b/i.test(own.html);
}

// The paragraphs in a clipboard, or null when it holds no words.
export function readParagraphs(data) {
  const html = data.getData("text/html");
  const text = data.getData("text/plain");
  // Whole things in a line of words are words like any other.
  const own = readCarried({ text, html });
  const found = own?.kind === "words" && typeof own.html === "string" ? fromOwn(parse(own.html)) : html ? fromHtml(html) : [];
  const out = found.some((one) => one.text) ? found : text ? fromText(text) : [];
  return out.length ? out.map(({ text: words, marks, props }) => ({ text: words, marks: marks && tidy(runsOf({ text: words, marks })), props })) : null;
}
