// Tags and elements in HTML text, read as a browser reads them. A page's room region is found with
// this (region.js), and a deck is read with it (../slides/deck-html.js): what a browser takes for a tag
// has to be a tag to both of them, and an element has to end in one place, or a region ends in the
// middle of a slide.

// Elements whose contents are not tags.
export const RAW_TEXT = new Set("script style textarea title xmp iframe noembed noframes noscript plaintext".split(" "));

const SPACE = "\t\n\f\r ";
const GAP = SPACE + "/";
const LETTER = /[a-zA-Z]/;
export const lower = (text) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

// The tag that starts at a "<", or null when it is no tag or the text ends inside it.
export function tagAt(html, at) {
  const closing = html[at + 1] === "/";
  let i = at + (closing ? 2 : 1);
  if (!LETTER.test(html[i] ?? "") || html.indexOf(">", i) < 0) return null;
  const until = (stops) => {
    while (i < html.length && !stops.includes(html[i])) i++;
  };
  const from = i;
  until(GAP + ">");
  const name = lower(html.slice(from, i));
  const attrs = [];
  for (;;) {
    let slash = false;
    while (i < html.length && GAP.includes(html[i])) slash = html[i++] === "/";
    if (i >= html.length) return null;
    // A browser takes </br> for <br>.
    if (html[i] === ">") return closing && name === "br" ? { closing: false, name, attrs: [], self: false, end: i + 1 } : { closing, name, attrs, self: slash, end: i + 1 };
    const start = i++;
    until(GAP + ">=");
    const key = lower(html.slice(start, i));
    let value = "";
    let j = i;
    while (SPACE.includes(html[j] ?? "x")) j++;
    if (html[j] === "=") {
      j++;
      while (SPACE.includes(html[j] ?? "x")) j++;
      i = j;
      if (html[j] === '"' || html[j] === "'") {
        const close = html.indexOf(html[j], j + 1);
        if (close < 0) return null;
        value = html.slice(j + 1, close);
        i = close + 1;
      } else {
        until(SPACE + ">");
        value = html.slice(j, i);
      }
    }
    attrs.push([key, value]);
  }
}

// Where a comment, a doctype or another <! or <? piece ends. 0 when the "<" is only a character,
// and -1 when the text ends first. In a drawing <![CDATA[ goes on to its ]]>, whatever is in it.
export function asideEnd(html, at, inDrawing = false) {
  if (html.startsWith("<!--", at)) {
    if (html[at + 4] === ">") return at + 5;
    if (html.startsWith("->", at + 4)) return at + 6;
    const close = /--!?>/g;
    close.lastIndex = at + 4;
    return close.test(html) ? close.lastIndex : -1;
  }
  if (inDrawing && html.startsWith("<![CDATA[", at)) {
    const close = html.indexOf("]]>", at + 9);
    return close < 0 ? -1 : close + 3;
  }
  const next = html[at + 1];
  if (next !== "!" && next !== "?" && !(next === "/" && at + 2 < html.length && !LETTER.test(html[at + 2]))) return 0;
  const end = html.indexOf(">", at);
  return end < 0 ? -1 : end + 1;
}

// Where the contents of a raw-text element end: at its closing tag, whatever its case, and only when
// the name ends there (</scripture> does not end a script). -1 when it never does.
export function rawEnd(html, name, from) {
  if (name === "script") return scriptEnd(html, from);
  const close = new RegExp("</" + name + "(?=[\\s/>])", "gi");
  close.lastIndex = from;
  return close.exec(html)?.index ?? -1;
}

// In a script, "<script" after "<!--" makes the next "</script>" part of the script's own text.
function scriptEnd(html, from) {
  const mark = /<!--|-->|<(\/?)script(?=[\s/>])/gi;
  let comment = false;
  let inner = false;
  mark.lastIndex = from;
  for (let found; (found = mark.exec(html)); ) {
    if (found[0] === "-->") comment = inner = false;
    else if (found[0] === "<!--") {
      comment = true;
      mark.lastIndex = found.index + 2;
    } else if (!found[1]) inner = comment;
    else if (!inner) return found.index;
    else inner = false;
  }
  return -1;
}

// ---- where elements end ----

const words = (text) => text.split(" ");
export const VOID = new Set(words("area base br col embed hr img input link meta param source track wbr"));
export const DRAWINGS = new Set(["svg", "math"]);
const HEADINGS = words("h1 h2 h3 h4 h5 h6");
const CLOSE_P = new Set([...HEADINGS, ...words("address article aside blockquote center details dialog dir div dl dd dt fieldset figcaption figure footer form header hgroup hr li listing main menu nav ol p pre search section summary table ul")]);
const TABLE_PARTS = new Set(words("caption colgroup tbody td tfoot th thead tr"));
// What an open element has to be inside of for a tag further in to leave it alone.
const APART = words("table td th caption object marquee template svg math");
const P_STOPS = new Set([...APART, "button"]);
const LIST_STOPS = new Set([...APART, ...words("button select tbody tr"), ...[...CLOSE_P].filter((name) => !["address", "div", "p"].includes(name))]);
const NOTHING = new Set();
const TABLE_STOPS = new Set(["table", "template"]);
const WORD_STOPS = new Set([...LIST_STOPS, "address", "div", "p"]);
const SELECT_STOPS = new Set(words("select datalist"));
// A start tag that ends open elements before it, as <li> ends the <li> above it: [what it ends, where
// the search stops].
const ENDS = {
  li: [["li"], LIST_STOPS],
  dt: [["dt", "dd"], LIST_STOPS],
  dd: [["dt", "dd"], LIST_STOPS],
  td: [["td", "th", "caption"], new Set([...TABLE_STOPS, "tr"])],
  tr: [["td", "th", "tr", "caption", "colgroup"], TABLE_STOPS],
  tbody: [[...TABLE_PARTS], TABLE_STOPS],
  option: [["option"], new Set([...SELECT_STOPS, "optgroup"])],
  optgroup: [["option", "optgroup"], SELECT_STOPS],
  a: [["a"], WORD_STOPS],
  button: [["button"], new Set(APART)],
  table: [["table"], new Set(words("td th caption template"))],
};
ENDS.th = ENDS.td;
ENDS.thead = ENDS.tfoot = ENDS.caption = ENDS.colgroup = ENDS.tbody;
// Where HTML goes on inside of a drawing, and the tags that end a drawing they stand in.
const HTML_AGAIN = { svg: words("foreignobject title desc"), math: words("mi mo mn ms mtext annotation-xml") };
// What a closing tag does not reach out of. It does reach out of a drawing or a button nobody closed.
const HELD = new Set([...APART.filter((name) => !DRAWINGS.has(name)), "select"]);
const P_HELD = new Set([...HELD, "button"]);
const LI_HELD = new Set([...HELD, "ul", "ol"]);
const END_DRAWING = new Set([...HEADINGS, ...words("b big blockquote body br center code dd div dl dt em embed head hr i img li listing menu meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var")]);
// And <font>, when it has one of these.
const FONT_LOOKS = new Set(words("color face size"));
// A browser nests elements no deeper than this either.
const DEEPEST = 512;

// The elements that are open at a place in some HTML, from the outside in.
export class OpenElements {
  constructor(...names) {
    this.names = [];
    // For each one, which of them is the drawing that a tag inside it is in, or -1. In a drawing,
    // <path/> closes itself, and <style> and <title> hold tags like any other element.
    this.drawings = [];
    names.forEach((name) => this.push(name));
  }
  get length() {
    return this.names.length;
  }
  get full() {
    return this.length >= DEEPEST;
  }
  push(name) {
    const inside = this.inDrawing();
    this.drawings.push(this.isHtmlAgain(name) ? -1 : inside < 0 && DRAWINGS.has(name) ? this.length : inside);
    this.names.push(name);
  }
  cut(length) {
    this.names.length = this.drawings.length = length;
  }
  inDrawing(at = this.length) {
    return this.drawings[at - 1] ?? -1;
  }
  // Whether HTML goes on inside this one, which stands in a drawing.
  isHtmlAgain(name, at = this.length) {
    return this.inDrawing(at) >= 0 && HTML_AGAIN[this.names[this.inDrawing(at)]].includes(name);
  }
  holdsRaw(name) {
    return RAW_TEXT.has(name) && this.inDrawing() < 0;
  }
  // Whether this start tag opens nothing: it closes itself, or it is a part of a table outside of one.
  closesItself(tag) {
    if (TABLE_PARTS.has(tag.name) && this.length && this.inDrawing() < 0 && !this.names.some((name) => name === "table" || name === "template" || TABLE_PARTS.has(name))) return true;
    return VOID.has(tag.name) || (tag.self && (DRAWINGS.has(tag.name) || this.inDrawing() >= 0));
  }
  // How many are still open once this start tag comes.
  leftBy({ name, attrs }) {
    let left = this.length;
    if (this.inDrawing() >= 0) {
      if (!END_DRAWING.has(name) && !(name === "font" && attrs.some(([key]) => FONT_LOOKS.has(key)))) return left;
      for (let at = this.inDrawing(); at >= 0; at = this.inDrawing(at)) left = at;
    }
    const back = (ends, stops) => {
      for (let i = left - 1; i >= 0; i--) {
        if (ends.includes(this.names[i])) left = i;
        else if (stops.has(this.names[i])) return;
      }
    };
    if (CLOSE_P.has(name)) back(["p"], P_STOPS);
    if (Object.hasOwn(ENDS, name)) back(...ENDS[name]);
    if (HEADINGS.includes(name) && HEADINGS.includes(this.names[left - 1])) left--;
    return left;
  }
  // Which one a closing tag ends, or -1. It never reaches out of a table's cell, and </h2> ends an
  // <h3> too.
  endedBy(name) {
    const stops = name === "template" ? NOTHING : name === "table" || TABLE_PARTS.has(name) ? TABLE_STOPS : name === "p" ? P_HELD : name === "li" ? LI_HELD : HELD;
    const heading = HEADINGS.includes(name);
    for (let i = this.length - 1; i >= 0; i--) {
      if (this.names[i] === name || (heading && HEADINGS.includes(this.names[i]))) return i;
      // A <td> in a drawing is no cell.
      if (this.inDrawing(i) < 0 ? stops.has(this.names[i]) : this.isHtmlAgain(this.names[i], i)) return -1;
    }
    return -1;
  }
}

// Where the element that opened just before from ends: { start, end } of its closing tag, or twice the
// place where a browser ends it when it has none.
export function closeOf(html, name, from) {
  const all = { start: html.length, end: html.length };
  if (RAW_TEXT.has(name)) {
    const at = rawEnd(html, name, from);
    return at < 0 ? all : { start: at, end: tagAt(html, at)?.end ?? html.length };
  }
  const open = new OpenElements(name);
  let i = from;
  for (;;) {
    const lt = html.indexOf("<", i);
    if (lt < 0) return all;
    const tag = tagAt(html, lt);
    if (!tag) {
      const end = asideEnd(html, lt, open.inDrawing() >= 0);
      if (end < 0) return all;
      i = end || lt + 1;
      continue;
    }
    i = tag.end;
    if (tag.closing) {
      const at = open.endedBy(tag.name);
      if (at === 0) return { start: lt, end: tag.end };
      if (at > 0) open.cut(at);
      continue;
    }
    if (!open.holdsRaw(tag.name)) {
      open.cut(open.leftBy(tag));
      if (!open.length) return { start: lt, end: lt };
      if (!open.closesItself(tag) && !open.full) open.push(tag.name);
      continue;
    }
    i = rawEnd(html, tag.name, i);
    if (i < 0) return all;
    i = tagAt(html, i)?.end ?? html.length;
  }
}
