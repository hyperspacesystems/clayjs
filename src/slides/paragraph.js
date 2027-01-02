import { BREAK, readWords, stable, wordsHtml } from "./deck-words.js";

// A paragraph as it is on the screen while somebody edits. A browser shows no line for an empty one, nor
// after a line break at the end, so such a paragraph has one more <br> there than in the file.
export const needsFiller = (text) => !text || text.endsWith(BREAK);

// The words in a paragraph of the page, or null when it holds more than words.
export function wordsOn(el) {
  const words = readWords(el.innerHTML);
  if (!words?.text.endsWith(BREAK)) return words;
  const { text, marks } = words;
  const last = marks.at(-1);
  return { text: text.slice(0, -1), marks: last ? (last[0] > 1 ? [...marks.slice(0, -1), [last[0] - 1, last[1]]] : marks.slice(0, -1)) : marks };
}

// Shows these words. What the browser typed is left alone when it says the same, so the caret stays.
// Answers the text that was there when it was written anew.
export function showWords(el, { text, marks }) {
  const now = wordsOn(el);
  const same = now && now.text === text && stable(now.marks) === stable(marks);
  if (same && (!needsFiller(text) || el.querySelector("br"))) return null;
  el.innerHTML = wordsHtml({ text, marks }) + (needsFiller(text) ? "<br>" : "");
  return now?.text ?? el.textContent;
}

// ---- where the caret is, as a number of characters. A line break, an image and a drawing are one each. In a list
// that is one piece, so is the step to the next point: its start is not the end of the point before, also when one of
// them has no words ----

const ONE = /^(?:br|img|svg)$/;
const BLOCK = /^(?:li|dt|dd|p|div|pre|blockquote|td|th)$/;
// The line feeds and spaces between two points in the file, which nobody sees.
const BESIDE = /^(?:li|dt|dd|p|div|pre|blockquote|td|th|tr|ul|ol|dl|table|thead|tbody|tfoot|h[1-6])$/;
const isBetween = (node) => node.nodeType === 3 && /^[ \t\r\n\f]*$/.test(node.data) && !node.parentNode?.closest?.("pre") && [node.previousSibling, node.nextSibling].some((one) => BESIDE.test(one?.localName));
// The first thing in a point, or in the whole, starts where that starts.
const isFirst = ({ previousSibling: one }) => !one || (isBetween(one) && isFirst(one));
const startsWithIt = (node, root) => isFirst(node) && (node.parentNode === root || BLOCK.test(node.parentNode.localName) || startsWithIt(node.parentNode, root));
function* pieces(root) {
  const walk = root.ownerDocument.createTreeWalker(root, 5, { acceptNode: (node) => (node.parentNode.closest?.("svg") || isBetween(node) ? 2 : node.nodeType === 3 || ONE.test(node.localName) || BLOCK.test(node.localName) ? 1 : 3) });
  for (let node = walk.nextNode(); node; node = walk.nextNode()) yield [node, node.nodeType === 3 ? node.data.length : ONE.test(node.localName) || !startsWithIt(node, root) ? 1 : 0];
}

export function offsetIn(el, node, offset) {
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  if (isBetween(node)) range.setEndBefore(node);
  else range.setEnd(node, offset);
  const at = [...pieces(range.cloneContents())].reduce((sum, [, length]) => sum + length, 0);
  // Behind the extra <br> is still the end of the words.
  return Math.min(at, wordsOn(el)?.text.length ?? at);
}

// How many there are.
export const lengthOf = (el) => offsetIn(el, el, el.childNodes.length);

// One letter for each of them, to see what somebody else changed in front of a caret.
export const lettersOf = (el) => [...pieces(el)].map(([node, length]) => (node.nodeType === 3 ? node.data : BREAK.repeat(length))).join("");

// The place of the caret after so many characters: [node, offset]. Between two looks it is at the end of
// the first, as a browser has it, so the next letter looks like the one before it.
export function pointAt(el, at) {
  let left = at;
  let here = [el, el.childNodes.length];
  for (const [node, length] of pieces(el)) {
    const beside = (by) => [node.parentNode, [...node.parentNode.childNodes].indexOf(node) + by];
    if (node.nodeType === 3 && left <= length) return [node, left];
    if (left < length) return ONE.test(node.localName) ? beside(0) : here;
    left -= length;
    if (!left) here = ONE.test(node.localName) ? beside(1) : [node, 0];
  }
  return here;
}
