import { tidy } from "./deck-words.js";

// What another page put in a clipboard. Any page can say that it is this app. So what comes from outside of
// this tab is taken apart, and only what a slide can hold gets in: no script, no handler, no address of
// something else than a picture or a film, and nothing that covers the rest of the page.
export const TAGS = /^(?:div|aside|p|h[1-6]|img|table|figure|video|audio|section|t[dh])$/;
const NAMES = /^@(?:data-(?:kind|role|shape|middle|end|group|morph|lock|list|level|align|step|step-by|effect|chart|title|stacked|labels|legend|play|layout|transition|skip|on|theme|ratio)|alt|controls|preload|loop|muted|playsinline|aria-label|hidden)$/;
const DATA = /^data:(?:image\/(?:png|jpeg|webp|gif|avif|svg\+xml)|video\/|audio\/)/i;
const STYLE = /(?:url|image|src)\(|image-set|expression|@import|[<>\\]/i;
const LETTERS = /^css:(?:color|background(?:-color)?|font(?:-.*)?|letter-spacing|word-spacing|line-height|text-.*|vertical-align)$/;
const LINKS = ["http", "https", "mailto", "tel"];

// A browser drops spaces and line breaks in an address before it reads what kind it is.
export function linkOk(address) {
  const kind = /^([a-z][a-z0-9+.-]*):/i.exec(address.replace(/[\0-\x20]/g, ""))?.[1].toLowerCase();
  return kind === undefined || LINKS.includes(kind);
}

// The address of a picture as it works in this page, or null when this page cannot reach it. from is the
// page it was copied from: a picture on a desktop is not there for the readers of a page on the web.
export function sourceHere(src, from) {
  if (DATA.test(src)) return src;
  const here = globalThis.location;
  let at;
  try {
    at = new URL(src, from ?? undefined);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(at.protocol)) return null;
  if (at.origin === here.origin) return at.href === new URL(src, here.href).href ? src : at.pathname + at.search;
  return /^(?:localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(at.hostname) ? null : at.href;
}

export const safeProps = (props, from = null) => Object.fromEntries(Object.entries(props).flatMap(([name, value]) => {
  if (["pos", "x", "y", "w", "h", "r", "part"].includes(name)) return [[name, value]];
  if (name === "tag") return [[name, TAGS.test(value) ? value : "p"]];
  if (name === "@class") return /\b(?:obj|slide)\b/.test(value) ? [[name, /\bslide\b/.test(value) ? "slide" : "obj"]] : [];
  if (name === "@src" || name === "@poster") {
    const src = sourceHere(value, from);
    return src === null ? [] : [[name, src]];
  }
  if (name.startsWith("css:")) return STYLE.test(value) || name === "css:position" ? [] : [[name, value]];
  return NAMES.test(name) ? [[name, value]] : [];
}));

// A slide of its own styles could show what is outside of it, or stand over the page.
export const safeSlide = (props) => Object.fromEntries(Object.entries(safeProps(props)).filter(([name]) => !name.startsWith("css:") || LETTERS.test(name)));

export const safeMarks = (marks) => tidy(marks.map(([n, look]) => [n, Object.fromEntries(Object.entries(look).filter(([name, value]) => {
  if (name.startsWith("css:")) return LETTERS.test(name) && !STYLE.test(value);
  if (name === "a") return linkOk(value);
  if (name.startsWith("a:")) return /^a:(?:target|rel|title)$/.test(name) && look.a !== undefined && linkOk(look.a);
  return name !== "class";
}))]));
