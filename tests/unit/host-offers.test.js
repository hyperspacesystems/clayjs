import { jest } from "@jest/globals";

/**
 * The offer an edit session gets beyond the page's own plugin list: a host that lists
 * an ai-edit helper (and the wire extension) offers wire and ai-edit. Discovery is the
 * only input, so the test stubs it; the offer itself only folds names into the plans the
 * caller passes.
 */

const hostMeta = jest.fn();
jest.unstable_mockModule("../../src/core/host-meta.js", () => ({ hostMeta, hostMetaOutcome: () => "ok" }));

const WIRE_LISTED = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "ai-edit", state: "ready" }] } };
const HELPER_NO_WIRE = { spec: 1, extensions: [], document: { helpers: [{ name: "ai-edit", state: "ready" }] } };
const NO_HELPER = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "search", state: "ready" }] } };

const BOTH_PATHS = ["plugins/wire.js", "plugins/ai-edit.js"];
const BOTH_NAMES = ["wire", "ai-edit"];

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

  expect(await offeredPlugins(params(""))).toEqual([]);
});

test("a host that lists the helper without the wire extension is offered nothing", async () => {
  hostMeta.mockResolvedValue(HELPER_NO_WIRE);
  const { offeredPlugins } = await load();

  expect(await offeredPlugins(params(""))).toEqual([]);
});

test("a page that excludes the wire or ai-edit is offered nothing", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offeredPlugins } = await load();

  expect(await offeredPlugins(params("exclude=wire"))).toEqual([]);
  expect(await offeredPlugins(params("exclude=ai-edit,people"))).toEqual([]);
  expect(await offeredPlugins(params("exclude=people"))).toEqual(BOTH_NAMES);
});

test("a host that lists a ready ai-edit helper offers the wire and ai-edit", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offeredPlugins } = await load();

  expect(await offeredPlugins(params(""))).toEqual(BOTH_NAMES);
});

test("an edit boot's offer adds both paths to the editing plan and names both plugins", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offer } = await load();

  const join = await offer(params(""));
  const editing = { plugins: [], late: [] };
  const paths = join(editing, true);

  expect(editing.late).toEqual(BOTH_PATHS);
  expect(window.clay.plugins).toEqual(BOTH_NAMES);
  expect(window.clay.editPlugins).toEqual(BOTH_NAMES);
  expect(paths).toEqual(BOTH_PATHS);
});

test("a path the editing plan already carries is not pushed to its late tail again", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offer } = await load();

  const join = await offer(params(""));
  const editing = { plugins: ["plugins/wire.js"], late: ["plugins/ai-edit.js"] };
  join(editing, false);

  expect(editing.late).toEqual(["plugins/ai-edit.js"]);
  expect(window.clay.editPlugins).toEqual(BOTH_NAMES);
});

test("a wire already attached is not returned for loading again, and neither is an attached ai-edit", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offer } = await load();

  const join = await offer(params(""));
  window.clay.wire = { helpers: () => [] };
  expect(join({ plugins: [], late: [] }, true)).toEqual(["plugins/ai-edit.js"]);

  window.clay.aiEdit = {};
  expect(join({ plugins: [], late: [] }, true)).toEqual([]);
});

test("an offer that is not live fills the editing plan and the edit plan but loads nothing", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  window.clay.plugins = Object.freeze(["menu"]);
  const { offer } = await load();

  const join = await offer(params(""));
  const editing = { plugins: [], late: [] };
  const paths = join(editing, false);

  expect(paths).toEqual([]);
  expect(window.clay.plugins).toEqual(["menu"]);
  expect(editing.late).toEqual(BOTH_PATHS);
  expect(window.clay.editPlugins).toEqual(BOTH_NAMES);
});

test("an offer with no editing plan still names the plugins and returns what to load", async () => {
  hostMeta.mockResolvedValue(WIRE_LISTED);
  const { offer } = await load();

  const join = await offer(params(""));
  const paths = join(null, true);

  expect(paths).toEqual(BOTH_PATHS);
  expect(window.clay.plugins).toEqual(BOTH_NAMES);
  expect(window.clay.editPlugins).toEqual(BOTH_NAMES);
});

test("an offer with nothing to give changes nothing", async () => {
  hostMeta.mockResolvedValue(NO_HELPER);
  const { offer } = await load();

  const join = await offer(params(""));
  const editing = { plugins: [], late: [] };
  const paths = join(editing, true);

  expect(paths).toEqual([]);
  expect(editing).toEqual({ plugins: [], late: [] });
  expect(window.clay.plugins).toBeUndefined();
  expect(window.clay.editPlugins).toBeUndefined();
});
