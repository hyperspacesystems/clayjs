import { jest } from "@jest/globals";
import { $ } from "./helpers/editor-ui.js";

/**
 * An edit session does not have to name the AI editing tool: when the host lists an
 * ai-edit helper in its metadata answer, the loader folds wire and ai-edit into the
 * plans it booted with — this boot's plan on an edit boot, a live switch's edit plan
 * otherwise — so the menu, a live entry and its exit all see them. A page that
 * excludes either keeps its choice, and a reader's view mode loads and asks nothing.
 */

const HOST = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "ai-edit", state: "ready" }] } };
const NO_HELPER = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "search", state: "ready" }] } };

const metaRequests = (requests) => requests.filter((r) => new URL(r.href).pathname === "/_/meta");

const waitFor = async (predicate, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return predicate();
};

const clearRoot = () => {
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (attribute) => attribute.name)) root.removeAttribute(name);
};

async function boot(mode, query, meta = HOST, { liveSwitch = false, owner = false, metaDelay = 0 } = {}) {
  jest.resetModules();
  clearRoot();
  document.documentElement.innerHTML = '<head><title>Document</title></head><body><article class="blockeditor" clay="freeze" data-blockeditor="1"><p data-id="p1">Hi</p></article></body>';
  if (liveSwitch) document.documentElement.setAttribute("clay-mode-switch", "live");
  document.cookie = "isAdminOfCurrentResource=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  if (owner) document.cookie = "isAdminOfCurrentResource=true; path=/";
  window.clay = {};
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  if (mode === "edit") window.clayEditMode = true;
  else if (!owner) window.clayEditMode = false;
  globalThis.EventSource = class extends EventTarget {
    static CONNECTING = 0;
    static CLOSED = 2;
    readyState = 0;
    close() { this.readyState = 2; }
  };
  const requests = [];
  globalThis.fetch = jest.fn(async (input) => {
    requests.push({ href: String(input) });
    if (metaDelay) await new Promise((r) => setTimeout(r, metaDelay));
    return {
      ok: true,
      status: 200,
      json: async () => meta,
      text: async () => JSON.stringify(meta),
      headers: { get: () => null },
    };
  });
  await import("../../src/core/host-meta.js");
  const { boot } = await import("../../src/loader.js");
  await boot("https://clayjs.com/v1", new URLSearchParams(query), () => {});
  for (let i = 0; i < 20; i++) await Promise.resolve();
  return { requests };
}

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 50));
  delete window.clay;
  delete window.clayEditMode;
  document.cookie = "isAdminOfCurrentResource=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
});

test("an edit-mode boot whose host lists an ai-edit helper loads and names the wire and ai-edit", async () => {
  await boot("edit", "");

  const loaded = await waitFor(() => window.clay.aiEdit !== undefined);
  expect(loaded).toBe(true);
  expect(window.clay.aiEdit).toBeDefined();
  expect(window.clay.wire).toBeDefined();
  expect(window.clay.plugins).toContain("ai-edit");
  expect(window.clay.plugins).toContain("wire");
  expect(window.clay.editPlugins).toContain("ai-edit");
});

test("an edit-mode boot whose host lists no ai-edit helper loads nothing", async () => {
  await boot("edit", "", NO_HELPER);

  expect(await waitFor(() => window.clay.aiEdit !== undefined, 300)).toBe(false);
  expect(window.clay.aiEdit).toBeUndefined();
});

test("excluding ai-edit keeps the page's choice even when the host offers it", async () => {
  await boot("edit", "exclude=ai-edit");

  expect(await waitFor(() => window.clay.aiEdit !== undefined, 300)).toBe(false);
  expect(window.clay.aiEdit).toBeUndefined();
});

test("a view-mode boot asks the host nothing and loads nothing", async () => {
  const { requests } = await boot("view", "");

  expect(await waitFor(() => window.clay.aiEdit !== undefined, 300)).toBe(false);
  expect(window.clay.aiEdit).toBeUndefined();
  expect(window.clay.wire).toBeUndefined();
  expect(metaRequests(requests)).toEqual([]);
});

test("an edit boot's menu adds Ask AI when the offer is announced after it mounts", async () => {
  await boot("edit", "plugins=menu", HOST, { metaDelay: 15 });

  expect(await waitFor(() => window.clay.menu !== undefined, 3000)).toBe(true);
  expect(window.clay.editPlugins).toContain("ai-edit");
  expect(await waitFor(() => $('[role="menuitem"][data-menu-id="clay.ai"]', "menu"), 3000)).toBe(true);
});

test("an edit boot that leaves for view before the host answers loads nothing, and the next entry loads ai-edit", async () => {
  await boot("edit", "", HOST, { liveSwitch: true, metaDelay: 400 });

  expect(window.clay.mode).toBe("edit");
  const left = await window.clay.setMode("view");
  expect(left.ok).toBe(true);
  expect(window.clay.mode).toBe("view");

  // The host answers after the exit: the offer fills the edit plan the next entry loads.
  expect(await waitFor(() => window.clay.editPlugins?.includes("ai-edit"), 3000)).toBe(true);
  expect(window.clay.wire).toBeUndefined();
  expect(window.clay.aiEdit).toBeUndefined();
  expect(window.clay.plugins).not.toContain("wire");
  expect(window.clay.plugins).not.toContain("ai-edit");

  const entered = await window.clay.setMode("edit");
  expect(entered.ok).toBe(true);

  expect(await waitFor(() => window.clay.aiEdit !== undefined, 3000)).toBe(true);
  expect(window.clay.wire).toBeDefined();
});

test("a live-switch page an owner opens in view offers ai-edit to the edit plan and loads it on the switch", async () => {
  await boot("view", "", HOST, { liveSwitch: true, owner: true });

  expect(window.clay.mode).toBe("view");
  expect(window.clay.canEdit).toBe(true);
  expect(await waitFor(() => window.clay.editPlugins?.includes("ai-edit"), 3000)).toBe(true);
  expect(window.clay.wire).toBeUndefined();

  await window.clay.setMode("edit");

  expect(await waitFor(() => window.clay.aiEdit !== undefined, 3000)).toBe(true);
});
