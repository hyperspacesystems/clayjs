import { jest } from "@jest/globals";

// Scenario: `clay.use(name)` is the one door a page knocks on for a host feature.
// It answers with the feature or null, never an error, and an app power answers
// null until the bridge that can actually grant it exists.

async function freshUse(extensions = []) {
  jest.resetModules();
  global.fetch = jest.fn(async () => ({
    ok: true,
    text: async () => JSON.stringify({ spec: 1, extensions }),
  }));
  return import("../../src/core/use.js");
}

const APP_POWERS = [
  "app", "ai", "notifications", "clipboard", "shortcuts",
  "menu-bar", "always-on-top", "files", "full-access",
];

const EVERYTHING = [
  ...APP_POWERS,
  "wire", "ai-edit", "data-read", "data-write", "live-room", "ordered-room",
];

beforeEach(() => {
  window.clay = {};
});

test("every app power is null in a tab, without a warning", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { use } = await freshUse(EVERYTHING);
    window.clay = {
      wire: { send: () => {} },
      aiEdit: {},
      readData: () => {},
      writeData: () => {},
      liveRoom: {},
    };

    for (const name of APP_POWERS) {
      expect([name, await use(name)]).toEqual([name, null]);
    }
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

test("an unknown name resolves null and warns once", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { use } = await freshUse([]);
    expect(await use("nope")).toBeNull();
    expect(await use("nope")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

// Guards: a page in a browser tab whose clay.use("full-access") the host
// offered and then refused reads why in the console, once. Bug that fails it:
// tabCommands swallowing the refusal (before A1). The first test in this file
// keeps a tab the host offers nothing silent.
test("full access refused in a tab warns once with the host's code and sentence", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    jest.resetModules();
    const meta = { spec: 1, extensions: [], document: { actions: { commands: { post: location.origin + "/_/page-call/tok" } } } };
    global.fetch = jest.fn(async (url) => {
      if (String(url).includes("/_/meta")) return { ok: true, text: async () => JSON.stringify(meta) };
      return { ok: true, json: async () => ({ ok: false, code: "never", message: "The person said never." }) };
    });
    const { use } = await import("../../src/core/use.js");
    expect(await use("full-access")).toBeNull();
    expect(await use("full-access")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("never");
    expect(warn.mock.calls[0][0]).toContain("The person said never.");
  } finally {
    warn.mockRestore();
  }
});

test("data offers read and write when the host announces both", async () => {
  const { use } = await freshUse(["data-read", "data-write"]);
  const read = () => "r";
  const write = () => "w";
  window.clay = { readData: read, writeData: write };

  const data = await use("data");
  expect(Object.isFrozen(data)).toBe(true);
  expect(data.read).toBe(read);
  expect(data.write).toBe(write);
});

test("data without data-write offers read only, and nothing without data-read", async () => {
  const read = () => "r";
  window.clay = { readData: read, writeData: () => "w" };

  const readOnly = await freshUse(["data-read"]);
  const data = await readOnly.use("data");
  expect(data.read).toBe(read);
  expect("write" in data).toBe(false);

  const none = await freshUse([]);
  expect(await none.use("data")).toBeNull();
});

test("wire is null unless the host lists it", async () => {
  const marker = { send: () => {} };
  window.clay = { wire: marker };

  const off = await freshUse([]);
  expect(await off.use("wire")).toBeNull();

  const on = await freshUse(["wire"]);
  expect(await on.use("wire")).toBe(marker);
});

// Guards: a page that checks clay.use("live-room") before showing its shared
// room never gets one on a host that cannot carry it. Bug that fails it:
// returning clay.liveRoom before asking the host.
test("live-room is null on a host without ordered rooms, even with the plugin loaded", async () => {
  const room = {};
  const without = await freshUse([]);
  window.clay = { liveRoom: room };
  expect(await without.use("live-room")).toBeNull();

  const withRooms = await freshUse(["ordered-room"]);
  window.clay = { liveRoom: room };
  expect(await withRooms.use("live-room")).toBe(room);
});

// A fresh clay.use whose host advertises the given `document.actions` block.
async function freshUseWithActions(actions) {
  jest.resetModules();
  const meta = actions === undefined
    ? { spec: 1, extensions: [] }
    : { spec: 1, extensions: [], document: { actions } };
  global.fetch = jest.fn(async () => ({
    ok: true,
    text: async () => JSON.stringify(meta),
  }));
  return import("../../src/core/use.js");
}

// Guards: a page that offers "Ask the agent" only when clay.use("agent") is
// non-null stays quiet on a host that advertises no agent action. Bug that fails
// it: warning about an unknown feature, or answering with a stub the page would
// call and fail on.
test("agent is null without a warning when the host names no agent action", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const none = await freshUseWithActions(undefined);
    expect(await none.use("agent")).toBeNull();

    const other = await freshUseWithActions({ open: { post: location.origin + "/_/open/tok" } });
    expect(await other.use("agent")).toBeNull();

    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

// Guards: a host cannot point the page at another origin to carry the notice.
// Bug that fails it: handing back a handle for a cross-origin post URL.
test("agent is null when the agent action posts to another origin", async () => {
  const { use } = await freshUseWithActions({
    agent: { post: "http://elsewhere.localhost:1/_/agent/tok", label: "Claude Code" },
  });
  expect(await use("agent")).toBeNull();
});

// Guards: a bound page gets exactly a way to notify, named for the agent that
// holds the session, and no way to enumerate sessions. Bug that fails it:
// exposing a list of sessions, or dropping the host's label.
test("agent offers notify, bound and the host's label, with no list", async () => {
  const { use } = await freshUseWithActions({
    agent: { post: location.origin + "/_/agent/tok", label: "Claude Code" },
  });
  const agent = await use("agent");

  expect(Object.isFrozen(agent)).toBe(true);
  expect(agent.available).toBe(true);
  expect(agent.bound).toBe(true);
  expect(agent.label).toBe("Claude Code");
  expect(typeof agent.notify).toBe("function");
  expect("list" in agent).toBe(false);
});

// Guards: a page opened before Hyperclay Desktop uploads the link still finds the agent
// action, because the boot answer is asked again. Bug that fails it: a memoized
// host answer with no agent action kept for the whole page.
test("agent is found when the link appears after the page booted", async () => {
  jest.resetModules();
  const boot = { spec: 1, extensions: [] };
  const linked = {
    spec: 1,
    extensions: [],
    document: { actions: { agent: { post: location.origin + "/_/agent/tok", label: "Claude Code" } } },
  };
  let calls = 0;
  global.fetch = jest.fn(async () => {
    calls += 1;
    return { ok: true, text: async () => JSON.stringify(calls === 1 ? boot : linked) };
  });
  const { hostMeta } = await import("../../src/core/host-meta.js");
  await hostMeta();
  const { use } = await import("../../src/core/use.js");

  const agent = await use("agent");

  expect(agent && agent.bound).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test("agent is still null after asking again when the host never names it", async () => {
  const { use } = await freshUseWithActions({ open: { post: location.origin + "/_/open/tok" } });
  expect(await use("agent")).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(2);
});
