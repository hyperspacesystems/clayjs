import { jest } from "@jest/globals";
import { $$ } from "../helpers/editor-ui.js";
import { readFileSync } from "node:fs";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";
import { FEATURES } from "../../../src/page/features/registry.js";
import * as Y from "../../../src/vendor/yjs.vendor.js";
import { docFromValue, enc } from "../../../src/page/ybind/provider.js";
import { webcrypto } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { IDBFactory } from "fake-indexeddb";
import { until } from "../../helpers/until.js";

/**
 * The page plugin: installs the real editor over a strict Yjs page store through
 * clay.live, saves through the shared capture, adopts a hand-edited article once,
 * and leaves nothing behind on dispose.
 */

let extensions = ["blockeditor"];
// The per-document helper list the host offers this caller, which is how a new client
// learns that blockeditor-tool can answer.
let helpers = null;
// The rest of the host's document block, for a test that needs a version route.
let docMeta = null;

await jest.unstable_mockModule("../../../src/core/host-meta.js", () => ({
  hostMeta: async () => ({ spec: 1, extensions, document: docMeta ?? (helpers ? { helpers } : null) }),
  hostSupports: async (name) => extensions.includes(name),
  hostMetaOutcome: () => "ok",
  querySaveOutcome: () => null,
  resetHostMeta: () => {},
}));

await jest.unstable_mockModule("../../../src/core/save.js", () => ({
  savesAdmitted: () => true,
  savePageForce: async () => ({ ok: true, msgType: "success" }),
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

await jest.unstable_mockModule("../../../src/live/local-lane.js", () => ({
  localLaneSupported: () => false,
  localTransport: () => ({}),
}));

window.clayEditMode = true;

const { live, storeOf, receiveFrame } = await import("../../../src/plugins/live.js");
window.clay = { live };
const { page } = await import("../../../src/plugins/page.js");
await import("../../../src/plugins/indicator.js");
const snapshot = await import("../../../src/core/snapshot.js");
const projection = await import("../../../src/page/save-projection.js");
const { hasUnsavedState, pendingIds } = await import("../../../src/lib/unsaved-state.js");
const { createRecovery } = await import("../../../src/core/recovery.js");
const { replacedChannel } = await import("../../../src/page/replaced-copies.js");

const clone = (v) => JSON.parse(JSON.stringify(v));
const tagText = (doc) => JSON.parse(doc.querySelector('script[merge="blockeditor"]').textContent);
const tagHtml = (value) => `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script>`;
const articleHtml = (value) => {
  const { html, rev } = projection.renderFromTags([JSON.stringify(value)]);
  return `<article data-blockeditor="1" data-rev="${rev}">${html}</article>`;
};

function setPage(blocks) {
  const value = seedValue(blocks);
  document.head.innerHTML = tagHtml(value);
  document.body.innerHTML = articleHtml(value);
  if (!storeOf("blockeditor")) live("blockeditor");
  const store = storeOf("blockeditor");
  live("blockeditor").update((data) => {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, clone(value));
  });
  store.confirm(store.mark);
  return { value, store };
}

// The documented tally tool: its artifact is a real one, so the block mounts.
const ARTIFACTS = [...readFileSync(new URL("../../../docs/page-tool.md", import.meta.url), "utf8").matchAll(/```json\n([\s\S]*?)\n```/g)].map((match) => JSON.parse(match[1]));
const TALLY = ARTIFACTS[1];
const TOOL_BLOCK = { id: "tally", t: "tool", attrs: { artifact: TALLY, rev: "r1" } };
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  page.dispose();
  extensions = ["blockeditor"];
  helpers = null;
  docMeta = null;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

test("a typed edit reaches the live store and the capture carries the projected article and page store", async () => {
  const { store } = setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const view = page.view;
  expect(view).toBeTruthy();

  view.dispatch(view.state.tr.insertText("!", 6));
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello!");

  const cap = snapshot.captureForSaveAndComparison({ flushUndo: false, emitForSync: false });
  const saved = new DOMParser().parseFromString(cap.forSave, "text/html");
  const expected = projection.renderFromTags([JSON.stringify(storeOf("blockeditor").value)]);
  expect(saved.querySelector("article").innerHTML).toBe(expected.html);
  expect(saved.querySelector("article").getAttribute("data-rev")).toBe(expected.rev);
  expect(blocksFromYValue(tagText(saved)).p.c).toBe("Hello!");
  expect(tagText(saved).y).toEqual(storeOf("blockeditor").value.y);
});

test("a hand-edited boot article adopts once and stays adopted after a remount", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  document.querySelector('article[data-blockeditor] [data-id="p"]').textContent = "Hello, edited";
  const adopted = [];
  const onAdopted = (event) => adopted.push(event.detail);
  document.addEventListener("clay:blockeditor-adopted", onAdopted);

  await page.install();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello, edited");
  expect(adopted).toEqual([{ edited: 1, created: 0, deleted: 0, moved: false }]);

  await page.install();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello, edited");
  expect(adopted).toHaveLength(1);
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(1);
  document.removeEventListener("clay:blockeditor-adopted", onAdopted);
});

test("an outside edit to words the tab also changed offers a download of the tab's copy", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello world" }]);
  await page.install();
  const view = page.view;
  const end = view.state.doc.content.size - 1;
  view.dispatch(view.state.tr.insertText("!", end));
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello world!");

  const value = seedValue([{ id: "p", t: "paragraph", text: "Hello world" }]);
  const { html, rev } = projection.renderFromTags([JSON.stringify(value)]);
  const file = new DOMParser().parseFromString(`<!DOCTYPE html><html><head>${tagHtml(value)}</head><body><article data-blockeditor="1" data-rev="${rev}">${html}</article></body></html>`, "text/html");
  file.querySelector('[data-id="p"]').textContent = "Hello friend";
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { html: "<!DOCTYPE html>" + file.documentElement.outerHTML } }));

  for (let i = 0; i < 50 && !toasts().some((t) => t.textContent.includes("Some changes you made were replaced")); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const toast = toasts().find((t) => t.textContent.includes("Some changes you made were replaced"));
  expect(toast.textContent).toContain("Some changes you made were replaced by a change made outside the editor.");
  expect(actionLabels(toast)).toEqual(["Download your copy"]);
});

// The same outside edit, in a browser that can keep the tab's words: they wait in Recover,
// after the block they were typed in, and nothing interrupts the person.
async function typeThenReplaceOutside() {
  setPage([{ id: "p", t: "paragraph", text: "Hello world" }]);
  await page.install();
  const view = page.view;
  view.dispatch(view.state.tr.insertText("!", view.state.doc.content.size - 1));
  const value = seedValue([{ id: "p", t: "paragraph", text: "Hello world" }]);
  const { html, rev } = projection.renderFromTags([JSON.stringify(value)]);
  const file = new DOMParser().parseFromString(`<!DOCTYPE html><html><head>${tagHtml(value)}</head><body><article data-blockeditor="1" data-rev="${rev}">${html}</article></body></html>`, "text/html");
  file.querySelector('[data-id="p"]').textContent = "Hello friend";
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { html: "<!DOCTYPE html>" + file.documentElement.outerHTML } }));
}
const keptCopies = async (channel) => (await channel.list()).records;
const withBrowserCopies = async (run) => {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
  globalThis.structuredClone ??= (value) => deserialize(serialize(value));
  const service = createRecovery({ indexedDB: new IDBFactory(), writerId: "tab-a" });
  window.clay.recovery = service;
  try {
    await run(replacedChannel(service));
  } finally {
    delete window.clay.recovery;
  }
};
const overwritten = () => toasts().some((t) => t.textContent.includes("Some changes you made were replaced"));

test("with a browser to keep them, words an outside edit replaced go to Recover with no notice", async () => {
  await withBrowserCopies(async (channel) => {
    await typeThenReplaceOutside();
    const [record] = await until(async () => { const records = await keptCopies(channel); return records.length ? records : null; }, { what: "the kept copy" });
    expect(record.payload.blocks).toEqual([{ id: "p", t: "paragraph", text: "Hello world!", after: null }]);
    expect(record.payload.html).toContain("Hello world!");
    await tick(30);
    expect(overwritten()).toBe(false);
  });
});

// The browser's copy is insurance while the host is asked: once the host confirms a version
// this person can open in its history, the copy goes.
test("a host that confirms the version after the copy was kept retires the copy", async () => {
  docMeta = { keepVersion: { href: "/_/keep-version" }, versions: true };
  let answer;
  const answered = new Promise((resolve) => { answer = resolve; });
  const realFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => {
    await answered;
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, version: "v-1" }) };
  });
  try {
    await withBrowserCopies(async (channel) => {
      await typeThenReplaceOutside();
      await until(async () => (await keptCopies(channel)).length === 1, { what: "the copy kept while the host answers" });
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      answer();
      await until(async () => (await keptCopies(channel)).length === 0, { what: "the copy retired" });
      expect(overwritten()).toBe(false);
    });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("an unsupported host opens the editor over a copy and says it can't save changes", async () => {
  extensions = [];
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  const states = [];
  const onState = (event) => states.push(event.detail);
  document.addEventListener("clay:blockeditor-save-state", onState);

  await page.install();
  expect(page.view).toBeTruthy();
  expect(page.view.editable).toBe(true);
  expect(states).toHaveLength(1);
  expect(states[0]).toMatchObject({ state: "unavailable", code: "unsupported-host", message: "This host does not support page editing" });
  expect(states[0].action.label).toBe("Download copy");
  document.removeEventListener("clay:blockeditor-save-state", onState);
});

test("the AI entry follows the host's helper list", async () => {
  setPage([{ id: "p", t: "paragraph", text: "" }]);
  await page.install();
  page.view.dom.parentElement.querySelector(".blockeditor-plus").click();
  expect(page.view.dom.parentElement.querySelector(".blockeditor-menu").textContent).not.toContain("Make a tool with AI");

  // An old-shape meta that still carries the blockeditor-tool extension offers nothing: no
  // host adds it, so a dead /ai never shows.
  extensions = ["blockeditor", "blockeditor-tool/1"];
  await page.install();
  page.view.dom.parentElement.querySelector(".blockeditor-plus").click();
  expect(page.view.dom.parentElement.querySelector(".blockeditor-menu").textContent).not.toContain("Make a tool with AI");

  helpers = [{ name: "blockeditor-tool", state: "ready" }];
  await page.install();
  page.view.dom.parentElement.querySelector(".blockeditor-plus").click();
  expect(page.view.dom.parentElement.querySelector(".blockeditor-menu").textContent).toContain("Make a tool with AI");
});

test("legacy hybrid and malformed page data warn and stay readable without mounting", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const record = { blocks: { p: { t: "paragraph", pos: "1", c: "Hello" } }, deleted: {} };
  const hybrid = projection.renderFromTags([JSON.stringify(record)]);
  document.head.innerHTML = tagHtml(record);
  document.body.innerHTML = `<article data-blockeditor="1" data-rev="${hybrid.rev}">${hybrid.html}</article>`;
  const before = document.querySelector("article[data-blockeditor]").outerHTML;

  await page.install();
  expect(page.view).toBe(null);
  expect(document.querySelector("article[data-blockeditor]").outerHTML).toBe(before);
  expect(warn).toHaveBeenCalled();

  warn.mockClear();
  document.head.innerHTML = tagHtml({ v: 1, y: { seed: "@@bad@@" } });
  await page.install();
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(0);
  expect(warn).toHaveBeenCalled();

  warn.mockClear();
  document.head.innerHTML = '<script type="application/json" merge="blockeditor" clay="live">{oops</script>';
  await page.install();
  expect(page.view).toBe(null);
  expect(warn).toHaveBeenCalled();

  warn.mockRestore();
});

test("duplicate tags or articles refuse and leave the page readable", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const { value } = setPage([{ id: "p", t: "paragraph", text: "Hello" }]);

  document.head.innerHTML = tagHtml(value) + tagHtml(value);
  const before = document.querySelector("article[data-blockeditor]").outerHTML;
  await page.install();
  expect(page.view).toBe(null);
  expect(document.querySelector("article[data-blockeditor]").outerHTML).toBe(before);

  document.head.innerHTML = tagHtml(value);
  document.body.innerHTML = articleHtml(value) + articleHtml(value);
  await page.install();
  expect(page.view).toBe(null);
  expect(document.querySelectorAll("article[data-blockeditor]")).toHaveLength(2);
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});

test("a remount leaves one shell, one binding writer, one adopted sync listener and one unsaved source", async () => {
  const { store } = setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  const counts = { onLocal: 0, onRebase: 0, onConfirm: 0, offLocal: 0, offRebase: 0, offConfirm: 0 };
  for (const key of ["onLocal", "onRebase", "onConfirm"]) {
    const original = store[key].bind(store);
    jest.spyOn(store, key).mockImplementation((fn) => {
      counts[key] += 1;
      const off = original(fn);
      return () => { counts[`off${key.slice(2)}`] += 1; off(); };
    });
  }

  await page.install();
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(1);
  expect(document.querySelectorAll(".blockeditor-editor")).toHaveLength(1);
  expect(counts.onLocal - counts.offLocal).toBe(1);
  expect(pendingIds()).toEqual(["page:live"]);

  await page.install();
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(1);
  expect(document.querySelectorAll(".blockeditor-editor")).toHaveLength(1);
  expect(counts.onLocal).toBe(2);
  expect(counts.onLocal - counts.offLocal).toBe(1);
  expect(pendingIds()).toEqual(["page:live"]);

  page.dispose();
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(0);
  expect(counts.onLocal - counts.offLocal).toBe(0);
  expect(pendingIds()).toEqual([]);

  for (const key of ["onLocal", "onRebase", "onConfirm"]) store[key].mockRestore();
});

test("flush waits for the checkpoint, and a timeout keeps hasUnsavedState true", async () => {
  const { store } = setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  expect(storeOf("blockeditor").pending.length).toBeGreaterThan(0);

  const asked = page.flush({ timeoutMs: 1000 });
  let settled = false;
  asked.then(() => { settled = true; });
  await Promise.resolve();
  await Promise.resolve();
  expect(settled).toBe(false);

  store.confirm(store.mark);
  await expect(asked).resolves.toEqual({ ok: true });
  expect(hasUnsavedState()).toBe(false);

  page.view.dispatch(page.view.state.tr.insertText("?", 7));
  await expect(page.flush({ timeoutMs: 25 })).resolves.toEqual({ ok: false, code: "timeout" });
  store.confirm(store.mark);
  expect(storeOf("blockeditor").pending).toEqual([]);
  expect(hasUnsavedState()).toBe(true);

  await expect(page.flush({ timeoutMs: 500 })).resolves.toEqual({ ok: true });
  expect(hasUnsavedState()).toBe(false);
});

test("dispose removes the adopted sync listener, the shell and the unsaved source", async () => {
  const { store } = setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  const remove = jest.spyOn(document, "removeEventListener");
  await page.install();
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(1);
  expect(pendingIds()).toEqual(["page:live"]);

  page.dispose();
  page.dispose();
  expect(remove.mock.calls.some(([type]) => type === "clay:sync-applied")).toBe(true);
  expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(0);
  expect(document.querySelectorAll(".blockeditor-editor")).toHaveLength(0);
  expect(pendingIds()).toEqual([]);
  expect(blocksFromYValue(store.value).p.c).toBe("Hello!");
  expect(document.querySelector("article[data-blockeditor]").textContent).toContain("Hello!");
  expect(document.querySelector("article[data-blockeditor]").getAttribute("data-rev")).toBeTruthy();
  remove.mockRestore();
});

const chip = () => document.querySelector("[data-clay-indicator]");
const toasts = () => $$("[data-clay-toast]", "toasts");
const actionLabels = (el) => [...el.querySelectorAll("button")].map((b) => b.textContent).filter(Boolean);
// The toast stack arrives on the first toast, so a toast is waited for rather than
// assumed to be in the same tick.
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
// The chip's drawing is a module the first save event fetches, so a reading waits for it.
const drawn = async () => {
  await import("../../../src/plugins/indicator-chip.js");
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const untilToasts = async () => {
  for (let i = 0; i < 50 && toasts().length === 0; i++) await tick(0);
};

test("a known code shows in the chip with Download copy and no toast, and a retry that runs long says so there", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const states = [];
  const onState = (event) => states.push(event.detail);
  document.addEventListener("clay:blockeditor-save-state", onState);
  try {
    document.dispatchEvent(new CustomEvent("clay:save-error", {
      detail: { code: "too-large", msg: "This page is too large to save" },
    }));
    await drawn();

    expect(states.at(-1)).toMatchObject({ state: "blocked", code: "too-large", message: "This page is too large to save" });
    expect(chip().dataset.state).toBe("blocked");
    expect(chip().firstChild.textContent).toBe("Can't save here");
    expect(actionLabels(chip())).toEqual(["Download copy"]);
    await tick(300);
    expect(toasts()).toEqual([]);

    // Saved takes the chip down.
    document.dispatchEvent(new CustomEvent("clay:save-saved"));
    await drawn();
    expect(chip().textContent).toBe("");
    expect(states.at(-1).state).toBe("saved");

    // An unknown code leaves the generic feedback alone.
    const before = states.length;
    document.dispatchEvent(new CustomEvent("clay:save-error", { detail: { code: "mystery", msg: "?" } }));
    expect(states).toHaveLength(before);

    // Fake timers only for the 45-second bound: retrying says nothing, the bound puts the
    // long retry in the chip and never in a toast, and saved takes it down.
    jest.useFakeTimers();
    document.dispatchEvent(new CustomEvent("clay:save-error", { detail: { code: "busy", msg: "Busy" } }));
    await drawn();
    expect(chip().textContent).toBe("");
    expect(states.at(-1)).toEqual({ state: "retrying", code: "busy", message: "Busy" });

    jest.advanceTimersByTime(10000);
    document.dispatchEvent(new CustomEvent("clay:save-error", { detail: { code: "busy", msg: "Busy" } }));
    jest.advanceTimersByTime(34999);
    await drawn();
    expect(chip().textContent).toBe("");
    jest.advanceTimersByTime(1);
    await drawn();
    expect(states.at(-1)).toEqual({ state: "stalled", code: "busy", message: "Busy" });
    expect(chip().textContent).toBe("Saving, still retrying");
    expect(toasts()).toEqual([]);

    document.dispatchEvent(new CustomEvent("clay:save-saved"));
    await drawn();
    expect(chip().textContent).toBe("");
    expect(states.at(-1).state).toBe("saved");
    jest.runOnlyPendingTimers();
  } finally {
    document.removeEventListener("clay:blockeditor-save-state", onState);
    jest.useRealTimers();
  }
});

test("an unsupported host says so in the chip, with Download copy, and raises no toast", async () => {
  extensions = [];
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  await drawn();
  expect(chip().dataset.state).toBe("unavailable");
  expect(chip().firstChild.textContent).toBe("Can't save changes");
  expect(actionLabels(chip())).toEqual(["Download copy"]);
  await tick(300);
  expect(toasts()).toEqual([]);

  page.dispose();
  await drawn();
  expect(chip().textContent).toBe("");
});

test("a retrying event with no code is retrying, and an unknown code never dispatches a page state", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const states = [];
  const onState = (event) => states.push(event.detail);
  document.addEventListener("clay:blockeditor-save-state", onState);
  try {
    document.dispatchEvent(new CustomEvent("clay:save-offline", { detail: { msg: "Offline" } }));
    expect(states.at(-1)).toEqual({ state: "retrying", code: null, message: "Offline" });

    const before = states.length;
    document.dispatchEvent(new CustomEvent("clay:live-notice", { detail: { name: "other", code: "too-large", message: "x" } }));
    document.dispatchEvent(new CustomEvent("clay:live-notice", { detail: { name: "blockeditor", code: "save-uncertain", message: "x" } }));
    expect(states).toHaveLength(before);
  } finally {
    document.removeEventListener("clay:blockeditor-save-state", onState);
  }
});

test("dispose removes every save-state listener the plugin added", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const remove = jest.spyOn(document, "removeEventListener");
  page.dispose();
  const removed = remove.mock.calls.map(([type]) => type);
  for (const type of ["clay:save-error", "clay:save-offline", "clay:save-conflict", "clay:save-saved", "clay:live-notice"]) {
    expect(removed).toContain(type);
  }
  remove.mockRestore();
});

test("a text-only document's saved article gives way to the editor", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const article = document.querySelector("article[data-blockeditor]");
  expect([...article.children].map((node) => node.className)).toEqual(["blockeditor-shell"]);
  expect(article.querySelector('[data-id="p"]').closest(".blockeditor-shell")).not.toBe(null);
});

test("a saved tool's part starts loading before the room join, and its saved content stays on screen until it is here", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }, TOOL_BLOCK]);
  const saved = () => document.querySelector('article > [data-type="tool"]');
  expect(saved()).not.toBe(null);
  expect(saved().textContent.trim()).not.toBe("");

  let joinReady;
  const join = new Promise((resolve) => { joinReady = resolve; });
  let partReady;
  const part = new Promise((resolve) => { partReady = resolve; });
  const liveNow = window.clay.live;
  // page.js only reads `ready` off the page handle, so a facade defers the join.
  window.clay.live = (name) => (name === "blockeditor" ? { ready: join.then(() => liveNow(name).ready) } : liveNow(name));
  const loadPart = FEATURES.tool.load;
  const loads = [];
  FEATURES.tool.load = () => { loads.push("tool"); return part.then(() => loadPart()); };
  try {
    const installing = page.install();
    await tick();
    // The fetch overlaps the join, and the article still shows what the file had.
    expect(loads).toEqual(["tool"]);
    expect(saved()).not.toBe(null);
    expect(saved().textContent.trim()).not.toBe("");

    joinReady();
    await tick();
    expect(saved()).not.toBe(null);

    partReady();
    await installing;
    expect(page.view.dom.querySelector(".blockeditor-tool-block")).not.toBe(null);
    expect(saved()).toBe(null);
  } finally {
    FEATURES.tool.load = loadPart;
    window.clay.live = liveNow;
  }
});

// A peer's edit as a frame the live store admits: the update alone, on top of the state
// this tab's tag holds.
const peerPage = (value, text) => {
  const doc = docFromValue(value);
  doc.clientID = 8123456;
  const before = Y.encodeStateVector(doc);
  const flow = doc.getText("flow");
  flow.insert(flow.length, text);
  const next = { ...value, y: { ...value.y, "u8123456-0": enc(Y.encodeStateAsUpdateV2(doc, before)) } };
  doc.destroy();
  return next;
};

test("the page's history tells the menu after its own edit and after an undo, and a peer's edit says nothing", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const view = page.view;

  const said = [];
  const onSaid = (event) => said.push({ canUndo: event.detail.canUndo, canRedo: event.detail.canRedo });
  document.addEventListener("clay:undo-change", onSaid);

  view.dispatch(view.state.tr.insertText("!", 6));
  expect(said.at(-1)).toEqual({ canUndo: true, canRedo: false });
  expect(page.history.canUndo).toBe(true);
  expect(page.history.canRedo).toBe(false);

  page.history.undo();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello");
  expect(said.at(-1)).toEqual({ canUndo: false, canRedo: true });
  expect(page.history.canUndo).toBe(false);
  expect(page.history.canRedo).toBe(true);

  page.history.redo();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello!");
  expect(said.at(-1)).toEqual({ canUndo: true, canRedo: false });

  // A new edit throws the redo away.
  page.history.undo();
  expect(page.history.canRedo).toBe(true);
  view.dispatch(view.state.tr.insertText("?", 6));
  expect(page.history.canRedo).toBe(false);
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello?");

  // Someone else's typing is not this tab's to undo, so it says nothing at all.
  const told = said.length;
  const base = clone(storeOf("blockeditor").value);
  receiveFrame(tagHtml(peerPage(base, " peer")));
  for (let i = 0; i < 50 && !page.view.dom.textContent.includes("peer"); i++) await tick();
  expect(page.view.dom.textContent).toContain("peer");
  expect(said).toHaveLength(told);
  expect(page.history.canUndo).toBe(true);

  document.removeEventListener("clay:undo-change", onSaid);
});

test("the history reports nothing to undo or redo while a proposal is only a preview", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const view = page.view;
  view.dispatch(view.state.tr.insertText("!", 6));
  page.history.undo();
  expect(page.history.canRedo).toBe(true);

  const said = [];
  const onSaid = (event) => said.push({ canUndo: event.detail.canUndo, canRedo: event.detail.canRedo });
  document.addEventListener("clay:undo-change", onSaid);

  const { showPreview, clearPreview } = await import("../../../src/page/ai-preview.js");
  const preview = () => showPreview(view, { ids: ["p"], dom: document.createElement("div") });

  // A redo is waiting, and a preview makes it not the next press.
  preview();
  expect(said.at(-1)).toEqual({ canUndo: false, canRedo: false });
  expect(page.history.canUndo).toBe(false);
  expect(page.history.canRedo).toBe(false);
  clearPreview(view);
  expect(page.history.canRedo).toBe(true);

  // The same with an entry to undo waiting.
  page.history.redo();
  expect(page.history.canUndo).toBe(true);
  preview();
  expect(page.history.canUndo).toBe(false);
  expect(page.history.canRedo).toBe(false);
  clearPreview(view);
  expect(page.history.canUndo).toBe(true);
  expect(said.at(-1)).toEqual({ canUndo: true, canRedo: false });

  document.removeEventListener("clay:undo-change", onSaid);
});
