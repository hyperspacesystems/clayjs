import { readFileSync } from "node:fs";
import { join } from "node:path";

// Load entries/clay.js's clay.start without booting: only the bootstrap block
// that defines it is evaluated, against a stub clay whose ready has resolved. Without
// clay.__startCall (the version registry, installed at boot) it falls back to running
// fn once per name, which is what these first tests see.
const ROOT = new URL("../../", import.meta.url).pathname;
const src = readFileSync(join(ROOT, "entries/clay.js"), "utf8");

const startMarker = "if (!clay.start) {";
// The block's own lines are indented further, so the first two-space closing brace ends it.
const endMarker = "\n  }\n";
const from = src.indexOf(startMarker);
const to = src.indexOf(endMarker, from);
if (from < 0 || to < 0) throw new Error("clay.start block not found in entries/clay.js");
const block = src.slice(from, to + endMarker.length);

const mount = () => {
  const clay = {};
  clay.ready = Promise.resolve(clay);
  new Function("clay", block)(clay);
  return clay;
};

const flush = () => new Promise((r) => setTimeout(r, 0));

test("clay.start(fn) calls fn once after ready; a second call does not", async () => {
  const clay = mount();
  const seen = [];
  clay.start(() => seen.push("fn"));
  clay.start(() => seen.push("fn2"));
  await flush();
  expect(seen).toEqual(["fn"]);
});

test("named starts are independent and a repeated name does not run", async () => {
  const clay = mount();
  const seen = [];
  clay.start("a", () => seen.push("a"));
  clay.start("b", () => seen.push("b"));
  clay.start("a", () => seen.push("h"));
  await flush();
  expect(seen).toEqual(["a", "b"]);
});

test("names that live on Object.prototype each run their callback", async () => {
  const clay = mount();
  const seen = [];
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    clay.start(name, () => seen.push(name));
  }
  await flush();
  expect(seen).toEqual(["constructor", "toString", "__proto__", "hasOwnProperty"]);
});

test("a start made before a failed boot waits for the retried boot", async () => {
  const clay = {};
  let fail;
  const first = new Promise((_, reject) => {
    fail = reject;
  });
  first.catch(() => {});
  clay.ready = first;
  new Function("clay", block)(clay);

  const seen = [];
  clay.start("app", () => seen.push("fn"));
  let settle;
  clay.ready = new Promise((resolve) => {
    settle = resolve;
  });
  fail(new Error("boot failed"));
  await flush();
  expect(seen).toEqual([]);

  settle(clay);
  await flush();
  expect(seen).toEqual(["fn"]);

  clay.start("app", () => seen.push("g"));
  await flush();
  expect(seen).toEqual(["fn"]);
});


test("after boot, a call goes to the version registry with the calling script", () => {
  const clay = mount();
  const calls = [];
  clay.__startCall = (name, fn, script) => {
    calls.push([name, script]);
    return "ran";
  };
  expect(clay.start("x", () => {})).toBe("ran");
  expect(clay.start(() => {})).toBe("ran");
  expect(calls).toEqual([["x", null], ["", null]]);
});

test("a call made before boot reaches the registry once ready resolves", async () => {
  const clay = {};
  let settle;
  clay.ready = new Promise((resolve) => {
    settle = resolve;
  });
  new Function("clay", block)(clay);
  const calls = [];
  clay.start("early", () => {});
  clay.__startCall = (name) => calls.push(name);
  settle(clay);
  await flush();
  expect(calls).toEqual(["early"]);
});

test("a second early call with the same name returns a promise and does not run", async () => {
  const clay = {};
  let settle;
  clay.ready = new Promise((resolve) => {
    settle = resolve;
  });
  new Function("clay", block)(clay);
  const seen = [];
  clay.start("a", () => seen.push("a"));
  const second = clay.start("a", () => seen.push("again"));
  expect(typeof second?.then).toBe("function");
  settle(clay);
  await flush();
  expect(seen).toEqual(["a"]);
  await expect(second).resolves.toBeUndefined();
});

test("a call the loader already ran hands its result to the caller instead of running again", async () => {
  const clay = {};
  let settle;
  clay.ready = new Promise((resolve) => {
    settle = resolve;
  });
  new Function("clay", block)(clay);
  const seen = [];
  const p = clay.start("x", () => seen.push("ran here"));
  const [call] = clay.__starts.splice(0);
  call.ran = true;
  call.value = 42;
  settle(clay);
  await expect(p).resolves.toBe(42);
  expect(seen).toEqual([]);

  const other = {};
  let settleOther;
  other.ready = new Promise((resolve) => {
    settleOther = resolve;
  });
  new Function("clay", block)(other);
  const seenOther = [];
  const rejected = other.start("x", () => seenOther.push("ran here"));
  const [failed] = other.__starts.splice(0);
  failed.ran = true;
  failed.threw = true;
  failed.value = new Error("boom");
  settleOther(other);
  await expect(rejected).rejects.toThrow("boom");
  expect(seenOther).toEqual([]);
});
