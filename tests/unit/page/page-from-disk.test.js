/**
 * @jest-environment-options {"url": "file:///Users/sam/trip-notes.html"}
 */
import { jest } from "@jest/globals";
import { $$ } from "../helpers/editor-ui.js";
import { until } from "../../helpers/until.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";

/**
 * A Block editor page opened from disk: the demo plugin keeps it in this browser, so the
 * editor opens at once with nothing held, and the save chip says where the changes are
 * kept, with a download. No indicator plugin here, so the page draws the chip itself.
 */

const memory = new Map();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  writable: true,
  value: {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
    removeItem: (key) => { memory.delete(key); },
    clear: () => { memory.clear(); },
  },
});

await jest.unstable_mockModule("../../../src/core/host-meta.js", () => ({
  hostMeta: async () => ({ spec: null, extensions: [], document: null }),
  hostSupports: async () => false,
  hostMetaOutcome: () => "none",
  querySaveOutcome: () => null,
  resetHostMeta: () => {},
}));

const holds = [];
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
  holdAllSaves: (reason) => { holds.push(reason); },
  releaseAllSaves: ({ reason } = {}) => {
    const at = holds.indexOf(reason);
    if (at >= 0) holds.splice(at, 1);
  },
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

const { live, storeOf } = await import("../../../src/plugins/live.js");
window.clay = { live };
const { page } = await import("../../../src/plugins/page.js");
const projection = await import("../../../src/page/save-projection.js");
const { hasUnsavedState } = await import("../../../src/lib/unsaved-state.js");
const { saveFeedback } = await import("../../../src/core/save-feedback.js");

function setPage(blocks) {
  const value = seedValue(blocks);
  const { html, rev } = projection.renderFromTags([JSON.stringify(value)]);
  document.head.innerHTML = `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script>`;
  document.body.innerHTML = `<article data-blockeditor="1" data-rev="${rev}">${html}</article>`;
  if (!storeOf("blockeditor")) live("blockeditor");
  const store = storeOf("blockeditor");
  live("blockeditor").update((data) => {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, JSON.parse(JSON.stringify(value)));
  });
  store.confirm(store.mark);
}

const chip = () => document.querySelector("[data-clay-indicator]");
const chipButton = () => chip()?.querySelector("button") ?? null;
const toasts = () => $$("[data-clay-toast]", "toasts");
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const drawn = async () => {
  await import("../../../src/plugins/indicator-chip.js");
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const blobText = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
});

afterEach(async () => {
  page.dispose();
  await drawn();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

test("a page opened from disk opens editing at once, with Changes are only stored in this browser and a download", async () => {
  const states = [];
  const onState = (event) => states.push(event.detail);
  document.addEventListener("clay:blockeditor-save-state", onState);
  try {
    setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
    await page.install();
    await drawn();
    expect(page.view).toBeTruthy();
    expect(page.view.editable).toBe(true);
    expect(holds).toEqual([]);
    expect(states.map((detail) => detail.state)).toEqual(["browser"]);
    expect(chip().dataset.state).toBe("browser");
    expect(chip().textContent).toContain("Changes are only stored in this browser");
    expect(chipButton().textContent).toBe("Download copy");
    await tick(300);
    expect(toasts()).toEqual([]);
  } finally {
    document.removeEventListener("clay:blockeditor-save-state", onState);
  }
});

test("typing stored in this browser leaves no leave-page warning once it is saved", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  const view = page.view;
  view.dispatch(view.state.tr.insertText("!", 6));
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello!");
  const store = storeOf("blockeditor");
  store.confirm(store.mark);
  expect(hasUnsavedState()).toBe(false);
});

test("a save into this browser keeps the chip saying where the changes are", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  await drawn();
  document.dispatchEvent(new CustomEvent("clay:save-saved"));
  await drawn();
  expect(chip().dataset.state).toBe("browser");
  expect(chip().textContent).toContain("Changes are only stored in this browser");
});
