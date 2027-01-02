// How one slide becomes the next while a deck is shown: a cut, a fade, or Morph, where a thing that is on both
// slides (data-morph has the same value) goes from its old place to its new one.
//   transition(kind, old, next, { section, done })   old and next are the pictures, the new one on top.
// Answers { finish } while something moves, and null when there is nothing to wait for.
const MORPH = { duration: 700, easing: "cubic-bezier(.4, 0, .2, 1)" };
const FADE = { duration: 300, easing: "ease-out" };
const BOX = ["left", "top", "width", "height"];
const LOOK = ["color", "backgroundColor", "opacity", "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius"];
const GROUND = ["backgroundColor", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat"];
const HIDDEN = "slides-hidden";

export const calm = (win) => Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

// The words that begin a line, by their number. In Chinese and Japanese a line can break after every letter.
const WORD = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]|[^\s\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]+/g;
function breaks(el) {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  const walk = doc.createTreeWalker(el, 4); // the text in it
  const found = [];
  let count = 0;
  let line = null; // the lowest point of the word before
  while (walk.nextNode()) {
    for (const { 0: word, index } of walk.currentNode.data.matchAll(WORD)) {
      range.setStart(walk.currentNode, index);
      range.setEnd(walk.currentNode, index + word.length);
      const pieces = range.getClientRects?.() ?? [];
      if (!pieces.length) continue;
      const [first] = pieces;
      if (line !== null && (first.top + first.bottom) / 2 > line) found.push(count);
      if (pieces.length > 1) found.push(count + "/" + pieces.length);
      line = pieces[pieces.length - 1].bottom;
      count += 1;
    }
  }
  return found;
}

function read(el, win) {
  const style = win.getComputedStyle(el);
  const turn = Number.parseFloat(style.rotate) || 0;
  const words = el.textContent.trim() !== "";
  const fit = (el.dataset.fit && Number(style.getPropertyValue("--fit"))) || 1; // fit.js
  const inside = el.innerHTML.replace(/ data-(?:pos|step)="[^"]*"/g, "");
  return {
    el, turn, words, fit,
    css: Object.fromEntries([...BOX, "fontSize", ...LOOK].map((name) => [name, style[name]])),
    // Two with the same key are one thing that changes its place and its size. A paragraph that breaks at
    // the same words on both slides does so all the way, because its box and its letters grow evenly.
    key: JSON.stringify([el.localName, style.clipPath, el.getAttribute("src"), inside, !words ? null : turn ? [style.width, Number.parseFloat(style.fontSize) * fit] : breaks(el)]),
  };
}

const pick = (css, names) => Object.fromEntries(names.map((name) => [name, css[name]]));
const near = (from, to) => from + ((((to - from) % 360) + 540) % 360) - 180;

function morph(old, next, win, done) {
  const [before, after] = [old, next].map((picture) => picture.firstElementChild);
  const seen = (slide) => [...slide.children].filter((el) => !el.hasAttribute(HIDDEN)).map((el) => read(el, win));
  const named = (list) => new Map(list.filter(({ el }) => el.dataset.morph).reverse().map((one) => [one.el.dataset.morph, one]));
  const [was, now] = [seen(before), seen(after)];
  const [wasNamed, nowNamed] = [named(was), named(now)];
  const partner = (one, names, back) => {
    const other = names.get(one.el.dataset.morph);
    return other && back.get(one.el.dataset.morph) === one ? other : null;
  };
  const ground = (slide) => {
    const style = win.getComputedStyle(slide);
    return Object.fromEntries(GROUND.map((name) => [name, style[name]]));
  };
  const [oldGround, newGround] = [ground(before), ground(after)];

  const added = [];
  const moves = [];
  const move = (el, from, to) => moves.push([el, [from, to]]);
  // Its place at both ends. Its size too, where there are no words that would break at other places.
  const path = (from, to, names) => [{ ...pick(from.css, names), rotate: from.turn + "deg" }, { ...pick(to.css, names), rotate: near(from.turn, to.turn) + "deg" }];
  const placeOf = ({ words }) => (words ? ["left", "top"] : BOX);
  const freeHeight = { minHeight: "0px" };

  for (const one of now) {
    const from = partner(one, wasNamed, nowNamed);
    if (!from) move(one.el, { opacity: 0 }, { opacity: one.css.opacity });
    else if (from.key === one.key) {
      const [a, b] = path(from, one, [...BOX, "fontSize", ...LOOK]);
      // Its words are as small as they are on the new slide all the way, so the letters make up for that.
      const fontSize = (Number.parseFloat(a.fontSize) * from.fit) / one.fit + "px";
      move(one.el, { ...a, fontSize, ...freeHeight }, { ...b, ...freeHeight });
    } else {
      const [a, b] = path(from, one, placeOf(one));
      move(one.el, { ...a, opacity: 0 }, { ...b, opacity: one.css.opacity });
    }
  }
  // What goes away stands on the new slide for as long as that takes, over and under the same things as before.
  let under = null;
  for (const one of was) {
    const to = partner(one, nowNamed, wasNamed);
    if (to) under = to.el;
    if (to?.key === one.key) continue;
    const { el } = one;
    if (under) under.after(el);
    else after.prepend(el);
    under = el;
    added.push(el);
    el.style.color = one.css.color;
    const [a, b] = to ? path(one, to, placeOf(one)) : [{}, {}];
    move(el, { ...a, opacity: one.css.opacity }, { ...b, opacity: 0 });
  }
  if (GROUND.some((name) => oldGround[name] !== newGround[name])) {
    const sheet = after.ownerDocument.createElement("div");
    Object.assign(sheet.style, { position: "absolute", inset: "0", ...oldGround });
    after.prepend(sheet);
    added.push(sheet);
    move(sheet, { opacity: 1 }, { opacity: 0 });
  }
  old.remove();
  return play(moves, MORPH, () => {
    for (const el of added) el.remove();
    done();
  });
}

function play(moves, timing, done) {
  const running = moves.map(([el, frames]) => el.animate(frames, timing));
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    for (const one of running) one.cancel();
    done();
  };
  if (running.length) running[0].onfinish = finish;
  else finish();
  return over ? null : { finish };
}

export function transition(kind, old, next, { win, done }) {
  if (!next.animate || calm(win)) return null;
  if (kind === "morph") return morph(old, next, win, done);
  if (kind !== "fade") return null;
  return play([[next, [{ opacity: 0 }, { opacity: 1 }]]], FADE, () => {
    old.remove();
    done();
  });
}

// What a click shows comes in softly.
export function appear(elements, win) {
  if (calm(win)) return;
  for (const el of elements) el.animate?.([{ opacity: 0 }, { opacity: win.getComputedStyle(el).opacity }], FADE);
}
