// HTML as a browser reads it, for the deck codec. A deck can be written by a person or an AI in
// any editor, so every page is readable here: a tag nobody closed ends where a browser ends it, a
// closing tag with no element is dropped, and a reference with a name this file does not know is
// kept as it was written. The hosts and every tab read the same bytes with this code, because two
// readers that disagree would give two people two decks.

import { DRAWINGS, OpenElements, RAW_TEXT, asideEnd, closeOf, lower, rawEnd, tagAt } from "../live-room/tags.js";

export { VOID } from "../live-room/tags.js";
const words = (text) => text.split(" ");

// ---- characters written as references ----

const LATIN = words("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml");
const OLD = new Map([...LATIN.map((name, at) => [name, String.fromCharCode(160 + at)]), ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["AMP", "&"], ["LT", "<"], ["GT", ">"], ["QUOT", '"'], ["COPY", "\u00a9"], ["REG", "\u00ae"]]);
const LONGEST = Math.max(...[...OLD.keys()].map((name) => name.length));
const GREEK = "Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega";
const NEWER = "apos:27 Tab:9 NewLine:a excl:21 num:23 dollar:24 percnt:25 lpar:28 rpar:29 ast:2a plus:2b comma:2c period:2e sol:2f colon:3a semi:3b equals:3d quest:3f commat:40 lbrack:5b bsol:5c rbrack:5d lowbar:5f grave:60 lbrace:7b verbar:7c vert:7c rbrace:7d OElig:152 oelig:153 Scaron:160 scaron:161 Yuml:178 fnof:192 circ:2c6 tilde:2dc sigmaf:3c2 thetasym:3d1 upsih:3d2 piv:3d6 ensp:2002 emsp:2003 numsp:2007 puncsp:2008 thinsp:2009 hairsp:200a zwnj:200c zwj:200d lrm:200e rlm:200f hyphen:2010 dash:2010 ndash:2013 mdash:2014 lsquo:2018 rsquo:2019 sbquo:201a ldquo:201c rdquo:201d bdquo:201e dagger:2020 Dagger:2021 bull:2022 hellip:2026 permil:2030 prime:2032 Prime:2033 lsaquo:2039 rsaquo:203a oline:203e frasl:2044 euro:20ac image:2111 weierp:2118 real:211c trade:2122 alefsym:2135 larr:2190 uarr:2191 rarr:2192 darr:2193 harr:2194 crarr:21b5 lArr:21d0 uArr:21d1 rArr:21d2 dArr:21d3 hArr:21d4 forall:2200 part:2202 exist:2203 empty:2205 nabla:2207 isin:2208 notin:2209 ni:220b prod:220f sum:2211 minus:2212 lowast:2217 radic:221a prop:221d infin:221e ang:2220 and:2227 or:2228 cap:2229 cup:222a int:222b there4:2234 sim:223c cong:2245 asymp:2248 ne:2260 equiv:2261 le:2264 ge:2265 sub:2282 sup:2283 nsub:2284 sube:2286 supe:2287 oplus:2295 otimes:2297 perp:22a5 sdot:22c5 lceil:2308 rceil:2309 lfloor:230a rfloor:230b lang:27e8 rang:27e9 loz:25ca starf:2605 star:2606 phone:260e spades:2660 clubs:2663 hearts:2665 diams:2666 check:2713 checkmark:2713 cross:2717 pm:b1 half:bd div:f7 bullet:2022 mldr:2026 horbar:2015 numero:2116 frac13:2153 frac23:2154 frac15:2155 frac18:215b frac38:215c frac58:215d frac78:215e leftarrow:2190 uparrow:2191 rightarrow:2192 downarrow:2193 leftrightarrow:2194 nearr:2197 searr:2198 Leftarrow:21d0 Rightarrow:21d2 Implies:21d2 iff:21d4 approx:2248 leq:2264 geq:2265 in:2208 emptyset:2205 varnothing:2205 square:25a1 squf:25aa bigstar:2605 heartsuit:2665 langle:27e8 rangle:27e9";
export const NAMES = new Map([
  ...OLD,
  ...words(GREEK).flatMap((name, at) => [[name, String.fromCharCode(0x391 + at)], [name.toLowerCase(), String.fromCharCode(0x3b1 + at)]]).filter(([name]) => name !== "-"),
  ...words(NEWER).map((one) => one.split(":")).map(([name, code]) => [name, String.fromCharCode(parseInt(code, 16))]),
]);
const WINDOWS = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";
// Stands for the & of a reference this file has no character for, so the reference is written back
// as it was. U+FDD0 is set aside by Unicode for a program's own use.
export const UNKNOWN = "\ufdd0";

function numbered(code) {
  if (code >= 0x80 && code <= 0x9f) return WINDOWS[code - 0x80];
  return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
}

export function decode(text, inAttribute = false) {
  if (!text.includes("&") && !text.includes(UNKNOWN)) return text;
  return text.replaceAll(UNKNOWN, "\ufffd").replace(/&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z][a-zA-Z0-9]*)(;?))/g, (all, hex, digits, name, end, at, whole) => {
    if (hex !== undefined) return numbered(parseInt(hex, 16));
    if (digits !== undefined) return numbered(parseInt(digits, 10));
    if (end && NAMES.has(name)) return NAMES.get(name);
    if (end) return UNKNOWN + name + end;
    // Without its semicolon only an old name counts, and the longest one that fits.
    for (let n = Math.min(name.length, LONGEST); n > 1; n--) {
      const old = OLD.get(name.slice(0, n));
      if (old === undefined) continue;
      const next = name[n] ?? whole[at + all.length] ?? "";
      return inAttribute && /[a-zA-Z0-9=]/.test(next) ? all : old + name.slice(n);
    }
    return all;
  });
}

const WRITTEN = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\u00a0": "&nbsp;", '"': "&quot;", "\r": "&#13;", "\n": "&#10;" };
const written = (c, at, whole) => {
  if (c !== UNKNOWN) return WRITTEN[c];
  const name = /^([a-zA-Z][a-zA-Z0-9]*);/.exec(whole.slice(at + 1, at + 40))?.[1];
  return name && !NAMES.has(name) ? "&" : "&#xfdd0;";
};
export const encodeText = (text) => text.replace(/[&<>\u00a0\r\n\ufdd0]/g, written);
export const encodeAttribute = (text) => text.replace(/[&<>\u00a0\r\ufdd0"]/g, written);

// ---- elements ----

const attributes = (list) => {
  const out = new Map();
  for (const [name, value] of list) if (!out.has(name)) out.set(name, decode(value, true));
  return out;
};

// The nodes of one level: elements whole, with the text and the comments between them as written.
export function nodes(html) {
  const out = [];
  let i = 0;
  let from = 0;
  const flush = (to) => {
    if (to > from) out.push({ type: "text", raw: html.slice(from, to) });
  };
  for (;;) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    const tag = tagAt(html, lt);
    if (!tag) {
      const end = asideEnd(html, lt);
      if (!end) {
        i = lt + 1;
        continue;
      }
      flush(lt);
      i = from = end < 0 ? html.length : end;
      out.push({ type: "aside", raw: html.slice(lt, i) });
      continue;
    }
    flush(lt);
    if (tag.closing) {
      i = from = tag.end;
      continue;
    }
    const close = new OpenElements().closesItself(tag) ? { start: tag.end, end: tag.end } : closeOf(html, tag.name, tag.end);
    out.push({ type: "element", tag: tag.name, attrs: attributes(tag.attrs), inner: html.slice(tag.end, close.start), raw: html[lt + 1] === "/" ? "<br>" : html.slice(lt, close.end) });
    i = from = close.end;
  }
  flush(html.length);
  return out;
}

// The same HTML with nothing in it that could reach outside: every element is closed, and a closing
// tag with no element is gone. HTML that was whole comes back as it is, letter for letter. parent is
// the element it is inside of, because <path/> closes itself in a drawing and nowhere else.
export function whole(html, parent = "") {
  const open = new OpenElements(...(DRAWINGS.has(parent) ? [parent] : []));
  const least = open.length;
  let out = "";
  let from = 0;
  let i = 0;
  const swap = (to, put, next) => {
    out += html.slice(from, to) + put;
    from = i = next;
  };
  // Closes what is open from left on, before the tag at to that ends it.
  const close = (to, left) => {
    const inside = open.names.slice(left).reverse();
    open.cut(left);
    if (inside.length) swap(to, inside.map((name) => "</" + name + ">").join(""), to);
  };
  let last = "";
  for (;;) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    const tag = tagAt(html, lt);
    if (!tag) {
      const end = asideEnd(html, lt, open.inDrawing() >= 0);
      if (end < 0) {
        last = html.startsWith("<!--", lt) ? "-->" : open.inDrawing() >= 0 && html.startsWith("<![CDATA[", lt) ? "]]>" : ">";
        break;
      }
      if (end) i = end;
      // A tag that never ends, or a "</" at the end, would take in what comes after this piece.
      else if (/^<(?:\/?[a-zA-Z]|\/$)/.test(html.slice(lt, lt + 3))) swap(lt, "&lt;", lt + 1);
      else i = lt + 1;
      continue;
    }
    if (tag.closing) {
      const at = open.endedBy(tag.name);
      if (at < least) {
        // Never puts a "<" and what follows this tag together.
        swap(lt, html[lt - 1] === "<" ? "<!---->" : "", tag.end);
        continue;
      }
      close(lt, at + 1);
      open.cut(at);
      i = tag.end;
      continue;
    }
    if (open.holdsRaw(tag.name)) {
      const start = rawEnd(html, tag.name, tag.end);
      const end = start < 0 ? null : tagAt(html, start);
      if (!end) {
        if (start >= 0) html = html.slice(0, start);
        last = "</" + tag.name + ">";
        if (rawEnd(html + last, tag.name, tag.end) < 0) last = "-->" + last;
        break;
      }
      i = end.end;
      continue;
    }
    close(lt, Math.max(least, open.leftBy(tag)));
    i = tag.end;
    if (html[lt + 1] === "/") swap(lt, "<br>", tag.end);
    if (open.closesItself(tag)) continue;
    if (open.full) swap(lt, "", tag.end);
    else open.push(tag.name);
  }
  return out + html.slice(from) + last + open.names.slice(least).reverse().map((name) => "</" + name + ">").join("");
}

// ---- style ----

// Declarations are written in one order: a shorthand that sets everything goes before what it would take
// back, and -webkit-background-clip after background.
const rank = (name) => (name === "all" ? 0 : name.startsWith("inset") ? 1 : name.startsWith("-") ? 3 : 2);
export const byStyle = (a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);

// The declarations of a style attribute, as [name, value]. One a browser could not read is left out.
export function declarations(style) {
  const out = [];
  let part = "";
  let quote = "";
  let depth = 0;
  let address = false;
  const end = () => {
    const colon = part.indexOf(":");
    const name = part.slice(0, Math.max(colon, 0)).trim();
    const value = part.slice(colon + 1).trim();
    if (name && value) out.push([name.startsWith("--") ? name : lower(name), value]);
    part = "";
  };
  for (let i = 0; i < style.length; i++) {
    const c = style[i];
    if (c === "\\") {
      part += c + (style[++i] ?? "");
      continue;
    }
    if (!quote && c === "/" && style[i + 1] === "*") {
      const close = style.indexOf("*/", i + 2);
      i = close < 0 ? style.length : close + 1;
      continue;
    }
    if (address) address = c !== ")";
    if (address) {
      part += c;
      continue;
    }
    if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if ("([{".includes(c)) {
      depth++;
      // A quote inside of url(it's.png) is a letter. The browser drops that declaration, and only that one.
      address = c === "(" && /url$/i.test(part) && !/^\s*["']/.test(style.slice(i + 1, i + 40));
    } else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    else if (c === ";" && !depth) {
      end();
      continue;
    }
    part += c;
  }
  end();
  return out.filter(([name, value]) => declarationOk(name, value));
}

const PROPERTY = /^(?:--[^\s:;"'()[\]{}\\/]+|-?[a-z][a-z0-9-]*)$/;
// A declaration that stays itself between two others.
export function declarationOk(name, value) {
  if (!PROPERTY.test(name) || typeof value !== "string" || !value || value !== value.trim()) return false;
  if (/^[\w#%., +-]*$/.test(value)) return true;
  let quote = "";
  const open = [];
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\") {
      if (++i >= value.length) return false;
    } else if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "/" && value[i + 1] === "*") return false;
    else if ("([{".includes(c)) open.push(")]}"["([{".indexOf(c)]);
    else if (")]}".includes(c)) {
      if (open.pop() !== c) return false;
    } else if (c === ";" && !open.length) return false;
  }
  return !quote && !open.length;
}
