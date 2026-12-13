import { saveFeedback } from "./save-feedback.js";
import { toastPersistent, dismissPersistent, preload } from "../ui/toast-lazy.js";
import { keptMode } from "../lib/region-policy.js";

// A failed save is never silent. core/save.js fetches this file at the person's first
// input and hands it every failed save no listener claimed. A page with the indicator chip, clay-ui or its own
// notices (`clay.saveFeedback = "own"`) already reports failures, so nothing is added
// there. Everywhere else the toast stack shows what clay-ui would have shown. Core keeps
// calling in for every later save, so a failure the block editor claims stays its own,
// and the next save that lands takes the toast down. The toast stack is the block
// editor's too, so its dismissals reach these toasts.
const TOASTS = {
  error: ["Couldn't save", "error"],
  offline: ["Offline, will retry", "warning"],
};

// A refused save in a file that saves only its marked parts. Each needs its own words,
// because the fix is the author's, so these show even where an indicator chip already
// reports that the save failed.
const KEPT_TOASTS = {
  "kept-no-source": "Couldn't read this file, so edits weren't saved. Reload to try again.",
  "kept-duplicate-id": "Can't save while two kept parts share an id. Each needs its own id.",
  "kept-render-failed": "Couldn't save without changing other parts of this HTML file.",
  "kept-stale-source": "This file changed elsewhere, so edits stay unsaved. Reload to update.",
  "kept-marked-root": "Can't save while html, head or body is marked. Mark the parts inside.",
  "kept-owned-region": "Block editors and sheets can't be used here yet, so nothing saves.",
};

let shown = false;

const unheard = () => !(saveFeedback.chip || saveFeedback.toasts || window.clay?.saveFeedback === "own");

// core/save.js calls this at the person's first input, so the toast can still show offline.
export function warm() {
  if (unheard() || keptMode()) preload();
}

export function reportFailure(state, code = null) {
  const kept = code && KEPT_TOASTS[code];
  if (kept) {
    shown = true;
    for (const [message] of Object.values(TOASTS)) dismissPersistent(message);
    for (const text of Object.values(KEPT_TOASTS)) if (text !== kept) dismissPersistent(text);
    toastPersistent(kept, "error");
    return;
  }
  // A refused kept save's named toast goes away with the next failure of any kind.
  for (const text of Object.values(KEPT_TOASTS)) dismissPersistent(text);
  if (!TOASTS[state] || !unheard()) return;
  shown = true;
  // One failure notice at a time: a connection that comes and goes swaps them.
  for (const [other, [message]] of Object.entries(TOASTS)) if (other !== state) dismissPersistent(message);
  toastPersistent(...TOASTS[state]);
}

export function clearFailures() {
  if (!shown) return;
  shown = false;
  for (const [message] of Object.values(TOASTS)) dismissPersistent(message);
  for (const text of Object.values(KEPT_TOASTS)) dismissPersistent(text);
}
