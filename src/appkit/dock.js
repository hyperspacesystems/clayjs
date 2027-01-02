import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { bevelBox, bevelIconButton, bevelText, setShown } from "../ui/bevel-controls.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { letGo } from "../dom/active-element.js";
import { set } from "../lib/hostile-css.js";
import { line } from "./icons.js";
import { isComposing } from "./keys.js";

// A panel that stays open beside the work while a person goes on with it: numbers for a place, a theme, a
// list of comments. On a wide screen it takes room from the work, on a narrow one it lies over its side,
// and on a phone it comes up from the bottom edge.
//   parent, before   where it is mounted: beside the work, in the app's own layout
//   area             its name in that layout (CSS grid-area)
//   stick            the page itself scrolls, so the panel stays in sight beside it. --clay-app-top and
//                    --clay-app-bottom say how much of the screen the app's tools and its status line have
//   css              more rules for what the app puts into it
//   onChange(id)     another panel is open, or none (null)
export const IN_SIGHT = "calc(100dvh - var(--clay-app-top, 0px) - var(--clay-app-bottom, 0px))";

const WIDTH = 264;

export function createDock({ name, parent, before = null, theme, tone, area = "dock", stick = false, label = "Panel", css = [], getReturnFocus = null, onChange = () => {} }) {
  let current = null;
  let layout = null;
  let wide = WIDTH;

  const border = `1px solid ${tone("border", TOKENS["line-2"])}`;
  const root = bevelBox("aside", [
    "display:none",
    "flex-direction:column",
    "box-sizing:border-box",
    "min-height:0",
    `grid-area:${area}`,
    `color-scheme:${theme.scheme}`,
    `background:${tone("background", TOKENS.ground)}`,
    `font:13px/1.4 ${FONT_SANS}`,
    `color:${tone("text", TOKENS.ink)}`,
  ], { theme });
  root.setAttribute(`data-${name}-dock`, "");
  root.setAttribute("aria-label", label);
  const head = bevelBox("div", ["display:flex", "align-items:center", "justify-content:space-between", "gap:8px", "flex:none", "min-height:40px", "padding:0 6px 0 14px", `border-bottom:${border}`], { theme });
  const title = bevelText("h2", ["margin:0", `font:600 13px/1.3 ${FONT_SANS}`], "", { theme });
  const shut = bevelIconButton(line('<path d="M7 7l10 10M17 7 7 17"/>'), { label: "Close", onClick: () => close(true), theme, square: true });
  const body = bevelBox("div", ["display:block", "flex:1 1 auto", "min-height:0", "overflow-y:auto", "padding:12px 14px 16px"], { theme });
  head.append(title, shut);
  root.append(head, body);
  const ui = mountEditorUI({ name: `${name}-dock`, content: root, parent, before, css, attributes: { "sap-ignore": "" } });

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || isComposing(event)) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });

  function close(back = false) {
    // What somebody typed counts when they leave the field, and the app can close the panel when it hears of that.
    if (current) letGo(body);
    if (!current) return;
    const was = current;
    current = null;
    setShown(root, false);
    was.onClose?.();
    onChange(null);
    if (back) getReturnFocus?.()?.focus({ preventScroll: true });
  }

  function place() {
    const over = { position: "absolute", top: "0", right: "0", bottom: "0", left: "auto", "z-index": "5" };
    const low = { position: "fixed", top: "auto", right: "0", bottom: "var(--clay-keyboard, 0px)", left: "0", "z-index": "2147482000" };
    const beside = { position: stick ? "sticky" : "relative", top: stick ? "var(--clay-app-top, 0px)" : "auto", right: "auto", bottom: "auto", left: "auto", "z-index": "auto" };
    const phone = layout === "narrow";
    const style = {
      ...(phone ? low : layout === "compact" ? over : beside),
      width: phone ? "auto" : `min(${wide}px, 60vw)`,
      "max-height": phone ? "calc(var(--clay-above-keyboard, 100dvh) * 0.56)" : stick ? IN_SIGHT : "none",
      ...(stick ? { height: phone ? "auto" : "100%" } : {}),
      "border-left": phone ? "none" : border,
      "border-top": phone ? border : "none",
      "padding-bottom": phone ? "env(safe-area-inset-bottom)" : "0",
    };
    for (const [prop, value] of Object.entries(style)) set(root, prop, value);
  }

  return {
    host: ui.host,
    root,
    get current() {
      return current?.id ?? null;
    },
    // content is an element, and onClose hears of the end of it, also when another panel takes its place.
    open(id, { title: words, content, width = WIDTH, onClose = null }) {
      if (current) letGo(body);
      current?.onClose?.();
      current = { id, onClose };
      wide = width;
      if (layout) place();
      title.textContent = words;
      body.replaceChildren(content);
      body.scrollTop = 0;
      setShown(root, true, "flex");
      onChange(id);
    },
    close,
    // What is in it goes to another dock, so nobody hears of an end.
    leave() {
      current = null;
    },
    setLayout(next) {
      layout = next;
      place();
    },
    dispose() {
      close();
      ui.remove();
    },
  };
}
