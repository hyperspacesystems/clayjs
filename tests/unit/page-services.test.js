import { jest } from "@jest/globals";
import { TextEncoder, TextDecoder } from "node:util";

globalThis.TextEncoder ??= TextEncoder;
globalThis.TextDecoder ??= TextDecoder;

// Scenario: `await clay.use("service:<slug>")` in a browser tab of a page Hyperclay
// Desktop serves gives a passive handle for an installed headless service, and
// call(op, args, opts) streams progress and one result over a single event
// stream per tab. These tests stand in for Hyperclay Desktop.

const POST_URL = "/_/service-call/tok";
const EVENTS_URL = location.origin + "/_/service-events/tok";
const INFO = { name: "local-search", summary: "Search your files.", ops: ["query", "status"] };

function metaWith(actions) {
  return { spec: 1, extensions: [], document: actions === undefined ? null : { actions } };
}

function offeredMeta(post = location.origin + POST_URL) {
  return metaWith({ services: { post } });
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
// `host.answer[type]` is the reply, or a function of the body that answers later.
async function freshServices(meta) {
  jest.resetModules();
  const calls = [];
  const host = { answer: {}, events: [], log: [], current: null, fail: false };
  const page = await import("../../src/core/page-services.js");
  global.fetch = jest.fn(async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/_/meta")) {
      return { ok: true, text: async () => JSON.stringify(meta) };
    }
    if (host.fail) throw new TypeError("gone");
    if (init.method === "POST") {
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const body = JSON.parse(init.body);
      calls.push({ url: u, type: body.type, body, headers: init.headers, signal: init.signal });
      host.log.push(body.type);
      const answer = host.answer[body.type];
      const replyPromise = typeof answer === "function" ? Promise.resolve(answer(body, init)) : Promise.resolve(answer ?? { ok: true, value: null });
      const reply = init.signal
        ? await new Promise((resolve, reject) => {
            const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
            init.signal.addEventListener("abort", onAbort, { once: true });
            replyPromise.then(
              (v) => {
                init.signal.removeEventListener("abort", onAbort);
                resolve(v);
              },
              (e) => {
                init.signal.removeEventListener("abort", onAbort);
                reject(e);
              },
            );
          })
        : await replyPromise;
      return { ok: true, json: async () => reply };
    }
    host.log.push("events");
    const stream = makeStream();
    init.signal?.addEventListener("abort", () => stream.close(), { once: true });
    host.events.push({ url: u, init, stream });
    host.current = stream;
    stream.send({ type: "hello" });
    return { ok: true, body: { getReader: () => stream.reader } };
  });
  host.send = (line) => host.current.send(line);
  host.close = () => host.current.close();
  const { use } = await import("../../src/core/use.js");
  return { use, calls, host, ServiceError: page.ServiceError, reset: page.resetPageServices };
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

const typed = (calls, type) => calls.filter((c) => c.type === type);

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

// Guards: a page that shows a service UI only when clay.use("service:<slug>")
// is non-null gets a handle exactly when the host can describe the service,
// and asking never opens a stream or asks the person anything. Bug that fails
// it: a passive probe that opens the event stream, a handle for a service that
// is uninstalled or refused, or `clay.use("services")` enumerating services.
test("clay.use(service:<slug>) describes passively and only when the host can", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const offered = await freshServices(offeredMeta());
    reset = offered.reset;
    offered.host.answer.describe = { ok: true, value: INFO };

    const svc = await offered.use("service:local-search");
    expect(Object.isFrozen(svc)).toBe(true);
    expect(Object.keys(svc)).toEqual(["name", "summary", "ops", "call"]);
    expect([svc.name, svc.summary]).toEqual([INFO.name, INFO.summary]);
    expect(svc.ops).toEqual(["query", "status"]);
    expect(Object.isFrozen(svc.ops)).toBe(true);
    expect(offered.calls.map((c) => c.type)).toEqual(["describe"]);
    expect(offered.calls[0].body).toEqual({ type: "describe", service: "local-search" });
    expect(offered.host.events).toHaveLength(0);

    expect(await offered.use("services")).toBeNull();
    expect(await offered.use("service:local-search")).toEqual(expect.anything());

    const absent = await freshServices(metaWith({}));
    reset = absent.reset;
    expect(await absent.use("service:local-search")).toBeNull();

    for (const code of ["service_not_installed", "never", "caller_untrusted"]) {
      const refused = await freshServices(offeredMeta());
      reset = refused.reset;
      refused.host.answer.describe = { ok: false, code };
      expect(await refused.use("service:local-search")).toBeNull();
    }

    const invalid = await freshServices(offeredMeta());
    reset = invalid.reset;
    invalid.host.answer.describe = { ok: true, value: INFO };
    expect(await invalid.use("service:BAD")).toBeNull();
    expect(await invalid.use("service:")).toBeNull();
    expect(invalid.calls).toHaveLength(0);
  } finally {
    warn.mockRestore();
  }
});

// Guards: a tab page whose clay.use("service:<slug>") the host refused reads
// why in the console, once per reason. Bug that fails it: pageService's catch
// swallowing the refusal (before A1).
test("a refused service warns once with the host's code and its docs anchor", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const refused = await freshServices(offeredMeta());
    reset = refused.reset;
    refused.host.answer.describe = { ok: false, code: "caller_untrusted", message: "Only your own files may call services." };
    expect(await refused.use("service:local-search")).toBeNull();
    expect(await refused.use("service:local-search")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('clay.use("service:local-search")');
    expect(warn.mock.calls[0][0]).toContain("caller_untrusted");
    expect(warn.mock.calls[0][0]).toContain("#caller-untrusted");
  } finally {
    warn.mockRestore();
  }
});

// Guards: two services on one page share the tab's one event stream, and a
// call's progress reaches its own onProgress in order before its result. Bug
// that fails it: opening a second stream per service, or losing progress.
test("two services on one page share one stream, and progress arrives in order", async () => {
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = (body) => ({ ok: true, value: { name: body.service, summary: "", ops: ["query"] } });
  host.answer.invoke = { ok: true, value: null };

  const search = await use("service:local-search");
  const notes = await use("service:notes-index");
  const heard = [];
  const first = search.call("query", { q: "hi" }, { onProgress: (data) => heard.push(["search", data]) });
  const second = notes.call("query", { q: "hi" }, { onProgress: (data) => heard.push(["notes", data]) });
  await waitFor(() => typed(calls, "invoke").length === 2);
  await waitFor(() => host.events.length === 1);

  const [a, b] = typed(calls, "invoke").map((c) => c.body);
  expect([a.service, b.service]).toEqual(["local-search", "notes-index"]);
  host.send({ type: "progress", id: a.id, data: { step: 1 } });
  host.send({ type: "progress", id: b.id, data: { step: 1 } });
  host.send({ type: "progress", id: a.id, data: { step: 2 } });
  host.send({ type: "result", id: a.id, ok: true, value: ["one"] });
  host.send({ type: "result", id: b.id, ok: true, value: ["two"] });

  await expect(first).resolves.toEqual(["one"]);
  await expect(second).resolves.toEqual(["two"]);
  expect(heard).toEqual([
    ["search", { step: 1 }],
    ["notes", { step: 1 }],
    ["search", { step: 2 }],
  ]);
  expect(host.events).toHaveLength(1);
  expect(host.events[0].url).toBe(EVENTS_URL);
});

// Guards: a page that calls in a tight loop never holds more than two call
// POSTs, so the save lane and live sync keep their connections. Bug that fails
// it: unbounded concurrent calls starving /_/save.
test("only two call POSTs are open at a time", async () => {
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  const release = [];
  host.answer.invoke = () => new Promise((resolve) => release.push(() => resolve({ ok: true, value: null })));

  const svc = await use("service:local-search");
  const calls3 = [svc.call("query", { q: 1 }), svc.call("query", { q: 2 }), svc.call("query", { q: 3 })];
  await waitFor(() => typed(calls, "invoke").length === 2);
  await flush();
  expect(typed(calls, "invoke")).toHaveLength(2);

  release[0]();
  await waitFor(() => typed(calls, "invoke").length === 3);
  expect(typed(calls, "invoke")[2].body.args).toEqual({ q: 3 });

  release[1]();
  release[2]();
  await waitFor(() => host.events.length === 1);
  for (const c of typed(calls, "invoke")) host.send({ type: "result", id: c.body.id, ok: true, value: c.body.args.q });
  await expect(Promise.all(calls3)).resolves.toEqual([1, 2, 3]);
});

// Guards: Stop in the page cancels the call on the host and ends the promise
// with a ServiceError. Bug that fails it: ignoring the AbortSignal and leaving
// the host running a call nobody wants.
test("aborting the signal sends cancel for that call", async () => {
  const { use, calls, host, ServiceError, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  host.answer.invoke = { ok: true, value: null };
  const svc = await use("service:local-search");

  const ac = new AbortController();
  const done = svc.call("query", { q: "slow" }, { signal: ac.signal });
  await waitFor(() => typed(calls, "invoke").length === 1);
  const id = typed(calls, "invoke")[0].body.id;
  await flush();

  ac.abort();
  await waitFor(() => typed(calls, "cancel").length === 1);
  expect(typed(calls, "cancel")[0].body).toEqual({ type: "cancel", id });

  host.send({ type: "result", id, ok: false, code: "cancelled", message: "The call was cancelled." });
  await expect(done).rejects.toBeInstanceOf(ServiceError);
  await expect(done).rejects.toMatchObject({ code: "cancelled" });
});

// Guards: a call made with an already-aborted signal touches nothing. Bug that
// fails it: an aborted call still waking the service.
test("an already-aborted signal rejects before anything is posted", async () => {
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  const svc = await use("service:local-search");

  const ac = new AbortController();
  ac.abort();
  await expect(svc.call("query", { q: "x" }, { signal: ac.signal })).rejects.toMatchObject({ code: "cancelled" });
  expect(typed(calls, "invoke")).toHaveLength(0);
  expect(host.events).toHaveLength(0);
});

// Guards: a stream that lagged or dropped reopens and recovers the call's
// result instead of leaving the page waiting forever. Bug that fails it:
// hanging after a dropped stream.
test("a lagged stream reconnects and recovers the in-flight call", async () => {
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  host.answer.invoke = { ok: true, value: null };
  const svc = await use("service:local-search");

  const done = svc.call("query", { q: "big" });
  await waitFor(() => typed(calls, "invoke").length === 1);
  const id = typed(calls, "invoke")[0].body.id;

  host.answer.result = { ok: true, value: { hits: 3 } };
  host.send({ type: "lagged" });
  await waitFor(() => host.events.length === 2);
  expect(host.events[1].url).toBe(EVENTS_URL);
  await waitFor(() => typed(calls, "result").length === 1);
  expect(typed(calls, "result")[0].body).toEqual({ type: "result", id });
  await expect(done).resolves.toEqual({ hits: 3 });
});

// Guards: a call still running on the host keeps waiting after a recovery
// question. Bug that fails it: a recovery asking once and giving up.
test("a call still running on the host keeps waiting after a recovery", async () => {
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  host.answer.invoke = { ok: true, value: null };
  const svc = await use("service:local-search");

  const done = svc.call("query");
  await waitFor(() => typed(calls, "invoke").length === 1);
  const id = typed(calls, "invoke")[0].body.id;

  host.answer.result = { ok: false, code: "running" };
  host.close();
  await waitFor(() => host.events.length === 2);
  await waitFor(() => typed(calls, "result").length === 1);
  await flush();
  host.send({ type: "result", id, ok: true, value: "late" });
  await expect(done).resolves.toBe("late");
});

// Guards: a page whose Hyperclay Desktop quit ends its call with a ServiceError instead
// of waiting forever. Bug that fails it: a page waiting forever after quit.
test("when Hyperclay Desktop is gone the call rejects as host_stopped", async () => {
  jest.useFakeTimers();
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  host.answer.invoke = { ok: true, value: null };
  const svc = await use("service:local-search");

  const done = svc.call("query");
  await jest.advanceTimersByTimeAsync(10);
  expect(typed(calls, "invoke")).toHaveLength(1);
  const rejected = expect(done).rejects.toMatchObject({ code: "host_stopped" });

  host.fail = true;
  host.close();
  await jest.advanceTimersByTimeAsync(30000);
  await rejected;
});

// Guards: an installed app window calls a headless service through the launcher
// bridge, and structured progress reaches onProgress as it was sent. Bug that
// fails it: the app bridge coercing progress data to "".
test("an app window calls a service over the launcher bridge", async () => {
  const sent = [];
  const pending = [];
  window.webkit = {
    messageHandlers: {
      clay: {
        postMessage: jest.fn((message) => {
          sent.push(message);
          if (message.cancel) return Promise.resolve({ ok: true });
          if (message.method === "describe") return Promise.resolve({ ok: true, value: INFO });
          if (message.method === "invoke") return new Promise((resolve) => pending.push(resolve));
          return Promise.resolve({ ok: true, value: null });
        }),
      },
    },
  };
  const { use } = await freshServices(offeredMeta());

  const svc = await use("service:local-search");
  expect(Object.isFrozen(svc)).toBe(true);
  expect(svc.ops).toEqual(["query", "status"]);
  expect(sent.map((m) => [m.power, m.method])).toEqual([["service:local-search", "describe"]]);

  const heard = [];
  const answer = svc.call("query", { q: "hi" }, { onProgress: (data) => heard.push(data) });
  await flush();
  const invoke = sent.find((m) => m.method === "invoke");
  expect(invoke).toMatchObject({ power: "service:local-search", method: "invoke", args: { op: "query", args: { q: "hi" } } });

  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id: invoke.id, name: "progress", data: { step: 1 } } }));
  pending[0]({ ok: true, value: { hits: 2 } });
  await expect(answer).resolves.toEqual({ hits: 2 });
  expect(heard).toEqual([{ step: 1 }]);
});

// Guards: an app window sees the host's refusal as a ServiceError a caller can
// branch on, and a power it did not declare is simply null. Bug that fails it:
// bare AppErrors leaking out of service calls.
test("app window service errors are ServiceErrors, and an undeclared service is null", async () => {
  const replies = [];
  window.webkit = {
    messageHandlers: {
      clay: { postMessage: jest.fn(async (message) => replies.shift() ?? { ok: true, value: null }) },
    },
  };
  const { use, ServiceError } = await freshServices(offeredMeta());

  replies.push({ ok: true, value: INFO });
  const svc = await use("service:local-search");
  replies.push({ ok: false, code: "stopped" });
  await expect(svc.call("query")).rejects.toBeInstanceOf(ServiceError);
  replies.push({ ok: false, code: "stopped" });
  await expect(svc.call("query")).rejects.toMatchObject({ code: "cancelled" });
  replies.push({ ok: false, code: "service_not_installed", message: "gone" });
  await expect(svc.call("query")).rejects.toMatchObject({ code: "service_not_installed" });

  replies.push({ ok: false, code: "not_declared" });
  expect(await use("service:notes-index")).toBeNull();
});

// Guards: an idle tab closes its /_/service-events/ stream after calls finish
// so it does not hold an HTTP/1.1 connection open, and reopens cleanly on the
// next call without triggering reconnect/recovery. Bug that fails it: keeping
// the event stream pinned forever after the first service call.
test("idle event stream closes after calls settle and reopens cleanly on the next call", async () => {
  jest.useFakeTimers();
  const { use, calls, host, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  host.answer.invoke = { ok: true, value: null };
  const svc = await use("service:local-search");

  const first = svc.call("query", { q: "a" });
  await jest.advanceTimersByTimeAsync(10);
  expect(host.events).toHaveLength(1);
  const id1 = typed(calls, "invoke")[0].body.id;
  host.send({ type: "result", id: id1, ok: true, value: "one" });
  await expect(first).resolves.toBe("one");

  expect(host.events[0].init.signal.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(5000);
  expect(host.events[0].init.signal.aborted).toBe(true);
  expect(host.events).toHaveLength(1);

  const second = svc.call("query", { q: "b" });
  await jest.advanceTimersByTimeAsync(10);
  expect(host.events).toHaveLength(2);
  expect(typed(calls, "result")).toHaveLength(0);
  const id2 = typed(calls, "invoke")[1].body.id;
  host.send({ type: "result", id: id2, ok: true, value: "two" });
  await expect(second).resolves.toBe("two");
});

// Guards: aborting a queued call never sends its invoke POST, and aborting an
// in-flight invoke POST (e.g. while a permission prompt is open) aborts the
// request and rejects with cancelled instead of host_stopped. Bug that fails
// it: waiting to attach the AbortSignal until after invoke returns.
test("aborting while queued or during an in-flight invoke rejects cancelled cleanly", async () => {
  const { use, calls, host, ServiceError, reset: resetPage } = await freshServices(offeredMeta());
  reset = resetPage;
  host.answer.describe = { ok: true, value: INFO };
  const release = [];
  host.answer.invoke = () => new Promise((resolve) => release.push(() => resolve({ ok: true, value: null })));
  const svc = await use("service:local-search");

  const ac1 = new AbortController();
  const ac3 = new AbortController();
  const p1 = svc.call("query", { q: 1 }, { signal: ac1.signal });
  const p2 = svc.call("query", { q: 2 });
  const p3 = svc.call("query", { q: 3 }, { signal: ac3.signal });
  await waitFor(() => typed(calls, "invoke").length === 2);

  // Abort queued call #3 before it gets a slot.
  ac3.abort();
  await expect(p3).rejects.toBeInstanceOf(ServiceError);
  await expect(p3).rejects.toMatchObject({ code: "cancelled" });
  expect(typed(calls, "invoke")).toHaveLength(2);

  // Abort in-flight invoke POST #1 (simulating modal still open on host).
  ac1.abort();
  await expect(p1).rejects.toMatchObject({ code: "cancelled" });
  expect(typed(calls, "invoke")[0].signal.aborted).toBe(true);

  // Finish call #2 cleanly.
  release[1]();
  await flush();
  host.send({ type: "result", id: typed(calls, "invoke")[1].body.id, ok: true, value: 2 });
  await expect(p2).resolves.toBe(2);
  expect(typed(calls, "invoke")).toHaveLength(2);
});

// Guards: an app window maps launcher host_gone errors to ServiceError("host_stopped")
// so callers can branch on the same error code as browser tabs. Bug that fails
// it: leaking host_gone from app-bridge instead of mapping to host_stopped.
test("app window maps host_gone to ServiceError(host_stopped)", async () => {
  window.webkit = {
    messageHandlers: {
      clay: {
        postMessage: jest.fn((message) => {
          if (message.method === "describe") return Promise.resolve({ ok: true, value: INFO });
          return Promise.reject(new Error("bridge closed"));
        }),
      },
    },
  };
  const { use, ServiceError } = await freshServices(offeredMeta());
  const svc = await use("service:local-search");
  const call = svc.call("query");
  await expect(call).rejects.toBeInstanceOf(ServiceError);
  await expect(call).rejects.toMatchObject({ code: "host_stopped" });
});
