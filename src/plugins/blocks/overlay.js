// The blocks layer's chrome, drawn in one shadow root over the page so nothing is
// written into the page's own markup (a <tr> stays a valid row). Two boxes: a faint
// outline on the block being typed in, and a strong one on a highlighted block that
// the next Backspace or Delete removes.
import { TOKENS } from "../../ui/bevel.js";
import { mountEditorUI } from "../../ui/editor-ui.js";
import { pageScheme } from "../../ui/bevel-controls.js";
import { resolveTheme } from "../../ui/theme.js";
import { installSkin } from "../../ui/vendor-skin.js";

// The box below is the mounted block's focus mark, so the browser's own ring on the
// contenteditable block is turned off. Runtime-only, like every skin.
const SKIN = '@layer clay-skin{:is([editable~="blocks"],[clay-editable~="blocks"]) [data-richclay-active]:focus{outline:none !important}}';

const css = (accent, soft, scheme) => `
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147482000; color-scheme: ${scheme}; }
.box { position: absolute; left: 0; top: 0; border-radius: 3px; box-sizing: border-box; }
.box[hidden] { display: none; }
.focus { outline: 1px solid color-mix(in srgb, ${accent} 45%, transparent); outline-offset: 3px; }
.selected { outline: 2px solid ${accent}; outline-offset: 3px; background: color-mix(in srgb, ${soft} 40%, transparent); }
@media print { .layer { display: none; } }
`;

export function createOverlay(doc = document) {
  installSkin("blocks", SKIN);
  const { tokens } = resolveTheme();
  const accent = tokens.accent ?? TOKENS.brass;
  const layer = doc.createElement("div");
  layer.className = "layer";
  const boxes = { focus: doc.createElement("div"), selected: doc.createElement("div") };
  for (const [name, box] of Object.entries(boxes)) {
    box.className = `box ${name}`;
    box.hidden = true;
    layer.append(box);
  }
  const ui = mountEditorUI({ name: "blocks", content: layer, css: [css(accent, TOKENS["brass-soft"], pageScheme())] });
  const shown = { focus: null, selected: null };
  let frame = 0;

  const draw = () => {
    frame = 0;
    for (const [name, el] of Object.entries(shown)) {
      const box = boxes[name];
      if (!el?.isConnected) {
        box.hidden = true;
        continue;
      }
      const rect = el.getBoundingClientRect();
      box.hidden = false;
      box.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
    }
  };
  const redraw = () => {
    if (!frame) frame = doc.defaultView.requestAnimationFrame(draw);
  };
  const win = doc.defaultView;
  win.addEventListener("scroll", redraw, { capture: true, passive: true });
  win.addEventListener("resize", redraw, { passive: true });
  doc.addEventListener("input", redraw, true);

  return {
    show(name, el) {
      shown[name] = el;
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
