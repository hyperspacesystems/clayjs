import { createPdf, packPicture } from "../lib/pdf-file.js";
import { withoutEnding } from "../lib/page-name.js";
import { RUNTIME_ONLY } from "../ui/bevel-controls.js";
import { dress, makePicture, pictureCss, still } from "./copies.js";
import { titleAsName } from "./names.js";
import { USE, createPainter } from "./painter.js";
import { SLIDE } from "./place.js";

// The slides as a PDF: each one a page with all that its last click shows, drawn as this browser draws it, and its words
// over it, so they can be selected and searched. Skipped slides stay out, as on paper.
export const TEXT = {
  at: (number, total) => "Making the PDF: slide " + number + " of " + total,
  cancel: "Cancel",
  lost: (count) => (count === 1 ? "1 image isn't in the PDF because the browser doesn't let this page copy it. Use Print to save a PDF with it." : count + " images aren't in the PDF because the browser doesn't let this page copy them. Use Print to save a PDF with them."),
  failed: "This browser couldn't make the PDF. Choose Print, then save it as a PDF there.",
};
const POINTS = 0.75; // 13.33 by 7.5 inches, the size of a slide in other apps
const points = ({ left, top, width, height }, zero) => ({ x: (left - zero.left) * POINTS, y: (top - zero.top) * POINTS, w: width * POINTS, h: height * POINTS });
const isSeen = ({ width, height }) => width > 0 && height > 0;
// What somebody put beside the slide is in no picture of it, and its words are not in the file either.
const isOnPage = ({ x, y, w, h }) => x < SLIDE.w * POINTS && y < SLIDE.h * POINTS && x + w > 0 && y + h > 0;

// The words of a picture and where each of them is. One that goes on in the next line is two.
function wordsIn(picture, zero) {
  const doc = picture.ownerDocument;
  const range = doc.createRange();
  const out = [];
  const rectsOf = (node, from, to) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    return [...range.getClientRects()].filter(isSeen);
  };
  const walker = doc.createTreeWalker(picture, 4);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    for (const { 0: word, index } of node.data.matchAll(/\S+\s?/g)) {
      const rects = rectsOf(node, index, index + word.length);
      if (rects.length < 2) {
        if (rects.length) out.push({ text: word.replace(/\s/, " "), ...points(rects[0], zero) });
        continue;
      }
      let line = null;
      let at = index;
      for (const letter of word) {
        const [rect] = rectsOf(node, at, at + letter.length);
        at += letter.length;
        if (!rect) continue;
        if (line && Math.abs(line.top - rect.top) < rect.height / 2) {
          line.text += letter;
          line.right = Math.max(line.right, rect.right);
          line.left = Math.min(line.left, rect.left);
        } else {
          if (line) out.push({ text: line.text, ...points({ ...line, width: line.right - line.left }, zero) });
          line = { text: letter, left: rect.left, right: rect.right, top: rect.top, height: rect.height };
        }
      }
      if (line) out.push({ text: line.text, ...points({ ...line, width: line.right - line.left }, zero) });
    }
  }
  // A bold word can stand a hair higher than its line, and some readers take that for another line.
  let line = null;
  for (const one of out) {
    if (line && Math.abs(one.y - line.y) < 1 && Math.abs(one.h - line.h) < 1) Object.assign(one, { y: line.y, h: line.h });
    else line = one;
  }
  return out.filter(isOnPage);
}
const linksIn = (picture, zero) => [...picture.querySelectorAll("a[href]")].filter(({ href }) => /^(?:https?|mailto|tel):/i.test(href)).flatMap((link) => [...link.getClientRects()].filter(isSeen).map((rect) => ({ url: link.href, ...points(rect, zero) }))).filter(isOnPage);

let running = false;
export async function downloadPdf({ root, clay, notice }) {
  if (running) return;
  running = true;
  const doc = root.ownerDocument;
  const main = root.querySelector(":scope > main");
  const slides = [...main.children].filter((el) => el.localName === "section" && el.getAttribute("data-skip") !== "yes");
  // Where the words are is only known in the page, so each slide stands in it for a moment, where nobody sees it.
  const holder = doc.createElement("div");
  holder.setAttribute("clay", RUNTIME_ONLY);
  holder.style.cssText = "position:fixed;left:-20000px;top:0;visibility:hidden";
  holder.setAttribute("aria-hidden", "true");
  const style = doc.createElement("style");
  style.textContent = pictureCss(USE, 1);
  const picture = makePicture(doc, USE);
  dress(picture, main);
  holder.append(style, picture);
  let stopped = false;
  let said = null;
  let end = null;
  try {
    const { documentName, downloadHtml } = await import("../core/download.js");
    const title = titleAsName(clay) || doc.title;
    const pdf = await createPdf({ title });
    const painter = createPainter(doc);
    await doc.fonts?.ready;
    doc.body.append(holder);
    for (const [at, slide] of slides.entries()) {
      said = TEXT.at(at + 1, slides.length);
      notice.show(said, { calm: true, label: TEXT.cancel, run: () => (stopped = true) });
      picture.replaceChildren(still(slide.cloneNode(true)));
      const zero = picture.getBoundingClientRect();
      const [words, links] = [wordsIn(picture, zero), linksIn(picture, zero)];
      const drawn = await packPicture(await painter.draw(picture));
      if (stopped) return;
      pdf.page({ width: SLIDE.w * POINTS, height: SLIDE.h * POINTS, picture: drawn, words, links });
    }
    if (painter.lost.size) end = TEXT.lost(painter.lost.size);
    const done = await downloadHtml({ html: pdf.blob(), name: (titleAsName(clay) || withoutEnding(documentName())) + ".pdf", type: "application/pdf" });
    if (!done) end = TEXT.failed;
  } catch (error) {
    console.error("clayjs: could not make the PDF", error);
    end = TEXT.failed;
  } finally {
    running = false;
    holder.remove();
    if (said) notice.hide(said);
    if (end) notice.show(end);
  }
}
