import { jest } from "@jest/globals";
import { TextEncoder, TextDecoder } from "node:util";

globalThis.TextEncoder ??= TextEncoder;
globalThis.TextDecoder ??= TextDecoder;

// Scenario: `await clay.use("full-access")` in a browser tab of a page HTML Clay
// serves gives run(command, args, opts) and running(), but never the file
// methods. Each call is a short POST to the URL the host named; every run of the
// page hears its output on one event stream per tab, which reopens after a drop.
// These tests stand in for HTML Clay.

const POST_URL = "/_/page-call/tok";
const EVENTS_URL = location.origin + "/_/page-events/tok";
const RESULT = { exitCode: 0, stdout: "full", stderr: "", end: "exit" };

function metaWith(actions) {
  return { spec: 1, extensions: [], document: actions === undefined ? null : { actions } };
}

function offeredMeta(post = location.origin + POST_URL) {
  return metaWith({ commands: { post } });
}

// One event stream: lines pushed by the test are handed to the reader in order,
// and close() ends it the way a dropped connection does.
function makeStream() {
  const queue = [];
  const pending = [];
  let closed = false;
  const resolveOrQueue = (chunk) => {
    if (pending.length > 0) pending.shift()(chunk);
    else queue.push(chunk);
  };
  return {
    reader: {
      read() {
        if (queue.length > 0) return Promise.resolve(queue.shift());
        if (closed) return Promise.resolve({ done: true });
        return new Promise((resolve) => pending.push(resolve));
      },
      cancel() {
        closed = true;
        for (const resolve of pending.splice(0)) resolve({ done: true });
        return Promise.resolve();
      },
    },
    send(obj) {
      resolveOrQueue({ value: new TextEncoder().encode(JSON.stringify(obj) + "\n"), done: false });
    },
    close() {
      closed = true;
      for (const resolve of pending.splice(0)) resolve({ done: true });
    },
  };
}

// A fresh clay.use per test, with fetch answering discovery from `meta`,
// recording every POST in `calls`, and opening a new event stream per GET.
// `host.answer[method]` is the reply, or a function of args that answers later.
async function freshCommands(meta) {
  jest.resetModules();
  const calls = [];
  const host = { answer: { use: { ok: true } }, events: [], log: [], current: null, fail: false };
  const page = await import("../../src/core/page-commands.js");
  global.fetch = jest.fn(async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/_/meta")) {
      return { ok: true, text: async () => JSON.stringify(meta) };
    }
    if (host.fail) throw new TypeError("gone");
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      calls.push({ url: u, method: body.method, args: body.args, headers: init.headers, signal: init.signal });
      host.log.push(body.method);
      const answer = host.answer[body.method];
      const reply = typeof answer === "function" ? await answer(body.args) : answer ?? { ok: true };
      return { ok: true, json: async () => reply };
    }
    host.log.push("events");
    const stream = makeStream();
    host.events.push({ url: u, init, stream });
    host.current = stream;
    stream.send({ type: "hello" });
    return { ok: true, body: { getReader: () => stream.reader } };
  });
  host.send = (line) => host.current.send(line);
  host.close = () => host.current.close();
  const { use } = await import("../../src/core/use.js");
  return { use, calls, host, reset: page.resetPageCommands };
}

async function flush() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

async function waitFor(what) {
  for (let i = 0; i < 500; i++) {
    if (what()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("timed out waiting for the host");
}

const post = (calls, method) => calls.filter((c) => c.method === method);

let reset = null;

beforeEach(() => {
  window.clay = {};
});

afterEach(() => {
  reset?.();
  reset = null;
  jest.useRealTimers();
  delete window.webkit;
});

// Guards: a page that shows its command buttons only when clay.use
// ("full-access") is non-null gets them exactly when the host named the action
// and the person allows it, and a tab never gets the file methods. Bug that
// fails it: commands offered with no host behind them, a post on another
// origin taken, a refusal ignored, or the file methods leaking into a tab.
test("full-access in a tab is the commands object exactly when the host offers commands", async () => {
  const offered = await freshCommands(offeredMeta());
  reset = offered.reset;
  const full = await offered.use("full-access");

  expect(Object.isFrozen(full)).toBe(true);
  expect(Object.keys(full)).toEqual(["run", "running"]);

  const absent = await freshCommands(metaWith({}));
  reset = absent.reset;
  expect(await absent.use("full-access")).toBeNull();

  const elsewhere = await freshCommands(offeredMeta("https://other.example/_/page-call/tok"));
  reset = elsewhere.reset;
  expect(await elsewhere.use("full-access")).toBeNull();

  const refused = await freshCommands(offeredMeta());
  reset = refused.reset;
  refused.host.answer.use = { ok: false, code: "never", message: "Not for this page." };
  expect(await refused.use("full-access")).toBeNull();
});

// Guards: a run is posted only after the tab can hear its output, carries the id
// the output will name, and ends with the host's own result. Bug that fails it:
// a run posted before the tab can hear it, or the result taken from the stream
// instead of the host.
test("run listens first, posts the run with its id, streams output and resolves with the host's result", async () => {
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.run = { ok: true, value: { run: "x", pid: 5 } };
  host.answer.result = { ok: true, value: RESULT };
  const full = await use("full-access");

  const heard = [];
  const done = full.run("git", ["status"], { onStdout: (data) => heard.push(data) });
  await waitFor(() => post(calls, "run").length === 1);

  expect(host.log.indexOf("events")).toBeLessThan(host.log.indexOf("run"));
  expect(host.events).toHaveLength(1);
  expect(host.events[0].url).toBe(EVENTS_URL);
  const runCall = post(calls, "run")[0];
  expect(runCall.url).toBe(location.origin + POST_URL);
  expect(runCall.headers["Document-URL"]).toBe(location.href);
  const id = runCall.args.id;
  expect(id).toMatch(/^[0-9a-f]{16}$/);
  expect(runCall.args).toEqual({ id, command: "git", args: ["status"] });

  host.send({ type: "stdout", run: id, data: "work" });
  await waitFor(() => heard.length === 1);
  expect(heard).toEqual(["work"]);

  host.send({ type: "exit", run: id, exitCode: 0, end: "exit", code: null });
  await expect(done).resolves.toEqual(RESULT);
  expect(post(calls, "result")).toHaveLength(1);
  expect(post(calls, "result")[0].args).toEqual({ run: id });
});

// Guards: a person who is refused sees the host's code and sentence. Bug that
// fails it: a refusal hanging forever.
test("a refused run rejects with the host's code and message", async () => {
  const { use, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.run = { ok: false, code: "unpinned_script", message: "m" };
  const full = await use("full-access");

  const error = await full.run("git", ["status"]).catch((e) => e);
  expect(error.name).toBe("AppError");
  expect(error.code).toBe("unpinned_script");
  expect(error.message).toBe("m");
});

// Guards: a page that lost the stream still gets the run's result. Bug that
// fails it: a reconnect losing the run.
test("a lost stream reopens and still delivers the result", async () => {
  jest.useFakeTimers();
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.run = { ok: true, value: { run: "x", pid: 5 } };
  host.answer.result = { ok: true, value: RESULT };
  const full = await use("full-access");

  const done = full.run("git", ["status"]);
  await jest.advanceTimersByTimeAsync(10);
  expect(post(calls, "run")).toHaveLength(1);

  host.close();
  await jest.advanceTimersByTimeAsync(50);
  expect(host.events).toHaveLength(1);
  expect(post(calls, "result")).toHaveLength(0);

  await jest.advanceTimersByTimeAsync(300);
  expect(host.events).toHaveLength(2);
  await expect(done).resolves.toEqual(RESULT);
  expect(post(calls, "result")).toHaveLength(1);
});

// Guards: a run whose question is still open on the host is not ended by a drop.
// Bug that fails it: a run ended as host-gone while the question is still open.
test("a drop while the run waits for the person does not end it", async () => {
  jest.useFakeTimers();
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  let release;
  host.answer.run = (args) => new Promise((resolve) => { release = () => resolve({ ok: true, value: { run: args.id, pid: 5 } }); });
  host.answer.result = { ok: true, value: RESULT };
  const full = await use("full-access");

  let settled = false;
  const done = full.run("git", ["status"]);
  done.then(() => { settled = true; }, () => { settled = true; });
  await jest.advanceTimersByTimeAsync(10);
  expect(post(calls, "run")).toHaveLength(1);

  host.close();
  await jest.advanceTimersByTimeAsync(300);
  expect(host.events).toHaveLength(2);
  expect(post(calls, "result")).toHaveLength(0);
  expect(settled).toBe(false);

  release();
  await jest.advanceTimersByTimeAsync(10);
  expect(post(calls, "result")).toHaveLength(1);
  await expect(done).resolves.toEqual(RESULT);
});

// Guards: a command the host refused before it started ends with the host's own
// words, not as a stopped run. Bug that fails it: a never-started command
// resolving as stopped.
test("a command that never started rejects with the run call's answer", async () => {
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  let release;
  host.answer.run = (args) => new Promise((resolve) => {
    release = () => resolve({ ok: false, code: "invalid", message: "No command named npm." });
  });
  const full = await use("full-access");

  const done = full.run("npm", ["i"]);
  await waitFor(() => post(calls, "run").length === 1);
  const id = post(calls, "run")[0].args.id;

  host.send({ type: "exit", run: id, exitCode: null, end: "stopped", code: "invalid" });
  await flush();
  release();

  const error = await done.catch((e) => e);
  expect(error.code).toBe("invalid");
  expect(error.message).toBe("No command named npm.");
  expect(post(calls, "result")).toHaveLength(0);
});

// Guards: a second run does not stack another question on the host. Bug that
// fails it: runs waiting on one question filling the browser's connections.
test("only one run call is open at a time", async () => {
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  let release;
  host.answer.run = (args) => (args.command === "git"
    ? new Promise((resolve) => { release = () => resolve({ ok: true, value: { run: args.id, pid: 1 } }); })
    : { ok: true, value: { run: args.id, pid: 2 } });
  const full = await use("full-access");

  const one = full.run("git", ["log"]);
  const two = full.run("npm", ["test"]);
  await waitFor(() => post(calls, "run").length === 1);
  await flush();
  expect(post(calls, "run")).toHaveLength(1);

  release();
  await waitFor(() => post(calls, "run").length === 2);
  expect(post(calls, "run")[1].args.command).toBe("npm");

  for (const id of [post(calls, "run")[0].args.id, post(calls, "run")[1].args.id]) {
    host.current.send({ type: "exit", run: id, exitCode: 0, end: "exit" });
  }
  await one.catch(() => {});
  await two.catch(() => {});
});

// Guards: a page whose HTML Clay quit ends its run with what it printed instead
// of waiting forever. Bug that fails it: a page waiting forever after quit.
test("when HTML Clay is gone the run ends as host-gone with what it printed", async () => {
  jest.useFakeTimers();
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.run = { ok: true, value: { run: "x", pid: 5 } };
  const full = await use("full-access");

  const done = full.run("tail", ["-f", "log"]);
  await jest.advanceTimersByTimeAsync(10);
  const id = post(calls, "run")[0].args.id;
  host.send({ type: "stdout", run: id, data: "partial" });
  await jest.advanceTimersByTimeAsync(10);

  host.fail = true;
  host.close();
  await jest.advanceTimersByTimeAsync(30000);

  await expect(done).resolves.toEqual({ exitCode: null, stdout: "partial", stderr: "", end: "host-gone" });
});

// Guards: Stop in the page ends the command on the host. Bug that fails it:
// aborting the signal sending nothing.
test("aborting the signal sends kill for that run", async () => {
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.run = { ok: true, value: { run: "x", pid: 5 } };
  const full = await use("full-access");

  const ac = new AbortController();
  full.run("sleep", ["10"], { signal: ac.signal });
  await waitFor(() => post(calls, "run").length === 1);
  const id = post(calls, "run")[0].args.id;

  ac.abort();
  await waitFor(() => post(calls, "kill").length === 1);
  expect(post(calls, "kill")[0].args).toEqual({ run: id });
});

// Guards: a page that was reopened can list, stop and follow the commands it
// started, and waiting works even though the old stream is gone. Bug that fails
// it: a reopened page unable to see or stop what it started, or waiting forever
// on a closed stream.
test("running lists the page's runs and wait follows one", async () => {
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.running = {
    ok: true,
    value: [{ run: "r1", command: "git status", started: "2026-01-01T00:00:00Z", pid: 42, stdout: "early", stderr: "" }],
  };
  let ended = false;
  host.answer.result = () => (ended ? { ok: true, value: RESULT } : { ok: false, code: "running" });
  const full = await use("full-access");

  const list = await full.running();
  expect(list).toHaveLength(1);
  const item = list[0];
  expect(Object.isFrozen(item)).toBe(true);
  expect([item.run, item.command, item.started, item.pid, item.stdout, item.stderr]).toEqual([
    "r1", "git status", "2026-01-01T00:00:00Z", 42, "early", "",
  ]);

  await item.stop();
  expect(post(calls, "kill")[0].args).toEqual({ run: "r1" });

  host.close();
  await flush();

  const heard = [];
  const waiting = item.wait({ onStdout: (data) => heard.push(data) });
  await waitFor(() => host.events.length === 2);
  expect(host.events[1].url).toBe(EVENTS_URL);

  host.send({ type: "stdout", run: "r1", data: "late" });
  await waitFor(() => heard.length === 1);
  expect(heard).toEqual(["late"]);

  ended = true;
  host.send({ type: "exit", run: "r1", exitCode: 0, end: "exit" });
  await expect(waiting).resolves.toEqual(RESULT);
});

// Guards: an app window keeps today's bridge and never opens a page stream. Bug
// that fails it: an app window routed through the tab path.
test("an app window keeps its own bridge", async () => {
  window.webkit = { messageHandlers: { clay: { postMessage: jest.fn(async () => ({ ok: true })) } } };
  const { use, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;

  const full = await use("full-access");
  expect(typeof full.readText).toBe("function");
  expect(host.events).toHaveLength(0);
});
