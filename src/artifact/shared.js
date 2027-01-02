import { MAX_OPS, FRAME_BYTES } from "../live/fast-lane.js";
import { applyOp, checkOp, cloneJson, diffOps, overlaps, sameLive, serializeLive } from "../live/ops.js";
import { createStore } from "../live/store.js";
import { opsShelf, personalShelf, tellKeptHere } from "./browser.js";
import { newId } from "./id.js";
import { joined, STORE, VISITORS } from "./joined.js";

const STORE_BYTES = 4 * 1024 * 1024; // LIVE_LIMITS.storeBytes in the room
const FIRST_READ_MS = 1000;
const PERSONAL = /^data\/users\//;
const NEW_OBJECT = "clay:new";
export const LONGEST_LOCK_MS = 600_000;

const encoder = new TextEncoder();
const sizeOf = (value) => encoder.encode(serializeLive(value)).length;
export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const at = (value, path) => path.reduce((node, key) => (node !== null && typeof node === "object" && Object.hasOwn(node, key) ? node[key] : undefined), value);

export const failure = (code, message) => Object.assign(new Error(message), { code });
// The code a page hears for a change that the host refused. Any other refusal means that the change no longer fits.
const REFUSED = { "too-large": "quota_exceeded", revoked: "permission_denied" };
const SAID = {
  conflict: "Somebody else changed this at the same moment, so your change was not kept.",
  permission_denied: "Only people who can edit this page can add or change anything here.",
  quota_exceeded: "This page has reached its 4 MB limit and cannot keep anything new.",
  unavailable: "This browser cannot keep anything on the page, often because browser storage is turned off.",
};

// What changes in a record, as changes to clay.live's data. A part that the page never saw goes as one change for each
// value in it, so that two people who make the same record at the same moment both keep what they put in. All changes of
// one part go in one frame: a tab that closes halfway leaves no half record.
function changesOf(path, before, next) {
  if (next === undefined) return [{ op: "del", path }];
  const ops = before === undefined ? [{ op: "set", path, value: next }] : diffOps(before, next, path);
  return ops.flatMap((op) => (op.op === "set" && at(before, op.path.slice(path.length)) === undefined ? partsOf(op) : [op]));
}

function partsOf({ path, value }, depth = 8) {
  const walk = (part, into, deep) => {
    if (!isObject(part) || !deep) return [{ op: "set", path: into, value: part }];
    const keys = Object.keys(part);
    if (keys.length) return keys.flatMap((key) => walk(part[key], [...into, key], deep - 1));
    // Makes the object when it is missing, and leaves it alone when somebody already put something in it.
    return [{ op: "set", path: [...into, NEW_OBJECT], value: 0 }, { op: "del", path: [...into, NEW_OBJECT] }];
  };
  const ops = walk(value, path, depth);
  return depth && (ops.length > MAX_OPS || sizeOf(ops) > FRAME_BYTES * 0.9) ? partsOf({ path, value }, depth - 1) : ops;
}

/** `file` with the changes on top. A change that no longer fits is left out. */
export function withOps(file, ops) {
  return ops.reduce((value, op) => {
    try {
      checkOp(value, op);
      return applyOp(value, op);
    } catch {
      return value;
    }
  }, cloneJson(file));
}

// What the page knows of a record without the changes that were refused. The page still believes in them and sends them
// again with its next write, which is compared with this.
function withoutOps(known, before, ops) {
  const [area, name] = ops[0].path;
  const root = (value) => ({ [area]: value === undefined ? {} : { [name]: value } });
  const undo = ops.map(({ path }) => {
    const missing = path.findIndex((_key, i) => i && at(root(before), path.slice(0, i + 1)) === undefined);
    return missing < 0 ? { op: "set", path, value: at(before, path.slice(2)) } : { op: "del", path: path.slice(0, missing + 1) };
  });
  return at(withOps(root(known), undo), [area, name]);
}

function valueIn(tag) {
  try {
    const value = JSON.parse(tag.textContent);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * The data of the page: `docs` by path and `kv` by key. `where` says who keeps it: "starting" while nobody knows,
 * "room" (the host, for everybody), "viewer" (the host, and this person is in no room) or "browser" (this browser only).
 * What visitors sent in is a second tag and a store of its own, as long as a room keeps both.
 */
export function createShared(tag, visitorsTag) {
  // `ordered`: up to which change the host put this store's changes in order.
  const sideOf = (name, value) => ({ store: createStore({ name, value }), ordered: 0, refusals: [] });
  const own = sideOf(STORE, valueIn(tag));
  const { store } = own;
  let sent = null;
  const sides = () => (sent ? [own, sent] : [own]);
  // The locks of visitors' records that were taken out here, for a page that puts one back.
  const taken = new Map();
  // Somebody without an account whom the page takes entries from (visitor.js), and what the host last listed for them.
  let visitor = null;
  let listed = null;
  const personal = personalShelf();
  // What the page last saw of each record. A write is compared with that and not with the newest value, or it would take
  // back what others changed in between.
  const seen = new Map();
  // What the page was given while its own write was under way. Many pages skip that, so nobody knows whether it was used.
  const maybeSeen = new Map();
  const waiting = new Set();
  // Every write since the oldest one that still waits.
  const written = [];
  const watchers = new Set();
  let where = "starting";
  let telling = false;
  let count = 0;
  let known;
  let meet;
  const met = new Promise((resolve) => { meet = resolve; });
  const answered = Promise.race([new Promise((resolve) => { known = resolve; }), new Promise((resolve) => { setTimeout(resolve, FIRST_READ_MS); })]);

  function tell() {
    if (telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      for (const watcher of [...watchers]) watcher();
    });
  }

  const holds = ({ side, ops }) => [...new Map(ops.map((op) => [JSON.stringify(op.path), op])).values()].every((op) => {
    const value = at(side.store.authoritative, op.path);
    return op.op === "del" ? value === undefined : value !== undefined && sameLive(value, op.value);
  });
  const askFirst = (event) => event.preventDefault();

  const covers = (path, other) => path.length <= other.length && overlaps(path, other);
  // A write that was lost goes out after later ones of this tab, and must not undo them: what they replaced is left out,
  // and what they put inside of it is set again.
  function sendAgain(write) {
    const later = written.filter((other) => other.no > write.no && !other.code).flatMap((other) => other.ops);
    const left = write.ops.filter((op) => !later.some(({ path }) => covers(path, op.path)));
    write.ops = [...left, ...later.filter(({ path }) => left.some((op) => covers(op.path, path)))];
    send(write);
  }

  // What the page wrote before the room answered, about a record the file does not have, adds what the room does not have
  // either. Or a poll goes back to 0 because one person's connection was slow.
  function addOnly() {
    const isThere = (op) => at(store.authoritative, op.path) !== undefined;
    const early = [...waiting].filter((write) => write.early);
    for (const write of early) write.ops = write.ops.filter((op) => !isThere(op));
    const dropIds = store.pendingEntries().filter(({ id, op }) => isThere(op) && early.some(({ first, last }) => id >= first && id <= last)).map(({ id }) => id);
    if (dropIds.length) store.rebase(store.authoritative, { dropIds });
  }

  function send(write) {
    if (where === "viewer" && visitor?.mayWrite && write.key.startsWith("docs/")) return sendEntry(write);
    const { store } = write.side;
    write.first = store.mark + 1;
    try {
      if (where === "viewer") write.code = "permission_denied";
      else store.handle.update(() => {
        for (const op of write.ops) op.op === "del" ? store.handle.delete(op.path) : store.handle.set(op.path, op.value);
      });
    } catch {
      // The page changed an entry of a list that is shorter by now.
      write.code = "conflict";
    }
    write.last = store.mark;
    settleWrites();
  }

  // The host takes the record of a visitor whole. What its owner changed in it since the page read it stays.
  async function sendEntry(write) {
    const path = write.key.slice("docs/".length);
    const now = at(store.value, ["docs", path]);
    const refused = visitor.put(path, at(withOps({ docs: now === undefined ? {} : { [path]: now } }, write.ops), ["docs", path]) ?? null);
    list();
    const no = await refused;
    finish(write, no?.code, no?.message);
    list();
    tell();
  }

  /** What the host lists for somebody in no room, asked for at `asked`. The records on their way stay on top of it. */
  function list(value = listed, asked = 0) {
    listed = value;
    store.rebase(visitor ? visitor.over(value, asked) : value, { through: store.mark });
  }

  function finish(write, code, message = SAID[code]) {
    waiting.delete(write);
    if (!code) write.resolve();
    else {
      write.code = code;
      seen.set(write.key, withoutOps(seen.get(write.key), write.before, write.ops));
      write.reject(failure(code, message));
    }
    if (waiting.size) window.addEventListener("beforeunload", askFirst);
    else window.removeEventListener("beforeunload", askFirst);
  }

  // A write is done when none of its changes waits any more. It is kept when somebody put them in order, and goes out
  // again when nobody knows: the request was lost, and the room has no record of it. To set a value twice does no harm.
  function settleWrites() {
    const open = new Map(sides().map((side) => [side, side.store.pendingEntries().map((entry) => entry.id)]));
    for (const write of [...waiting]) {
      const { side } = write;
      if (write.last === null || open.get(side)?.some((id) => id >= write.first && id <= write.last)) continue;
      const code = write.code ?? side.refusals.find(({ from, through }) => from <= write.last && through >= write.first)?.code;
      if (!code && write.last > side.ordered && !holds(write)) {
        write.last = null;
        queueMicrotask(() => sendAgain(write));
        continue;
      }
      finish(write, code);
    }
    const [oldest] = waiting;
    while (written.length && !(oldest?.no <= written[0].no)) written.shift();
    if (!waiting.size) for (const side of sides()) side.refusals.length = 0;
    if (waiting.size) window.addEventListener("beforeunload", askFirst);
  }

  const refuse = (code, side = own, from = 0, through = side.store.mark) => side.refusals.push({ code, from, through });
  function follow(side) {
    side.store.onDelivery(({ phase, code, from, through }) => {
      if (phase === "echoed" || phase === "landed") side.ordered = Math.max(side.ordered, through);
      if (phase === "refused") refuse(REFUSED[code] ?? "conflict", side, from, through);
    });
    side.store.onRebase(() => {
      if (where === "starting") addOnly();
      settleWrites();
      tell();
    });
    side.store.handle.on("change", tell);
    return side;
  }
  follow(own);
  if (visitorsTag) sent = follow(sideOf(VISITORS, valueIn(visitorsTag)));

  // Whoever is in no room gets both tags as one list, from the file and from the host. Answers the writes that have to go
  // out again: what was on its way into the second tag, and everything of a visitor.
  function joinSides() {
    const again = [...waiting].filter((write) => write.side === sent || visitor);
    for (const write of again) Object.assign(write, { side: own, last: null });
    if (sent) store.rebase(joined(store.authoritative, sent.store.authoritative));
    sent = null;
    return again;
  }

  /** `entries`: a visitor (visitor.js), for a page that takes entries from somebody without an account. */
  function become(next, entries = null) {
    if (where === next) return;
    visitor = entries;
    const again = next === "room" ? [] : joinSides();
    where = next;
    if (next === "browser") keepHere();
    if (next === "viewer") {
      listed = cloneJson(store.authoritative);
      refuse("permission_denied");
      store.rebase(store.authoritative, { through: store.mark });
    }
    again.forEach(send);
    known();
    tell();
  }

  // Nobody else will keep what is added here. It goes on top of the file as single changes, so that a newer copy of the
  // file shows both.
  function keepHere() {
    const file = cloneJson(store.authoritative);
    const shelf = opsShelf();
    const show = () => store.rebase(withOps(file, shelf.read()), { through: store.mark });
    const keep = (ops) => {
      try {
        shelf.add(ops);
        own.ordered = store.mark;
        tellKeptHere();
      } catch (error) {
        refuse(error?.name === "QuotaExceededError" ? "quota_exceeded" : "unavailable");
      }
      show();
    };
    const early = store.pending;
    if (early.length) keep(early);
    else show();
    store.onLocal(keep);
    window.addEventListener("storage", (event) => { if (event.key === shelf.key) show(); });
  }

  const waits = (area, key) => !PERSONAL.test(key) && (Boolean(area === "docs" && visitor?.isSending(key)) || sides().some((side) => side.store.pending.some((op) => overlaps(op.path, [area, key]))));
  // Where both tags hold a record, the one of the people who edit the page counts.
  const holderOf = (area, key) => (area === "docs" && sent && at(store.value, [area, key]) === undefined && at(sent.store.value, [area, key]) !== undefined ? sent : own);
  const value = (area, key) => (PERSONAL.test(key) ? personal.read()[area + "/" + key] : at(holderOf(area, key).store.value, [area, key]));
  // A visitor's record is changed and taken out where it is, and put back there, so it stays the record of its author.
  function sideFor(area, name, next, ops) {
    const lock = ["own", "docs", name];
    if (holderOf(area, name) === sent) {
      const held = at(sent.store.value, lock);
      if (next !== undefined || held === undefined) return { side: sent, ops };
      taken.set(name, held);
      return { side: sent, ops: [...ops, { op: "del", path: lock }] };
    }
    if (area !== "docs" || !sent || !taken.has(name) || value(area, name) !== undefined || next === undefined) return { side: own, ops };
    return { side: sent, ops: [...ops, { op: "set", path: lock, value: taken.get(name) }] };
  }
  // What the page may have started from when it writes a record.
  function basesOf(area, name) {
    const now = value(area, name);
    const key = area + "/" + name;
    const known = now === undefined ? [] : [seen, maybeSeen].filter((map) => map.has(key)).map((map) => map.get(key));
    return known.length ? known : [now];
  }

  async function write(area, name, next) {
    const key = area + "/" + name;
    if (PERSONAL.test(name)) {
      try {
        personal.set(key, next);
      } catch (error) {
        const code = error?.name === "QuotaExceededError" ? "quota_exceeded" : "unavailable";
        throw failure(code, SAID[code]);
      }
      tell();
      return;
    }
    const now = value(area, name);
    if (now === undefined && next === undefined) return;
    // The page started from the one that makes the fewest changes. When both do, nobody's change is taken back.
    const { before, ops } = basesOf(area, name).map((base) => ({ before: base, ops: changesOf([area, name], base, next) })).reduce((best, each) => (each.ops.length < best.ops.length ? each : best));
    const into = sideFor(area, name, next, ops);
    if (next !== undefined && !visitor && sizeOf(into.side.store.value) + sizeOf(next) - (now === undefined ? 0 : sizeOf(now)) > STORE_BYTES) throw failure("quota_exceeded", SAID.quota_exceeded);
    seen.set(key, next === undefined ? undefined : cloneJson(next));
    maybeSeen.delete(key);
    if (!ops.length) return;
    const early = where === "starting" && at(store.authoritative, [area, name]) === undefined;
    const write = { no: (count += 1), key, ...into, before, early, last: null };
    const done = new Promise((resolve, reject) => { Object.assign(write, { resolve, reject }); });
    waiting.add(write);
    written.push(write);
    send(write);
    await done;
  }

  // The room puts all claims in one order, and the oldest one counts. So of two people who take the last place at the
  // same moment, only one is told that it is theirs.
  const claimsOn = (path) => Object.entries(store.value.locks ?? {}).filter(([, claim]) => claim.path === path && claim.until > Date.now());
  function dropClaims(before) {
    for (const [key, claim] of Object.entries(store.value.locks ?? {})) if (claim.until <= before) write("locks", key, undefined).catch(() => {});
  }
  async function lock(path, holder, ms) {
    await answered;
    // A visitor is in no room that could put two claims in order. The host lets the first one have a new record.
    const isFree = value("docs", path) === undefined;
    if (visitor?.mayWrite) return { acquired: isFree, expiresAt: new Date(Date.now() + ms).toISOString(), ...(isFree && { holder }), version: 0 };
    const answer = ([, claim], acquired) => ({ acquired, expiresAt: new Date(claim.until).toISOString(), ...(acquired && { holder }), version: 0 });
    const [held] = claimsOn(path);
    if (held && held[1].holder !== holder) return answer(held, false);
    const key = held?.[0] ?? "l" + newId();
    const mine = { path, holder, until: Date.now() + ms };
    await write("locks", key, mine);
    const [first] = claimsOn(path);
    if (first?.[0] !== key) {
      write("locks", key, undefined).catch(() => {});
      return answer(first ?? [key, mine], false);
    }
    setTimeout(() => dropClaims(mine.until), ms);
    // Whoever closed the page left a claim behind.
    dropClaims(mine.until - ms - LONGEST_LOCK_MS);
    return answer([key, mine], true);
  }

  return {
    store,
    /** The stores the room keeps. */
    get stores() {
      return sides().map((side) => side.store);
    },
    /** The page's tags, for one that was not read yet when this script ran. */
    fill(tag, visitorsTag) {
      if (visitorsTag) sent = follow(sideOf(VISITORS, valueIn(visitorsTag)));
      store.rebase(valueIn(tag));
    },
    become,
    list,
    /** Tells who looks at the page, `{ id, owner, writable, people }`, once the host said it. Only the first answer counts. */
    meet,
    met,
    get where() {
      return where;
    },
    /** Whether this person may add anything: whoever is in the room, and a visitor of a page that takes entries. */
    get mayWrite() {
      return where !== "viewer" || Boolean(visitor?.mayWrite);
    },
    /** Whether a write still waits for its answer. */
    get unfinished() {
      return waiting.size > 0;
    },
    /** Resolves when it is known who keeps the data, and a second after the page opened at the latest. */
    soon: () => answered,
    keys: (area) => [
      ...Object.keys(store.value[area] ?? {}),
      ...Object.keys((area === "docs" && sent?.store.value.docs) || {}).filter((key) => at(store.value, [area, key]) === undefined),
      ...Object.keys(personal.read()).filter((key) => key.startsWith(area + "/")).map((key) => key.slice(area.length + 1)),
    ],
    has: (area, key) => value(area, key) !== undefined,
    read(area, key) {
      const found = value(area, key);
      return found === undefined ? undefined : cloneJson(found);
    },
    /** The page was given the record `path`. Not `sure`: it came while the page had a write under way. */
    gave(path, found, sure) {
      const key = "docs/" + path;
      if (sure) maybeSeen.delete(key);
      (sure ? seen : maybeSeen).set(key, found);
    },
    /** The record as the page knows it. */
    known: (path) => basesOf("docs", path)[0],
    waits,
    watch(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    /** `next` undefined takes the record out. Resolves when the change is kept, and throws a `code` when it is not. */
    write,
    /** Holds the record `path` for `holder`, for `ms` at most, unless somebody else holds it. It stops nobody from writing. */
    lock,
  };
}
