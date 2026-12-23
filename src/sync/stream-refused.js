import { saveFeedback } from "../core/save-feedback.js";

const NO_ACCESS = new Set([401, 403, 404, 410]);
const FIRST_WAIT = 2000;
const LONGEST_WAIT = 60000;

// The wait before each stream's next try, forgotten once it opens.
const waits = new WeakMap();

/**
 * The host closed this tab's stream and refused to open it again, and the browser hides why, so
 * ask once more and read the status. A person who may no longer edit (a link that was turned off,
 * somebody removed or made a viewer) cannot save from here, and typing must not look saved. Any
 * other answer is a host that is restarting or busy: the stream opens again after a wait that
 * doubles until it does.
 *
 * @param {object} sync - the LiveSync that owns the stream
 * @param {SyncStream} stream
 */
export async function onStreamRefused(sync, stream) {
  const ask = new AbortController();
  const status = await fetch(stream.url, { cache: "no-store", signal: ask.signal }).then((response) => response.status, () => 0);
  ask.abort();
  if (sync.sse !== stream) return;
  if (NO_ACCESS.has(status)) {
    if (sync.lane === "live") reportBlocked();
    return;
  }
  if (!waits.has(stream)) stream.addEventListener("open", () => waits.set(stream, FIRST_WAIT));
  const wait = waits.get(stream) ?? FIRST_WAIT;
  waits.set(stream, Math.min(wait * 2, LONGEST_WAIT));
  setTimeout(() => { if (sync.sse === stream) stream.reopen(); }, wait);
}

// The save chip says it, on a page that loaded the indicator plugin and on one that did not.
function reportBlocked() {
  const detail = { msg: "", msgType: "forbidden", timestamp: Date.now() };
  document.dispatchEvent(new CustomEvent("clay:save-blocked", { detail }));
  if (!saveFeedback.chip) import("../plugins/indicator-chip.js").then((m) => m.show("blocked", detail), () => {});
}
