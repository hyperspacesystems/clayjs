import { FIT, own } from "./deck-doc.js";
import { leastHeight } from "./place.js";

// Words that get smaller when they do not fit their box: data-fit="shrink" on the box, and --fit in its style says how
// much smaller, so a page without this script shows them right. Whoever changes the box works that out, and a coworker's
// screen takes it as it comes: two computers with different fonts would never agree. It is no step of its own for undo,
// because after an undo it is worked out again.
const STEP = 5; // in percent
const LEAST = 50; // from there on the box grows, as one without data-fit does
export const canFit = (node) => Boolean(node?.paras) && (node.props.h !== undefined || leastHeight(node) > 0);
export const fits = (node) => node?.props["@data-fit"] === "shrink";
export const fitOf = (node) => (fits(node) && Number(node.props[FIT])) || 1;
export const fitting = (on) => ({ "@data-fit": on ? "shrink" : null, ...(on ? {} : { [FIT]: null }) });

// How small the words have to be, in percent.
function measure(el, node) {
  const style = el.getAttribute("style");
  const isOver = (percent) => {
    el.style.setProperty("--fit", String(percent / 100));
    return node.props.h === undefined ? el.offsetHeight > leastHeight(node) + 1 : el.scrollHeight > el.clientHeight + 1;
  };
  let to = Math.round(fitOf(node) * 100);
  if (isOver(to)) while (to > LEAST && isOver((to = Math.max(LEAST, to - STEP))));
  else while (to < 100 && !isOver(Math.min(100, to + STEP))) to = Math.min(100, to + STEP);
  el.setAttribute("style", style);
  return to;
}

export function createFitting({ deck, stage }) {
  let seen = deck.view();
  // Boxes this person changed, by slide. One on a slide that is not open has no size yet.
  const due = new Map();

  function fit() {
    const slide = stage.now;
    const actions = [...(due.get(slide) ?? [])].flatMap((obj) => {
      const node = own(stage.slide()?.objs, obj);
      const el = stage.elementOf(obj);
      if (!fits(node) || !canFit(node) || !el?.offsetHeight) return [];
      const to = measure(el, node) / 100;
      return to === fitOf(node) ? [] : [{ t: "set", slide, obj, props: { [FIT]: to === 1 ? null : String(to) } }];
    });
    due.delete(slide);
    if (actions.length) deck.edit(actions, { quiet: true });
  }

  return {
    // Another slide is open.
    fit,
    // After an edit. Other fonts are other sizes on every slide.
    changed(mine) {
      const [was, now] = [seen, deck.view()];
      seen = now;
      if (!mine) return;
      for (const [slide, { objs = {} }] of Object.entries(now.slides)) {
        const before = was.props === now.props ? own(was.slides, slide)?.objs : undefined;
        if (before === objs) continue;
        const others = Object.keys(objs).filter((obj) => fits(objs[obj]) && objs[obj] !== before?.[obj]);
        if (others.length) due.set(slide, new Set([...(due.get(slide) ?? []), ...others]));
      }
      fit();
    },
  };
}
