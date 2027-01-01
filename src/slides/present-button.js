import { appendSvg, svgFill } from "../appkit/icons.js";
import { bevelBox, bevelButton } from "../ui/bevel-controls.js";
import { mountEditorUI } from "../ui/editor-ui.js";

// The button that starts the show, in the page's own title bar: where the file has a [clay-present-slot]. A page
// without one has the menu only, and its own button can call clay.slides.present().
export const TEXT = "Present";
const PLAY = svgFill("M240,128a15.74,15.74,0,0,1-7.6,13.51L88.32,229.65a16,16,0,0,1-16.2.3A15.86,15.86,0,0,1,64,216.13V39.87a15.86,15.86,0,0,1,8.12-13.82,16,16,0,0,1,16.2.3L232.4,114.49A15.74,15.74,0,0,1,240,128Z");
// On a phone the name of the deck needs the room.
const css = "@media (max-width: 759px) { .wide { display: none !important; } } @media (min-width: 760px) { .phone { display: none !important; } }";

export function mountPresentButton({ doc, theme, onPress }) {
  const slot = doc.querySelector("[clay-present-slot]");
  if (!slot) return null;
  const make = (kind, label) => {
    const button = bevelButton(label, {
      theme, variant: "primary", small: kind === "wide", onClick: onPress,
      extra: ["display:inline-flex", "align-items:center", "justify-content:center", "gap:6px", ...(kind === "wide" ? ["height:28px", "padding:0 12px"] : ["width:44px", "height:36px", "padding:0"])],
    });
    const icon = appendSvg(button, PLAY, 14);
    if (icon) button.prepend(icon);
    button.setAttribute("aria-label", TEXT);
    button.setAttribute("data-present", kind);
    const box = doc.createElement("span");
    box.className = kind;
    box.append(button);
    return { button, box };
  };
  const both = [make("wide", TEXT), make("phone", "")];
  const content = bevelBox("span", ["display:flex", "align-items:center", `color-scheme:${theme.scheme}`], { theme });
  content.append(...both.map(({ box }) => box));
  const ui = mountEditorUI({ name: "slides-present", content, css: [css], parent: slot, attributes: { "sap-ignore": "" } });
  return {
    setDisabled: (off) => both.forEach(({ button }) => button.setDisabled(off)),
    focus: () => both.map(({ button }) => button).find((button) => button.offsetParent !== null)?.focus({ preventScroll: true }),
    remove: ui.remove,
  };
}
