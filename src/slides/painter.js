import { NAME, pictureCss } from "./copies.js";
import { SLIDE } from "./place.js";

// Draws the picture of a slide (copies.js) on a canvas. Every browser draws HTML that stands in an SVG picture, but
// nothing in that is fetched, so the page's styles and each picture are put into it first.
export const USE = "pdf";
const DETAIL = 2; // points of the canvas for each pixel of the slide
const ADDRESS = /url\(\s*(["']?)(?!data:|#)([^"')]+)\1\s*\)/gi;
// In a picture a link is no link, and has no line under it.
const START = ":where(a[href]) { text-decoration: underline; }\n";
// The page's own styles for html and body reach the slide, as its colors or its font, and don't move it.
const PAGE = "html, body { position: static !important; display: block !important; width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: visible !important; background: none !important; transform: none !important; filter: none !important; opacity: 1 !important; }\n";
// What XML can't hold.
const BROKEN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const whole = (address, base) => {
  try {
    return new URL(address, base).href;
  } catch {
    return null;
  }
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const asData = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});
async function open(svg) {
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  return image;
}
const framed = (width, height, inner, size = "16px") => '<svg xmlns="http://www.w3.org/2000/svg" font-size="' + size + '" width="' + width + '" height="' + height + '"><foreignObject width="' + width + '" height="' + height + '">' + inner + "</foreignObject></svg>";
function canvasOf(width, height) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })];
}

export function createPainter(doc) {
  const found = new Map(); // what is at an address, as a data: address, or null
  const lost = new Set(); // pictures of other sites that don't let this page read them
  const fetched = (address) => {
    if (!address) return null;
    if (!found.has(address)) found.set(address, fetch(address).then((answer) => (answer.ok ? answer.blob() : null)).then((blob) => blob && asData(blob)).catch(() => null));
    return found.get(address);
  };
  async function inlined(text, base) {
    const held = new Map();
    for (const [, , address] of text.matchAll(ADDRESS)) if (!held.has(address)) held.set(address, await fetched(whole(address, base)));
    return text.replace(ADDRESS, (all, _, address) => (held.get(address) ? 'url("' + held.get(address) + '")' : all));
  }

  const plain = (family) => family.replace(/["']/g, "").trim().toLowerCase();
  const fonts = new Set([...(doc.fonts ?? [])].filter(({ status }) => status === "loaded").map(({ family }) => plain(family)));
  // The rules of a style sheet of another site can be read only from its text.
  async function rulesIn(sheet) {
    try {
      return [...sheet.cssRules];
    } catch {
      const text = await fetch(sheet.href).then((answer) => (answer.ok ? answer.text() : "")).catch(() => "");
      const own = new CSSStyleSheet();
      own.replaceSync(text);
      return [...own.cssRules];
    }
  }
  async function rulesOf(sheet) {
    let text = "";
    for (const rule of await rulesIn(sheet)) {
      // Only the fonts that are in use, because some sites list hundreds of files.
      if (rule.type === 5 && !fonts.has(plain(rule.style.getPropertyValue("font-family")))) continue;
      text += (rule.styleSheet ? await rulesOf(rule.styleSheet) : rule.cssText) + "\n";
    }
    text = await inlined(text, sheet.href ?? doc.baseURI);
    return sheet.media?.length ? "@media " + sheet.media.mediaText + " {\n" + text + "}\n" : text;
  }
  let css = null;
  const styles = async () => {
    let text = START;
    for (const sheet of doc.styleSheets) if (!sheet.disabled) text += await rulesOf(sheet);
    // The root of the drawing is its svg element.
    return text.replaceAll(":root", ":is(html, :root)") + PAGE + pictureCss(USE, DETAIL);
  };

  async function sourceOf(picture) {
    const there = doc.implementation.createHTMLDocument("");
    const copy = there.importNode(picture, true);
    for (const name of ["documentElement", "body"]) for (const { name: key, value } of doc[name].attributes) if (NAME.test(key)) there[name].setAttribute(key, value);
    for (const film of copy.querySelectorAll("video")) {
      const still = there.createElement(film.hasAttribute("poster") ? "img" : "div");
      for (const { name, value } of film.attributes) if (/^(?:class|style|data-.*)$/.test(name)) still.setAttribute(name, value);
      if (film.hasAttribute("poster")) still.setAttribute("src", film.getAttribute("poster"));
      else still.style.background = "#0B0C13";
      film.replaceWith(still);
    }
    for (const image of copy.querySelectorAll("img")) {
      for (const name of ["srcset", "loading", "sizes"]) image.removeAttribute(name);
      // Otherwise Safari draws the slide first and has a large picture later.
      image.setAttribute("decoding", "sync");
      const address = image.getAttribute("src") ?? "";
      if (!address || address.startsWith("data:")) continue;
      const data = await fetched(whole(address, doc.baseURI));
      if (!data) lost.add(address);
      // With no picture and no address, a browser draws nothing.
      if (data) image.setAttribute("src", data);
      else image.removeAttribute("src");
    }
    // A remark in HTML can have two dashes in it, and in XML that is no remark.
    const remarks = there.createTreeWalker(copy, 128);
    while (remarks.nextNode()) remarks.currentNode.data = "";
    for (const el of copy.querySelectorAll("*")) {
      for (const { name, namespaceURI } of [...el.attributes]) if (!namespaceURI && !NAME.test(name)) el.removeAttribute(name);
      if (el.getAttribute("style")?.includes("url(")) el.setAttribute("style", await inlined(el.getAttribute("style"), doc.baseURI));
    }
    const style = there.createElement("style");
    style.textContent = await (css ??= styles());
    there.head.replaceChildren(style);
    there.body.replaceChildren(copy);
    return framed(SLIDE.w * DETAIL, SLIDE.h * DETAIL, new XMLSerializer().serializeToString(there.documentElement), getComputedStyle(doc.documentElement).fontSize).replace(BROKEN, "");
  }

  const [canvas, at] = canvasOf(SLIDE.w * DETAIL, SLIDE.h * DETAIL);
  return {
    lost,
    async draw(picture) {
      const svg = await sourceOf(picture);
      const image = await open(svg);
      const paint = () => {
        at.fillStyle = "#F6F7F9";
        at.fillRect(0, 0, canvas.width, canvas.height);
        at.drawImage(image, 0, 0);
      };
      paint();
      // Safari has a large picture in a background a moment after the first drawing that needs it.
      if (svg.includes("url(&quot;data:image") || svg.includes('url("data:image')) {
        await pause(150);
        paint();
      }
      return canvas;
    },
  };
}
