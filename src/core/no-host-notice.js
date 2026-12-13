import { hostMeta, hostMetaOutcome } from "./host-meta.js";
import { set, make } from "../lib/hostile-css.js";

// The page's word when nothing can save it: an HTML file with editable parts opened from
// disk. Edits there look like they work and are gone on reload, so the person learns it
// before they type, not after. The loader imports this only on a file: page, so a reader of
// a site never loads it.
const CONSOLE_LINE = "clayjs: file:// has no host to save changes back into this HTML file, so open it in HTML Clay or on hyperclay.com.";
const MESSAGE = "Changes here are not saved; open this HTML file in ";
const LINKS = [["HTML Clay", "https://htmlclay.com/"], ["hyperclay.com", "https://hyperclay.com/"]];
const JOINER = " or on ";
const CLOSE = "Dismiss";

let root = null;
let ui = null;
let checked = null;

const EDITABLE = '[autosave],[persist],[editable],[contenteditable]:not([contenteditable="false"]),script[data-rules-name],[data-blockeditor],[sheet-workbook],html[opens-in="edit"]';

// A page marked view-only says it is not for editing, so it gets nothing to say about saving.
export function hasEditableParts(doc = document) {
  if (doc.documentElement.hasAttribute("viewonly")) return false;
  if (doc.querySelector(EDITABLE)) return true;
  for (const el of doc.querySelectorAll("*")) {
    for (const attr of el.attributes) if (attr.name.startsWith("editmode:")) return true;
  }
  return false;
}

function place() {
  if (!root) return;
  const vv = window.visualViewport;
  const lift = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
  set(root, "bottom", "calc(" + (16 + lift) + "px + env(safe-area-inset-bottom,0px))");
}

function dismiss() {
  if (!root) return;
  set(root, "display", "none");
  window.visualViewport?.removeEventListener("resize", place);
  window.visualViewport?.removeEventListener("scroll", place);
}

function build() {
  const theme = ui.resolveTheme();
  root = ui.bevelSurface("div", [
    "position:fixed", "left:50%", "transform:translateX(-50%)",
    "z-index:2147483001", "display:flex", "align-items:center", "gap:10px 12px",
    "width:max-content", "max-width:calc(100vw - 24px)", "flex-wrap:wrap",
    "padding:8px 8px 8px 14px", "text-align:left", "color-scheme:" + ui.pageScheme(),
  ], { theme, parts: ["notice.root", "notice.panel"] });
  root.setAttribute("clay", ui.RUNTIME_ONLY);
  root.setAttribute("data-clay-no-host", "");
  root.setAttribute("role", "status");

  const text = ui.bevelText("span", [], MESSAGE, { theme, parts: ["notice.text"] });
  text.setAttribute("clay", ui.RUNTIME_ONLY);
  LINKS.forEach(([label, href], index) => {
    const link = make("a", ["all:revert", "color:inherit", "text-decoration:underline"]);
    link.setAttribute("clay", ui.RUNTIME_ONLY);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = label;
    text.append(link, index === 0 ? JOINER : ".");
  });
  const close = ui.bevelButton(CLOSE, {
    small: true, variant: "quiet", onClick: dismiss, theme,
    parts: ["notice.button"],
    labelParts: ["notice.buttonLabel"],
  });
  close.setAttribute("aria-label", "Dismiss save notice");
  root.append(text, close);

  document.body.appendChild(root);
  place();
  if (ui.themed(theme)) set(root, "color-scheme", theme.scheme === "light dark" ? "light" : theme.scheme);
  else ui.paintLook(root, { background: ui.TOKENS.surface });
  window.visualViewport?.addEventListener("resize", place);
  window.visualViewport?.addEventListener("scroll", place);
}

// Asks the host once (hostMeta() is shared with the rest of the page) and, when no host
// answered, prints one console line and, where show is true, puts up the notice.
export function check({ show }) {
  checked ??= (async () => {
    const meta = await hostMeta();
    if (hostMetaOutcome(meta) !== "none") return false;
    console.info(CONSOLE_LINE);
    if (!show) return true;
    const [controls, bevel, themeConfig, parts] = await Promise.all([
      import("../ui/bevel-controls.js"), import("../ui/bevel.js"), import("../ui/theme.js"), import("../ui/theme-parts.js"),
    ]);
    ui = { ...controls, ...parts, TOKENS: bevel.TOKENS, resolveTheme: themeConfig.resolveTheme };
    build();
    return true;
  })();
  return checked;
}
