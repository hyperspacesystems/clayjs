import { jest } from "@jest/globals";

/**
 * An edit session does not have to name the AI editing tool: when the host lists an
 * ai-edit helper in its metadata answer, the loader loads the wire and ai-edit after
 * boot's own late tail and names both on clay.plugins. A page that excludes either
 * keeps its choice, and a reader's view mode loads and asks nothing.
 */

const HOST = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "ai-edit", state: "ready" }] } };
const NO_HELPER = { spec: 1, extensions: ["wire"], document: { helpers: [{ name: "search", state: "ready" }] } };

// The first module below hostMeta() in a request's stack, which is its caller.
const callerOf = (stack) =>
  stack.split("\n")
    .map((line) => line.trim())
    .find((line) => /\/src\//.test(line) && !line.includes("core/host-meta.js")) ?? "";

const metaRequests = (requests) => requests.filter((r) => new URL(r.href).pathname === "/_/meta");

const waitFor = async (predicate, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return predicate();
};

async function boot(mode, query, meta = HOST) {
  jest.resetModules();
  document.documentElement.innerHTML = '<head><title>Document</title></head><body><article class="blockeditor" clay="freeze" data-blockeditor="1"><p data-id="p1">Hi</p></article></body>';
  window.clay = {};
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  window.clayEditMode = mode === "edit";
  globalThis.EventSource = class extends EventTarget {
    static CONNECTING = 0;
    static CLOSED = 2;
    readyState = 0;
    close() { this.readyState = 2; }
  };
  const requests = [];
  globalThis.fetch = jest.fn(async (input) => {
    requests.push({ href: String(input), caller: callerOf(new Error().stack) });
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

test("a view-mode boot asks the loader for no host metadata and loads nothing", async () => {
  const { requests } = await boot("view", "");

  expect(await waitFor(() => window.clay.aiEdit !== undefined, 300)).toBe(false);
  expect(window.clay.aiEdit).toBeUndefined();
  expect(metaRequests(requests).filter((r) => r.caller.includes("/src/loader.js:"))).toEqual([]);
});
