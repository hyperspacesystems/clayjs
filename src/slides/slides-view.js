import { LAZY_FAIL_MESSAGE, lazyModule, withParts } from "../appkit/lazy.js";
import { resolveTheme } from "../ui/theme.js";
import { say } from "../ui/toast-lazy.js";
import { mountPresentButton } from "./present-button.js";
import { unwrapPage } from "./unwrap.js";
import { pressedFilm } from "./youtube.js";

// The reader half of `slides`, added by resolveModules for a deck in view mode and never named in a URL: a
// reader gets the button that shows the deck, and nothing that edits. The notes are for the speaker, so a
// reader has a speaker's window only where the deck says that readers see the notes.
const root = document.querySelector("[deck]");
const main = () => root?.querySelector(":scope > main");
let show = null;
let button = null;
// It comes once the page has come to rest: whoever opens a talk at their desk may be in a room with no network when they
// start it.
const REST_MS = 3000;
const failed = () => say(LAZY_FAIL_MESSAGE, "error");
const later = lazyModule(() => import("./show.js"), failed);
const player = lazyModule(() => import("./youtube-player.js"), failed);

const present = () => void withParts([later], ({ startShow }) => {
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
});

// A show goes by the ids of the slides, and a deck an AI wrote can have slides with none, or with the same one.
function nameSlides() {
  const names = new Set();
  [...main().children].filter((el) => el.localName === "section").forEach((slide, at) => {
    if (!slide.dataset.id || names.has(slide.dataset.id)) slide.dataset.id = "unnamed-" + at;
    names.add(slide.dataset.id);
  });
}

// A video on YouTube is a link to it, and plays here instead.
function onPress(event) {
  const film = pressedFilm(event.target);
  if (!film || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  withParts([player], ({ playFilm, stopFilms }) => {
    stopFilms(main());
    playFilm(film, { auto: true });
  });
}

export const slides = { present };
if (main()) {
  unwrapPage(main());
  nameSlides();
  main().addEventListener("click", onPress);
  setTimeout(later.warm, REST_MS);
}
if (main()?.querySelector(':scope > section:not([data-skip="yes"])')) button = mountPresentButton({ doc: document, theme: resolveTheme({ live: true }), onPress: present });
export const ready = Promise.resolve();
