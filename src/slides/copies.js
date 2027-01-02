import { PRIVATE } from "./deck-doc.js";
import { SLIDE } from "./place.js";

// Pictures of slides, for the list at the side, the show, the speaker's window and paper: the slide's own
// elements again, so the file's own style draws them. Notes and comments stay out, and what names an element,
// because a name belongs to one element in a page. Inside a drawing the names stay, in another form, because its
// colors and shapes are found by them.
//   makePicture(doc, use)   an element for one picture. use names the style below
//   dress(picture, main)    gives it the deck's look
//   still(node), live(node) make a copy of a slide fit for it, without or with what plays
//   forOthers(html, options) is the HTML of slides for somebody else, without what no reader sees, however deep it is
//                           in them. notes: they may see the speaker notes. also: a selector for more that goes
const MAIN_ONLY = /^(?:on|id$|data-notes$|tabindex$|aria-|slides-)/;
const NOT_COPIED = /^(?:id|data-id|name|contenteditable|spellcheck|slides-.*)$/;

// What a <template> holds is a page of its own, which a search of the page around it passes by.
const pagesIn = (content) => [content, ...[...content.querySelectorAll("template")].flatMap((one) => pagesIn(one.content))];

export function forOthers(html, { notes = false, also = null } = {}) {
  if (!also && !/<aside\b|<!--|data-kind\s*=\s*["']?(?:notes|comment)/i.test(html)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const unseen = [notes ? PRIVATE + ':not([data-kind="notes"])' : PRIVATE, ...(also ? [also] : [])].join();
  const gone = pagesIn(template.content).flatMap((page) => {
    const remarks = document.createTreeWalker(page, 128);
    const found = [...page.querySelectorAll(unseen)];
    while (remarks.nextNode()) found.push(remarks.currentNode);
    return found;
  });
  if (!gone.length) return html;
  for (const node of gone) node.remove();
  return template.innerHTML;
}

export const pictureCss = (use, scale) => `[slides-picture="${use}"] { position: relative; display: block; overflow: hidden; width: ${SLIDE.w * scale}px; height: ${SLIDE.h * scale}px; margin: 0; padding: 0; background: none; }
  [slides-picture="${use}"] > * { position: absolute; left: 0; top: 0; display: block; box-sizing: border-box; width: ${SLIDE.w}px; height: ${SLIDE.h}px; margin: 0; break-after: auto; transform: scale(${scale}); transform-origin: 0 0; }`;

export function makePicture(doc, use) {
  const picture = doc.createElement("div");
  picture.setAttribute("slides-picture", use);
  return picture;
}

// HTML has names that no script can set and no XML can hold, such as @click.
export const NAME = /^[a-z_][\w.-]*$/i;
export const lookOf = (main) => [...main.attributes].filter(({ name }) => NAME.test(name) && !MAIN_ONLY.test(name)).map(({ name, value }) => [name, value]);
export function dress(picture, main) {
  for (const { name } of [...picture.attributes]) if (!/^(?:slot|slides-|aria-|inert)/.test(name)) picture.removeAttribute(name);
  for (const [name, value] of lookOf(main)) picture.setAttribute(name, value);
}

// mark is the same each time for the same slide, so two copies of it are equal.
function rename(drawing, mark) {
  const all = [drawing, ...drawing.querySelectorAll("*")];
  const names = new Set(all.map((el) => el.id).filter(Boolean));
  if (!names.size) return;
  const other = (name) => (names.has(name) ? name + mark : name);
  for (const el of all) for (const { name, value } of [...el.attributes]) {
    const next = name === "id" ? other(value) : /^(?:xlink:)?href$/.test(name) ? value.replace(/^#(.+)$/, (_, to) => "#" + other(to)) : value.replace(/url\(\s*(["']?)#([^"')]+)\1\s*\)/g, (_, quote, to) => "url(#" + other(to) + ")");
    if (next !== value) el.setAttribute(name, next);
  }
}
const inDrawing = (el) => el.closest("svg") !== null;

function clean(node, gone, use) {
  for (const el of node.querySelectorAll(gone + ", [slides-player]")) el.remove();
  const mark = "-" + use + "-" + (node.getAttribute?.("data-id") ?? "");
  for (const drawing of node.querySelectorAll("svg:not(svg svg)")) rename(drawing, mark);
  // The line break that keeps an empty line open in the editor. In the file such a line is empty, and its list shows no mark.
  for (const br of node.querySelectorAll("[data-pos] > br:only-child")) if (!br.parentNode.textContent) br.remove();
  const all = [...node.querySelectorAll("*")];
  for (const el of node.nodeType === 1 ? [node, ...all] : all) for (const { name } of [...el.attributes]) if (NOT_COPIED.test(name) && !(name === "id" && inDrawing(el))) el.removeAttribute(name);
  // Somebody asked to see this slide, skipped or not.
  for (const el of node.nodeType === 1 ? [node] : node.children) el.removeAttribute("data-skip");
  return node;
}
export function live(node) {
  for (const el of node.querySelectorAll("[slides-controls]")) el.setAttribute("controls", "");
  clean(node, PRIVATE + ", script", "live");
  // A link opens beside the show, which would be gone otherwise.
  for (const link of node.querySelectorAll("a[href]")) {
    if (/^(?:#|mailto:|tel:)/i.test(link.getAttribute("href"))) continue;
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener");
  }
  // The show starts a film when it can be seen.
  for (const el of node.querySelectorAll("video, audio")) {
    if (el.hasAttribute("autoplay")) el.setAttribute("data-play", "auto");
    el.removeAttribute("autoplay");
    el.setAttribute("playsinline", "");
    // A copy has the attribute, and not every browser is silent for it.
    el.muted = el.hasAttribute("muted");
  }
  return node;
}
export function still(node) {
  clean(node, PRIVATE + ", script, iframe, audio", "still");
  for (const el of node.querySelectorAll("video")) for (const name of ["autoplay", "controls"]) el.removeAttribute(name);
  return node;
}
