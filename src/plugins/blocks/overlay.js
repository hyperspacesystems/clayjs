// The blocks layer's chrome, drawn in one shadow root over the page so nothing is
// written into the page's own markup (a <tr> stays a valid row): a faint outline on
// the block being typed in, a strong one on the selected unit, the grip beside a
// unit, and the drop line a drag shows between two units. The layer also holds the
// grip's menu.
import { TOKENS } from "../../ui/bevel.js";
import { mountEditorUI } from "../../ui/editor-ui.js";
import { bevelButton, pageScheme, protectIcon } from "../../ui/bevel-controls.js";
import { resolveTheme } from "../../ui/theme.js";
import { installSkin } from "../../ui/vendor-skin.js";

// The box below is the mounted block's focus mark, so the browser's own ring on the
// contenteditable block is turned off. Runtime-only, like every skin.
const SKIN = '@layer clay-skin{:is([editable~="blocks"],[clay-editable~="blocks"]) [data-richclay-active]:focus{outline:none !important}}';

// Phosphor's dots-six-vertical, the grip Bevel draws.
const GRIP_SVG = '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M104,60A12,12,0,1,1,92,48,12,12,0,0,1,104,60Zm60,12a12,12,0,1,0-12-12A12,12,0,0,0,164,72ZM92,116a12,12,0,1,0,12,12A12,12,0,0,0,92,116Zm72,0a12,12,0,1,0,12,12A12,12,0,0,0,164,116ZM92,184a12,12,0,1,0,12,12A12,12,0,0,0,92,184Zm72,0a12,12,0,1,0,12,12A12,12,0,0,0,164,184Z"/></svg>';

const css = (accent, soft, scheme) => `
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147482000; color-scheme: ${scheme}; }
.box { position: absolute; left: 0; top: 0; border-radius: 3px; box-sizing: border-box; }
.box[hidden], .slot[hidden] { display: none; }
.focus { outline: 1px solid color-mix(in srgb, ${accent} 45%, transparent); outline-offset: 3px; }
.selected { outline: 2px solid ${accent}; outline-offset: 3px; background: color-mix(in srgb, ${soft} 40%, transparent); }
.line { height: 2px; border-radius: 1px; background: ${accent}; }
.slot { position: absolute; left: 0; top: 0; pointer-events: auto; }
@media print { .layer { display: none; } }
`;

export function createOverlay(doc = document) {
  installSkin("blocks", SKIN);
  const theme = resolveTheme();
  const accent = theme.tokens.accent ?? TOKENS.brass;
  const win = doc.defaultView;
  // 28px beside a mouse, a 44px target under a finger.
  const size = win.matchMedia?.("(pointer: coarse)").matches ? 44 : 28;
  const layer = doc.createElement("div");
  layer.className = "layer";
  const boxes = {};
  for (const name of ["focus", "selected", "line"]) {
    const box = doc.createElement("div");
    box.className = `box ${name}`;
    box.hidden = true;
    layer.append(box);
    boxes[name] = box;
  }
  const grip = bevelButton("", {
    variant: "quiet",
    small: true,
    theme,
    extra: [`width:${size}px`, `height:${size}px`, `min-height:${size}px`, "padding:0", "display:inline-grid", "place-items:center", "cursor:grab", "touch-action:none"],
    labelExtra: ["display:inline-grid", "width:16px", "height:16px", "pointer-events:none"],
  });
  grip.firstChild.innerHTML = GRIP_SVG;
  protectIcon(grip.firstChild.firstElementChild, 16);
  grip.setAttribute("aria-label", "Block actions");
  grip.setAttribute("aria-haspopup", "menu");
  const slot = doc.createElement("div");
  slot.className = "slot";
  slot.hidden = true;
  slot.append(grip);
  layer.append(slot);
  const ui = mountEditorUI({ name: "blocks", content: layer, css: [css(accent, TOKENS["brass-soft"], pageScheme())] });
  const shown = { focus: null, selected: null, grip: null };
  let drop = null;
  let frame = 0;

  const draw = () => {
    frame = 0;
    for (const name of ["focus", "selected"]) {
      const el = shown[name];
      const box = boxes[name];
      box.hidden = !el?.isConnected;
      if (box.hidden) continue;
      const rect = el.getBoundingClientRect();
      box.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
    }
    boxes.line.hidden = !drop;
    if (drop) {
      boxes.line.style.transform = `translate(${drop.left}px, ${drop.top - 1}px)`;
      boxes.line.style.width = `${drop.width}px`;
    }
    slot.hidden = !shown.grip?.isConnected;
    if (slot.hidden) return;
    // Left of the unit, or just inside its left edge when the page leaves no room;
    // level with its top, or centred on a unit shorter than the grip.
    const rect = shown.grip.getBoundingClientRect();
    const left = rect.left >= size + 4 ? rect.left - size - 4 : rect.left;
    const top = rect.height < size ? rect.top + (rect.height - size) / 2 : rect.top;
    slot.style.transform = `translate(${left}px, ${top}px)`;
  };
  const redraw = () => {
    if (!frame) frame = win.requestAnimationFrame(draw);
  };
  win.addEventListener("scroll", redraw, { capture: true, passive: true });
  win.addEventListener("resize", redraw, { passive: true });
  doc.addEventListener("input", redraw, true);

  return {
    grip,
    layer,
    show(name, el) {
      shown[name] = el;
      // Shown at once, so a Tab can focus the grip before the next frame places it.
      if (name === "grip") slot.hidden = !el;
      redraw();
    },
    // The drop line: { left, top, width } in viewport pixels, or null to hide it.
    line(rect) {
      drop = rect;
      redraw();
    },
    remove() {
      win.removeEventListener("scroll", redraw, { capture: true });
      win.removeEventListener("resize", redraw);
      doc.removeEventListener("input", redraw, true);
      if (frame) win.cancelAnimationFrame(frame);
      ui.remove();
    },
  };
}
