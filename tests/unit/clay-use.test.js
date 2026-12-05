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
