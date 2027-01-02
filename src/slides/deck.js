import { codec as deckCodec } from "./deck-codec.js";
import { own } from "./deck-doc.js";
import { stable } from "./deck-words.js";
import { createHistory, unchanged } from "./history.js";
import { mergeDecks } from "./merge.js";

// What a live room says of an edit that did not get into the deck.
const LOST = new Set(["dropped", "recovered", "kept-refused", "unstored"]);
// The host reads decks in another version than this page does. Only a reload mends that.
const isOutdated = ({ status }) => /codec: the room reads version/.test(status.error?.message ?? status.error ?? "");
const isOver = (live) => live.status.mode === "unavailable" || live.status.mode === "closed" || isOutdated(live);

// An edit that is larger than a room takes, as smaller ones, such as a slide with many pictures that are kept in the
// file: first the slide, and then what is on it.
function inPieces(action, fits) {
  if (fits(action)) return [action];
  if (action.t === "batch") return action.actions.flatMap((one) => inPieces(one, fits));
  if (action.t !== "add" || !action.value.objs) return [action];
  const { objs, ...slide } = action.value;
  return [{ ...action, value: { ...slide, objs: {} } }, ...Object.entries(objs).map(([obj, value]) => ({ t: "add", slide: action.slide, obj, value }))];
}

// Until the room has the deck, or never will. It asks the host again by itself.
async function opened(live) {
  const works = await live.ready.then(() => true, () => false);
  if (!works || isOver(live) || live.view()) return;
  await new Promise((resolve) => {
    const stop = live.subscribe(() => {
      if (!live.view() && !isOver(live)) return;
      stop();
      resolve();
    });
  });
}

// next, made of the parts of was that say the same.
function shared(was, next) {
  if (!was || !next || typeof was !== "object" || typeof next !== "object") return next;
  const keys = Object.keys(next);
  const out = Array.isArray(next) ? [] : {};
  let same = keys.length === Object.keys(was).length;
  for (const key of keys) {
    out[key] = shared(own(was, key), next[key]);
    if (out[key] !== own(was, key)) same = false;
  }
  return same ? was : out;
}

// The deck of a page, as the edits made it. The screen shows it and a save writes it, so nothing that is
// only on the screen can be in the file. Every edit is an action of the codec, with a live room or
// without one, and each person takes back their own.
//   root      the page's [deck] element
//   changed   told after every change: { mine } says whether this tab made it, and before is the deck
//             before an undo or a redo
export function createDeck(root, { codec = deckCodec, changed = () => {} } = {}) {
  let { doc, record } = codec.read(root.innerHTML);
  let room = null;
  let stopHearing = () => {};
  let onLost = () => {};
  // While a room is on its way: the deck before the edits it has not heard of, and those edits. A save
  // meanwhile leaves them out, or the room would find them in the file and get them a second time.
  let waiting = null;
  // Edits that the room has, until they are in the file. It can still change what takes them back, or refuse them.
  const onWay = new Set();
  let made = 0;
  // The host has a newer version than this page.
  let outdated = false;
  // The last edit was not made because the room takes none of that size.
  let tooLarge = false;
  // The last edit, when it was not made because nobody could take it back: the room takes none of that size, so what goes
  // away would be gone for good. Calling this makes it.
  let unsure = null;

  // How far the edits went, how far the last save got, and what each save on its way holds. The room
  // saves its own.
  let revision = 0;
  let savedAt = 0;
  let writing = null;
  const saves = new Map();
  let other = null;

  // A room makes the deck anew each time somebody looks at it, and one letter is looked at hundreds of times. So it is
  // asked once until other code runs, and what is the same as at the last look is the same object: whoever draws the
  // deck sees by that what changed.
  let seen = null;
  let isNew = false;
  function view() {
    if (!room) return doc;
    if (!isNew) {
      seen = shared(seen, room.view());
      isNew = true;
      queueMicrotask(() => (isNew = false));
    }
    return seen ?? doc;
  }
  // Whether a room has edits that are not in the file yet, a coworker's too: closing this tab could lose them.
  const holds = ({ status: { pending = 0, unsaved = 0, unstored = 0, pendingMarks = 0, unknownSave = false } }) => pending + unsaved + unstored + pendingMarks > 0 || unknownSave;

  const fits = (action) => codec.size(action) <= room.largest;
  const takes = (action) => !room || inPieces(action, fits).every(fits);
  function submit({ action, id, quiet = false }) {
    const pieces = inPieces(action, fits);
    tooLarge = !pieces.every(fits);
    const handles = tooLarge ? [] : pieces.map((one) => room.submit(one)).filter(Boolean);
    isNew = false;
    if (!handles.length) return false;
    onWay.add(id);
    // What takes back a piece is not what takes back the edit.
    const [handle] = handles;
    const met = () => handles.length === 1 && onWay.has(id) && handle.inverse && giveBack(history.replace(id, handle.inverse), handle.inverse);
    handle.admitted.then(met);
    Promise.all(handles.map(({ durable }) => durable)).then((states) => {
      const lost = states.find((state) => LOST.has(state));
      // A host that saves by file tells what an edit met when it is saved.
      if (!lost) met();
      if (!onWay.delete(id) || !lost) return;
      history.forget(id);
      if (!quiet) onLost(lost);
    });
    return true;
  }

  // Somebody deleted a thing and took that back before the room had told what was in it: a coworker's last words too.
  // What came back gives way to what was there, unless somebody has changed it since.
  function giveBack(early, inverse) {
    const [gone, there] = [early?.again, inverse].map((one) => (one?.t === "batch" ? one.actions : [one]));
    if (!early || !there.every((one) => one.t === "add")) return;
    if (send({ t: "batch", actions: [...gone, ...there] }, null, { quiet: true, sure: true })) changed({ mine: false });
  }

  // An edit that is taken back before the room is there never gets to it, and a redo puts it among the others
  // again. A room that heard of both would put back what a coworker had changed since. entry: see history.js.
  function wait(one, entry) {
    if (entry?.held) {
      waiting.edits.push(...entry.held.edits);
      return { was: entry.held.entry };
    }
    const mine = entry ? waiting.edits.filter(({ id }) => entry.parts.some((part) => part.id === id)) : [];
    if (!mine.length || mine.length < entry.parts.length) {
      waiting.edits.push(one);
      return null;
    }
    waiting.edits = waiting.edits.filter((other) => !mine.includes(other));
    return { held: { edits: mine, entry } };
  }

  // Makes one edit: { id, inverse }, or null when it does not fit any more, is too large for the room, or is for good
  // and nobody is sure of it. The inverse is null when the edit changed nothing.
  function send(action, entry = null, { quiet = false, sure = false } = {}) {
    if (!codec.validate(action)) throw new TypeError("clayjs: the slides editor made an edit that a deck does not take: " + JSON.stringify(action).slice(0, 300));
    const now = view();
    const next = { ...now };
    const { out, inverse } = codec.apply(next, action);
    tooLarge = false;
    unsure = null;
    if (out !== "applied") return null;
    const id = ++made;
    if (unchanged(next, now)) return { id, inverse: null };
    if (sure !== true && takes(action) && !takes(inverse)) {
      const lost = stable(inverse);
      if (sure !== lost) {
        unsure = sure ? null : lost;
        return null;
      }
    }
    if (room) return submit({ action, id, quiet }) ? { id, inverse } : null;
    doc = next;
    revision += 1;
    return { id, inverse, ...(waiting && wait({ action, id, quiet }, entry)) };
  }
  const history = createHistory({ codec, view, send: (action, entry) => send(action, entry, { sure: true }), open: (id) => Boolean(waiting) || onWay.has(id) });

  // One edit, or several that are one step for undo. Answers whether it was made. What else is said with
  // it (where the caret goes) reaches changed. quiet is one that nobody made: nobody takes it back, and nobody is
  // told when it gets lost.
  function edit(actions, { typing = false, quiet = false, sure = quiet, ...more } = {}) {
    const list = [actions].flat();
    if (!list.length) return true;
    const sent = send(list.length === 1 ? list[0] : { t: "batch", actions: list }, null, { quiet, sure });
    if (!sent) {
      const lost = unsure;
      unsure &&= () => edit(actions, { typing, ...more, sure: lost });
      return false;
    }
    if (!sent.inverse) return true;
    if (!quiet) takes(sent.inverse) ? history.push(sent, { typing }) : history.skip();
    changed({ mine: true, ...more });
    return true;
  }

  function step(kind) {
    const before = view();
    const done = history[kind]();
    if (done.ok) changed({ mine: true, before });
    return done;
  }

  // The edits stay in this tab, and the page saves them the ordinary way.
  function leave({ closed = () => {} } = {}) {
    if (!room) return;
    const live = room;
    const left = holds(live);
    outdated = isOutdated(live);
    doc = view();
    record = codec.read(live.committed() ?? "").record ?? record;
    room = seen = null;
    isNew = false;
    onWay.clear();
    stopHearing();
    live.close();
    if (left) revision += 1;
    changed({ mine: false });
    closed({ left, outdated });
  }

  const read = (page, at, like) => {
    const found = page?.querySelectorAll("[deck]")[at];
    if (!found) return null;
    const made = codec.read(found.innerHTML);
    return { ...made, doc: codec.named(made.doc, like) };
  };

  return {
    root,
    codec,
    view,
    edit,
    undo: () => step("undo"),
    redo: () => step("redo"),
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    pause: history.pause,
    get revision() {
      return revision;
    },
    get tooLarge() {
      return tooLarge;
    },
    get unsure() {
      return unsure;
    },
    // Whether these slides, [id, slide], could be added again once they are gone.
    takes: (slides) => slides.every(([slide, value]) => takes({ t: "add", slide, value })),

    // What work() takes from the page has this in the deck's place. A save never does.
    instead(inner, work) {
      other = inner;
      try {
        return work();
      } finally {
        other = null;
      }
    },

    // ---- for clay.region.own ----

    // In a room, the page carries the deck as the room last saved it, and the room saves the rest.
    serialize({ purpose = "save" } = {}) {
      const isSave = purpose === "save" || purpose === "sync";
      if (!isSave && other !== null) return other;
      if (isSave && room) return room.inPage?.() ?? room.committed() ?? codec.write(view(), record);
      if (isSave) writing = waiting?.revision ?? revision;
      return codec.write(isSave && waiting ? waiting.doc : view(), record);
    },
    // clay:snapshot-ready names the save that was just written, and clay:save-saved the one that is done.
    captured(id) {
      if (writing !== null && id != null) saves.set(id, writing);
      writing = null;
    },
    saved(id) {
      if (!saves.has(id)) return;
      savedAt = Math.max(savedAt, saves.get(id));
      for (const key of [...saves.keys()]) {
        saves.delete(key);
        if (key === id) break;
      }
    },

    // Another tab, a phone or an agent saved the page. ClayJS keeps the live page as it is, and says so,
    // when this throws. The answer says whether this tab still has edits that nobody saved.
    merge({ document: page, base }) {
      if (room) return () => false;
      // This page would lose what only the newer version knows, and write the file without it.
      if (outdated) throw new Error("this page is from before an update, so it cannot take in a newer deck");
      const at = [...root.ownerDocument.querySelectorAll("[deck]")].indexOf(root);
      // With no page that both started from, all that differs is theirs, unless this tab has edits.
      const start = read(base, at, doc)?.doc ?? (revision > savedAt ? null : doc);
      const theirs = read(page, at, start ?? doc);
      if (!theirs) return () => revision > savedAt;
      const next = mergeDecks(start, doc, theirs.doc);
      return () => {
        const left = codec.write(next, null) !== codec.write(theirs.doc, null);
        doc = next;
        record = theirs.record ?? record;
        // A save goes on leaving out what the room has not heard of.
        if (waiting) waiting.doc = theirs.doc;
        revision += 1;
        if (!left) savedAt = revision;
        history.pause();
        changed({ mine: false });
        return left;
      };
    },

    // Something else wrote the deck into the page: another tab with the same visitor's draft, or the menu, with another
    // presentation. It is saved already, so this tab has nothing new to save.
    reread({ another = false } = {}) {
      ({ doc, record } = codec.read(root.innerHTML));
      if (another) history.clear();
      else history.pause();
      changed({ mine: false });
    },

    // ---- the live room ----

    // Joins the document's room when its host has one: { joined, missed }, where missed counts the edits
    // that did not fit any more. People edit meanwhile, so nobody may be able to edit before this is called: the
    // room would not hear of it. When it does not join, outdated says that the host has another version than this
    // page, apart that the host has a room and this tab is not in it, and left that there were edits.
    //   closed   told when the room ends: { left, outdated }, whether edits were left that nobody saved, and
    //            whether the host has another version than this page
    //   lost     told of an edit that the room did not take, with what became of it
    //   giveUp   a promise that ends when the room has had its time
    async join(live, { closed, lost = () => {}, giveUp = new Promise(() => {}) } = {}) {
      waiting = { doc, revision, edits: [] };
      await Promise.race([opened(live), giveUp]);
      const { edits } = waiting;
      waiting = null;
      if (isOver(live) || !live.view()) {
        outdated = isOutdated(live);
        const apart = !outdated && live.status.mode !== "unavailable";
        const left = edits.length > 0;
        live.close();
        // A save that ran meanwhile left the edits out, so the page has something to save again.
        if (left) {
          revision += 1;
          changed({ mine: false });
        }
        return { joined: false, missed: 0, outdated, apart, left };
      }
      room = live;
      onLost = lost;
      const missed = edits.filter((one) => !codec.fits(view(), one.action) || !submit(one));
      missed.forEach(({ id }) => history.forget(id));
      savedAt = revision;
      stopHearing = live.subscribe((event) => {
        isNew = false;
        if (isOver(live)) leave({ closed });
        else if (event.type === "change") changed({ mine: false });
      });
      changed({ mine: false });
      return { joined: true, missed: missed.filter(({ quiet }) => !quiet).length };
    },
    leave,
    // Whether there are edits that a save of the page does not hold: the room has them, or will.
    get pending() {
      return room ? holds(room) : Boolean(waiting?.edits.length);
    },
    flush: async () => room?.flush(),
  };
}
