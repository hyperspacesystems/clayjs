import { NARROW_MAX } from "../../appkit/frame.js";
import { pageCss } from "../../ui/page-css.js";
import { bevelBox, bevelButton, setShown } from "../../ui/bevel-controls.js";
import { FONT_SANS, TOKENS } from "../../ui/bevel.js";
import { mountEditorUI } from "../../ui/editor-ui.js";
import { LAST, notesId } from "../deck-doc.js";
import { notesOf, placeAfter, showsNotes } from "../make.js";

// The speaker notes of the slide, under it. They are in the slide's own element in the file, hidden, and this
// field shows the same paragraphs.
const LABEL = "Speaker notes";
const KEY = "clay-slides-notes";
const css = ({ ink, face }) => `@media screen {
  [slides-notes] { box-sizing: border-box; min-height: 60px; max-height: 24vh; overflow-y: auto; padding: 4px 14px 12px; outline: none; background: transparent; color: ${ink}; font: 14px/1.5 ${face}; cursor: text; overflow-wrap: anywhere; }
  [slides-notes] :is(p, h1, h2, h3, h4, h5, h6) { margin: 0; font: inherit; color: inherit; white-space: pre-wrap; }
  @media (pointer: coarse) { [slides-notes] { font-size: 16px; } } /* Safari makes the page larger for less */
  [slides-notes]:not(:focus-within):has(> :only-child > br:only-child)::before, [slides-notes]:not(:focus-within):empty::before { content: attr(aria-placeholder); float: left; height: 0; opacity: .6; pointer-events: none; }
}`;

export function buildNotes({ doc, win, theme, tone, parent, before, stage, deck, view, typing, onFold }) {
  const styles = pageCss(doc);
  styles.set(css({ ink: tone("text", TOKENS.ink), face: FONT_SANS }));
  const box = bevelBox("section", ["display:block", "grid-area:notes", "min-width:0", `border-top:1px solid ${tone("border", TOKENS["line-2"])}`, `color-scheme:${theme.scheme}`, `background:${tone("background", TOKENS.ground)}`], { theme });
  box.setAttribute("aria-label", LABEL);
  // On a phone the slide needs the room, so the notes are open there only for somebody who opened them.
  let kept = null;
  try {
    kept = win.localStorage.getItem(KEY);
  } catch {}
  let open = kept ? kept !== "closed" : win.innerWidth >= NARROW_MAX;
  const fold = bevelButton("", {
    small: true, variant: "quiet", theme,
    onClick: () => api.toggle(),
    extra: ["display:flex", "width:100%", "justify-content:flex-start", "height:28px", "padding:0 14px", "border:0", "box-shadow:none", "background:transparent", `font:500 12px/1 ${FONT_SANS}`, `color:${TOKENS.muted}`],
  });
  const holder = bevelBox("div", ["display:block", "position:relative"], { theme });
  const over = bevelBox("div", ["position:absolute", "inset:0", "overflow:hidden", "pointer-events:none"], { theme });
  holder.append(doc.createElement("slot"), over);
  box.append(fold, holder);
  const ui = mountEditorUI({ name: "slides-notes", content: box, parent, before, attributes: { "sap-ignore": "" } });
  const field = doc.createElement("div");
  field.setAttribute("slides-notes", "");
  field.setAttribute("role", "textbox");
  field.setAttribute("aria-multiline", "true");
  field.setAttribute("aria-label", LABEL);
  field.tabIndex = 0;
  ui.host.append(field);

  let shown = null; // the notes that the field shows, as { slide, obj }
  let at = null; // and the ones somebody types in
  const newId = () => notesId(stage.now, stage.slide()?.objs);
  const place = () => (stage.now === null ? null : { slide: stage.now, obj: notesOf(stage.slide())?.[0] ?? newId() });
  function begin(to) {
    if (!shown || typing.place?.obj === shown.obj) return;
    stage.leaveText();
    typing.open(field, (at = shown), to);
  }
  // A press puts the caret where it is, and the Tab key puts it at the end.
  field.addEventListener("pointerdown", () => begin(null));
  field.addEventListener("focus", () => begin("end"));

  const api = {
    host: ui.host,
    field,
    over, // lies over the field
    label: LABEL,
    get place() {
      return shown;
    },
    get open() {
      return open;
    },
    // After a draw, or on another slide. An agent or a coworker can have written notes for a slide that had none.
    sync() {
      field.setAttribute("aria-placeholder", "Add speaker notes." + (showsNotes(deck.view()) ? "" : " Readers don't see them, but they stay in the file."));
      const now = place();
      if (shown?.slide === now?.slide && shown?.obj === now?.obj) return;
      // The notes went away under somebody who types. They go on in the same slide's new notes, and when the slide is gone
      // too, what they type is not for another slide.
      const typed = at !== null && typing.place === at;
      const isSame = shown?.slide === now?.slide;
      if (typed) typing.close();
      shown = now;
      view.mirror(field, shown, deck.view());
      if (typed && doc.activeElement === field) isSame ? begin("end") : field.blur();
    },
    // For the first words of notes: the thing they are in, with one line of them.
    missing: ({ slide, obj }, { text, marks }, id) => (slide === shown?.slide && slide === stage.now && obj === newId() ? [{ t: "add", slide, obj, value: { props: { tag: "aside", pos: LAST, "@data-kind": "notes", "@hidden": "" }, paras: { [id]: { props: { tag: "p", pos: placeAfter({}, null).pos }, text, marks: marks ?? [] } } } }] : null),
    toggle() {
      open = !open;
      if (!open && shown && typing.place?.obj === shown.obj) typing.close();
      try {
        win.localStorage.setItem(KEY, open ? "open" : "closed");
      } catch {}
      paint();
      onFold();
    },
    dispose() {
      view.mirror(field, null);
      styles.remove();
      ui.remove();
    },
  };
  function paint() {
    fold.firstChild.textContent = (open ? "▾ " : "▸ ") + LABEL;
    fold.setAttribute("aria-expanded", String(open));
    setShown(holder, open);
  }
  paint();
  return api;
}