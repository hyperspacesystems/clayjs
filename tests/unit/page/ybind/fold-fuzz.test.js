/**
 * @jest-environment jsdom
 */
import { webcrypto } from "node:crypto";
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { migrateHybridValues, seedPageFromArticle } from "../../../../src/page/ybind/migrate.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { docFromValue, foldCount, yValueOf } from "../../../../src/page/ybind/provider.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { keyUpdates } from "../../../../src/page/ybind/external.js";
import { sharesLineage } from "../../../../src/page/ybind/lineage.js";
import { canonicalPageBytes } from "../../../../src/page/ybind/recovery-proof.js";
import { keepCapsule, pageJournalContext, replayJournals, replayPageValue, settleRecovered } from "../../../../src/page/ybind/recovery-replay.js";
import { foldPage } from "../../../../src/page/ybind/fold.js";
import { RECORD } from "../fixtures/all-kinds.js";
import seedWindowHelpers from "../../../helpers/seed-window.cjs";

// Scenario: two tabs edit a page together, sync, then save or crash; a third tab may doze off
// with typing in it and wake rounds later; outside edits land between sessions; and whenever
// no tab is attached, the host may fold the page's history into a new history and generation. Typing ends
// in exactly one place a person can find it: the page (once), a version, or a journal still
// on this device. Two tabs that synced always show the same page, and a fold never changes
// what the page shows.

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));

const { seeds, label } = seedWindowHelpers.seedWindow({ name: "fold fuzz", full: 400, routine: 20, keep: [1, 2] });
const engineOf = (generation) => ({ doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient(generation, "file:fuzz") });
const random = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const WORDS = ["alpha", "beta", "gamma", "delta", "agent", "draft", "notes", "ship", "later", "now"];
const TEXT = new Set(["P", "H1", "H2", "H3", "LI"]);
const AUTHORITY = { host: "https://fixture.test", documentId: "doc-1", principalId: "acct-1" };
const ROUNDS = 5;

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
const pageOf = (value) => P.canon(blocksFromYValue(value));
const count = (page, marker) => page.split(marker).length - 1;
const generationOf = (seed, n) => `${seed.toString(16)}f${n}`.padEnd(32, "0");
const valueOf = (doc, file) => ({ ...yValueOf(doc), g: foldCount(file) });
const vectorOf = (value) => { const doc = docFromValue(value, { strict: true }); try { return Y.encodeStateVector(doc); } finally { doc.destroy(); } };
const saveInto = (file, doc, prefix) => keyUpdates(file, [Y.encodeStateAsUpdateV2(doc, vectorOf(file))], prefix).value;
const sync = (a, b) => {
  Y.applyUpdateV2(b, Y.encodeStateAsUpdateV2(a, Y.encodeStateVector(b)));
  Y.applyUpdateV2(a, Y.encodeStateAsUpdateV2(b, Y.encodeStateVector(a)));
};

function outsideEdit(article, next) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const leaves = () => [...article.querySelectorAll("[data-id]")].filter((el) => TEXT.has(el.tagName) && !el.querySelector("[data-id]") && el.textContent.trim());
  const top = () => [...article.children];
  const words = () => Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(WORDS)).join(" ");
  const kind = pick(["rewrite", "append", "bold", "delete", "add", "move", "cell"]);
  const leaf = leaves().length ? pick(leaves()) : null;
  const cells = [...article.querySelectorAll("td")];
  if (kind === "rewrite" && leaf) leaf.textContent = words();
  else if (kind === "append" && leaf) leaf.append(document.createTextNode(` ${words()}`));
  else if (kind === "bold" && leaf) leaf.innerHTML = `<strong>${leaf.textContent}</strong>`;
  else if (kind === "delete" && top().length > 1) pick(top()).remove();
  else if (kind === "add") pick(top()).after(Object.assign(document.createElement("p"), { textContent: words() }));
  else if (kind === "move" && top().length > 2) pick(top()).before(pick(top()));
  else if (kind === "cell" && cells.length) pick(cells).textContent = words();
}

// Typing at the end of a block the tab shows, as an editor types it.
function typeInto(doc, file, next, marker) {
  const leaves = [...render(valueOf(doc, file)).querySelectorAll("p[data-id], h1[data-id], h2[data-id], h3[data-id], li[data-id]")].filter((el) => !el.querySelector("[data-id]") && el.textContent.trim() && !el.closest("section"));
  if (!leaves.length) return false;
  const id = leaves[Math.floor(next() * leaves.length)].getAttribute("data-id");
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
  if (end === null) return false;
  flow.insert(end, marker);
  if (count(pageOf(valueOf(doc, file)), marker) === 1) return true;
  flow.delete(end, marker.length);
  return false;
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
  const fates = new Map();
  const markers = [];
  const stats = { folds: 0, sleepers: 0, versions: 0, sessions: 0 };
  let sleeper = null;
  const keep = (up) => async ({ html, key }) => {
    if (!up) return { ok: false, code: "unavailable" };
    if (!versions.has(key)) versions.set(key, html);
    return { ok: true, version: key };
  };
  const version = (key, html, list) => {
    versions.set(key, html);
    stats.versions += 1;
    for (const marker of list) if (html.includes(marker)) fates.set(marker, "versioned");
  };

  async function boot(round, hostUp) {
    const context = await pageJournalContext({ authority: AUTHORITY, generation, base: canonicalPageBytes(file) });
    const into = docFromValue(file, { strict: true });
    const outcome = replayJournals({ records: [...store.values()], current: { context, state: file }, into });
    for (const entry of outcome.dropped) {
      for (const marker of typed.get(entry.capsule.id) ?? []) if (count(pageOf(file), marker) === 0 && fates.get(marker) !== "versioned") throw new Error(where(round, `dropped typing the page does not show: ${marker}`));
      store.delete(entry.capsule.id);
    }
    for (const entry of outcome.leftover) {
      const receipt = await keepCapsule({ channel, entry, keep: keep(hostUp), fileOf: pageOf });
      if (!receipt.ok) continue;
      stats.versions += 1;
      for (const marker of [...typed.values()].flat()) if (versions.get(receipt.version).includes(marker)) fates.set(marker, "versioned");
    }
    return { into, outcome, settles: outcome.pending };
  }

  function wake(round) {
    if (!sleeper) return;
    const { doc, opened, list, id } = sleeper;
    sleeper = null;
    if (foldCount(opened) === foldCount(file) && sharesLineage(file, valueOf(doc, opened))) {
      file = saveInto(file, doc, `s${round}-`);
      for (const marker of list) fates.set(marker, "saved");
    } else {
      version(`left:${id}`, pageOf(valueOf(doc, opened)), list);
      stats.sleepers += 1;
    }
    doc.destroy();
  }

  for (let round = 0; round < ROUNDS; round++) {
    if (sleeper && next() < 0.5) wake(round);
    const opened = file;
    const openedGeneration = generation;
    const { into, outcome, settles } = await boot(round, next() < 0.6);
    const live = valueOf(into, file);
    into.destroy();
    const tabs = [0, 1].map((n) => { const doc = docFromValue(live, { strict: true }); doc.clientID = 20_000 + seed * 16 + round * 2 + n; return { doc, before: Y.encodeStateVector(doc), list: [] }; });
    for (let step = 0, n = 2 + Math.floor(next() * 4); step < n; step++) {
      const tab = tabs[Math.floor(next() * 2)];
      const marker = ` m${seed}r${round}s${step}`;
      if (typeInto(tab.doc, file, next, marker)) { tab.list.push(marker); markers.push(marker); }
      if (next() < 0.4) sync(tabs[0].doc, tabs[1].doc);
    }
    sync(tabs[0].doc, tabs[1].doc);
    stats.sessions += 1;
    if (pageOf(valueOf(tabs[0].doc, file)) !== pageOf(valueOf(tabs[1].doc, file))) throw new Error(where(round, "two synced tabs show different pages"));
    const both = [...tabs[0].list, ...tabs[1].list];
    if (next() < 0.6) {
      file = saveInto(file, tabs[1].doc, `t${round}-`);
      for (const marker of both) {
        if (count(pageOf(file), marker) !== 1) throw new Error(where(round, `a save does not show its typing once: ${marker}`));
        fates.set(marker, "saved");
      }
      const waiting = new Set((await settleRecovered({ channel, entries: settles, state: file })).map((entry) => entry.capsule.id));
      for (const entry of settles) if (!waiting.has(entry.capsule.id)) for (const marker of typed.get(entry.capsule.id) ?? []) if (fates.get(marker) !== "versioned") fates.set(marker, "saved");
    } else if (both.length) {
      const id = `capsule-${seed}-${round}`;
      store.set(id, {
        kind: "binary", id, revision: 0, created: Date.now(),
        context: await pageJournalContext({ authority: AUTHORITY, generation: openedGeneration, base: canonicalPageBytes(opened) }),
        payload: { base: canonicalPageBytes(opened), dependencies: outcome.applied ?? new Uint8Array(0), owned: Y.encodeStateAsUpdateV2(tabs[1].doc, tabs[1].before) },
      });
      typed.set(id, both);
    }
    for (const tab of tabs) tab.doc.destroy();
    if (!sleeper && next() < 0.3) {
      const doc = docFromValue(file, { strict: true });
      doc.clientID = 30_000 + seed * 8 + round;
      const marker = ` z${seed}r${round}`;
      const list = typeInto(doc, file, next, marker) ? [marker] : [];
      markers.push(...list);
      sleeper = { doc, opened: file, list, id: doc.clientID.toString(36) };
    }
    for (let edits = 0, n = Math.floor(next() * 3); edits < n; edits++) {
      const article = render(file).cloneNode(true);
      outsideEdit(article, next);
      let caught = null;
      if (next() >= 0.1) {
        try { caught = catchUpPage(file, article, engineOf(generation)); } catch { caught = null; }
      }
      if (caught) file = caught.value;
      else {
        file = seedPageFromArticle(article);
        generation = generationOf(seed, ++generations);
      }
    }
    if (next() < 0.5) {
      const out = foldPage(file, { minBytes: 0, keep: 2 });
      if (out.value) {
        if (pageOf(out.value) !== pageOf(file)) throw new Error(where(round, "a fold changed the page"));
        file = out.value;
        generation = generationOf(seed, ++generations);
        stats.folds += 1;
      }
    }
  }

  wake(ROUNDS);
  const { into } = await boot(ROUNDS, true);
  const page = pageOf(valueOf(into, file));
  into.destroy();
  for (const marker of markers) {
    if (count(page, marker) > 1) throw new Error(where(ROUNDS, `typing shows twice: ${marker}`));
    if (fates.has(marker) || count(page, marker) === 1) continue;
    if ([...typed].some(([id, list]) => list.includes(marker) && store.has(id))) continue;
    throw new Error(where(ROUNDS, `typing was lost: ${marker}`));
  }
  return stats;
}

test("folds at any quiet moment keep every piece of typing in one place a person can find it", async () => {
  const failures = [];
  const total = { folds: 0, sleepers: 0, versions: 0, sessions: 0 };
  for (const seed of seeds) {
    try {
      const stats = await run(seed);
      for (const key of Object.keys(total)) total[key] += stats[key];
    } catch (error) {
      failures.push(error.message.startsWith("seed ") ? error.message : `seed ${seed}: ${error.stack.split("\n").slice(0, 6).join(" | ")}`);
    }
  }
  expect({ label, failures }).toEqual({ label, failures: [] });
  expect(total.folds).toBeGreaterThan(0);
  expect(total.sleepers).toBeGreaterThan(0);
  expect(total.versions).toBeGreaterThan(0);
}, 600000);
