import { hostMeta, hostMetaOutcome } from "../core/host-meta.js";

// Editing together: this tab joins the document's room, the line at the bottom right says how the saving goes, and
// edits that did not get in can be looked at. People edit from the start. Until the room is there their edits
// wait for it, and a host without rooms has the page save them the ordinary way.
const TEXT = {
  missed: (count) => (count === 1 ? "One of your changes wasn't saved" : count + " of your changes weren't saved") + " because someone else had changed the same part.",
  lost: "One of your changes wasn't saved because someone else changed that part first.",
  replaced: "This presentation was replaced with another version. Your last changes aren't in it, but you can find them in version history.",
  outdated: "Slides was updated. Your changes are saved. Reload to keep editing.",
  kept: "Slides was updated, and some of your changes aren't saved. Download a copy, then reload.",
  apart: "The connection was lost, so some of your changes may not be saved. Download a copy, then reload.",
  reveal: "Show on slide",
  reload: "Reload",
  download: "Download a copy",
};
// Long enough that a host that answers at once shows nothing on the way.
const SLOW_MS = 2000;
// The host is looked at again so often. A room that is not there after three answers in a row does not come. While
// the host does not answer, a save would get no further than the room, so there is more time.
const ROUND_MS = 20_000;
const ANSWERS = 3;
const ROUNDS = 15;

const pause = (ms, win = window) => new Promise((resolve) => win.setTimeout(resolve, ms));
const failed = (meta) => hostMetaOutcome(meta) === "failed";

// What the host says it can do: { meta, stop }. One that is just starting has not said that it has no rooms, so a
// host whose answer failed is asked again until stop().
export function askHost({ everyMs = ROUND_MS / 10 } = {}) {
  let over = false;
  async function ask() {
    let meta = await hostMeta();
    while (failed(meta) && !over) {
      await pause(everyMs);
      meta = await hostMeta({ fresh: true });
    }
    return meta;
  }
  return { meta: ask(), stop: () => void (over = true) };
}

//   host   askHost()
export async function startTogether({ deck, app, clay, host, win = window, roundMs = ROUND_MS }) {
  const { frame, commands } = app;
  let chip = null;
  let panel = null;
  let over = false;
  let settled = false;

  async function patience() {
    for (let round = 0, answers = 0; round < ROUNDS && answers < ANSWERS && !settled; round++) {
      await pause(roundMs, win);
      if (!settled) answers = failed(await hostMeta({ fresh: true })) ? 0 : answers + 1;
    }
  }
  const live = clay.liveRoom("deck", { codec: deck.codec, discover: () => host.meta });

  // The deck as it is here, or a copy of edits that did not get in.
  async function download(copy = null) {
    const { appFileName, downloadHtml } = await import("../core/download.js");
    const inner = copy?.body ? deck.codec.write(deck.codec.read(copy.body).doc, null) : deck.codec.write(deck.view(), null);
    const name = appFileName();
    return downloadHtml({ html: deck.instead(inner, () => clay.getHTML({ purpose: "export" })), name: copy?.id ? name.replace(/(\.[^.]+)?$/, (ending) => "-recovered" + ending) : name });
  }
  async function openRecovered() {
    if (!panel) {
      const { createRecoveryPanel } = await import("../live-room/ui/recovery-panel.js");
      if (over) return;
      panel ??= createRecoveryPanel({ room: live, codec: deck.codec, onReveal: reveal, onDownload: download, onConflictsHighlight() {}, revealLabel: TEXT.reveal, theme: frame.theme });
    }
    panel.open();
  }
  function reveal(target) {
    const [slide, obj] = target.split("#")[0].split("/");
    if (!deck.view().slides[slide]) return;
    app.stage.show(slide);
    if (deck.view().slides[slide].objs?.[obj]) app.stage.selection.set([obj]);
  }

  async function showChip() {
    const { createSaveChip } = await import("../live-room/ui/save-chip.js");
    if (chip || over) return;
    chip = createSaveChip({ room: live, onOpenRecovery: openRecovered, onDownload: download, theme: frame.theme });
    frame.setRoomChip(chip.el);
  }
  function stop() {
    if (over) return;
    over = true;
    win.clearTimeout(slow);
    win.removeEventListener("beforeunload", onUnload);
    unsaved?.dispose?.();
    chip?.destroy();
    panel?.destroy?.();
    frame.setRoomChip(null);
    commands.set("recovered-edits", null);
  }
  function reload(text, { copy }) {
    frame.notice.show(text, {
      label: TEXT.reload,
      run: () => win.location.reload(),
      ...(copy ? { secondary: { label: TEXT.download, run: () => download() } } : {}),
    });
  }
  const old = (left) => reload(left ? TEXT.kept : TEXT.outdated, { copy: left });

  // The page's own warning knows nothing of what only the room has.
  const onUnload = (event) => {
    if (!deck.pending) return;
    event.preventDefault();
    event.returnValue = "";
  };
  win.addEventListener("beforeunload", onUnload);
  const unsaved = clay.registerUnsavedState?.({
    id: "slides:room",
    isPending: () => deck.pending,
    flush: async () => {
      await deck.flush();
      return { ok: !deck.pending };
    },
  });
  const slow = win.setTimeout(() => live.status.mode !== "unavailable" && showChip(), SLOW_MS);

  const { joined, missed, outdated, apart, left } = await deck.join(live, {
    giveUp: patience(),
    lost(state) {
      // Somebody put another file in the place of this one, and the host kept the one with these edits as a version.
      const replaced = state === "recovered" && live.notices().at(-1)?.kind === "restore";
      if (!over && (replaced || state === "dropped")) frame.notice.show(replaced ? TEXT.replaced : TEXT.lost);
    },
    closed(how) {
      stop();
      if (how.outdated) old(how.left);
    },
  });
  settled = true;
  host.stop();
  if (!joined) {
    stop();
    if (outdated) old(left);
    // Once somebody else edits in the room, the host refuses what this page saves.
    else if (apart) reload(TEXT.apart, { copy: true });
    return { joined, stop };
  }
  showChip();
  commands.set("recovered-edits", openRecovered);
  if (missed) frame.notice.show(TEXT.missed(missed));
  return { joined, stop, room: live };
}
