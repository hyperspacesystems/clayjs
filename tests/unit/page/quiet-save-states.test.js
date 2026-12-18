import { jest } from "@jest/globals";
import { $$ } from "../helpers/editor-ui.js";
import { seedValue } from "../../../src/page/ybind/seed.js";

/**
 * The block editor's save problems show in the save chip and nowhere else: the page draws
 * the chip itself when the indicator plugin is not loaded, and clay-ui's generic toasts
 * leave the failures the editor claimed to it.
 */

await jest.unstable_mockModule("../../../src/core/host-meta.js", () => ({
  hostMeta: async () => ({ spec: 1, extensions: ["blockeditor"], document: null }),
  hostSupports: async (name) => name === "blockeditor",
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
  claimFailure: (event) => { if (event?.detail) event.detail[Symbol.for("clay.saveFailureClaimed")] = true; },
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
const toasts = () => $$("[data-clay-toast]", "toasts");
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const drawn = async () => {
  await import("../../../src/plugins/indicator-chip.js");
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const saveEvent = (state, detail) => document.dispatchEvent(new CustomEvent("clay:save-" + state, { detail }));

afterEach(async () => {
  page.dispose();
  await drawn();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

test("without the indicator plugin the page draws its save problems in the chip, with Download copy", async () => {
  expect(saveFeedback.chip).toBe(false);
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();

  saveEvent("error", { code: "too-large", msg: "This page is too large to save" });
  await drawn();
  expect(chip().dataset.state).toBe("blocked");
  expect(chip().firstChild.textContent).toBe("Can't save here");
  expect(chip().querySelector("button").textContent).toBe("Download copy");

  saveEvent("saved", {});
  await drawn();
  expect(chip().textContent).toBe("");

  saveEvent("offline", { msg: "Offline" });
  await drawn();
  expect(chip().textContent).toBe("Offline, will retry");

  await tick(300);
  expect(toasts()).toEqual([]);
});

test("clay-ui's generic toasts leave the failures the editor claimed to the chip, and keep the rest", async () => {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  await import("../../../src/ui/index.js");
  expect(saveFeedback.toasts).toBe(true);

  saveEvent("offline", { msg: "Offline" });
  saveEvent("error", { code: "busy", msg: "Busy" });
  await tick(300);
  expect(toasts()).toEqual([]);

  saveEvent("error", { code: "mystery", msg: "?" });
  for (let i = 0; i < 50 && toasts().length === 0; i++) await tick(10);
  expect(toasts().map((el) => el.textContent).join(" ")).toContain("Couldn't save");
});
