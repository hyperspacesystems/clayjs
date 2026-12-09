import { jest } from "@jest/globals";

let wire;
let resetHostMeta;
let sockets;
let requests;

class ContractEventSource {
  constructor(url) {
    this.url = url;
    this.closed = false;
    sockets.push(this);
    Promise.resolve().then(() => this.onopen && this.onopen());
  }

  close() {
    this.closed = true;
  }
}

function installHost({ extensions = ["wire"] } = {}) {
  global.fetch = jest.fn(async (url, init = {}) => {
    if (String(url).includes("/_/meta")) {
      return {
        ok: true,
        text: async () => JSON.stringify({ spec: 1, extensions, document: {} }),
      };
    }
    requests.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ delivered: 1 }) };
  });
}

function deliver(data) {
  sockets[0].onmessage({ data: JSON.stringify(data) });
}

const settle = () => jest.advanceTimersByTimeAsync(1);

beforeAll(async () => {
  sockets = [];
  requests = [];
  global.EventSource = ContractEventSource;
  window.EventSource = ContractEventSource;
  ({ wire } = await import("../../src/plugins/wire.js"));
  ({ resetHostMeta } = await import("../../src/core/host-meta.js"));
});

beforeEach(() => {
  jest.useFakeTimers();
  sockets = [];
  requests = [];
  resetHostMeta();
  installHost();
});

afterEach(async () => {
  for (const rec of wire.list()) wire.cancel(rec.id);
  await settle();
  jest.useRealTimers();
});

test("success maps progress and the exact result value", async () => {
  const statuses = [];
  const handle = wire.send({ query: "clay" }, {
    id: "contract-success",
    helper: "search",
    onStatus: (status) => statuses.push(status),
  });
  await settle();

  deliver({
    type: "wire/ack",
    id: handle.id,
    payload: { mode: "jsonl", budgetMs: 300000 },
  });
  deliver({
    type: "wire/status",
    id: handle.id,
    text: "Scanning",
    payload: { progress: { completed: 1, total: 2 } },
  });
  deliver({ type: "wire/done", id: handle.id, payload: { answer: 42 } });

  expect(statuses).toEqual([{ text: "Scanning", progress: { completed: 1, total: 2 } }]);
  await expect(handle.done).resolves.toMatchObject({
    state: "done",
    helper: "search",
    result: { answer: 42 },
    error: null,
  });
});

test("a missing named program reports its name without asking for an agent", async () => {
  global.fetch = jest.fn(async (url) => String(url).includes("/_/meta")
    ? { ok: true, text: async () => JSON.stringify({ spec: 1, extensions: ["wire"] }) }
    : { ok: true, status: 200, json: async () => ({ delivered: 0 }) });

  const handle = wire.send({ op: "state" }, { id: "missing-program", helper: "bluesky-studio", document: "none" });
  await settle();

  await expect(handle.done).resolves.toMatchObject({
    state: "error",
    error: 'The local program "bluesky-studio" is not connected to this file.',
  });
});

test.each([
  ["crash after result", "helper_crashed"],
  ["malformed output", "helper_bad_output"],
  ["oversized output", "helper_result_too_large"],
])("%s is delivered as a host failure, never as success", async (_, code) => {
  const handle = wire.send({}, { id: `contract-${code}`, helper: "search" });
  await settle();
  deliver({
    type: "wire/error",
    id: handle.id,
    text: `host rejected ${code}`,
    payload: { source: "host", code, details: { field: "record" } },
  });

  await expect(handle.done).resolves.toMatchObject({
    state: "error",
    result: null,
    errorCode: code,
    errorDetails: { field: "record" },
    errorSource: "host",
  });
});

test("a silent result after 120 seconds uses virtual time and still succeeds", async () => {
  const handle = wire.send({}, { id: "contract-silent", helper: "search" });
  await settle();
  deliver({
    type: "wire/ack",
    id: handle.id,
    payload: { mode: "jsonl", budgetMs: 300000 },
  });

  await jest.advanceTimersByTimeAsync(150000);
  expect(handle.state).toBe("acked");
  deliver({ type: "wire/done", id: handle.id, payload: { quiet: true } });

  await expect(handle.done).resolves.toMatchObject({
    state: "done",
    result: { quiet: true },
  });
});

// Guards: a live-session turn ack announcing a 15-minute budget stays open past
// the 2-minute raw silence timer instead of failing early and stranding the host slot.
// Bug that fails it: honoring budgetMs only when payload.mode === "jsonl".
test("a session-mode ack honors its announced budget past 2 minutes of silence", async () => {
  const handle = wire.send({ op: "session-turn" }, { id: "contract-session-budget", helper: "ai-edit" });
  await settle();
  deliver({
    type: "wire/ack",
    id: handle.id,
    payload: { mode: "session", budgetMs: 900000 },
  });
  deliver({
    type: "wire/status",
    id: handle.id,
    text: "Sent to Claude Code · Waiting for edits",
  });

  await jest.advanceTimersByTimeAsync(180000);
  expect(handle.state).toBe("acked");
  deliver({ type: "wire/done", id: handle.id, payload: { mode: "session", turnId: "t-1" } });

  await expect(handle.done).resolves.toMatchObject({
    state: "done",
    result: { mode: "session", turnId: "t-1" },
  });
});

test("an explicit null result is present and successful", async () => {
  const handle = wire.send({}, { id: "contract-null", helper: "search" });
  await settle();
  deliver({ type: "wire/done", id: handle.id, payload: null });

  await expect(handle.done).resolves.toMatchObject({
    state: "done",
    result: null,
    error: null,
  });
});

test("an old page script on the updated runtime keeps the external raw handler contract", async () => {
  const handle = wire.send({ task: "edit" }, { id: "contract-old-page" });
  await settle();

  expect(requests).toEqual([{
    type: "wire/request",
    id: handle.id,
    payload: { task: "edit" },
  }]);
  deliver({ type: "wire/ack", id: handle.id });
  deliver({ type: "wire/status", id: handle.id, text: "editing" });
  deliver({ type: "wire/done", id: handle.id });

  expect(handle.state).toBe("landing");
  expect(wire.get(handle.id)).toMatchObject({ text: "editing", result: null });
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk" } }));
  await expect(handle.done).resolves.toMatchObject({ state: "done", result: null });
});

test("a new helper page detects an old runtime before sending", () => {
  const oldRuntime = { send: jest.fn() };
  const sendFromHelperPage = (runtime) => {
    if (!runtime || typeof runtime.helpers !== "function") return "unsupported";
    runtime.send({}, { helper: "search" });
    return "sent";
  };

  expect(sendFromHelperPage(oldRuntime)).toBe("unsupported");
  expect(oldRuntime.send).not.toHaveBeenCalled();
  expect(typeof wire.helpers).toBe("function");
});
