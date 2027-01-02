// The store's slot fast path (rebaseOps after checkOps) must leave state equal
// to authoritative with pending replayed, as a rebuild does. Round 7 review,
// Astra findings 1 and 8.
import { createStore } from "../../src/live/store.js";
import { applyOps, cloneJson, serializeLive } from "../../src/live/ops.js";

test("Astra 1: a pending list delete above the remote path does not move the remote set onto the wrong item", () => {
  const seed = { items: [{ x: 1 }, { x: 2 }, { x: 3 }] };
  const store = createStore({ name: "array", value: seed });
  store.handle.delete(["items", 0]);
  const remote = [{ op: "set", path: ["items", 1, "x"], value: 20 }];
  const expected = applyOps(applyOps(cloneJson(seed), remote), store.pending);
  store.rebaseOps(store.checkOps(remote));
  expect(store.value).toEqual(expected);
  expect(store.value).toEqual({ items: [{ x: 20 }, { x: 3 }] });
  const pending = store.pending;
  store.rebaseOps(store.checkOps(pending), { through: store.mark });
  expect(store.pending).toEqual([]);
  expect(store.value).toEqual(store.authoritative);
});

test("Astra 8: a key set, deleted and set again in one frame keeps the room's key order", () => {
  const ops = [
    { op: "set", path: ["a"], value: 1 },
    { op: "set", path: ["b"], value: 2 },
    { op: "del", path: ["a"] },
    { op: "set", path: ["a"], value: 3 },
  ];
  const store = createStore({ name: "order", value: {} });
  store.rebaseOps(store.checkOps(ops));
  expect(serializeLive(store.authoritative)).toBe('{"b":2,"a":3}');
  expect(serializeLive(store.value)).toBe(serializeLive(store.authoritative));
  expect(Object.keys(store.handle.data ?? store.value)).toEqual(["b", "a"]);
});

// Bug: the owner takes out what a script added, and the tab that shows the page stands still for a minute.
test("a frame that takes out thousands of records reaches an open page in a moment, and its own changes stay", () => {
  const spam = Array.from({ length: 6_000 }, (_, i) => "f" + i);
  const store = createStore({ name: "flood", value: { docs: Object.fromEntries([...spam, "good"].map((name) => [name, { dish: name }])) } });
  const docs = store.value.docs;
  store.handle.set(["docs", "mine"], { dish: "Pie" });
  const heard = [];
  store.onRebase((change) => heard.push(change));
  const ops = spam.map((name) => ({ op: "del", path: ["docs", name] }));
  const frames = Array.from({ length: Math.ceil(ops.length / 128) }, (_, i) => ops.slice(i * 128, (i + 1) * 128));
  const timed = (work) => { const began = performance.now(); work(); return performance.now() - began; };
  // The same frames, each on a new copy of the whole value: what a slow machine makes slow for both.
  let copy = cloneJson(store.authoritative);
  const plain = timed(() => { for (const frame of frames) copy = applyOps(cloneJson(copy), frame); });
  const took = timed(() => { for (const frame of frames) expect(store.rebaseOps(store.checkOps(frame))).toBe(true); });
  // About 4 with the frames taken at once, about 35 with each record on its own.
  expect(took / plain).toBeLessThan(12);
  expect(store.value).toEqual({ docs: { good: { dish: "good" }, mine: { dish: "Pie" } } });
  expect(store.authoritative).toEqual({ docs: { good: { dish: "good" } } });
  expect([store.value.docs === docs, store.pending.length, heard.length]).toEqual([true, 1, frames.length]);
  expect(store.checkOps([...ops, { op: "set", path: ["list", 3], value: 1 }])).toBe(null);
});
