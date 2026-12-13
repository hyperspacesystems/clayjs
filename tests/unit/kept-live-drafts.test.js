/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { resolveModules } from "../../src/loader-logic.js";
import { readUnit, createStore, draftKey } from "../../src/plugins/visitor-drafts/store.js";
import { draftPath } from "../../src/plugins/visitor-drafts/store.js";

const params = (query = "") => new URLSearchParams(query);
const tag = (name, json) => `<script type="application/json" merge="${name}" clay="live">${json}</script>`;

const RULES_TAG = '<script type="application/json" data-rules-name="api" data-rules-version="1">{}</script>';
const keptDoc = (body) => new DOMParser().parseFromString(`<!DOCTYPE html><html save="marked"><head>${RULES_TAG}</head><body>${body}</body></html>`, "text/html");

test("a kept file's draft mode keeps live, and an ordinary file's does not", () => {
  const kept = resolveModules(params("plugins=live,visitor-drafts"), true, { isDraftMode: true, isKept: true });
  expect(kept.plugins.some((path) => /plugins\/live\.js$/.test(path))).toBe(true);
  const plain = resolveModules(params("plugins=live,visitor-drafts"), true, { isDraftMode: true });
  expect(plain.plugins.some((path) => /plugins\/live\.js$/.test(path))).toBe(false);
});

test("a kept document with a live store and no article reads as a unit with no article", () => {
  const doc = keptDoc(tag("board", '{"cards":{"c1":{"title":"one"}}}'));
  expect(readUnit(doc)).toEqual({ live: { board: { cards: { c1: { title: "one" } } } }, blockeditor: null });
});

test("an ordinary document with no article reads as no unit", () => {
  const doc = new DOMParser().parseFromString(`<!DOCTYPE html><html><head></head><body>${tag("board", "{}")}</body></html>`, "text/html");
  expect(readUnit(doc)).toBeNull();
});

test("a record with blockeditor null restores its live store into the tag", () => {
  const doc = keptDoc(tag("board", '{"cards":{}}'));
  doc.documentElement.setAttribute("visitor-drafts", "s1");
  const key = draftKey("s1", draftPath("/board.html"));
  const memory = new Map();
  const storage = {
    getItem: (name) => (memory.has(name) ? memory.get(name) : null),
    setItem: (name, value) => memory.set(name, String(value)),
    removeItem: (name) => memory.delete(name),
  };
  const record = {
    v: 1,
    savedAt: new Date().toISOString(),
    id: "r1",
    data: {},
    live: { board: { cards: { c1: { title: "draft" } } } },
    blockeditor: null,
  };
  memory.set(key, JSON.stringify(record));

  const store = createStore({ doc, storage, path: draftPath("/board.html") });
  const result = store.restore();
  expect(result.restored).toBe(true);
  expect(JSON.parse(doc.querySelector('script[merge="board"]').textContent)).toEqual({ cards: { c1: { title: "draft" } } });
});
