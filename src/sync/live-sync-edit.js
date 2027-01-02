/**
 * The edit-only half of live sync.
 *
 * `live-sync.js` is the one sync module a reader and an editor both load. The
 * names below are the ones it reaches only in edit mode (or whose view-mode
 * answer is a constant), so they live in this separate chunk: live-sync loads it
 * with `await import()` on its edit path, and a view-mode tab never fetches the
 * save, admin or editing-sender graph behind it.
 */
import { loadEdit as loadConflictsEdit } from "./conflicts.js";
import { presence } from "./presence-store.js";
import { lastSeenEtag } from "../core/etag.js";
import { isSaveConflicted, setNewestFile } from "../core/save.js";
import { onRoomSaved } from "../live/stream-bridge.js";

export { savePageThrottled, setLastSavedBaselines, setUnsavedChanges, getLastSavedBytes, conflictResolvedBySync, isSaveConflicted, baselineSettled, schedulePaintHeal, recalculateNow, holdForOwnedMerge, ownedMergeRecovered } from "../core/save.js";
export { enableContentEditable } from "../core/admin-contenteditable.js";
export { enableOnClick } from "../core/admin-onclick.js";
export { enableAdminInputs } from "../core/admin-inputs.js";
export { enableAdminResources } from "../core/admin-resources.js";
export { EditingSender } from "./editing-sender.js";

const TAKE_MS = 10_000;
const TAKE_TRIES = 3;
const TAKE_PAUSE_MS = 500;
const TAKE_PAUSE_MAX_MS = 30_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A live room writes the file for everyone in it, and its tabs hear what was edited, not what the file
// holds now. A save of the page (its name, its settings) has to build on that version, or the host
// refuses it. So before such a save, and after a refusal, this tab reads the file and merges it. A tab
// that only edits in the room never asks.
//   sync      the page's LiveSync
//   stampOf   the version that a served page names. A strong ETag header is the fallback, as in browser.js.
export function followRoom(sync, stampOf) {
  let version = null;
  let inRoom = false;
  let taking = null;

  const isIdle = () => sync._pendingHtml == null && sync._pendingExternal == null && !sync._morphInFlight;
  const idle = async () => {
    while (!sync.isDestroyed && !isIdle()) await pause(16);
  };
  const moment = () => [sync._saveEpoch, sync.lastSeenSeq, sync._lastExternalSeq, sync._applyGen, lastSeenEtag()].join();

  async function read(named) {
    for (let tries = 0; tries < TAKE_TRIES; tries++) {
      await idle();
      const before = moment();
      const response = await fetch(new URL(window.location.href), { cache: "no-store" });
      const html = response.ok ? await response.text() : null;
      const header = response.headers?.get("etag")?.trim();
      const stamp = html && (stampOf(html) || (header && !/^W\//i.test(header) ? header : null));
      if (!stamp || sync.isDestroyed) return;
      // The page took something else meanwhile, and that may be newer than this answer.
      if (before !== moment() || !isIdle()) continue;
      if (stamp !== lastSeenEtag()) {
        sync._enqueueExternal(html, undefined, stamp);
        await idle();
      }
      if (stamp !== lastSeenEtag()) continue;
      sync._taken.add(named);
      return;
    }
  }

  // Null when there is nothing to take. Each version is asked for once: a save goes out without it then, and is refused.
  function newest() {
    if (taking) return taking;
    const named = version;
    version = null;
    if (!named || sync._holdsVersion(named)) return null;
    let timer;
    const limit = new Promise((resolve) => (timer = setTimeout(resolve, TAKE_MS)));
    taking = Promise.race([read(named), limit])
      .catch((error) => console.error("[LiveSync] reading what the room saved failed:", error))
      .finally(() => {
        clearTimeout(timer);
        taking = null;
      });
    return taking;
  }

  const off = onRoomSaved((etag) => {
    inRoom = true;
    version = etag;
  });
  setNewestFile(newest);

  return {
    wrote: () => inRoom,
    // No save goes out while the version that refused one is not here, and nobody else asks for it: the file that cannot be
    // read now may be there in a while.
    async take(etag) {
      for (let wait = TAKE_PAUSE_MS; !sync.isDestroyed && isSaveConflicted(); wait = Math.min(2 * wait, TAKE_PAUSE_MAX_MS)) {
        version = etag;
        await newest();
        if (sync._holdsVersion(etag)) return;
        await pause(wait);
      }
    },
    stop() {
      off();
      setNewestFile(null);
    },
  };
}

// The lifecycle participant a live switch prepares for generic sync. `sync` is the
// one LiveSync instance the page owns: the saved lane it follows as a reader is what
// an entry stops, and the live lane it starts is what an exit disposes. The exit's
// saved lane is the controller's to restart, not this lease's.
export function syncParticipant(sync) {
  // The outgoing target goes before the editor is taken down, so a caret this tab
  // published cannot outlive the session that published it. A page target is
  // released with the ownership it came with; the generic marker is cleared
  // outright. Neither falls back to a positional marker: the exit publishes nobody.
  // The sender is stopped rather than only cleared, so the gate stays shut until the
  // exit commits or is refused: a reconnect, a roster change or a focus move during
  // the barrier would otherwise publish a target the session never takes back. The
  // page's own awareness hears the same barrier and resumes with it, so its caret
  // goes quiet with the sender and comes back on a refused exit.
  const quiesce = () => {
    sync._presenceQuiesced = true;
    sync._editing?.stop();
    presence.setGeneric(null);
    presence.releaseTarget();
    if (typeof document !== "undefined") document.dispatchEvent(new Event("clay:presence-quiesce"));
    return sync.lane === "live" && sync._morphInFlight ? { ok: false, code: "pending-input" } : { ok: true };
  };
  const resume = () => {
    sync._presenceQuiesced = false;
    sync._editing?.resume();
    if (typeof document !== "undefined") document.dispatchEvent(new Event("clay:presence-resume"));
  };
  const dispose = () => {
    sync._presenceQuiesced = false;
    sync.stop();
    if (typeof document !== "undefined") document.dispatchEvent(new Event("clay:presence-resume"));
  };
  return {
    id: "clay:sync",
    order: 50,
    async prepare(context) {
      await loadConflictsEdit();
      // Adoption: the explicit initial edit started this lane as the module
      // evaluated, so the lease covers it and starts nothing new.
      if (context?.initial) return { quiesce, resume, dispose };
      let started = false;
      return {
        quiesce,
        resume,
        // The commit: the lane a reader was following stops, and the same stream
        // slot opens on the live lane.
        enable() {
          const file = sync.currentFile;
          sync.stop();
          sync.start(file, { lane: "live" });
          started = true;
        },
        // A refused entry disposes what it prepared as well, and until the commit this
        // lane was the reader's: stopping it would take the saved lane the switch gives
        // back with it.
        dispose: () => {
          sync._presenceQuiesced = false;
          if (started) sync.stop();
          if (typeof document !== "undefined") document.dispatchEvent(new Event("clay:presence-resume"));
        },
      };
    },
  };
}
