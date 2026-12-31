/**
 * @jest-environment jsdom
 */
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { seedValue } from "../../../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { createPageDoc, LOCAL, NET } from "../../../../src/page/ybind/layout.js";
import { dec, docFromValue, enc, entriesOf, yValueOf } from "../../../../src/page/ybind/provider.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { createOutsideOverlap } from "../../../../src/page/ybind/outside-overlap.js";
import seedWindowHelpers from "../../../helpers/seed-window.cjs";

// Scenario: two tabs on one file type over the same few words while an agent rewrites
// those words outside the editor. Each round the tabs type, now and then save, and every
// outside edit is caught up on the host's saved state and reaches both tabs through the
// overlap rule; the host keeps a version only some of the time. At the end both tabs save.
//
// Every word a person typed is on the final page, in a save's own version (Hyperclay Desktop keeps
// one per save), or in a version kept for that tab, and
// one outside edit never asks for two different versions under one key.

globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
const { seeds, label } = seedWindowHelpers.seedWindow({ name: "outside overlap fuzz", full: 400, routine: 40, keep: [11, 35] });
const engine = { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("overlap-fuzz", "file:1") };
const random = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const WORDS = ["cat", "sat", "mat", "hat", "bat", "rat"];
const ROUNDS = 4;

const render = (value) => {
  const blocks = blocksFromYValue(value);
  const model = P.project(blocks);
  const article = document.createElement("article");
  article.setAttribute("data-blockeditor", "");
  article.setAttribute("data-rev", P.revOf(model));
  article.innerHTML = P.renderModel(model, { fallbackOf: () => "", clean: P.fragmentCleaner(document) });
  return article;
};
const merged = (...values) => ({ v: 1, g: 0, y: { seed: enc(Y.mergeUpdatesV2(values.flatMap((value) => entriesOf(value.y).map(([, text]) => dec(text))))) } });
const textOfValue = (value) => Object.values(blocksFromYValue(value)).map((block) => block.c ?? "").join(" | ");
const flowText = (pd) => pd.flow.toDelta().map((op) => (typeof op.insert === "string" ? op.insert : "\u0000")).join("");

function startPage(next) {
  const pick = () => WORDS[Math.floor(next() * WORDS.length)];
  return seedValue([
    { id: "h", t: "heading", text: `${pick()} ${pick()}` },
    { id: "p", t: "paragraph", text: `${pick()} ${pick()} ${pick()}` },
    { id: "q", t: "paragraph", text: `${pick()} ${pick()}` },
  ]);
}

function makeTab(value, client, host) {
  const ydoc = docFromValue(value);
  ydoc.clientID = client;
  const pd = createPageDoc(ydoc);
  const store = { authoritative: value, value };
  const typed = [];
  const versions = [];
  const overlap = createOutsideOverlap({ ydoc, store, keep: async (request) => {
    host.asked.push({ key: request.key, state: request.state, client });
    if (!host.keeps()) return false;
    versions.push(request.state);
    return true;
  } });
  return { ydoc, pd, store, typed, versions, overlap, client };
}

// One piece of typing over a word: replace it, type inside it, or type right after it.
function type(tab, next, marker) {
  const text = flowText(tab.pd);
  const words = [...text.matchAll(/[a-z0-9]+/g)].filter((word) => /^[a-z]at$/.test(word[0]));
  if (!words.length) return;
  const word = words[Math.floor(next() * words.length)];
  const kind = ["replace", "inside", "after"][Math.floor(next() * 3)];
  tab.ydoc.transact(() => {
    if (kind === "replace") {
      tab.pd.flow.delete(word.index, word[0].length);
      tab.pd.flow.insert(word.index, marker);
    } else if (kind === "inside") tab.pd.flow.insert(word.index + Math.min(1, word[0].length), marker);
    else tab.pd.flow.insert(word.index + word[0].length, ` ${marker}`);
  }, LOCAL);
  tab.typed.push(marker);
}

function outsideEdit(saved, next) {
  const article = render(saved);
  const leaves = [...article.querySelectorAll("[data-id]")].filter((el) => el.textContent.trim());
  const count = 1 + Math.floor(next() * 2);
  for (let i = 0; i < count && leaves.length; i++) {
    const leaf = leaves[Math.floor(next() * leaves.length)];
    const words = leaf.textContent.split(" ");
    const at = Math.floor(next() * words.length);
    if (next() < 0.2 && words.length > 1) words.splice(at, 1);
    else words[at] = WORDS[Math.floor(next() * WORDS.length)].replace(/./, "z");
    leaf.textContent = words.join(" ");
  }
  return catchUpPage(saved, article, engine);
}

async function run(seed) {
  const next = random(seed);
  const host = { saved: startPage(next), asked: [], saves: [], keeps: () => next() < 0.7 };
  const tabs = [makeTab(host.saved, 1000 + seed * 2, host), makeTab(host.saved, 1001 + seed * 2, host)];
  const save = (tab) => {
    host.saved = merged(host.saved, yValueOf(tab.ydoc));
    host.saves.push(textOfValue(host.saved));
    tab.store.authoritative = host.saved;
    tab.store.value = host.saved;
  };
  let n = 0;
  for (let round = 0; round < ROUNDS; round++) {
    for (const tab of tabs) {
      const times = 1 + Math.floor(next() * 2);
      for (let i = 0; i < times; i++) type(tab, next, `k${seed}x${tab.client}x${n++}`);
      if (next() < 0.3) save(tab);
    }
    const out = outsideEdit(host.saved, next);
    if (!out.update) continue;
    const key = Object.keys(out.value.y).find((k) => !(k in host.saved.y));
    host.saved = out.value;
    // As the provider takes the host's state: every update the tab lacks, the outside one
    // through the overlap rule.
    for (const tab of tabs) {
      tab.store.authoritative = out.value;
      tab.store.value = out.value;
      for (const [k, text] of entriesOf(out.value.y)) {
        if (k === key) tab.overlap.receive(key, out.update, () => Y.applyUpdateV2(tab.ydoc, out.update, NET));
        else Y.applyUpdateV2(tab.ydoc, dec(text), NET);
      }
    }
    for (const tab of tabs) await tab.overlap.idle();
  }
  for (const tab of tabs) save(tab);
  return { host, tabs };
}

test(`every typed word is on the page or in a kept version, and one key keeps one version (${label})`, async () => {
  for (const seed of seeds) {
    const { host, tabs } = await run(seed);
    const page = textOfValue(host.saved);
    for (const tab of tabs) {
      for (const marker of tab.typed) {
        const found = page.includes(marker) || host.saves.some((text) => text.includes(marker)) || tab.versions.some((state) => textOfValue(state).includes(marker));
        if (!found) throw new Error(`seed ${seed}: tab ${tab.client} typed ${marker}, which is neither on the page nor in a kept version; page: ${page}`);
      }
    }
    const byKey = new Map();
    for (const ask of host.asked) {
      const seen = byKey.get(ask.key);
      const text = textOfValue(ask.state);
      if (seen && (seen.client !== ask.client || seen.text !== text)) throw new Error(`seed ${seed}: key ${ask.key} asked for two different versions`);
      byKey.set(ask.key, { client: ask.client, text });
    }
  }
});
