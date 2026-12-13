import { jest } from "@jest/globals";
import { seedValue } from "../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../src/page/ybind/decode.js";

/**
 * The article is the code of record for a Block page: ClayJS uses the page store
 * only when the code the store would run equals the code the article carries,
 * both before mounting the editor and when restoreArticle writes back to the DOM.
 * Bugs that fail these tests:
 * - skipping storeCodeMatches on mount, so a store-only tool javascript runs;
 * - checking only on mount and not in restoreArticle, so a preserved block's
 *   onerror in the store reaches the live article on dispose;
 * - comparing the whole rendering instead of code parts, so prose or tool state
 *   edits discard the store;
 * - taking any section marked as a tool for one and skipping its body, so a script
 *   in a preserved block's section runs from the store;
 * - judging SapJS directives by the nearest sap-ignore rather than the way
 *   HTML Clay's fingerprint walks (a [sap] root under sap-ignore compiles);
 * - checking a store that joined a room, whose page is newer than the file, so the
 *   mount or restoreArticle drops what the room added.
 */

await jest.unstable_mockModule("../../src/core/host-meta.js", () => ({
  hostMeta: async () => ({ spec: 1, extensions: ["blockeditor"], document: null }),
  hostSupports: async (name) => name === "blockeditor",
  hostMetaOutcome: () => "ok",
  querySaveOutcome: () => null,
  resetHostMeta: () => {},
}));

await jest.unstable_mockModule("../../src/core/save.js", () => ({
  savesAdmitted: () => true,
  savePageForce: async () => ({ ok: true, msgType: "success" }),
  autosaveScheduler: { noteActivity() {} },
  retakeBaselines() {},
  savePage: async () => ({ ok: true, msgType: "success" }),
  savePageThrottled: () => {},
  baselineSettled: () => true,
  isSaveConflicted: () => false,
  autosaveIsSuspended: () => false,
  suspendAutosave: () => {},
  resumeAutosave: () => {},
  holdAllSaves: () => {},
  releaseAllSaves: () => {},
  getLastSavedDirty: () => false,
  setLastSavedBaselines: () => {},
  getLastSavedBytes: () => null,
  claimFailure: () => {},
}));

await jest.unstable_mockModule("../../src/live/local-lane.js", () => ({
  localLaneSupported: () => false,
  localTransport: () => ({}),
}));

window.clayEditMode = true;

const { live, storeOf } = await import("../../src/plugins/live.js");
window.clay = { live };
const { page } = await import("../../src/plugins/page.js");
const projection = await import("../../src/page/save-projection.js");
const { storeCodeMatches } = projection;
// Jest's VM modules refuse two first imports at once that share a module, as
// page.install's import of tools.js and tool-data.js can be; load them first.
await import("../../src/page/tools.js");
await import("../../src/page/tool-data.js");

const clone = (v) => JSON.parse(JSON.stringify(v));
const tagHtml = (value) => `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script>`;
const articleHtml = (value) => {
  const { html, rev } = projection.renderFromTags([JSON.stringify(value)]);
  return `<article data-blockeditor="1" data-rev="${rev}">${html}</article>`;
};

function makeToolArtifact(js) {
  return {
    title: "Counter",
    html: '<div data-out>0</div>',
    css: "",
    javascript: js,
    fallbackHtml: "<p>Counter fallback</p>",
    summary: "Shows a count",
  };
}

function loadStoreAndArticle(storeBlocks, articleBlocks, toolStates = {}) {
  const storeVal = seedValue(storeBlocks);
  const articleVal = seedValue(articleBlocks);
  document.head.innerHTML =
    tagHtml(storeVal) +
    `<script type="application/json" merge="blockeditor.tools" clay="live">${JSON.stringify(toolStates)}</script>`;
  document.body.innerHTML = articleHtml(articleVal);
  if (!storeOf("blockeditor")) live("blockeditor");
  const store = storeOf("blockeditor");
  live("blockeditor").update((data) => {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, clone(storeVal));
  });
  store.confirm(store.mark);
  if (!storeOf("blockeditor.tools")) live("blockeditor.tools");
  const toolsStore = storeOf("blockeditor.tools");
  live("blockeditor.tools").update((data) => {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, clone(toolStates));
  });
  toolsStore.confirm(toolsStore.mark);
  return { storeVal, articleVal, store };
}

afterEach(() => {
  page.dispose();
  delete window.__ranTool;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

test("a store whose tool javascript differs from the article's data-tool copy mounts the article's code and warns once", async () => {
  const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const articleBlocks = [
      { id: "p1", t: "paragraph", text: "Saved note" },
      {
        id: "t1",
        t: "tool",
        attrs: {
          artifact: makeToolArtifact('function mount(tool) { window.__ranTool = "article"; tool.root.querySelector("[data-out]").textContent = "from-article"; }'),
          rev: "r1",
          state: { count: 1 },
        },
      },
    ];
    const storeBlocks = [
      { id: "p1", t: "paragraph", text: "Store note" },
      {
        id: "t1",
        t: "tool",
        attrs: {
          artifact: makeToolArtifact('function mount(tool) { window.__ranTool = "store"; tool.root.querySelector("[data-out]").textContent = "from-store"; }'),
          rev: "r2",
          state: { count: 9 },
        },
      },
    ];
    loadStoreAndArticle(storeBlocks, articleBlocks, { t1: { r1: { count: 1 }, r2: { count: 9 } } });

    await page.install();
    expect(window.__ranTool).toBe("article");
    expect(document.querySelector("[data-out]")?.textContent).toBe("from-article");
    const mismatchWarns = warnSpy.mock.calls.filter(([msg]) => String(msg).includes("page store carries code"));
    expect(mismatchWarns).toHaveLength(1);
  } finally {
    warnSpy.mockRestore();
  }
});

test("a store whose preserved block gains an onerror the article lacks leaves no onerror after restoreArticle", async () => {
  const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const cleanBlocks = [
      { id: "p1", t: "paragraph", text: "Hello" },
      { id: "raw1", t: "preserved", attrs: { html: '<figure class="card"><img src="cover.png" alt="cover"></figure>' } },
    ];
    loadStoreAndArticle(cleanBlocks, cleanBlocks);
    await page.install();
    expect(page.view).toBeTruthy();

    const injected = seedValue([
      { id: "p1", t: "paragraph", text: "Hello" },
      { id: "raw1", t: "preserved", attrs: { html: '<figure class="card"><img src="cover.png" alt="cover" onerror="window.__ranTool = 1"></figure>' } },
    ]);
    const store = storeOf("blockeditor");
    store.rebase(injected, { source: "state" });

    page.dispose();
    const img = document.querySelector("article[data-blockeditor] img");
    expect(img).toBeTruthy();
    expect(img.hasAttribute("onerror")).toBe(false);
    const mismatchWarns = warnSpy.mock.calls.filter(([msg]) => String(msg).includes("page store carries code"));
    expect(mismatchWarns).toHaveLength(1);
  } finally {
    warnSpy.mockRestore();
  }
});

const dataTool = '<script type="application/json" data-tool>{}</script>';

test.each([
  ["a script in a tool section inside a block is code", `<section data-type="tool">${dataTool}<script>window.__ranTool = 1</script></section>`, `<section data-type="tool">${dataTool}</section>`, false],
  ["a directive under a SapJS root inside sap-ignore is code", '<div sap-ignore><div sap><span text="window.__ranTool = 1"></span></div></div>', '<div sap-ignore><div sap><span></span></div></div>', false],
  ["a directive in a template on a SapJS page is code", '<div sap></div><template><span text="window.__ranTool = 1"></span></template>', '<div sap></div><template><span></span></template>', false],
  ["an ordinary table's header scope is not code", '<table><tr><th scope="row">A</th></tr></table>', '<table><tr><th scope="col">A</th></tr></table>', true],
  ["a grid table's cell directives are not code", '<div sap plugins="grid"><table grid><tr><td text="a">A</td></tr></table></div>', '<div sap plugins="grid"><table grid><tr><td text="b">A</td></tr></table></div>', true],
])("the store check: %s", (_label, store, saved, matches) => {
  const blocks = (html) => [{ id: "p1", t: "paragraph", text: "Hello" }, { id: "raw1", t: "preserved", attrs: { html } }];
  document.body.innerHTML = articleHtml(seedValue(blocks(saved)));
  const article = document.querySelector("article[data-blockeditor]");
  expect(storeCodeMatches(seedValue(blocks(store)), article)).toBe(matches);
  expect(storeCodeMatches(seedValue(blocks(saved)), article)).toBe(true);
});

test("a store in a room mounts and restores the room's page without the check", async () => {
  const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  const blocks = (who) => [
    { id: "p1", t: "paragraph", text: "Hello" },
    { id: "t1", t: "tool", attrs: { artifact: makeToolArtifact(`function mount(tool) { window.__ranTool = "${who}"; }`), rev: "r1", state: { count: 1 } } },
  ];
  const { store } = loadStoreAndArticle(blocks("file"), blocks("file"), { t1: { r1: { count: 1 } } });
  live("blockeditor").update((data) => {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, clone(seedValue(blocks("room"))));
  });
  store.confirm(store.mark);
  const before = store.handle.status.mode;
  store.setMode("fast");
  try {
    await page.install();
    expect(window.__ranTool).toBe("room");
    page.dispose();
    const saved = document.querySelector("article[data-blockeditor] script[data-tool]");
    expect(JSON.parse(saved.textContent).artifact.javascript).toContain('"room"');
    expect(warnSpy.mock.calls.filter(([msg]) => String(msg).includes("page store carries code"))).toHaveLength(0);
  } finally {
    store.setMode(before);
    warnSpy.mockRestore();
  }
});

test("a store that differs from the article only in prose and tool state is used", async () => {
  const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const sharedArtifact = makeToolArtifact('function mount(tool) { tool.root.querySelector("[data-out]").textContent = "count:" + String(tool.state.data?.count ?? 0); }');
    const articleBlocks = [
      { id: "p1", t: "paragraph", text: "Original prose" },
      { id: "t1", t: "tool", attrs: { artifact: sharedArtifact, rev: "r1", state: { count: 1 } } },
    ];
    const storeBlocks = [
      { id: "p1", t: "paragraph", text: "Edited prose in store" },
      { id: "t1", t: "tool", attrs: { artifact: sharedArtifact, rev: "r2", state: { count: 42 } } },
    ];
    const { storeVal } = loadStoreAndArticle(storeBlocks, articleBlocks, { t1: { r1: { count: 1 }, r2: { count: 42 } } });
    expect(storeCodeMatches(storeVal, document.querySelector("article[data-blockeditor]"))).toBe(true);

    await page.install();
    expect(blocksFromYValue(storeOf("blockeditor").value).p1.c).toBe("Edited prose in store");
    expect(document.querySelector("[data-out]")?.textContent).toBe("count:42");
    const mismatchWarns = warnSpy.mock.calls.filter(([msg]) => String(msg).includes("page store carries code"));
    expect(mismatchWarns).toHaveLength(0);
  } finally {
    warnSpy.mockRestore();
  }
});
