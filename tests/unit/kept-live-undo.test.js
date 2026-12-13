/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { jest } from "@jest/globals";

await jest.unstable_mockModule("../../src/live/checkpoint.js", () => ({
  CHECKPOINT_MS: 8000,
  RETRY_MS: 1000,
  createCheckpoints: () => ({ changed: jest.fn(), flushing: false, deadline: null, soon: jest.fn(), flush: jest.fn(), within: jest.fn() }),
}));
await jest.unstable_mockModule("../../src/core/host-meta.js", () => ({
  hostSupports: async () => false,
  hostMeta: async () => ({ spec: 1, extensions: [], document: null }),
  hostMetaOutcome: () => "ok",
}));

const SRC = [
  "<!DOCTYPE html>",
  '<html save="marked" autosave>',
  "<head><title>Board</title></head>",
  "<body>",
  '<main id="board" save><h3 id="t1">One</h3></main>',
  '<script type="application/json" merge="board" clay="live">{"cards":{}}</script>',
  "</body>",
  "</html>",
].join("\n");

const page = (body) => `<!DOCTYPE html><html save="marked" autosave><head><title>Board</title></head><body>${body}</body></html>`;
const tag = (json) => `<script type="application/json" merge="board" clay="live">${json}</script>`;

let live;
let receiveFrame;
let storeOf;
let undo;
let gesture;

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeAll(async () => {
  window.clayEditMode = true;
  window.scrollTo = () => {};
  window.clay = window.clay || {};
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ msg: "Saved" }) }));

  const autosaveState = await import("../../src/lib/autosave-state.js");
  autosaveState.setAutosaveActive(true);
  const undoPlugin = await import("../../src/plugins/undo.js");
  undo = undoPlugin.undo;
  window.clay.undo = undo;
  expect(await undoPlugin.ready).not.toBe(null);
  ({ live, receiveFrame, storeOf } = await import("../../src/plugins/live.js"));
  gesture = await import("../../src/lib/user-gesture.js");
  await flush();
});

afterAll(() => {
  undo?.stop?.();
});

const cards = () => live("board").toJSON().cards;

test("a store write undoes and redoes as one step", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => { d.cards.c1 = { title: "one" }; });
  await flush();
  expect(cards()).toEqual({ c1: { title: "one" } });

  const undone = undo.undo();
  expect(undone.ok).toBe(true);
  expect(cards()).toEqual({});

  const redone = undo.redo();
  expect(redone.ok).toBe(true);
  expect(cards()).toEqual({ c1: { title: "one" } });
});

test("two writes in one task undo as one step", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => { d.cards.c2 = { title: "two" }; });
  board.update((d) => { d.list = [{ id: 1 }]; });
  await flush();

  undo.undo();
  expect(cards()).toEqual({ c1: { title: "one" } });
  expect(live("board").toJSON().list).toBeUndefined();
});

test("a path a peer changed since the step is skipped while the others are restored", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => {
    d.cards.a = { title: "a" };
    d.cards.b = { title: "b" };
  });
  await flush();
  storeOf("board").confirm(storeOf("board").mark);

  receiveFrame(page(tag('{"cards":{"a":{"title":"peer"},"b":{"title":"b"},"c1":{"title":"one"}}}')));
  expect(cards().a).toEqual({ title: "peer" });

  undo.undo();
  expect(cards().a).toEqual({ title: "peer" });
  expect(cards().b).toBeUndefined();
});

test("undo of a step whose only path a peer changed leaves it and marks nothing dirty", async () => {
  const gate = await import("../../src/lib/dirty-gate.js");
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => { d.solo = { v: 1 }; });
  await flush();
  storeOf("board").confirm(storeOf("board").mark);
  receiveFrame(page(tag('{"cards":{},"solo":{"v":2}}')));
  expect(board.toJSON().solo).toEqual({ v: 2 });

  gate.gateClearIfUnchanged(gate.gateTokenNow());
  expect(gate.pageMaybeDirty()).toBe(false);
  undo.undo();
  expect(board.toJSON().solo).toEqual({ v: 2 });
  expect(gate.pageMaybeDirty()).toBe(false);
});

test("a store write made while undo is paused records no step, and the same write outside it records one", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  const before = undo.history.length;

  undo.pause();
  try {
    board.update((d) => { d.cards.paused = { title: "paused" }; });
    await flush();
  } finally {
    undo.resume();
  }
  expect(cards().paused).toEqual({ title: "paused" });
  expect(undo.history.length).toBe(before);

  gesture._simulateGestureTurn();
  board.update((d) => { d.cards.recorded = { title: "recorded" }; });
  await flush();
  expect(cards().recorded).toEqual({ title: "recorded" });
  expect(undo.history.length).toBe(before + 1);
});

test("a write no person made is saved but is not an undo step", async () => {
  gesture._resetUserGesture();
  const board = live("board");
  const before = undo.history.length;
  board.update((d) => { d.cards.seeded = true; });
  await flush();
  expect(board.toJSON().cards.seeded).toBe(true);
  expect(undo.history.length).toBe(before);
});

test("redo restores two splices of one list", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => { d.list = [1, 2, 3]; });
  await flush();
  gesture._simulateGestureTurn();
  board.update((d) => { d.list.splice(0, 1); d.list.splice(0, 1); });
  await flush();
  expect(board.toJSON().list).toEqual([3]);

  expect(undo.undo().ok).toBe(true);
  expect(board.toJSON().list).toEqual([1, 2, 3]);
  expect(undo.redo().ok).toBe(true);
  expect(board.toJSON().list).toEqual([3]);
});

test("redo restores a parent path written before its child", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => { d.cards.c1 = { title: "base" }; });
  await flush();
  gesture._simulateGestureTurn();
  board.update((d) => { d.cards.c1 = { title: "" }; });
  board.update((d) => { d.cards.c1.title = "Buy milk"; });
  await flush();
  expect(cards().c1).toEqual({ title: "Buy milk" });

  expect(undo.undo().ok).toBe(true);
  expect(cards().c1).toEqual({ title: "base" });
  expect(undo.redo().ok).toBe(true);
  expect(cards().c1).toEqual({ title: "Buy milk" });
});

test("redo restores an add", async () => {
  gesture._simulateGestureTurn();
  const board = live("board");
  board.update((d) => { d.votes = { c1: 0 }; });
  await flush();
  gesture._simulateGestureTurn();
  board.add(["votes", "c1"], 1);
  await flush();
  expect(board.toJSON().votes.c1).toBe(1);

  expect(undo.undo().ok).toBe(true);
  expect(board.toJSON().votes.c1).toBe(0);
  expect(undo.redo().ok).toBe(true);
  expect(board.toJSON().votes.c1).toBe(1);
});
