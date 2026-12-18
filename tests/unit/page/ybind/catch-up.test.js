/**
 * @jest-environment jsdom
 */
import { webcrypto } from "node:crypto";
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { migrateHybridValues, seedPageFromArticle } from "../../../../src/page/ybind/migrate.js";
import { readYValue, writeYValue } from "../../../../src/page/ybind/external.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { dec, docFromValue, ownClient, yValueOf } from "../../../../src/page/ybind/provider.js";
import { canonicalPageBytes, containsUpdate } from "../../../../src/page/ybind/recovery-proof.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { RECORD } from "../fixtures/all-kinds.js";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));

const CLIENT = outsideClient("history-1", "host-1");
const engine = { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: CLIENT };

const render = (value) => {
  const blocks = blocksFromYValue(value);
  const model = P.project(blocks);
  const article = document.createElement("article");
  article.setAttribute("data-blockeditor", "");
  article.setAttribute("data-rev", P.revOf(model));
  article.innerHTML = P.renderModel(model, { fallbackOf: (id) => blocks[id]?.artifact?.fallbackHtml ?? "", clean: P.fragmentCleaner(document) });
  return article;
};
const articleOf = (html) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.querySelector("article");
};
const STATE = seedPageFromArticle(render(migrateHybridValues([RECORD])));
const edited = (change, value = STATE) => {
  const article = render(value);
  change(article);
  return article;
};
const stated = (article) => {
  const count = new Map();
  for (const el of article.querySelectorAll("[data-id]")) count.set(el.getAttribute("data-id"), (count.get(el.getAttribute("data-id")) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => n === 1).map(([id]) => id));
};
const shape = (article, given) => P.canon(P.parseModel(article, { seed: "content" }).map(({ id, parent, ...rest }) => ({ ...rest, id: given.has(id) ? id : "", parent: given.has(parent) ? parent : parent ? "new" : "" })));
const showsArticle = (value, article) => shape(render(value), stated(article)) === shape(article, stated(article));
const landsOn = (value, update) => {
  const doc = docFromValue(value, { strict: true });
  try {
    Y.applyUpdateV2(doc, update);
    return doc.store.pendingStructs === null && doc.store.pendingDs === null;
  } finally { doc.destroy(); }
};
const q = (article, id) => article.querySelector(`[data-id="${id}"]`);
const apply = (value, ...updates) => {
  const doc = docFromValue(value, { strict: true });
  try {
    for (const update of updates) Y.applyUpdateV2(doc, update);
    return yValueOf(doc);
  } finally { doc.destroy(); }
};
const owned = (write) => Y.mergeUpdatesV2(Object.values(write.updates).map(dec));
const textOf = (value, id) => blocksFromYValue(value)[id]?.c;

const cell = (article, row, col) => [...q(article, "tbl").querySelectorAll("tr")].find((tr) => tr.getAttribute("data-id") === row).children[col];

test.each([
  ["a paragraph rewritten", (a) => { q(a, "after").textContent = "Back at the top, rewritten outside"; }, null],
  ["a block deleted", (a) => q(a, "h2").remove(), null],
  ["a block added with no id", (a) => q(a, "after").after(Object.assign(document.createElement("p"), { textContent: "Added by an agent" })), null],
  ["text inside a toggle edited", (a) => { q(a, "tb3").textContent = "Two deep, edited"; }, null],
  ["a table cell edited", (a) => { cell(a, "r2", 0).textContent = "Sep 29"; }, (blocks) => {
    expect(blocks.tbl.rows.r2.cells.c1).toBe("Sep 29");
    expect(blocks.img.caption).toBe("Sep 28 dip");
  }],
  ["a board card renamed", (a) => { a.innerHTML = a.innerHTML.replace("Invite flow", "Invite flow v2"); }, (blocks) => expect(blocks.bd.cards.b.title).toBe("Invite flow v2")],
  ["a code block edited", (a) => { a.innerHTML = a.innerHTML.replace("indented", "indented more"); }, null],
  ["a list item moved out of its list, past a toggle", (a) => q(a, "tg").after(q(a, "l5")), null],
  ["a paragraph moved into a toggle", (a) => q(a, "tb1").after(q(a, "after")), null],
  ["every block deleted", (a) => { a.innerHTML = ""; }, null],
])("%s lands on the page's own history and settles", (_name, change, check) => {
  const article = edited(change);
  const out = catchUpPage(STATE, article, engine);
  expect(out.update).not.toBeNull();
  expect(landsOn(STATE, out.update)).toBe(true);
  if (article.children.length) expect(showsArticle(out.value, article)).toBe(true);
  else expect(Object.values(blocksFromYValue(out.value)).map((block) => [block.t, block.c])).toEqual([["paragraph", ""]]);
  expect(catchUpPage(out.value, article, engine).update).toBeNull();
  check?.(blocksFromYValue(out.value));
});

test("a top-level block moved on a page with a toggle keeps every other block in place", () => {
  const out = catchUpPage(STATE, edited((a) => a.prepend(q(a, "after"))), engine);
  expect(out.rung).toBe(0);
  expect(Object.keys(blocksFromYValue(out.value)).sort()).toEqual(Object.keys(blocksFromYValue(STATE)).sort());
});

test("a formatter that only changes whitespace between blocks writes nothing", () => {
  const article = edited((a) => {
    for (const el of [...a.children]) el.before(document.createTextNode("\n    "));
    a.removeAttribute("data-rev");
  });
  expect(catchUpPage(STATE, article, engine).update).toBeNull();
});

test("a git rollback keeps saved text deleted and brings back only typing that never reached the file", async () => {
  const start = seedPageFromArticle(articleOf('<article data-blockeditor data-rev="r"><p data-id="b">one</p></article>'));
  const saved = await writeYValue(start, { expectedRevision: (await readYValue(start)).revision, changes: [{ id: "b", content: { c: "one two" } }] });
  const typed = await writeYValue(saved.value, { expectedRevision: saved.revision, changes: [{ id: "b", content: { c: "one two three" } }] });
  const rollback = catchUpPage(saved.value, articleOf('<article data-blockeditor data-rev="r"><p data-id="b">one</p></article>'), engine);

  expect(textOf(rollback.value, "b")).toBe("one");
  expect(containsUpdate(canonicalPageBytes(rollback.value), owned(saved))).toBe(true);
  expect(textOf(apply(rollback.value, owned(typed)), "b")).toBe("one three");
  expect(textOf(apply(typed.value, rollback.update), "b")).toBe("one three");
});

test("the same catch-up gives the same bytes, and two catch-ups by one writer share no operation", () => {
  const first = edited((a) => { q(a, "l1").innerHTML = "<strong>First bullet</strong>"; });
  const one = catchUpPage(STATE, first, engine);
  expect(catchUpPage(STATE, first, engine).update).toEqual(one.update);
  const two = catchUpPage(one.value, edited((a) => { q(a, "l5").innerHTML = "<strong>Second bullet</strong>"; }, one.value), engine);
  const keysOf = (update) => new Set(Y.decodeUpdateV2(update).structs.flatMap((struct) => [struct.parentSub, struct.content?.key].filter((key) => typeof key === "string")));
  const shared = [...keysOf(one.update)].filter((key) => keysOf(two.update).has(key));
  expect(keysOf(one.update).size).toBeGreaterThan(0);
  expect(shared).toEqual([]);
});

test("a block an outside tool adds with no id keeps its id across the next outside edit", () => {
  const add = (a, text, where) => where(Object.assign(document.createElement("p"), { textContent: text }));
  const firstArticle = edited((a) => add(a, "First added block", (p) => q(a, "after").after(p)));
  const one = catchUpPage(STATE, firstArticle, engine);
  const idOf = (value, text) => Object.entries(blocksFromYValue(value)).find(([, block]) => block.c === text)?.[0];
  const firstId = idOf(one.value, "First added block");
  const secondArticle = firstArticle.cloneNode(true);
  const added = [...secondArticle.querySelectorAll("p")].find((p) => p.textContent === "First added block");
  added.before(Object.assign(document.createElement("p"), { textContent: "Second added block" }));
  const two = catchUpPage(one.value, secondArticle, engine);
  expect(firstId).toBeTruthy();
  expect(idOf(two.value, "First added block")).toBe(firstId);
});

test("a table an outside tool writes with no row or column ids keeps its parts across later edits", () => {
  const start = seedPageFromArticle(articleOf('<article data-blockeditor data-rev="s"><p data-id="a">Intro</p></article>'));
  const html = (intro) => `<article data-blockeditor data-rev="s"><p data-id="a">${intro}</p><table data-id="t"><thead><tr><th>Task</th><th>Due</th></tr></thead><tbody><tr><td>Ship</td><td>Fri</td></tr><tr><td>Test</td><td>Mon</td></tr></tbody></table></article>`;
  const parts = (value) => { const table = blocksFromYValue(value).t; return [Object.keys(table.cols).sort(), Object.keys(table.rows).sort()]; };
  const one = catchUpPage(start, articleOf(html("Intro")), engine);
  expect(catchUpPage(one.value, articleOf(html("Intro")), engine).update).toBeNull();
  const two = catchUpPage(one.value, articleOf(html("Intro, edited")), engine);
  expect(textOf(two.value, "a")).toBe("Intro, edited");
  expect(parts(two.value)).toEqual(parts(one.value));
  const three = catchUpPage(two.value, articleOf(html("Intro, edited").replace("Fri", "Thu")), engine);
  expect(parts(three.value)).toEqual(parts(one.value));
});

test("a block id an outside tool changes is the id the page uses next", () => {
  const article = edited((a) => q(a, "tb1").setAttribute("data-id", "renamed"));
  const out = catchUpPage(STATE, article, engine);
  const blocks = blocksFromYValue(out.value);
  expect(blocks.renamed?.c).toBe(blocksFromYValue(STATE).tb1.c);
  expect(blocks.renamed?.parent).toBe("tg");
  expect(blocks.tb1).toBeUndefined();
  expect(showsArticle(out.value, article)).toBe(true);
});

test("typing at the end of a block stays in it when an outside edit adds a block right after it", () => {
  const tab = ownClient(Object.assign(new Y.Doc(), { clientID: 0xffffff00 }));
  const typed = catchUpPage(STATE, edited((a) => q(a, "p1").append(" typed")), { ...engine, clientID: tab.clientID });
  tab.destroy();
  const outside = catchUpPage(STATE, edited((a) => q(a, "p1").after(Object.assign(document.createElement("p"), { textContent: "Added outside" }))), engine);
  expect(textOf(apply(outside.value, typed.update), "p1")).toBe(`${textOf(STATE, "p1")} typed`);
  expect(textOf(apply(typed.value, outside.update), "p1")).toBe(`${textOf(STATE, "p1")} typed`);
});

test("a block an outside tool copies higher up, id and all, stays where it was and keeps typing", () => {
  const copied = edited((a) => q(a, "p2").after(q(a, "after").cloneNode(true)));
  const typed = catchUpPage(STATE, edited((a) => q(a, "after").append(" typed")), { ...engine, clientID: 7 });
  const out = catchUpPage(STATE, copied, engine);
  const order = (value) => P.project(blocksFromYValue(value)).map((item) => item.id);
  expect(order(out.value).indexOf("after")).toBe(order(STATE).indexOf("after") + 1);
  expect(textOf(apply(out.value, typed.update), "after")).toBe(`${textOf(STATE, "after")} typed`);
});

test("a block copied directly above itself and edited leaves the id and typing on the original", () => {
  const copied = edited((a) => { const copy = q(a, "after").cloneNode(true); copy.textContent = "agent copy of after"; q(a, "after").before(copy); });
  const typed = catchUpPage(STATE, edited((a) => q(a, "after").append(" typed")), { ...engine, clientID: 7 });
  const out = catchUpPage(STATE, copied, engine);
  expect(textOf(out.value, "after")).toBe(textOf(STATE, "after"));
  expect(textOf(apply(out.value, typed.update), "after")).toBe(`${textOf(STATE, "after")} typed`);
});

test("a table row copied above its original, id and all, and edited, lands and the id stays on the original", () => {
  const article = edited((a) => {
    const row = [...q(a, "tbl").querySelectorAll("tr")].find((tr) => tr.getAttribute("data-id") === "r2");
    const copy = row.cloneNode(true);
    copy.children[1].textContent = "Copied";
    row.before(copy);
  });
  const out = catchUpPage(STATE, article, engine);
  const rows = blocksFromYValue(out.value).tbl.rows;
  expect(rows.r2.cells).toEqual(blocksFromYValue(STATE).tbl.rows.r2.cells);
  expect(Object.keys(rows)).toHaveLength(Object.keys(blocksFromYValue(STATE).tbl.rows).length + 1);
  expect(catchUpPage(out.value, render(out.value), engine).update).toBeNull();
});

test("a page state with no blocks is refused with a code the host can act on", () => {
  expect(() => catchUpPage({ v: 1, g: 0, y: {} }, edited(() => {}), engine)).toThrow(expect.objectContaining({ code: "empty-state" }));
});

test("a list item an outside edit bolded in place keeps the blocks after it plain when a later edit removes the list", () => {
  const bolded = catchUpPage(STATE, edited((a) => { q(a, "l2").innerHTML = `<strong>${q(a, "l2").textContent}</strong>`; }), engine);
  const removed = edited((a) => q(a, "l1").closest("ul").remove(), bolded.value);
  const out = catchUpPage(bolded.value, removed, engine);
  expect(out.rung).toBe(0);
  expect(showsArticle(out.value, removed)).toBe(true);
  expect(blocksFromYValue(out.value).l6.m).toBeUndefined();
});
