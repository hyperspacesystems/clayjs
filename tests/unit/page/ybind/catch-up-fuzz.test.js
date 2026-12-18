/**
 * @jest-environment jsdom
 */
import { webcrypto } from "node:crypto";
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { migrateHybridValues, seedPageFromArticle } from "../../../../src/page/ybind/migrate.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { docFromValue, yValueOf } from "../../../../src/page/ybind/provider.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { RECORD } from "../fixtures/all-kinds.js";
import seedWindowHelpers from "../../../helpers/seed-window.cjs";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));

const { seeds, label } = seedWindowHelpers.seedWindow({ name: "outside edit catch-up fuzz", full: 400, routine: 20, keep: [331] });
const engine = { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("fuzz-history", "fuzz") };
const random = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const WORDS = ["alpha", "beta", "gamma", "delta", "agent", "draft", "notes", "ship", "later", "now"];
const TEXT = new Set(["P", "H1", "H2", "H3", "LI"]);

const render = (value) => {
  const blocks = blocksFromYValue(value);
  const model = P.project(blocks);
  const article = document.createElement("article");
  article.setAttribute("data-blockeditor", "");
  article.setAttribute("data-rev", P.revOf(model));
  article.innerHTML = P.renderModel(model, { fallbackOf: (id) => blocks[id]?.artifact?.fallbackHtml ?? "", clean: P.fragmentCleaner(document) });
  return article;
};
const stated = (article) => {
  const count = new Map();
  for (const el of article.querySelectorAll("[data-id]")) count.set(el.getAttribute("data-id"), (count.get(el.getAttribute("data-id")) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => n === 1).map(([id]) => id));
};
const shape = (article, given) => P.canon(P.parseModel(article, { seed: "content" }).map(({ id, parent, ...rest }) => ({ ...rest, id: given.has(id) ? id : "", parent: given.has(parent) ? parent : parent ? "new" : "" })));
const landsOn = (value, update) => {
  const doc = docFromValue(value, { strict: true });
  try {
    Y.applyUpdateV2(doc, update);
    return doc.store.pendingStructs === null && doc.store.pendingDs === null;
  } finally { doc.destroy(); }
};
const START = seedPageFromArticle(render(migrateHybridValues([RECORD])));

function outsideEdit(article, next) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const leaves = () => [...article.querySelectorAll("[data-id]")].filter((el) => TEXT.has(el.tagName) && !el.querySelector("[data-id]") && el.textContent.trim());
  const top = () => [...article.children];
  const words = () => Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(WORDS)).join(" ");
  const ops = [];
  const moved = new Set();
  const count = 1 + Math.floor(next() * 3);
  for (let i = 0; i < count; i++) {
    const kind = pick(["rewrite", "append", "bold", "delete", "add", "move", "copy", "cell", "rename"]);
    const leaf = leaves().length ? pick(leaves()) : null;
    const cells = [...article.querySelectorAll("td")];
    if (kind === "rewrite" && leaf) leaf.textContent = words();
    else if (kind === "append" && leaf) leaf.append(document.createTextNode(` ${words()}`));
    else if (kind === "bold" && leaf) leaf.innerHTML = `<strong>${leaf.textContent}</strong>`;
    else if (kind === "delete" && top().length > 1) pick(top()).remove();
    else if (kind === "add") pick(top()).after(Object.assign(document.createElement("p"), { textContent: words() }));
    else if (kind === "move" && top().length > 2) {
      const block = pick(top());
      pick(top()).before(block);
      for (const el of [block, ...block.querySelectorAll("[data-id]")]) moved.add(el.getAttribute("data-id"));
    } else if (kind === "copy" && leaf && leaf.tagName === "P") pick(top()).after(leaf.cloneNode(true));
    else if (kind === "cell" && cells.length) pick(cells).textContent = words();
    else if (kind === "rename" && leaf) leaf.setAttribute("data-id", `x${Math.floor(next() * 2 ** 32).toString(36)}`);
    else continue;
    ops.push(kind);
  }
  return { ops, moved };
}

// Typing as a tab types it: an insert into the page's flow at the end of one block, from the
// tab's own client, carrying the formats in effect where it lands as the tab's writer does.
function typeInto(value, next, clientID) {
  const leaves = [...render(value).querySelectorAll("p[data-id], h1[data-id], h2[data-id], h3[data-id]")].filter((el) => !el.querySelector("[data-id]") && el.textContent.trim());
  if (!leaves.length) return null;
  const id = leaves[Math.floor(next() * leaves.length)].getAttribute("data-id");
  const doc = docFromValue(value, { strict: true });
  try {
    const before = Y.encodeStateVector(doc);
    doc.clientID = clientID;
    const flow = doc.getText("flow");
    let at = 0;
    let inside = false;
    let end = null;
    let formats = {};
    for (const op of flow.toDelta()) {
      if (typeof op.insert === "string") { at += op.insert.length; if (inside && end === null) formats = op.attributes ?? {}; continue; }
      if (inside && end === null) end = at;
      if (op.insert?.b === id) inside = true;
      at += 1;
    }
    if (inside && end === null) end = at;
    if (end === null) return null;
    flow.insert(end, " typed", { ...formats });
    return { id, update: Y.encodeStateAsUpdateV2(doc, before), text: blocksFromYValue(yValueOf(doc))[id]?.c };
  } finally { doc.destroy(); }
}

const apply = (value, update) => {
  const doc = docFromValue(value, { strict: true });
  try { Y.applyUpdateV2(doc, update); return yValueOf(doc); } finally { doc.destroy(); }
};

async function run(seed) {
  const next = random(seed);
  let state = START;
  let survived = 0;
  for (let round = 0; round < 3; round++) {
    const before = render(state);
    const article = before.cloneNode(true);
    const { ops, moved } = outsideEdit(article, next);
    const where = `seed ${seed} round ${round} ops ${ops.join(",")}`;
    let out;
    try { out = catchUpPage(state, article, engine); }
    catch (error) { throw new Error(`${where}: ${error.code ?? ""} ${error.message}`); }
    if (article.children.length && shape(render(out.value), stated(article)) !== shape(article, stated(article))) throw new Error(`${where}: the page does not show the article`);
    if (catchUpPage(out.value, article, engine).update !== null) throw new Error(`${where}: a second catch-up of the same file is not empty`);
    if (out.update && !landsOn(state, out.update)) throw new Error(`${where}: the update needs items the saved state does not have`);
    const typing = typeInto(state, next, 1000 + seed * 3 + round);
    if (typing && out.update && out.rung === 0) {
      const untouched = !moved.has(typing.id) && before.querySelector(`[data-id="${typing.id}"]`)?.outerHTML === article.querySelector(`[data-id="${typing.id}"]`)?.outerHTML;
      if (untouched) {
        if (blocksFromYValue(apply(out.value, typing.update))[typing.id]?.c !== typing.text) throw new Error(`${where}: typing in a block the outside edit left alone was lost`);
        survived += 1;
      }
    }
    state = out.value;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return survived;
}

test("random outside edits land, settle, and keep typing in blocks they leave alone", async () => {
  const failures = [];
  let survived = 0;
  for (const seed of seeds) {
    try { survived += await run(seed); }
    catch (error) { failures.push(error.message); }
  }
  expect({ label, failures }).toEqual({ label, failures: [] });
  expect(survived).toBeGreaterThan(0);
}, 600000);
