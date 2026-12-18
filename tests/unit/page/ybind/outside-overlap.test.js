/**
 * @jest-environment jsdom
 */
import * as Y from "../../../../src/vendor/yjs.vendor.js";
import * as P from "../../../../src/page/projection.js";
import { HyperMorph } from "../../../../src/vendor/hyper-morph.vendor.js";
import { seedValue } from "../../../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../../../src/page/ybind/decode.js";
import { createPageDoc, LOCAL, NET } from "../../../../src/page/ybind/layout.js";
import { docFromValue, yValueOf } from "../../../../src/page/ybind/provider.js";
import { catchUpPage, outsideClient } from "../../../../src/page/ybind/catch-up.js";
import { createOutsideOverlap } from "../../../../src/page/ybind/outside-overlap.js";

// The overlap rule: when an outside edit and this tab's unsaved typing replace the same
// words, the outside edit wins on the page and the tab's version of the page is kept as a
// version first. Typing beside the outside edit, or anywhere else, merges as usual.

globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
const engine = { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("overlap-history", "file:1") };

const BLOCKS = [{ id: "h", t: "heading", text: "Notes" }, { id: "p", t: "paragraph", text: "a cat sat" }];

const render = (value) => {
  const blocks = blocksFromYValue(value);
  const model = P.project(blocks);
  const article = document.createElement("article");
  article.setAttribute("data-blockeditor", "");
  article.setAttribute("data-rev", P.revOf(model));
  article.innerHTML = P.renderModel(model, { fallbackOf: () => "", clean: P.fragmentCleaner(document) });
  return article;
};
const textOf = (value, id = "p") => blocksFromYValue(value)[id].c;

// The host's catch-up of an outside edit of paragraph p, made on the state the host saved.
function outside(saved, text) {
  const article = render(saved);
  article.querySelector('[data-id="p"]').textContent = text;
  const out = catchUpPage(saved, article, engine);
  const key = Object.keys(out.value.y).find((k) => !(k in saved.y));
  return { key, update: out.update, value: out.value };
}

// A tab on the saved state that types into paragraph p: it replaces `from..to` of the
// paragraph's text with `text`, as an editor's replace does (delete, then insert).
function tab(saved) {
  const ydoc = docFromValue(saved);
  const pd = createPageDoc(ydoc);
  const at = (needle) => pd.flow.toDelta().map((op) => (typeof op.insert === "string" ? op.insert : "\u0000")).join("").indexOf(needle);
  return {
    ydoc,
    replace(within, from, to, text) {
      const base = at(within);
      ydoc.transact(() => {
        if (to > from) pd.flow.delete(base + from, to - from);
        if (text) pd.flow.insert(base + from, text);
      }, LOCAL);
    },
    text: (id = "p") => textOf(yValueOf(ydoc), id),
  };
}

function receive(t, edit, { keep, held }) {
  const store = { authoritative: held, value: held };
  const overlap = createOutsideOverlap({ ydoc: t.ydoc, store, keep });
  overlap.receive(edit.key, edit.update, () => Y.applyUpdateV2(t.ydoc, edit.update, NET));
  return overlap.idle();
}

function keeper() {
  const kept = [];
  const keep = async (request) => { kept.push(request); return true; };
  return { kept, keep };
}

test("a cat sat: the tab and an outside edit both replace the t; the outside edit stays and the tab's page is kept", async () => {
  const saved = seedValue(BLOCKS);
  const t = tab(saved);
  t.replace("a cat sat", 4, 5, "n");
  expect(t.text()).toBe("a can sat");
  const edit = outside(saved, "a car sat");
  const { kept, keep } = keeper();
  await receive(t, edit, { keep, held: edit.value });
  expect(t.text()).toBe("a car sat");
  expect(kept).toHaveLength(1);
  expect(textOf(kept[0].state)).toBe("a can sat");
  expect(kept[0].key).toMatch(/^overlap:/);
});

test("typing inside a word the outside edit replaced goes, with the tab's page kept", async () => {
  const saved = seedValue(BLOCKS);
  const t = tab(saved);
  t.replace("a cat sat", 4, 4, "X");
  const edit = outside(saved, "a dog sat");
  const { kept, keep } = keeper();
  await receive(t, edit, { keep, held: edit.value });
  expect(t.text()).toBe("a dog sat");
  expect(textOf(kept[0].state)).toBe("a caXt sat");
});

test("typing right after a word the outside edit replaced stays, and nothing is kept", async () => {
  const saved = seedValue(BLOCKS);
  const t = tab(saved);
  t.replace("a cat sat", 5, 5, "s");
  const edit = outside(saved, "a dog sat");
  const { kept, keep } = keeper();
  await receive(t, edit, { keep, held: edit.value });
  expect(t.text()).toMatch(/^a (dogs|sdog) sat$/);
  expect(kept).toHaveLength(0);
});

test("typing in another word of the same paragraph and in another block both merge", async () => {
  const saved = seedValue(BLOCKS);
  const t = tab(saved);
  t.replace("a cat sat", 6, 9, "sad");
  t.replace("Notes", 5, 5, "!");
  const edit = outside(saved, "a car sat");
  const { kept, keep } = keeper();
  await receive(t, edit, { keep, held: edit.value });
  expect(t.text()).toBe("a car sad");
  expect(t.text("h")).toBe("Notes!");
  expect(kept).toHaveLength(0);
});

test("with no version kept, both texts stay on the page", async () => {
  const saved = seedValue(BLOCKS);
  const t = tab(saved);
  t.replace("a cat sat", 4, 5, "n");
  const edit = outside(saved, "a car sat");
  let asked = 0;
  await receive(t, edit, { keep: async () => { asked += 1; return false; }, held: edit.value });
  expect(asked).toBe(1);
  expect(t.text()).toMatch(/^a ca(nr|rn) sat$/);
});

test("the same outside edit asks for the same version, and a second tab's typing gets its own", async () => {
  const saved = seedValue(BLOCKS);
  const edit = outside(saved, "a car sat");
  const keys = [];
  for (let i = 0; i < 2; i++) {
    const t = tab(saved);
    t.ydoc.clientID = 1000 + i;
    t.replace("a cat sat", 4, 5, i ? "m" : "n");
    await receive(t, edit, { keep: async (request) => { keys.push(request.key); return true; }, held: edit.value });
    expect(t.text()).toBe("a car sat");
  }
  const again = tab(saved);
  again.ydoc.clientID = 1000;
  again.replace("a cat sat", 4, 5, "n");
  await receive(again, edit, { keep: async (request) => { keys.push(request.key); return false; }, held: edit.value });
  const other = tab(saved);
  other.ydoc.clientID = 1000;
  other.replace("a cat sat", 4, 5, "n");
  await receive(other, outside(saved, "a cap sat"), { keep: async (request) => { keys.push(request.key); return true; }, held: outside(saved, "a cap sat").value });
  expect(keys[0]).not.toBe(keys[1]);
  expect(keys[2]).toBe(keys[0]);
  expect(keys[3]).not.toBe(keys[0]);
});



// An outside edit that only changes format keeps every letter: typing beside or inside the
// formatted words stays where it was typed, and nothing goes to version history.
function outsideHtml(saved, html) {
  const article = render(saved);
  article.querySelector('[data-id="p"]').innerHTML = html;
  const out = catchUpPage(saved, article, engine);
  const key = Object.keys(out.value.y).find((k) => !(k in saved.y));
  return { key, update: out.update, value: out.value };
}

const SENTENCE = [{ id: "h", t: "heading", text: "Notes" }, { id: "p", t: "paragraph", text: "the quick fox jumps over the dog" }];

test.each([
  ["the whole sentence bold, typing at its end", (t) => t.replace("the quick fox", 32, 32, " today"), "<strong>the quick fox jumps over the dog</strong>", "the quick fox jumps over the dog today"],
  ["the whole sentence italic, typing in its middle", (t) => t.replace("the quick fox", 9, 9, " brown"), "<em>the quick fox jumps over the dog</em>", "the quick brown fox jumps over the dog"],
  ["only the last word bold, typing after it", (t) => t.replace("the quick fox", 32, 32, " today"), "the quick fox jumps over the <strong>dog</strong>", "the quick fox jumps over the dog today"],
  ["a link around the first words, typing inside it", (t) => t.replace("the quick fox", 9, 9, " brown"), '<a href="https://example.test/">the quick fox</a> jumps over the dog', "the quick brown fox jumps over the dog"],
])("%s", async (_, type, html, expected) => {
  const saved = seedValue(SENTENCE);
  const t = tab(saved);
  type(t);
  const edit = outsideHtml(saved, html);
  const { kept, keep } = keeper();
  await receive(t, edit, { keep, held: saved });
  expect(t.text()).toBe(expected);
  expect(kept).toEqual([]);
  expect(render(edit.value).querySelector('[data-id="p"]').innerHTML).toBe(html);
  expect(render(yValueOf(t.ydoc)).querySelector('[data-id="p"]').innerHTML).toMatch(/<(strong|em|a)\b/);
});

test("an outside edit that bolds the sentence and removes another block keeps the typing where it was typed", async () => {
  const saved = seedValue(SENTENCE);
  const t = tab(saved);
  t.replace("the quick fox", 32, 32, " today");
  const article = render(saved);
  article.querySelector('[data-id="p"]').innerHTML = "<strong>the quick fox jumps over the dog</strong>";
  article.querySelector('[data-id="h"]').remove();
  const out = catchUpPage(saved, article, engine);
  const key = Object.keys(out.value.y).find((k) => !(k in saved.y));
  const { kept, keep } = keeper();
  await receive(t, { key, update: out.update, value: out.value }, { keep, held: saved });
  expect(t.text()).toBe("the quick fox jumps over the dog today");
  expect(kept).toEqual([]);
});
