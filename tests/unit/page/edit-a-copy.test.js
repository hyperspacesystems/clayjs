import { jest } from "@jest/globals";
import { $$ } from "../helpers/editor-ui.js";
import { until } from "../../helpers/until.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";

/**
 * A host that cannot save the page: the page stays as saved and the save chip offers a
 * copy, which is the editor over the same page with every save held, the leave-page
 * warning on, and a download in the chip. A picture in the copy goes inside the document.
 * No indicator plugin here, so the page draws the chip itself.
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

async function openCopy() {
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  await page.install();
  await drawn();
  chipButton().click();
  await page.ready;
  await drawn();
  return page.view;
}

afterEach(async () => {
  page.dispose();
  await drawn();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

test("a host that cannot save keeps the page as saved and offers a copy in the save chip, with no toast", async () => {
  expect(saveFeedback.chip).toBe(false);
  setPage([{ id: "p", t: "paragraph", text: "Hello" }]);
  const before = document.querySelector("article[data-blockeditor]").outerHTML;
  const states = [];
  const onState = (event) => states.push(event.detail);
  document.addEventListener("clay:blockeditor-save-state", onState);
  try {
    await page.install();
    expect(page.view).toBe(null);
    expect(document.querySelectorAll(".blockeditor-shell")).toHaveLength(0);
    expect(document.querySelector("article[data-blockeditor]").outerHTML).toBe(before);
    expect(states.map((detail) => detail.state)).toEqual(["readonly"]);
    expect(states[0].action.label).toBe(EDIT_COPY);
    expect(holds).toEqual([]);

    await drawn();
    expect(chip().dataset.state).toBe("readonly");
    expect(chip().style.opacity).toBe("1");
    expect(chipButton().textContent).toBe(EDIT_COPY);
    expect(chip().style.getPropertyValue("pointer-events")).toBe("none");
    expect(chipButton().style.getPropertyValue("pointer-events")).toBe("auto");

    await tick(300);
    expect(toasts()).toEqual([]);
  } finally {
    document.removeEventListener("clay:blockeditor-save-state", onState);
  }
});

test("Edit a copy opens the editor with every save held, the leave-page warning on and Download in the chip", async () => {
  const view = await openCopy();
  expect(view).toBeTruthy();
  expect(view.editable).toBe(true);
  expect(holds).toEqual([COPY_HOLD]);
  expect(chip().dataset.state).toBe("copy");
  expect(chipButton().textContent).toBe("Download copy");

  view.dispatch(view.state.tr.insertText("!", 6));
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello!");
  expect(hasUnsavedState()).toBe(true);

  const blobs = [];
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  URL.createObjectURL = jest.fn((blob) => { blobs.push(blob); return "blob:page-copy"; });
  URL.revokeObjectURL = jest.fn();
  try {
    chipButton().click();
    await until(() => blobs.length === 1, { what: "the copy's download" });
    const saved = new DOMParser().parseFromString(await blobText(blobs[0]), "text/html");
    expect(saved.querySelector("article[data-blockeditor]").textContent).toContain("Hello!");
    expect(hasUnsavedState()).toBe(true);
  } finally {
    click.mockRestore();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }

  page.dispose();
  expect(holds).toEqual([]);
  await drawn();
  expect(chip().textContent).toBe("");
  expect(chip().style.opacity).toBe("0");
});

// A lone tab in the local lane confirms its own edits, which leaves the store with nothing
// pending; the copy's typing is still in this tab only, so the warning stays.
test("the copy keeps the leave-page warning after its edits are confirmed", async () => {
  const view = await openCopy();
  view.dispatch(view.state.tr.insertText("!", 6));
  const store = storeOf("blockeditor");
  store.confirm(store.mark);
  expect(store.pending.length).toBe(0);
  expect(hasUnsavedState()).toBe(true);
});

test("a picture added to the copy is offered inside the document rather than uploaded", async () => {
  const view = await openCopy();
  const { mediaKey, insertFiles } = await import("../../../src/page/media.js");
  const item = () => mediaKey.getState(view.state).items[0];
  insertFiles(view, [new File(["x"], "a.png", { type: "image/png" })]);
  await until(() => item() && item().state !== "uploading", { what: "the picture's upload to settle" });
  expect(item().state).toBe("embed-choice");
});
