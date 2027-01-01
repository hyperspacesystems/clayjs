import { pageCss } from "../ui/page-css.js";

const LEAST = 120; // pixels. Less is a bar of the browser, or the one a hardware keyboard brings

// A phone's keyboard lies over the page, and the browser only says how much is left to see. While somebody types
// in the app, its column is that high and begins at the top of what is seen, so its tools stand on the keyboard.
// The page's own CSS gives the column its height, from two properties that are there as long as the keyboard is:
//   height: var(--clay-above-keyboard, <the height it has without one>);
//   margin-bottom: var(--clay-keyboard, 0px);
//   column         the element with the app in it
//   onChange(up)   a keyboard came up, or went away
export function watchKeyboard({ column, onChange = () => {} }) {
  const doc = column.ownerDocument;
  const win = doc.defaultView;
  const seen = win.visualViewport;
  if (!seen) return { up: false, dispose() {} };
  const styles = pageCss(doc);
  let left = 0;

  function measure() {
    const all = doc.documentElement.clientHeight;
    // Two fingers can make the whole page larger, and the keyboard is then as high as before.
    const height = Math.round(seen.height * seen.scale);
    const next = all - height >= LEAST && column.contains(doc.activeElement) ? height : 0;
    if (next !== left) {
      const was = Boolean(left);
      left = next;
      styles.set(left ? `:root { --clay-above-keyboard: ${left}px; --clay-keyboard: ${all - left}px; }` : "");
      if (was !== Boolean(left)) onChange(Boolean(left));
    }
    const { top } = column.getBoundingClientRect();
    // The browser moves the page too, or only what is seen of it, and this brings both back.
    if (left && seen.scale < 1.01 && Math.abs(top - seen.offsetTop) > 1) column.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
  }
  const events = [[seen, "resize"], [seen, "scroll"], [doc, "focusin"]];
  for (const [target, type] of events) target.addEventListener(type, measure);

  return {
    get up() {
      return Boolean(left);
    },
    dispose() {
      for (const [target, type] of events) target.removeEventListener(type, measure);
      styles.remove();
    },
  };
}
