import { jest } from "@jest/globals";
import { $$ } from "../helpers/editor-ui.js";
import { until } from "../../helpers/until.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";

/**
 * "Start editing" on a host that cannot save, when the editor's code does not download:
 * the chip offers the copy again instead of vanishing.
 */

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

await jest.unstable_mockModule("../../../src/page/editor.js", () => {
  throw new Error("the editor's code did not arrive");
});

window.clayEditMode = true;

const { live, storeOf } = await import("../../../src/plugins/live.js");
window.clay = { live };
const { page } = await import("../../../src/plugins/page.js");
const projection = await import("../../../src/page/save-projection.js");
const { hasUnsavedState } = await import("../../../src/lib/unsaved-state.js");
const { saveFeedback } = await import("../../../src/core/save-feedback.js");

const EDIT_COPY = "Start editing";
const COPY_HOLD = "Hit Download copy before you close out of this tab.";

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

test("a copy whose editor cannot load offers Start editing again", async () => {
  const quiet = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
    await page.install();
    await drawn();
    expect(chip().dataset.state).toBe("readonly");
    chipButton().click();
    await page.ready;
    await drawn();
    await tick(100);
    expect(page.view).toBe(null);
    expect(chip().dataset.state).toBe("readonly");
    expect(chip().style.opacity).toBe("1");
    expect(chipButton().textContent).toBe(EDIT_COPY);
    expect(holds).toEqual([]);
  } finally {
    quiet.mockRestore();
    page.dispose();
  }
});
