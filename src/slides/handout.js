import { printPage } from "../dom/print-page.js";
import { FONT_SANS } from "../ui/bevel.js";
import { RUNTIME_ONLY } from "../ui/bevel-controls.js";
import { dress, makePicture, pictureCss, still } from "./copies.js";

// Paper with notes: each slide on a page of its own with its notes under it. The page gets a copy of the slides
// that only paper shows, and it goes away after printing.
const WIDTH = 660; // fits between the edges of A4 and of Letter
const css = `@media screen { [slides-handout] { display: none; } }
@page { size: portrait; margin: 14mm; }
@media print {
  html, body { display: block; height: auto; margin: 0; padding: 0; overflow: visible; background: none; }
  body > :not([slides-handout]) { display: none !important; }
  [slides-handout] { display: block; color: #141821; font: 400 11pt/1.5 ${FONT_SANS}; }
  [slides-handout] > article { break-after: page; }
  [slides-handout] > article:last-child { break-after: auto; }
  ${pictureCss("print", WIDTH / 1280)}
  [slides-picture="print"] { outline: 1px solid #C5CCD8; break-inside: avoid; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  [slides-handout] > article > p { margin: 8px 0 14px; font-size: 9pt; color: #525C6E; }
  [slides-handout] > article > div:last-child { max-width: 65ch; overflow-wrap: anywhere; }
  [slides-handout] > article > div:last-child :is(p, h1, h2, h3, h4, h5, h6) { margin: 0 0 .6em; font: inherit; white-space: pre-wrap; }
}`;
const PICTURES = 4000; // the longest wait for a picture that does not come

export async function printWithNotes(root, { label = (number) => String(number) } = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const main = root.querySelector(":scope > main");
  doc.querySelector("[slides-handout]")?.remove();
  const holder = doc.createElement("div");
  holder.setAttribute("slides-handout", "");
  holder.setAttribute("clay", RUNTIME_ONLY);
  const style = doc.createElement("style");
  style.textContent = css;
  holder.append(style);
  // With the numbers of the show.
  [...main.children].filter((el) => el.localName === "section" && el.getAttribute("data-skip") !== "yes").forEach((section, at) => {
    const sheet = doc.createElement("article");
    const picture = makePicture(doc, "print");
    dress(picture, main);
    picture.append(still(section.cloneNode(true)));
    const number = doc.createElement("p");
    number.textContent = label(at + 1);
    const notes = doc.createElement("div");
    const aside = section.querySelector(':scope > aside[data-kind="notes"]');
    if (aside) notes.append(...still(aside.cloneNode(true)).childNodes);
    sheet.append(picture, number, notes);
    holder.append(sheet);
  });
  doc.body.append(holder);
  const pictures = [...holder.querySelectorAll("img")].map((img) => img.decode?.().catch(() => {}));
  let timer = null;
  await Promise.race([Promise.all(pictures), new Promise((done) => (timer = win.setTimeout(done, PICTURES)))]);
  win.clearTimeout(timer);
  win.addEventListener("afterprint", () => holder.remove(), { once: true });
  printPage(win);
}
