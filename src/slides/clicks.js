// What comes with which click while a deck is shown. data-step on a thing or a paragraph gives the order: what
// has the same number comes together, and a number that is left out means nothing. A box with
// data-step-by="line" brings its lines one after another, from its own place in the order. A line can wait longer
// than its box, and one that says it comes before its box comes with it. The points of a list are lines too: in the
// editor most lists are lines already, but a reader has the list as somebody wrote it.
export const stepOf = (value) => (/^[1-9]\d{0,5}$/.test(value ?? "") ? Number(value) : null);

// What a line of a thing waits for by itself, or null.
export const ownStep = (step, value) => {
  const own = stepOf(value);
  return own !== null && (step === null || own > step) ? own : null;
};

const pointsOf = (el) => (/^[uo]l$/.test(el.localName) ? [...el.querySelectorAll("li")] : []);

// [[what the first click shows], [what the second one shows], ...], for the element of a slide.
export function clicksOf(section) {
  const turns = new Map(); // a number -> the clicks it takes
  const put = (step, turn, el) => {
    if (!turns.has(step)) turns.set(step, []);
    (turns.get(step)[turn] ??= []).push(el);
  };
  for (const thing of section.children) {
    const step = stepOf(thing.getAttribute("data-step"));
    if (step !== null) put(step, 0, thing);
    const byLine = step !== null && thing.getAttribute("data-step-by") === "line";
    let turn = 0;
    for (const line of [...thing.children].flatMap((el) => (byLine && pointsOf(el).length ? pointsOf(el) : [el, ...pointsOf(el)]))) {
      const own = byLine ? null : ownStep(step, line.getAttribute("data-step"));
      if (own !== null) put(own, 0, line);
      // The first line comes with its box, and a line with no words with the one above it.
      if (byLine && line.textContent.trim() && turn++ > 0) put(step, turn - 1, line);
    }
  }
  return [...turns].sort(([a], [b]) => a - b).flatMap(([, clicks]) => clicks);
}
