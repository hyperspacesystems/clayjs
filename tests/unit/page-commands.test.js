import { jest } from "@jest/globals";
import { TextEncoder, TextDecoder } from "node:util";

globalThis.TextEncoder ??= TextEncoder;
globalThis.TextDecoder ??= TextDecoder;

// Scenario: `await clay.use("full-access")` in a browser tab of a page Hyperclay Desktop
// serves gives run(command, args, opts), running() and the file methods. Each
// call is a short POST to the URL the host named; every run of the page hears its
// output on one event stream per tab, which reopens after a drop.
// These tests stand in for Hyperclay Desktop.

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
// and the person allows it. Bug that fails it: commands offered with no host
// behind them, a post on another origin taken, or a refusal ignored.
test("full-access in a tab is the commands object exactly when the host offers commands", async () => {
  const offered = await freshCommands(offeredMeta());
  reset = offered.reset;
  const full = await offered.use("full-access");

  expect(Object.isFrozen(full)).toBe(true);
  expect([typeof full.run, typeof full.running]).toEqual(["function", "function"]);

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

// Guards: a page whose Hyperclay Desktop quit ends its run with what it printed instead
// of waiting forever. Bug that fails it: a page waiting forever after quit.
test("when Hyperclay Desktop is gone the run ends as host-gone with what it printed", async () => {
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

// Guards: a tab reads and writes files with the calls an app window has, one at a
// time, and a file call waiting for the person's answer never holds up a run or a
// kill. Bug that fails it: a call posted under another name or without its path,
// bytes sent as they are, a relative path posted, or file calls sharing the slot
// runs wait in.
test("a tab's file methods post each call with its path, one at a time and beside a run", async () => {
  const { use, calls, host, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  host.answer.use = { ok: true, value: { files: true, running: true } };
  host.answer.readText = { ok: true, value: "# today" };
  host.answer.readBytes = { ok: true, value: "AAH+/wo=" };
  const full = await use("full-access");

  expect(await full.readText("/Users/name/today.md")).toBe("# today");
  expect(post(calls, "readText")[0].args).toEqual({ path: "/Users/name/today.md" });
  expect(Array.from(await full.readBytes("C:\\notes\\a.bin"))).toEqual([0, 1, 254, 255, 10]);
  expect(await full.writeText("/Users/name/today.md", 5)).toBeUndefined();
  expect(post(calls, "writeText")[0].args).toEqual({ path: "/Users/name/today.md", text: "5" });
  await full.writeBytes("/Users/name/a.bin", new Uint8Array([0, 1, 254, 255, 10]));
  expect(post(calls, "writeBytes")[0].args).toEqual({ path: "/Users/name/a.bin", bytes: "AAH+/wo=" });
  for (const method of ["list", "stat", "mkdir", "remove"]) {
    await full[method]("/Users/name/notes");
    expect(post(calls, method)[0].args).toEqual({ path: "/Users/name/notes" });
  }
  expect(() => full.readText("today.md")).toThrow(TypeError);
  expect(post(calls, "readText")).toHaveLength(1);

  let allow;
  host.answer.list = () => new Promise((resolve) => { allow = () => resolve({ ok: true, value: [] }); });
  host.answer.run = (args) => ({ ok: true, value: { run: args.id, pid: 1 } });
  const first = full.list("/Users/name/a");
  const second = full.list("/Users/name/b");
  const run = full.run("git", ["status"]);
  await waitFor(() => post(calls, "run").length === 1);
  expect(post(calls, "list").map((c) => c.args.path)).toEqual(["/Users/name/notes", "/Users/name/a"]);
  allow();
  expect(await first).toEqual([]);
  await waitFor(() => post(calls, "list").length === 3);
  allow();
  await second;
  host.answer.result = { ok: true, value: RESULT };
  host.send({ type: "exit", run: post(calls, "run")[0].args.id, exitCode: 0, end: "exit" });
  await run;
});

// Guards: on a Hyperclay Desktop that gives a tab commands only, a file method says so
// with a code the page can check, and commands keep working. Bug that fails it:
// the methods missing, so the page stops on a TypeError, or a call posted that
// the host answers with a code about something else.
test("on an older Hyperclay Desktop a tab's file methods reject as unavailable", async () => {
  const { use, calls, reset: resetPage } = await freshCommands(offeredMeta());
  reset = resetPage;
  const full = await use("full-access");

  await expect(full.readText("/Users/name/today.md")).rejects.toMatchObject({ name: "AppError", code: "unavailable" });
  await expect(full.writeText("/Users/name/today.md", "x")).rejects.toMatchObject({ code: "unavailable" });
  expect(calls.map((c) => c.method)).toEqual(["use"]);
  expect(await full.running()).toEqual([]);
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
