// Scenario: the work a closed or crashed tab's journal holds, brought back with nothing on screen.
//
// A journal of the same page history merges into the live page by itself, after saves and
// outside edits. Typing the page cannot show after that, and a journal of this page from
// another history, goes to the host's version history as one automatic version per
// capsule, and the capsule leaves this device only once the host has the version. A
// journal from another document or account is never applied, shown or deleted. Text typed
// during a composition that never became a transaction follows the same rule.

import { webcrypto } from "node:crypto";
import * as Y from "../../../src/vendor/yjs.vendor.js";
import { state as pmState } from "../../../src/vendor/prosemirror.vendor.js";
import { schema } from "../../../src/page/schema.js";
import { createStore } from "../../../src/live/store.js";
import { seedFrom, seedValue } from "../../../src/page/ybind/seed.js";
import { createPageDoc, NET } from "../../../src/page/ybind/layout.js";
import { createYPageBinding } from "../../../src/page/ybind/binding.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";
import { docFromBlocks } from "../../../src/page/model.js";
import { canonicalPageBytes } from "../../../src/page/ybind/recovery-proof.js";
import * as projection from "../../../src/page/projection.js";
import { migrateHybridValues, seedPageFromArticle } from "../../../src/page/ybind/migrate.js";
import { dec, entriesOf, yValueOf } from "../../../src/page/ybind/provider.js";
import { readYValue, writeYValue } from "../../../src/page/ybind/external.js";
import { RECORD } from "./fixtures/all-kinds.js";
import {
  capsulesOf,
  coversText,
  createPageJournal,
  formerPrincipals,
  imeEntries,
  keepCompositions,
  keepLeftovers,
  openImeShadow,
  pageAuthority,
  pageChannel,
  pageImeChannel,
  pageJournalContext,
  reconstructPage,
  replayInto,
  replayJournals,
  settleRecovered,
  versionKey,
  watchComposition,
} from "../../../src/page/ybind/recovery-replay.js";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
if (typeof globalThis.structuredClone !== "function") globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));

const AUTHORITY = { host: "https://fixture.test", documentId: "doc-1", principalId: "acct-1" };

const valueOf = (blocks) => ({ v: 1, g: 0, y: { ...seedValue(blocks).y } });
const world = () => valueOf([{ id: "p", text: "hello" }, { id: "q", text: "world" }]);

const orderedIds = (blocks) =>
  Object.keys(blocks).sort((a, b) => (blocks[a].pos < blocks[b].pos ? -1 : blocks[a].pos > blocks[b].pos ? 1 : 0));

// The page's own text, block by block, read back through the strict decoder.
const textOfValue = (value) => {
  const blocks = blocksFromYValue(value);
  return orderedIds(blocks).map((id) => blocks[id].c ?? "").join("|");
};

// One recovery service, as much of it as this step touches: text records staged and
// dismissed at their own revision, and the binary batches a page journals.
const keyOf = (id) => (Array.isArray(id) ? JSON.stringify(id) : String(id));

function fakeService({ writer = "w-1", records = new Map() } = {}) {
  const state = { fail: null, appendGate: null };
  let seq = 0;

  // Text records are keyed by channel, key and writer, as the store keys them: staging
  // the same block twice replaces its shadow rather than keeping two.
  const put = (record) => records.set(keyOf(record.id), record);
  const get = (id) => records.get(keyOf(id));
  const drop = (id) => records.delete(keyOf(id));

  const retire = (named) => {
    for (const item of named || []) drop(item?.id);
    return named || [];
  };

  const channelFor = (name, version) => ({
    channel: name,
    version,
    writerId: writer,
    stage({ key, kind = "text", payload = null } = {}) {
      const revision = ++seq;
      const id = kind === "text" ? [name, String(key), writer] : `rec-${revision}`;
      put({ id, kind, channel: name, version, writerId: writer, key: String(key), revision, payload });
      return { id, revision };
    },
    async flush() {
      return { ok: true };
    },
    async list() {
      return {
        ok: true,
        records: [...records.values()]
          .filter((record) => record.channel === name)
          .map((record) => ({ ...record, supported: record.version === version })),
      };
    },
    async dismiss(id, { revision } = {}) {
      const record = get(id);
      if (!record) return { ok: true };
      if (revision !== undefined && record.revision !== revision) return { ok: false, code: "stale" };
      drop(id);
      return { ok: true };
    },
    async append({ key, context, update, origin = "local", base = null } = {}) {
      const revision = ++seq;
      const id = `${writer}-${revision}`;
      const capsuleId = `capsule:${writer}:${key}`;
      if (state.appendGate) await state.appendGate;
      if (state.fail) {
        const code = state.fail;
        state.fail = null;
        return { ok: false, code };
      }
      if (!get(capsuleId)) {
        put({
          id: capsuleId,
          kind: "binary",
          channel: name,
          version,
          writerId: writer,
          revision: 0,
          context,
          payload: { base: base ? base.slice() : new Uint8Array(0), dependencies: new Uint8Array(0), owned: new Uint8Array(0) },
        });
      }
      put({ id, kind: "binary-batch", channel: name, version, writerId: writer, revision, capsuleId, origin, context, payload: update.slice() });
      return { ok: true, id, revision };
    },
    async markAcknowledged() {
      return { ok: true, acknowledged: 0 };
    },
    async checkpoint({ records: named = [] } = {}) {
      return { ok: true, retired: retire(named) };
    },
    async compact({ records: named = [] } = {}) {
      const batches = named.map(({ id }) => get(id)).filter(Boolean);
      const capsule = batches.length ? get(batches[0].capsuleId) : null;
      if (capsule) {
        const owned = [capsule.payload.owned, ...batches.filter((batch) => batch.origin !== "dependency").map((batch) => batch.payload)].filter((bytes) => bytes && bytes.byteLength);
        const dependencies = [capsule.payload.dependencies, ...batches.filter((batch) => batch.origin === "dependency").map((batch) => batch.payload)].filter((bytes) => bytes && bytes.byteLength);
        capsule.payload = {
          base: capsule.payload.base,
          dependencies: dependencies.length ? Y.mergeUpdatesV2(dependencies) : new Uint8Array(0),
          owned: owned.length ? Y.mergeUpdatesV2(owned) : new Uint8Array(0),
        };
      }
      return { ok: true, retired: retire(named) };
    },
    subscribe() {
      return () => {};
    },
    async dispose() {
      return { ok: true };
    },
  });

  return {
    state,
    records,
    register({ channel, version = 1 } = {}) {
      return channelFor(channel, version);
    },
  };
}

const gate = () => {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function openTab({ service, value = world(), generation = null, authority = AUTHORITY, former = [], clientID = 5 } = {}) {
  const store = createStore({ name: "blockeditor", value });
  const binding = createYPageBinding({
    store,
    setTimer: (fn) => { setTimeout(fn, 0); return 1; },
    clearTimer: (id) => clearTimeout(id),
    journal: createPageJournal({
      channel: pageChannel(service),
      key: `${authority.host}:${authority.documentId}`,
      context: (base) => pageJournalContext({ authority, generation, base, former }),
      base: canonicalPageBytes(value),
    }),
  });
  binding.ydoc.clientID = clientID;
  const ready = async () => {
    const context = await binding.journal.context();
    await tick();
    return context;
  };
  const settled = async () => {
    for (let i = 0; i < 4; i++) await tick();
  };
  return { store, binding, service, ready, settled };
}

const replay = async (tab) => {
  const context = await tab.binding.journal.context();
  const listed = await tab.binding.journal.channel.list();
  const outcome = replayJournals({ records: listed.records, current: { context, state: tab.store.value }, into: tab.binding.ydoc });
  if (outcome.replayed.length) tab.binding.provider.settle();
  for (let i = 0; i < 4; i++) await tick();
  return outcome;
};

// A tab that typed and then died: its work is in the store and nowhere else.
async function crashWith(typed = "abc", { generation = null, authority = AUTHORITY } = {}) {
  const records = new Map();
  const service = fakeService({ writer: "w-1", records });
  const tab = openTab({ service, clientID: 5, generation, authority });
  await tab.ready();
  tab.binding.ydoc.getText("flow").insert(2, typed);
  await tab.settled();
  expect(tab.binding.journal.records()).toHaveLength(1);
  return { records, value: tab.store.value, text: textOfValue(tab.store.value) };
}

// The editor's own view of a page, for its block ids.
function fakeView(value) {
  let current = pmState.EditorState.create({ schema, doc: docFromBlocks(schema, blocksFromYValue(value)) });
  return {
    get state() { return current; },
    dispatch(tr) { current = current.apply(tr); },
  };
}

const idsOf = (doc) => {
  const out = [];
  doc.forEach((node) => out.push(node.attrs.id));
  return out;
};

// A page replaced outside the editor: a real article seeds under a client of its own.
function replacedWith(blocks, client = 77) {
  const doc = new Y.Doc();
  doc.clientID = client;
  const y = {};
  let n = 0;
  doc.on("updateV2", (update) => { y[`seed-${String(n++).padStart(4, "0")}`] = Y.toBase64(update); });
  seedFrom(createPageDoc(doc), blocks);
  doc.destroy();
  return { v: 1, g: 0, y };
}

// One step of the page's own history written by another writer: another tab's save, or an
// outside edit the host caught up as a page update.
async function editedElsewhere(value, edit) {
  const { revision } = await readYValue(value);
  return (await writeYValue(value, { expectedRevision: revision, ...edit })).value;
}

async function withoutBlock(value, gone) {
  const { blocks } = await readYValue(value);
  const kept = orderedIds(blocks).filter((id) => id !== gone).map((id) => {
    const { pos: _pos, ...block } = blocks[id];
    return { id, ...block };
  });
  return editedElsewhere(value, { blocks: kept });
}

const oldJournal = (records) => [...records.values()].filter((record) => record.writerId === "w-1");

// A host's keep-version route: one version per key, stored before it answers.
function fakeHost({ answer = null } = {}) {
  const versions = new Map();
  const asked = [];
  const keep = async (request) => {
    asked.push(request);
    if (!versions.has(request.key)) versions.set(request.key, { name: `v-${versions.size + 1}`, ...request });
    if (answer) return answer(request);
    return { ok: true, version: versions.get(request.key).name };
  };
  return { versions, asked, keep };
}

// The file a version holds, as these tests read it: the page's text.
const fileOf = (value) => `<article>${textOfValue(value)}</article>`;

test("same-history replay is idempotent", async () => {
  const { records, text } = await crashWith("abc");

  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6 });
  await tab.ready();
  const once = await replay(tab);
  expect(once.leftover).toEqual([]);
  expect(once.replayed).toHaveLength(1);
  expect(textOfValue(tab.store.value)).toBe(text);
  const blocks = idsOf(fakeView(tab.store.value).state.doc);

  // The same records against the replayed page add nothing: the page already holds their
  // typing, so the second pass drops them instead of applying them again.
  const twice = await replay(tab);
  expect(twice.replayed).toEqual([]);
  expect(twice.dropped).toHaveLength(1);
  expect(textOfValue(tab.store.value)).toBe(text);
  expect(idsOf(fakeView(tab.store.value).state.doc)).toEqual(blocks);
  tab.binding.dispose();
});

test("a crashed tab's typing merges after another writer saved and edited the page", async () => {
  const { records, text } = await crashWith("abc", { generation: "generation-1" });
  const [p] = text.split("|");

  // Since the crash another writer saved: the page moved on in the same history.
  const moved = await editedElsewhere(world(), { changes: [{ id: "q", content: { c: "world, edited elsewhere" } }] });
  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, value: moved, generation: "generation-1" });
  await tab.ready();
  const outcome = await replay(tab);

  expect(outcome.replayed).toHaveLength(1);
  expect(outcome.leftover).toEqual([]);
  expect(textOfValue(tab.store.value)).toBe(`${p}|world, edited elsewhere`);
  tab.binding.dispose();
});

test("a journal written before the host named a generation still merges", async () => {
  const { records, text } = await crashWith("abc");
  const [p] = text.split("|");

  const moved = await editedElsewhere(world(), { changes: [{ id: "q", content: { c: "world, edited elsewhere" } }] });
  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, value: moved, generation: "generation-1" });
  await tab.ready();
  const outcome = await replay(tab);

  expect(outcome.replayed).toHaveLength(1);
  expect(textOfValue(tab.store.value)).toBe(`${p}|world, edited elsewhere`);
  tab.binding.dispose();
});

test("typing into a block deleted since merges as a leftover, not on screen", async () => {
  const { records } = await crashWith("abc", { generation: "generation-1" });

  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, value: await withoutBlock(world(), "p"), generation: "generation-1" });
  await tab.ready();
  const outcome = await replay(tab);

  expect(outcome.replayed).toHaveLength(1);
  expect(outcome.leftover.map((entry) => entry.code)).toEqual(["not-shown"]);
  // A save holds the replayed items without showing them, so none of it waits for one.
  expect(outcome.pending).toEqual([]);
  expect(textOfValue(tab.store.value)).toBe("world");
  tab.binding.dispose();
});

test("a journal from another history of the page is never merged", async () => {
  const { records } = await crashWith("abc", { generation: "generation-1" });

  // The host replaced the page outside this tab and named a new history for it.
  const tab = openTab({
    service: fakeService({ writer: "w-2", records }),
    clientID: 6,
    value: replacedWith([{ id: "r", text: "rewritten elsewhere" }]),
    generation: "generation-2",
  });
  await tab.ready();
  const outcome = await replay(tab);
  expect(outcome.replayed).toEqual([]);
  expect(outcome.leftover.map((entry) => entry.code)).toEqual(["foreign-generation"]);
  expect(textOfValue(tab.store.value)).toBe("rewritten elsewhere");
  tab.binding.dispose();

  // With no host generation on either side, the replaced page no longer holds the base.
  const bare = await crashWith("abc");
  const plain = openTab({ service: fakeService({ writer: "w-2", records: bare.records }), clientID: 6, value: replacedWith([{ id: "r", text: "rewritten elsewhere" }]) });
  await plain.ready();
  const refused = await replay(plain);
  expect(refused.replayed).toEqual([]);
  expect(refused.leftover.map((entry) => entry.code)).toEqual(["missing-base"]);
  plain.binding.dispose();
});

test("a foreign document's journal is never applied, shown or deleted", async () => {
  const { records, text } = await crashWith("abc");

  const other = openTab({
    service: fakeService({ writer: "w-2", records }),
    clientID: 6,
    authority: { ...AUTHORITY, documentId: "doc-2" },
  });
  await other.ready();
  const outcome = await replayInto({ journal: other.binding.journal, state: other.store.value, into: other.binding.ydoc });
  expect(outcome.replayed).toEqual([]);
  expect(outcome.leftover).toEqual([]);
  expect(outcome.kept.map((entry) => entry.code)).toEqual(["foreign-authority"]);
  expect(textOfValue(other.store.value)).toBe("hello|world");

  const host = fakeHost();
  await keepLeftovers({ channel: other.binding.journal.channel, leftover: outcome.leftover, keep: host.keep, fileOf });
  expect(host.asked).toEqual([]);
  expect(oldJournal(records)).not.toEqual([]);
  const [entry] = capsulesOf([...records.values()]);
  const rebuilt = reconstructPage(entry);
  expect(orderedIds(rebuilt).map((id) => rebuilt[id].c).join("|")).toBe(text);
  other.binding.dispose();
});

test("journals written before the host named a principal stay this page's", async () => {
  const where = { origin: AUTHORITY.host, pathname: "/notes.html" };
  const before = pageAuthority({ meta: { document: {} }, location: where, root: document.documentElement });
  const meta = { document: { blockeditorState: { principal: "device" } } };
  const after = pageAuthority({ meta, location: where, root: document.documentElement });
  expect(before.principalId).toBe(before.documentId);
  expect(after.principalId).toBe("device");
  const former = formerPrincipals({ meta, authority: after });
  expect(former).toEqual([before.principalId]);

  const { records, text } = await crashWith("abc", { authority: before });
  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, authority: after, former });
  await tab.ready();
  const outcome = await replay(tab);
  expect(outcome.replayed).toHaveLength(1);
  expect(textOfValue(tab.store.value)).toBe(text);
  tab.binding.dispose();

  // A page that names no former principal does not open them.
  const stranger = openTab({ service: fakeService({ writer: "w-3", records }), clientID: 7, authority: after });
  await stranger.ready();
  expect((await replay(stranger)).replayed).toEqual([]);
  stranger.binding.dispose();
});

// A journal is worth keeping only for typing the page does not show. One whose words
// survived an outside rewrite, or that only deleted, is dropped and leaves the store.
test("a journal whose typing the page already shows is dropped and removed", async () => {
  const { records, text } = await crashWith("abc", { generation: "generation-1" });
  const [p, q] = text.split("|");

  // The file was rewritten outside the editor and kept the words this tab typed.
  const tab = openTab({
    service: fakeService({ writer: "w-2", records }),
    clientID: 6,
    value: replacedWith([{ id: "p", text: p }, { id: "q", text: q }, { id: "r", text: "added elsewhere" }]),
    generation: "generation-2",
  });
  await tab.ready();
  const outcome = await replayInto({ journal: tab.binding.journal, state: tab.store.value, into: tab.binding.ydoc });

  expect(outcome.leftover).toEqual([]);
  expect(outcome.dropped).toHaveLength(1);
  expect(oldJournal(records)).toEqual([]);
  expect(textOfValue(tab.store.value)).toBe(`${p}|${q}|added elsewhere`);
  tab.binding.dispose();
});

// A tab lists its own records too; at boot they are its live journal, never leftovers.
test("a tab never replays or forgets its own journal at boot", async () => {
  const { records, text } = await crashWith("abc", { generation: "generation-1" });
  const [p, q] = text.split("|");
  const tab = openTab({
    service: fakeService({ writer: "w-1", records }),
    clientID: 6,
    value: replacedWith([{ id: "p", text: p }, { id: "q", text: q }]),
    generation: "generation-2",
  });
  await tab.ready();
  const outcome = await replayInto({ journal: tab.binding.journal, state: tab.store.value, into: tab.binding.ydoc });
  expect(outcome.dropped).toEqual([]);
  expect(oldJournal(records)).not.toEqual([]);
  tab.binding.dispose();
});

test("a journal whose typing only turns up inside another block is a leftover", async () => {
  const { records, text } = await crashWith("abc", { generation: "generation-1" });
  const [p] = text.split("|");

  const tab = openTab({
    service: fakeService({ writer: "w-2", records }),
    clientID: 6,
    value: replacedWith([{ id: "r", text: `quoted: ${p}, and more` }]),
    generation: "generation-2",
  });
  await tab.ready();
  const outcome = await replayInto({ journal: tab.binding.journal, state: tab.store.value, into: tab.binding.ydoc });

  expect(outcome.dropped).toEqual([]);
  expect(outcome.leftover.map((entry) => entry.code)).toEqual(["foreign-generation"]);
  expect(oldJournal(records)).not.toEqual([]);
  tab.binding.dispose();
});

test("a journal that only deleted text is dropped and removed", async () => {
  const records = new Map();
  const crashed = openTab({ service: fakeService({ writer: "w-1", records }), clientID: 5, generation: "generation-1" });
  await crashed.ready();
  crashed.binding.ydoc.getText("flow").delete(2, 1);
  await crashed.settled();
  expect(crashed.binding.journal.records()).toHaveLength(1);

  const tab = openTab({
    service: fakeService({ writer: "w-2", records }),
    clientID: 6,
    value: replacedWith([{ id: "r", text: "rewritten elsewhere" }]),
    generation: "generation-2",
  });
  await tab.ready();
  const outcome = await replayInto({ journal: tab.binding.journal, state: tab.store.value, into: tab.binding.ydoc });

  expect(outcome.leftover).toEqual([]);
  expect(oldJournal(records)).toEqual([]);
  tab.binding.dispose();
});

// Typing is not only paragraph text: a card title the page does not show is a leftover.
test("a journal whose only edit is a board card title is a leftover", async () => {
  const seeded = blocksFromYValue(migrateHybridValues([RECORD]));
  const items = projection.project(seeded);
  const article = document.createElement("article");
  article.setAttribute("data-blockeditor", "");
  article.innerHTML = projection.renderModel(items, { fallbackOf: (id) => seeded[id]?.artifact?.fallbackHtml ?? "", clean: projection.fragmentCleaner(document) });
  article.setAttribute("data-rev", projection.revOf(items));
  const all = seedPageFromArticle(article);
  const boardId = Object.keys(blocksFromYValue(all)).find((id) => blocksFromYValue(all)[id].t === "board");
  const cards = JSON.parse(JSON.stringify(blocksFromYValue(all)[boardId].cards));
  const cardId = Object.keys(cards)[0];
  cards[cardId].title = "A title typed in a crashed tab";
  const edited = await writeYValue(all, { expectedRevision: (await readYValue(all)).revision, changes: [{ id: boardId, attrs: { cards } }] });

  const old = await pageJournalContext({ authority: AUTHORITY, generation: "generation-1", base: canonicalPageBytes(all) });
  const replacement = world();
  const current = { context: await pageJournalContext({ authority: AUTHORITY, generation: "generation-2", base: canonicalPageBytes(replacement) }), state: replacement };
  const capsule = { kind: "binary", id: "old", revision: 1, context: old, payload: { base: canonicalPageBytes(all), dependencies: new Uint8Array(0), owned: Y.mergeUpdatesV2(entriesOf(edited.updates).map(([, text]) => dec(text))) } };
  const into = new Y.Doc();
  const outcome = replayJournals({ records: [capsule], current, into });
  into.destroy();

  expect(outcome.dropped).toEqual([]);
  expect(outcome.leftover).toHaveLength(1);
});

// The leftover typing of one crashed tab, as a page boots: the records and the outcome.
async function leftoverOfCrashedPage() {
  const crash = await crashWith("abc", { generation: "generation-1" });
  const tab = openTab({ service: fakeService({ writer: "w-2", records: crash.records }), clientID: 6, value: await withoutBlock(world(), "p"), generation: "generation-1" });
  await tab.ready();
  const outcome = await replayInto({ journal: tab.binding.journal, state: tab.store.value, into: tab.binding.ydoc });
  expect(outcome.leftover).toHaveLength(1);
  return { crash, tab, outcome };
}

test("leftover typing becomes a version, and its journal leaves only after the receipt", async () => {
  const { crash, tab, outcome } = await leftoverOfCrashedPage();
  const [p] = crash.text.split("|");
  const host = fakeHost();

  const versions = await keepLeftovers({ channel: tab.binding.journal.channel, leftover: outcome.leftover, keep: host.keep, fileOf });

  expect(versions).toEqual([{ ok: true, version: "v-1" }]);
  expect(host.asked).toHaveLength(1);
  expect(host.asked[0].label).toMatch(/^Unsaved typing from \d\d:\d\d$/);
  expect(host.asked[0].key).toBe(versionKey(outcome.leftover[0]));
  // The version is the page the crashed tab saw, with the typing where it was typed.
  expect(host.asked[0].html).toBe(`<article>${p}|world</article>`);
  expect(oldJournal(crash.records)).toEqual([]);
  // Nothing of it reached the live page.
  expect(textOfValue(tab.store.value)).toBe("world");
  tab.binding.dispose();
});

test("a refused, lost or nameless answer keeps the journal", async () => {
  const answers = [
    async () => ({ ok: false, code: "unavailable" }),
    async () => { throw new Error("offline"); },
    async () => ({ ok: true }),
  ];
  for (const answer of answers) {
    const { crash, tab, outcome } = await leftoverOfCrashedPage();
    const versions = await keepLeftovers({ channel: tab.binding.journal.channel, leftover: outcome.leftover, keep: answer, fileOf });
    expect(versions.map((receipt) => receipt.ok)).toEqual([false]);
    expect(oldJournal(crash.records)).not.toEqual([]);
    tab.binding.dispose();
  }

  // A host with no keep-version route keeps nothing, and deletes nothing.
  const { crash, tab, outcome } = await leftoverOfCrashedPage();
  expect(await keepLeftovers({ channel: tab.binding.journal.channel, leftover: outcome.leftover, keep: null, fileOf })).toEqual([]);
  expect(oldJournal(crash.records)).not.toEqual([]);
  tab.binding.dispose();
});

test("a retry after a lost reply gets the version the host already kept", async () => {
  const { crash, tab, outcome } = await leftoverOfCrashedPage();
  let lose = true;
  const host = fakeHost({ answer: (request) => (lose ? ((lose = false), { ok: false, code: "unavailable" }) : { ok: true, version: host.versions.get(request.key).name }) });

  const first = await keepLeftovers({ channel: tab.binding.journal.channel, leftover: outcome.leftover, keep: host.keep, fileOf });
  expect(first[0].ok).toBe(false);
  expect(oldJournal(crash.records)).not.toEqual([]);
  tab.binding.dispose();

  // The next boot finds the same capsule and asks under the same key.
  const next = openTab({ service: fakeService({ writer: "w-3", records: crash.records }), clientID: 7, value: await withoutBlock(world(), "p"), generation: "generation-1" });
  await next.ready();
  const again = await replayInto({ journal: next.binding.journal, state: next.store.value, into: next.binding.ydoc });
  const second = await keepLeftovers({ channel: next.binding.journal.channel, leftover: again.leftover, keep: host.keep, fileOf });
  expect(second).toEqual([{ ok: true, version: "v-1" }]);
  expect(host.asked.map((request) => request.key)).toEqual([host.asked[0].key, host.asked[0].key]);
  expect(host.versions.size).toBe(1);
  expect(oldJournal(crash.records)).toEqual([]);
  next.binding.dispose();
});

test("a replayed journal leaves only once an accepted save holds its typing", async () => {
  const { records } = await crashWith("abc", { generation: "generation-1" });
  const before = await editedElsewhere(world(), { changes: [{ id: "q", content: { c: "world, edited elsewhere" } }] });
  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, value: before, generation: "generation-1" });
  await tab.ready();
  const outcome = await replay(tab);
  expect(outcome.pending).toHaveLength(1);

  // A save accepted over the page as it was before the replay does not hold the typing.
  const waiting = await settleRecovered({ channel: tab.binding.journal.channel, entries: outcome.pending, state: before });
  expect(waiting).toHaveLength(1);
  expect(oldJournal(records)).not.toEqual([]);

  const settled = await settleRecovered({ channel: tab.binding.journal.channel, entries: waiting, state: tab.store.value });
  expect(settled).toEqual([]);
  expect(oldJournal(records)).toEqual([]);
  tab.binding.dispose();
});

test("composition text with no transaction stays on this device until the journal holds it", async () => {
  const records = new Map();
  const tab = openTab({ service: fakeService({ writer: "w-1", records }), clientID: 5 });
  await tab.ready();
  // A composition that never became a transaction: the page keeps exactly what it had.
  const shadow = openImeShadow({ channel: pageImeChannel(tab.service), key: tab.binding.journal.key });
  const kept = shadow.keep({ blockId: "p", text: "hello there" });
  expect(kept.revision).toBeGreaterThan(0);
  await tab.settled();

  expect(textOfValue(tab.store.value)).toBe("hello|world");
  expect(tab.binding.journal.records()).toEqual([]);
  const listed = await shadow.channel.list();
  expect(imeEntries(listed.records)).toEqual([{ id: kept.id, revision: kept.revision, blockId: "p", text: "hello there" }]);

  // Composition end without a journaled update carrying that text keeps it.
  const uncleared = await shadow.clear({ blockId: "p", text: "hello there", covered: tab.binding.journal.covers("p", "hello there") });
  expect(uncleared.code).toBe("not-covered");
  expect(imeEntries((await shadow.channel.list()).records)).toHaveLength(1);

  // An update the journal holds, carrying the same text, is what retires it.
  tab.binding.ydoc.getText("flow").insert(6, "!");
  await tab.settled();
  expect(textOfValue(tab.store.value)).toBe("hello!|world");
  expect(tab.binding.journal.covers("p", "hello!")).toBe(true);
  expect(coversText([...records.values()], "p", "hello!")).toBe(true);
  expect(tab.binding.journal.covers("p", "hello there")).toBe(false);
  const cleared = await shadow.clear({ blockId: "p", text: "hello!", covered: tab.binding.journal.covers("p", "hello!") });
  expect(cleared.ok).toBe(true);
  expect(imeEntries((await shadow.channel.list()).records)).toEqual([]);
  tab.binding.dispose();
});

test("a composition in a block is kept as text without a transaction", async () => {
  const records = new Map();
  const tab = openTab({ service: fakeService({ writer: "w-1", records }), clientID: 5 });
  await tab.ready();
  const shadow = openImeShadow({ channel: pageImeChannel(tab.service), key: tab.binding.journal.key });

  const surface = document.createElement("div");
  surface.innerHTML = '<p data-id="p">hello</p>';
  document.body.append(surface);
  const detach = watchComposition({ root: surface, shadow, journal: tab.binding.journal });

  const block = surface.querySelector('[data-id="p"]');
  block.textContent = "hello \u3053\u3093\u306b\u3061";
  block.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  block.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
  // Composition end cannot retire it: no journaled update carries that text yet.
  block.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  await tab.settled();

  const entries = imeEntries((await shadow.channel.list()).records);
  expect(entries.map(({ blockId, text }) => ({ blockId, text }))).toEqual([{ blockId: "p", text: "hello \u3053\u3093\u306b\u3061" }]);
  // Nothing of it became a transaction, and the page is exactly as it was.
  expect(tab.binding.journal.records()).toEqual([]);
  expect(textOfValue(tab.store.value)).toBe("hello|world");
  detach();
  surface.remove();
  tab.binding.dispose();
});

test("a composition the page does not show becomes a version, and one it shows is let go", async () => {
  const records = new Map();
  const service = fakeService({ writer: "w-1", records });
  const shadow = openImeShadow({ channel: pageImeChannel(service), key: "page" });
  shadow.keep({ blockId: "p", text: "hello there" });
  shadow.keep({ blockId: "q", text: "world" });

  // With no keep-version route, only the one the page shows goes.
  expect(await keepCompositions({ shadow, page: world() })).toEqual([{ ok: true, version: null }]);
  expect(imeEntries((await shadow.channel.list()).records).map((entry) => entry.text)).toEqual(["hello there"]);

  const host = fakeHost();
  const versions = await keepCompositions({ shadow, page: world(), keep: host.keep, fileOf });
  expect(versions).toEqual([{ ok: true, version: "v-1" }]);
  expect(host.asked[0].html).toBe("<article>hello there|world</article>");
  expect(host.asked[0].label).toMatch(/^Unsaved typing from \d\d:\d\d$/);
  expect(imeEntries((await shadow.channel.list()).records)).toEqual([]);

  // A block deleted since: the text comes back as a paragraph after the page.
  shadow.keep({ blockId: "p", text: "hello again" });
  const gone = await keepCompositions({ shadow, page: await withoutBlock(world(), "p"), keep: host.keep, fileOf });
  expect(gone[0].ok).toBe(true);
  expect(host.asked[1].html).toBe("<article>world|hello again</article>");
});

test("typing built on a peer's edit, received before this tab typed, rebuilds without the room", async () => {
  const records = new Map();
  const tab = openTab({ service: fakeService({ writer: "w-1", records }), clientID: 5, generation: "generation-1" });
  await tab.ready();

  // A peer's word arrives while this tab has typed nothing: nothing is written for it.
  const peer = new Y.Doc({ gc: false });
  peer.clientID = 9;
  Y.applyUpdateV2(peer, Y.encodeStateAsUpdateV2(tab.binding.ydoc));
  const seen = Y.encodeStateVector(peer);
  peer.getText("flow").insert(1, "peer ");
  const update = Y.encodeStateAsUpdateV2(peer, seen);
  Y.applyUpdateV2(tab.binding.ydoc, update, NET);
  tab.binding.journal.dependency(update);
  await tab.settled();
  expect(tab.binding.journal.records()).toEqual([]);

  // This tab types inside the peer's word and crashes.
  tab.binding.ydoc.getText("flow").insert(3, "!");
  await tab.settled();
  const [entry] = capsulesOf([...records.values()]);
  expect(entry.batches.map((batch) => batch.origin)).toEqual(["dependency", "local"]);
  const rebuilt = reconstructPage(entry);
  expect(orderedIds(rebuilt).map((id) => rebuilt[id].c).join("|")).toBe("pe!er hello|world");
  tab.binding.dispose();
});

test("typing another writer edited around is shown, and is not a leftover", async () => {
  const { records, value } = await crashWith("abc", { generation: "generation-1" });

  // The room saved the typing before the crash, and another writer then wrote inside it.
  const moved = await editedElsewhere(value, { changes: [{ id: "p", content: { c: "hab<inside>cello" } }] });
  const tab = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, value: moved, generation: "generation-1" });
  await tab.ready();
  const outcome = await replay(tab);

  expect(outcome.leftover).toEqual([]);
  expect(textOfValue(tab.store.value)).toBe("hab<inside>cello|world");
  tab.binding.dispose();
});

test("typing made next to replayed text carries what it was built on", async () => {
  const { records, text } = await crashWith("abc", { generation: "generation-1" });
  const [p] = text.split("|");

  // The next tab replays the crash, types right after the replayed words, and crashes too.
  const second = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, generation: "generation-1" });
  await second.ready();
  const outcome = await replayInto({ journal: second.binding.journal, state: second.store.value, into: second.binding.ydoc });
  second.binding.provider.settle();
  await second.settled();
  expect(outcome.replayed).toHaveLength(1);
  second.binding.ydoc.getText("flow").insert(5, "!");
  await second.settled();

  // The first crash's capsule is gone: its version was kept, or a save held it.
  for (const record of oldJournal(records)) records.delete(keyOf(record.id));
  const [entry] = capsulesOf([...records.values()]);
  expect(entry.batches.map((batch) => batch.origin)).toEqual(["dependency", "local"]);
  const rebuilt = reconstructPage(entry);
  expect(orderedIds(rebuilt).map((id) => rebuilt[id].c).join("|")).toBe(`${p.slice(0, 4)}!${p.slice(4)}|world`);
  second.binding.dispose();
});

test("a capsule whose work needs items nothing holds any more is never applied", async () => {
  const { records, text } = await crashWith("abc", { generation: "generation-1" });
  const [p] = text.split("|");
  const second = openTab({ service: fakeService({ writer: "w-2", records }), clientID: 6, generation: "generation-1" });
  await second.ready();
  await replayInto({ journal: second.binding.journal, state: second.store.value, into: second.binding.ydoc });
  second.binding.provider.settle();
  await second.settled();
  second.binding.ydoc.getText("flow").insert(5, "!");
  await second.settled();
  second.binding.dispose();

  // A journal written before replayed work was carried: the typing, without what it
  // was built on, and the capsule it was built on gone.
  for (const record of oldJournal(records)) records.delete(keyOf(record.id));
  for (const record of records.values()) if (record.origin === "dependency") records.delete(keyOf(record.id));
  const tab = openTab({ service: fakeService({ writer: "w-3", records }), clientID: 7, generation: "generation-1" });
  await tab.ready();
  const outcome = await replayInto({ journal: tab.binding.journal, state: tab.store.value, into: tab.binding.ydoc });

  expect(outcome.replayed).toEqual([]);
  expect(outcome.kept.map((entry) => entry.code)).toEqual(["missing-dependency"]);
  // The page stays readable, and the capsule stays on this device.
  expect(() => blocksFromYValue(yValueOf(tab.binding.ydoc))).not.toThrow();
  expect(capsulesOf([...records.values()])).toHaveLength(1);
  tab.binding.dispose();
});
