import { bevelText } from "../ui/bevel-controls.js";
import { FONT_MONO, TOKENS } from "../ui/bevel.js";

// The app's reading of what is selected, at the end of the bottom row.
export function buildStatus({ theme, name }) {
  let layout = null;
  // A phone shows the short form the app gives, so the tabs beside it keep their room.
  let full = "";
  let brief = "";
  const el = bevelText("div", [
    "display:inline-flex",
    "align-items:center",
    `font:500 11.5px/1 ${FONT_MONO}`,
    "font-variant-numeric:tabular-nums",
    `color:${TOKENS["ink-2"]}`,
  ], "", { theme, role: "mutedText" });
  el.setAttribute(`data-${name}-status`, "");

  function paint() {
    const shown = layout === "phone" ? brief : full;
    if (el.textContent !== shown) el.textContent = shown;
    if (shown !== full) el.setAttribute("title", full);
    else el.removeAttribute("title");
  }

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
  };
}
