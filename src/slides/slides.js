import { createSlidesApp } from "./app.js";
import { createDeck } from "./deck.js";
import { askHost, startTogether } from "./together.js";

// The slides editor (`?plugins=slides`, edit mode). A page has one deck, in a [deck] element that has an element
// of its own around it, for the slides at its side and the notes under it. The deck is this file's from the
// start, so a save writes what the edits made and never what is on the screen.
const DECK = "[deck]";
const root = document.querySelector(DECK);
console.info('clayjs: "slides" is not released yet');
let app = null;
let handle = null;

const deck = root && createDeck(root, {
  changed(how) {
    app?.changed(how);
    handle?.notify(root);
  },
});

export const slides = {
  get app() {
    return app;
  },
  deck,
  // Shows the deck: { start: true } begins with the first slide, { speaker: true } opens the speaker's window too.
  present: (how) => app?.present(how),
};
export default slides;

if (deck) {
  handle = window.clay.region.own(DECK, {
    serialize: (el, { purpose = "save" } = {}) => (el === root ? deck.serialize({ purpose }) : el.innerHTML),
    revision: (el) => (el === root ? deck.revision : 0),
    merge: (incoming) => deck.merge(incoming),
  });
  document.addEventListener("clay:snapshot-ready", ({ detail }) => detail?.forSave && deck.captured(detail.captureId));
  document.addEventListener("clay:save-saved", ({ detail }) => deck.saved(detail?.captureId));
  // Another tab with the same visitor's draft wrote the deck, or the menu brought another presentation.
  document.addEventListener("clay:drafts-region-external", ({ detail }) => {
    if (!detail?.selector || !root.matches(detail.selector)) return;
    (app ?? deck).reread({ another: detail.another });
  });
  Promise.resolve(window.clay.ready)
    .then(() => {
      if (root.parentElement === document.body) throw new Error("the [deck] element needs an element of its own around it");
      const { clay } = window;
      // A visitor's own draft is theirs alone.
      const host = clay.isDraftMode ? null : askHost();
      app = createSlidesApp({ deck, alone: clay.isDraftMode, extensions: host ? host.meta.then((meta) => meta.extensions ?? []) : [] });
      // At once, because an edit that is made before the tab asks for the room is not in the room's deck.
      if (host && typeof clay.liveRoom === "function") return startTogether({ deck, app, clay, host });
      host?.stop();
    })
    .catch((error) => console.error("clayjs: the slides editor could not start", error));
}
