import { bevelText } from "../ui/bevel-controls.js";
import { FONT_MONO, TOKENS } from "../ui/bevel.js";

const KEPT = "Saved in this browser";

// The app's reading of what is selected, at the end of the bottom row. In a visitor's own draft it also says where
// their work is, from the moment there is some.
export function buildStatus({ doc, win, theme, name }) {
  let layout = null;
  // A phone shows the short form the app gives, so the tabs beside it keep their room.
  let full = "";
  let brief = "";
  let failed = false;
  const el = bevelText("div", [
    "display:inline-flex",
    "align-items:center",
    `font:500 11.5px/1 ${FONT_MONO}`,
    "font-variant-numeric:tabular-nums",
    `color:${TOKENS["ink-2"]}`,
  ], "", { theme, role: "mutedText" });
  el.setAttribute(`data-${name}-status`, "");

  const kept = () => !failed && Boolean(win.clay?.visitorDrafts?.active && win.clay.visitorDrafts.hasDraft?.());
  function paint() {
    const whole = [kept() ? KEPT : "", full].filter(Boolean).join("  ·  ");
    const shown = layout === "narrow" ? brief : whole;
    if (el.textContent !== shown) el.textContent = shown;
    if (shown !== whole) el.setAttribute("title", whole);
    else el.removeAttribute("title");
  }
  const heard = (what) => () => {
    failed = what;
    paint();
  };
  const listeners = { "clay:drafts-saved": heard(false), "clay:drafts-store-failed": heard(true) };
  for (const [event, fn] of Object.entries(listeners)) doc.addEventListener(event, fn);

  return {
    el,
    set(text, short = text) {
      full = text;
      brief = short;
      paint();
    },
    setLayout(next) {
      layout = next;
      paint();
    },
    dispose() {
      for (const [event, fn] of Object.entries(listeners)) doc.removeEventListener(event, fn);
    },
  };
}
