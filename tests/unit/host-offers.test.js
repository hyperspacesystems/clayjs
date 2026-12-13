import { jest } from "@jest/globals";

/**
 * The offer an edit session gets beyond the page's own plugin list: a host that lists
 * an ai-edit helper (and the wire extension) has wire and ai-edit loaded after boot's
 * late tail. Discovery is the only input, so the test stubs it.
 */

const hostMeta = jest.fn();
jest.unstable_mockModule("../../src/core/host-meta.js", () => ({ hostMeta, hostMetaOutcome: () => "ok" }));

const WIRE_LISTED = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "ai-edit", state: "ready" }] } };
const HELPER_NO_WIRE = { spec: 1, extensions: [], document: { helpers: [{ name: "ai-edit", state: "ready" }] } };
const NO_HELPER = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "search", state: "ready" }] } };

const params = (query = "") => new URLSearchParams(query);

const load = async () => {
  jest.resetModules();
  return import("../../src/core/host-offers.js");
};

beforeEach(() => {
  hostMeta.mockReset();
  window.clay = {};
});

afterEach(() => {
  delete window.clay;
});

test("a host that lists no ai-edit helper is offered nothing", async () => {
  hostMeta.mockResolvedValue(NO_HELPER);
  const { offeredPlugins } = await load();

  expect(await offeredPlugins(params(""))).toBeNull();
});

test("a host that lists the helper without the wire extension is offered nothing", async () => {
  hostMeta.mockResolvedValue(HELPER_NO_WIRE);
  const { offeredPlugins } = await load();

  expect(await offeredPlugins(params(""))).toBeNull();
});

test("a page that excludes the wire or ai-edit is offered nothing", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offeredPlugins } = await load();

  expect(await offeredPlugins(params("exclude=wire"))).toBeNull();
  expect(await offeredPlugins(params("exclude=ai-edit,people"))).toBeNull();
  expect(await offeredPlugins(params("exclude=people"))).not.toBeNull();
});

test("a host that lists a ready ai-edit helper offers a step that loads both plugins", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offeredPlugins } = await load();

  const step = await offeredPlugins(params(""));
  expect(typeof step).toBe("function");

  const loadLate = jest.fn(async () => {});
  await step(loadLate, true);

  expect(loadLate).toHaveBeenCalledTimes(1);
  expect(loadLate).toHaveBeenCalledWith(["plugins/wire.js", "plugins/ai-edit.js"], true);
});

test("a page that already names the wire is offered only the ai-edit", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  window.clay.wire = {};
  const { offeredPlugins } = await load();

  const step = await offeredPlugins(params(""));
  const loadLate = jest.fn(async () => {});
  await step(loadLate, true);

  expect(loadLate).toHaveBeenCalledWith(["plugins/ai-edit.js"], true);
});

test("a page that already has both loads nothing", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  window.clay.wire = {};
  window.clay.aiEdit = {};
  const { offeredPlugins } = await load();

  const step = await offeredPlugins(params(""));
  const loadLate = jest.fn(async () => {});
  await step(loadLate, true);

  expect(loadLate).not.toHaveBeenCalled();
});
