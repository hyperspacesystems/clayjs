/**
 * @jest-environment jsdom
 */
import { webcrypto } from "node:crypto";
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { migrateHybridValues, seedPageFromArticle } from "../../../../src/page/ybind/migrate.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { dec, docFromValue, entriesOf, yValueOf } from "../../../../src/page/ybind/provider.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { readYValue, writeYValue } from "../../../../src/page/ybind/external.js";
import { canonicalPageBytes } from "../../../../src/page/ybind/recovery-proof.js";
import { keepCapsule, pageJournalContext, replayJournals, replayPageValue, settleRecovered } from "../../../../src/page/ybind/recovery-replay.js";
import { RECORD } from "../fixtures/all-kinds.js";
import seedWindowHelpers from "../../../helpers/seed-window.cjs";

// Scenario: tabs crash, reopen, replay, type and crash again while the file moves on
// outside the editor. Each round a tab boots on the file, replays every journal, keeps
// leftovers as versions when the host answers, types, and then either saves or crashes;
// outside edits follow, caught up into the same history or, now and then, replacing it.
// Outside edits include copies of rows, cards and columns with their ids, and an edited
// copy placed directly above its original. Typing goes into text, card titles and cells.
//
// Every piece of typing ends in one place a person can find it: a save that shows it, the
// page, a version, or a journal still on this device. Same-history journals are always
// admitted, another history's never applied, and a second replay changes nothing.

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));

const { seeds, label } = seedWindowHelpers.seedWindow({ name: "journal merge fuzz", full: 400, routine: 48, keep: [9, 40] });
const engine = { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("fuzz-history", "fuzz") };
const random = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const WORDS = ["alpha", "beta", "gamma", "delta", "agent", "draft", "notes", "ship", "later", "now"];
const TEXT = new Set(["P", "H1", "H2", "H3", "LI"]);
const AUTHORITY = { host: "https://fixture.test", documentId: "doc-1", principalId: "acct-1" };
const ROUNDS = 4;
const SAME_HISTORY_REFUSALS = new Set(["foreign-generation", "missing-base", "foreign-lineage"]);

const render = (value) => {
  const blocks = blocksFromYValue(value);
  const model = P.project(blocks);
  const article = document.createElement("article");
  article.setAttribute("data-blockeditor", "");
  article.setAttribute("data-rev", P.revOf(model));
  article.innerHTML = P.renderModel(model, { fallbackOf: (id) => blocks[id]?.artifact?.fallbackHtml ?? "", clean: P.fragmentCleaner(document) });
  return article;
};
const START = seedPageFromArticle(render(migrateHybridValues([RECORD])));
const shows = (value, marker) => JSON.stringify(blocksFromYValue(value)).includes(marker);
const generationOf = (seed, n) => `${seed.toString(16)}g${n}`.padEnd(32, "0");

function outsideEdit(article, next) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const leaves = () => [...article.querySelectorAll("[data-id]")].filter((el) => TEXT.has(el.tagName) && !el.querySelector("[data-id]") && el.textContent.trim());
  const top = () => [...article.children];
  const words = () => Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(WORDS)).join(" ");
  const ops = [];
  const count = 1 + Math.floor(next() * 3);
  for (let i = 0; i < count; i++) {
    const kind = pick(["rewrite", "append", "bold", "delete", "add", "move", "copy", "cell", "copy-row", "copy-card", "copy-column", "copy-above"]);
    const leaf = leaves().length ? pick(leaves()) : null;
    const cells = [...article.querySelectorAll("td")];
    const rows = [...article.querySelectorAll("tr[data-id]")];
    const cards = [...article.querySelectorAll('[data-type="board"] li[data-id]')];
    const columns = [...article.querySelectorAll('[data-type="board"] [data-col]')];
    if (kind === "rewrite" && leaf) leaf.textContent = words();
    else if (kind === "append" && leaf) leaf.append(document.createTextNode(` ${words()}`));
    else if (kind === "bold" && leaf) leaf.innerHTML = `<strong>${leaf.textContent}</strong>`;
    else if (kind === "delete" && top().length > 1) pick(top()).remove();
    else if (kind === "add") pick(top()).after(Object.assign(document.createElement("p"), { textContent: words() }));
    else if (kind === "move" && top().length > 2) pick(top()).before(pick(top()));
    else if (kind === "copy" && leaf && leaf.tagName === "P") pick(top()).after(leaf.cloneNode(true));
    else if (kind === "cell" && cells.length) pick(cells).textContent = words();
    else if (kind === "copy-row" && rows.length) { const row = pick(rows); row.after(row.cloneNode(true)); }
    else if (kind === "copy-card" && cards.length) { const card = pick(cards); card.after(card.cloneNode(true)); }
    else if (kind === "copy-column" && columns.length) { const column = pick(columns); column.after(column.cloneNode(true)); }
    else if (kind === "copy-above" && leaf && !leaf.closest("ul, ol, table, section")) {
      const copy = leaf.cloneNode(true);
      copy.textContent = `${words()} ${leaf.textContent}`;
      leaf.before(copy);
    } else continue;
    ops.push(kind);
  }
  return ops;
}

// One piece of typing, as a tab makes it: text at the end of a block in the page's flow,
// a card title or a table cell. Each carries a marker no other typing has.
async function typeOnce(value, next, marker) {
  const kind = ["text", "text", "card", "cell"][Math.floor(next() * 4)];
  const blocks = blocksFromYValue(value);
  if (kind === "card" || kind === "cell") {
    const ids = Object.keys(blocks).filter((id) => (kind === "card" ? blocks[id].t === "board" && Object.keys(blocks[id].cards ?? {}).length : blocks[id].t === "table" && Object.keys(blocks[id].rows ?? {}).length));
    if (ids.length) {
      const id = ids[Math.floor(next() * ids.length)];
      const block = JSON.parse(JSON.stringify(blocks[id]));
      const change = kind === "card"
        ? (() => { const cardIds = Object.keys(block.cards); const card = cardIds[Math.floor(next() * cardIds.length)]; block.cards[card].title = `${block.cards[card].title ?? ""}${marker}`; return { cards: block.cards }; })()
        : (() => { const rowIds = Object.keys(block.rows); const row = rowIds[Math.floor(next() * rowIds.length)]; const colIds = Object.keys(block.cols ?? {}); if (!colIds.length) return null; const col = colIds[Math.floor(next() * colIds.length)]; const cell = block.rows[row].cells[col]; block.rows[row].cells[col] = typeof cell === "object" && cell ? { ...cell, c: `${cell.c ?? ""}${marker}` } : `${cell ?? ""}${marker}`; return { rows: block.rows }; })();
      if (change) {
        const written = await writeYValue(value, { expectedRevision: (await readYValue(value)).revision, changes: [{ id, attrs: change }] });
        return { value: written.value, update: Y.mergeUpdatesV2(entriesOf(written.updates).map(([, text]) => dec(text))) };
      }
    }
  }
  const leaves = [...render(value).querySelectorAll("p[data-id], h1[data-id], h2[data-id], h3[data-id], li[data-id]")].filter((el) => !el.querySelector("[data-id]") && el.textContent.trim() && !el.closest("section"));
  if (!leaves.length) return null;
  const id = leaves[Math.floor(next() * leaves.length)].getAttribute("data-id");
  const doc = docFromValue(value, { strict: true });
  try {
    const before = Y.encodeStateVector(doc);
    doc.clientID = 10_000 + Math.floor(next() * 1_000_000);
    const flow = doc.getText("flow");
    let at = 0;
    let inside = false;
    let end = null;
    for (const op of flow.toDelta()) {
      if (typeof op.insert === "string") { at += op.insert.length; continue; }
      if (inside && end === null) end = at;
      if (op.insert?.b === id) inside = true;
      at += 1;
    }
    if (inside && end === null) end = at;
    if (end === null) return null;
    flow.insert(end, marker);
    // A moved block can leave an earlier marker of its id in the flow; an editor types
    // where the page shows the block, so typing the tab itself cannot see is not typing.
    const after = yValueOf(doc);
    if (!shows(after, marker)) return null;
    return { value: after, update: Y.encodeStateAsUpdateV2(doc, before) };
  } finally { doc.destroy(); }
}

const channelOf = (store) => ({
  async dismiss(id, { revision } = {}) {
    const record = store.get(id);
    if (record && (revision === undefined || record.revision === revision)) store.delete(id);
    return { ok: true };
  },
});

async function run(seed) {
  const next = random(seed);
  const where = (round, detail) => `seed ${seed} round ${round}: ${detail}`;
  let file = START;
  let generations = 0;
  let generation = generationOf(seed, generations);
  const store = new Map();
  const channel = channelOf(store);
  const typed = new Map();
  const versions = new Map();
  const stats = { merged: 0, leftovers: 0, versions: 0, replaced: 0 };
  const keep = (up) => async ({ html, key }) => {
    if (!up) return { ok: false, code: "unavailable" };
    if (!versions.has(key)) versions.set(key, html);
    return { ok: true, version: key };
  };
  const fileOf = (value) => JSON.stringify(blocksFromYValue(value));
  const markersOf = (entry) => typed.get(entry.capsule.id) ?? [];
  const fates = new Map();

  async function boot(round, hostUp) {
    const context = await pageJournalContext({ authority: AUTHORITY, generation, base: canonicalPageBytes(file) });
    const into = docFromValue(file, { strict: true });
    const outcome = replayJournals({ records: [...store.values()], current: { context, state: file }, into });
    for (const entry of outcome.replayed) {
      if (entry.capsule.context.lineage.generation !== generation) throw new Error(where(round, "a journal from another history was applied"));
    }
    for (const entry of [...outcome.leftover, ...outcome.kept]) {
      if (entry.capsule.context.lineage.generation === generation && SAME_HISTORY_REFUSALS.has(entry.code)) throw new Error(where(round, `a journal of this history was refused: ${entry.code}`));
    }
    for (const entry of outcome.dropped) {
      for (const marker of markersOf(entry)) if (!shows(file, marker)) throw new Error(where(round, `dropped typing the page does not show: ${marker}`));
      store.delete(entry.capsule.id);
    }
    const live = yValueOf(into);
    const left = new Set(outcome.leftover.map((entry) => entry.capsule.id));
    // Typing another capsule carried and extended, such as a cell edited after a replay,
    // is kept by that capsule when it is the leftover.
    const leftoverPages = outcome.leftover.map((entry) => fileOf(replayPageValue(entry)));
    for (const entry of outcome.replayed) {
      const hidden = markersOf(entry).filter((marker) => !shows(live, marker) && fates.get(marker) !== "versioned" && !leftoverPages.some((page) => page.includes(marker)));
      if (hidden.length && !left.has(entry.capsule.id)) throw new Error(where(round, `replayed typing is neither shown nor a leftover: ${hidden.join(",")}`));
      if (!left.has(entry.capsule.id)) stats.merged += 1;
    }
    const again = docFromValue(live, { strict: true });
    replayJournals({ records: [...store.values()], current: { context, state: live }, into: again });
    if (fileOf(yValueOf(again)) !== fileOf(live)) throw new Error(where(round, "a second replay changed the page"));
    again.destroy();
    into.destroy();
    for (const entry of outcome.leftover) {
      stats.leftovers += 1;
      const receipt = await keepCapsule({ channel, entry, keep: keep(hostUp), fileOf });
      if (!receipt.ok) continue;
      stats.versions += 1;
      for (const marker of markersOf(entry)) {
        if (!versions.get(receipt.version).includes(marker)) throw new Error(where(round, `a version is missing its typing: ${marker}`));
      }
      // Typing another capsule carried into this one, such as a cell someone extended
      // after a replay, is kept by this version too.
      for (const marker of [...typed.values()].flat()) if (versions.get(receipt.version).includes(marker)) fates.set(marker, "versioned");
      if (store.has(entry.capsule.id)) throw new Error(where(round, "a kept capsule is still in the store"));
    }
    return { live, outcome, settles: outcome.pending };
  }

  for (let round = 0; round < ROUNDS; round++) {
    const opened = file;
    const openedGeneration = generation;
    const { live, settles, outcome } = await boot(round, next() < 0.6);
    let value = live;
    const markers = [];
    const updates = [];
    for (let k = 0, n = 1 + Math.floor(next() * 3); k < n; k++) {
      const marker = ` m${seed}r${round}k${k}`;
      const typing = await typeOnce(value, next, marker);
      if (!typing) continue;
      value = typing.value;
      markers.push(marker);
      updates.push(typing.update);
    }
    if (next() < 0.4) {
      file = value;
      for (const marker of markers) fates.set(marker, "saved");
      const waiting = new Set((await settleRecovered({ channel, entries: settles, state: file })).map((entry) => entry.capsule.id));
      for (const entry of settles) {
        if (waiting.has(entry.capsule.id)) continue;
        for (const marker of markersOf(entry)) {
          if (fates.get(marker) === "versioned") continue;
          if (!shows(file, marker)) throw new Error(where(round, `a save settled typing it neither shows nor keeps in a version: ${marker}`));
          fates.set(marker, "saved");
        }
      }
    } else if (updates.length) {
      const id = `capsule-${seed}-${round}`;
      store.set(id, {
        kind: "binary", id, revision: 0, created: Date.now(),
        context: await pageJournalContext({ authority: AUTHORITY, generation: openedGeneration, base: canonicalPageBytes(opened) }),
        payload: { base: canonicalPageBytes(opened), dependencies: outcome.applied ?? new Uint8Array(0), owned: Y.mergeUpdatesV2(updates) },
      });
      typed.set(id, markers);
    }
    for (let edits = 0, n = 1 + Math.floor(next() * 2); edits < n; edits++) {
      const article = render(file).cloneNode(true);
      const ops = outsideEdit(article, next);
      let caught = null;
      if (next() >= 0.1) {
        try { caught = catchUpPage(file, article, engine); } catch { caught = null; }
      }
      if (caught) file = caught.value;
      else {
        file = seedPageFromArticle(article);
        generation = generationOf(seed, ++generations);
        stats.replaced += 1;
      }
      if (!ops.length && !caught) continue;
    }
  }

  const { live } = await boot(ROUNDS, true);
  for (const [id, markers] of typed) {
    for (const marker of markers) {
      if (fates.has(marker) || shows(live, marker)) continue;
      if (store.has(id)) continue;
      throw new Error(where(ROUNDS, `typing was lost: ${marker}`));
    }
  }
  return stats;
}

test("journals merge across crashes, saves and outside edits, and no typing is lost", async () => {
  const failures = [];
  const total = { merged: 0, leftovers: 0, versions: 0, replaced: 0 };
  for (const seed of seeds) {
    try {
      const stats = await run(seed);
      for (const key of Object.keys(total)) total[key] += stats[key];
    } catch (error) {
      failures.push(error.message);
    }
  }
  expect({ label, failures }).toEqual({ label, failures: [] });
  expect(total.merged).toBeGreaterThan(0);
  expect(total.leftovers).toBeGreaterThan(0);
  expect(total.versions).toBeGreaterThan(0);
}, 600000);
