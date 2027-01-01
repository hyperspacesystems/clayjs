import { resolveTheme } from "../ui/theme.js";
import { mountPresentButton } from "./present-button.js";
import { startShow } from "./show.js";
import { unwrapPage } from "./unwrap.js";

// The reader half of `slides`, added by resolveModules for a deck in view mode and never named in a URL: a
// reader gets the button that shows the deck, and nothing that edits. The notes are for the speaker, so a
// reader has a speaker's window only where the deck says that readers see the notes.
const root = document.querySelector("[deck]");
const main = () => root?.querySelector(":scope > main");
let show = null;
let button = null;

function present() {
  if (show || !main()) return;
  show = startShow({
    root,
    theme: resolveTheme({ live: true }),
    notes: main().dataset.notes === "shown",
    onEnd(id) {
      show = null;
      [...main().children].find((el) => el.getAttribute("data-id") === id)?.scrollIntoView({ block: "nearest" });
      button?.focus();
    },
  });
}

// A show goes by the ids of the slides, and a deck an AI wrote can have slides with none, or with the same one.
function nameSlides() {
  const names = new Set();
  [...main().children].filter((el) => el.localName === "section").forEach((slide, at) => {
    if (!slide.dataset.id || names.has(slide.dataset.id)) slide.dataset.id = "unnamed-" + at;
    names.add(slide.dataset.id);
  });
}

export const slides = { present };
if (main()) {
  unwrapPage(main());
  nameSlides();
}
if (main()?.querySelector(':scope > section:not([data-skip="yes"])')) button = mountPresentButton({ doc: document, theme: resolveTheme({ live: true }), onPress: present });
export const ready = Promise.resolve();
