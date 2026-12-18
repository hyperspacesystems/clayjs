/**
 * @jest-environment jsdom
 */
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { migrateHybridValues, seedPageFromArticle } from "../../../../src/page/ybind/migrate.js";
import { docFromValue, enc, entriesOf } from "../../../../src/page/ybind/provider.js";
import { keyUpdates } from "../../../../src/page/ybind/external.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { createPageDoc, seedFrom, removeKey, physicalKeyOf } from "../../../../src/page/ybind/index.js";
import { LOCAL, NET } from "../../../../src/page/ybind/layout.js";
import { valueClients } from "../../../../src/page/ybind/lineage.js";
import { FOLD, foldPage } from "../../../../src/page/ybind/fold.js";
import { RECORD } from "../fixtures/all-kinds.js";

const engine = { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("fold-history", "file") };
const random = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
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
const textSpots = (doc) => {
  const spots = [];
  let at = 0;
  for (const op of doc.getText("flow").toDelta()) {
    if (typeof op.insert === "string") for (let i = 0; i < op.insert.length; i++) spots.push(at + i + 1);
    at += typeof op.insert === "string" ? op.insert.length : 1;
  }
  return spots;
};

function grow(value, steps, next) {
  for (let step = 0; step < steps; step++) {
    if (step % 10 === 9) {
      const article = render(value);
      const leaves = [...article.querySelectorAll("p[data-id]")].filter((p) => p.textContent.trim());
      leaves[Math.floor(next() * leaves.length)].append(document.createTextNode(` outside ${step}`));
      value = catchUpPage(value, article, engine).value;
      continue;
    }
    const doc = docFromValue(value, { strict: true });
    try {
      doc.clientID = 1000 + Math.floor(next() * 50);
      const before = Y.encodeStateVector(doc);
      const spots = textSpots(doc);
      const at = spots[Math.floor(next() * spots.length)];
      if (next() < 0.3) doc.getText("flow").delete(at - 1, 1);
      else doc.getText("flow").insert(at, ` w${step}`);
      value = keyUpdates(value, [Y.encodeStateAsUpdateV2(doc, before)], `u${doc.clientID.toString(36)}-`).value;
    } finally { doc.destroy(); }
  }
  return value;
}

test("a fold keeps the page exactly, starts a new generation and gives the same bytes every time", () => {
  const grown = grow(START, 120, random(7));
  const out = foldPage(grown, { minBytes: 0 });
  expect(out.value).not.toBeNull();
  expect(render(out.value).innerHTML).toBe(render(grown).innerHTML);
  expect(JSON.stringify(blocksFromYValue(out.value))).toBe(JSON.stringify(blocksFromYValue(grown)));
  expect(out.value.g).toBe(1);
  expect(out.after).toBeLessThan(out.before / 2);
  expect(foldPage(grown, { minBytes: 0 }).value).toEqual(out.value);
  const again = foldPage(out.value, { minBytes: 0, keep: 2 }).value;
  expect(again.g).toBe(2);
  expect(render(again).innerHTML).toBe(render(grown).innerHTML);
});

// A tab or an older ClayJS tells a fold from the history it replaces by their Yjs clients, so
// no fold may reuse one, even when the page reads exactly as its first seed did.
test("a fold shares no Yjs client with the history it replaces", () => {
  const grown = grow(START, 30, random(9));
  for (const value of [START, grown]) {
    const folded = foldPage(value, { minBytes: 0, keep: 2 }).value;
    const before = valueClients(value);
    expect([...valueClients(folded)].filter((client) => before.has(client))).toEqual([]);
  }
});

test("a page under the floor, or one a fold would shrink by neither half nor a fixed amount, is left alone", () => {
  expect(FOLD.minBytes).toBe(256 * 1024);
  expect(foldPage(START)).toMatchObject({ value: null, code: "small" });
  expect(foldPage(START, { minBytes: 0 })).toMatchObject({ value: null, code: "kept" });
  const grown = grow(START, 120, random(7));
  expect(foldPage(grown, { minBytes: 0, keep: 0.1 })).toMatchObject({ value: null, code: "kept" });
  expect(foldPage(grown, { minBytes: 0, keep: 0.1, saves: 4096 }).value.g).toBe(1);
});

test("a page with typing in the Recover list is not folded", () => {
  const vectorOf = (ydoc) => [...Y.decodeStateVector(Y.encodeStateVector(ydoc)).entries()].sort((a, b) => a[0] - b[0]);
  const markerOf = (pd, id) => {
    let at = 0;
    for (let it = pd.flow._start; it; it = it.right) {
      if (it.deleted || !it.countable) continue;
      if (it.content instanceof Y.ContentEmbed && it.content.embed.b === id) return { at, key: physicalKeyOf(it.id) };
      at += it.length;
    }
    throw new Error(`Missing marker ${id}`);
  };
  const clone = (pd, client) => {
    const doc = new Y.Doc();
    doc.clientID = client;
    Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(pd.ydoc));
    return createPageDoc(doc);
  };
  const seeded = createPageDoc(new Y.Doc());
  seeded.ydoc.clientID = 1;
  seedFrom(seeded, [{ id: "p", text: "ALPHA" }, { id: "q", text: "bravo" }, { id: "r", text: "OMEGA" }]);
  const hider = clone(seeded, 2);
  const sv = vectorOf(hider.ydoc);
  const peer = clone(hider, 100);
  peer.ydoc.transact(() => peer.flow.insert(markerOf(peer, "q").at + 2, "TYPED"), NET);
  Y.applyUpdateV2(hider.ydoc, Y.encodeStateAsUpdateV2(peer.ydoc), NET);
  hider.ydoc.transact(() => hider.gone.set(removeKey(markerOf(hider, "q").key, "op-q"), { blockId: "q", end: markerOf(hider, "r").key, sv }), LOCAL);
  const value = { v: 1, g: 0, y: { seed: enc(Y.encodeStateAsUpdateV2(hider.ydoc)) } };
  expect(JSON.stringify(blocksFromYValue(value))).not.toContain("TYPED");
  expect(foldPage(value, { minBytes: 0, keep: 1 })).toMatchObject({ value: null, code: "recoverable" });
  for (const pd of [seeded, hider, peer]) pd.ydoc.destroy();
});
