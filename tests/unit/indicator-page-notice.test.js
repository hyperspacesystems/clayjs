import { jest } from "@jest/globals";
import { expectHostileProof } from "./helpers/injected-ui.js";
import { saveFeedback } from "../../src/core/save-feedback.js";

// The block editor's save problems show in the corner chip and nowhere else, with the one
// button that keeps the person's work.
const drawn = async () => {
  await import("../../src/plugins/indicator-chip.js");
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const blockeditorState = (state) => document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state, code: "unsupported-host", message: "" } }));
const chip = () => document.querySelector("[data-clay-indicator]");

beforeAll(async () => {
  window.clayEditMode = true;
  await import("../../src/plugins/indicator.js");
});

test.each([
  ["blocked", "Can't save here"],
  ["unavailable", "Can't store changes: download a copy"],
])("a page that cannot save (%s) says so in the chip, with Download copy", async (state, label) => {
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
    detail: { state, code: "unsupported-host", message: "", action: { label: "Download copy", onClick: () => {} } },
  }));
  await drawn();
  expect(chip().dataset.state).toBe(state);
  expect(chip().firstChild.textContent).toBe(label);
  expect(chip().querySelector("button").textContent).toBe("Download copy");
  expect(chip().style.opacity).toBe("1");
});

test("a page's save problem shows beside clay-ui's toasts, which keep the generic failures", async () => {
  saveFeedback.toasts = true;
  try {
    blockeditorState("blocked");
    await drawn();
    expect(chip().firstChild.textContent).toBe("Can't save here");
    document.dispatchEvent(new CustomEvent("clay:save-error", { detail: {} }));
    await drawn();
    expect(chip().textContent).toBe("");
  } finally {
    saveFeedback.toasts = false;
  }
});

test("a retry that runs long says so, unless the chip already says the page is offline", async () => {
  blockeditorState("stalled");
  await drawn();
  expect(chip().textContent).toBe("Saving, still in retry");

  document.dispatchEvent(new CustomEvent("clay:save-offline", { detail: {} }));
  await drawn();
  expect(chip().textContent).toBe("Offline, will retry");
  blockeditorState("stalled");
  await drawn();
  expect(chip().textContent).toBe("Offline, will retry");
});

test("the chip comes back for the page's next failure", async () => {
  blockeditorState("blocked");
  await drawn();
  blockeditorState("error");
  await drawn();
  expect(chip().textContent).toBe("Couldn't save");
  expect(chip().style.opacity).toBe("1");
});

test("a core save that is blocked still shows the chip: only the page editor has its own notice", async () => {
  document.dispatchEvent(new CustomEvent("clay:save-blocked"));
  await drawn();
  expect(chip().textContent).toBe("Can't save here");
});

test("a page state with a button shows it, and only the button takes the pointer", async () => {
  const clicks = [];
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
    detail: { state: "copy", code: null, message: "", action: { label: "Download copy", onClick: () => clicks.push("download") } },
  }));
  await drawn();
  expect(chip().dataset.state).toBe("copy");
  expect(chip().style.opacity).toBe("1");
  const button = chip().querySelector("button");
  expect(button.textContent).toBe("Download copy");
  expect(chip().style.getPropertyValue("pointer-events")).toBe("none");
  expect(button.style.getPropertyValue("pointer-events")).toBe("auto");
  expect(expectHostileProof(chip())).toBeGreaterThanOrEqual(3);
  expect(button.style.getPropertyValue("min-height")).toBe("28px");
  button.click();
  expect(clicks).toEqual(["download"]);

  const real = window.matchMedia;
  window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  try {
    document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
      detail: { state: "copy", code: null, message: "", action: { label: "Download copy", onClick: () => {} } },
    }));
    await drawn();
    expect(chip().querySelector("button").style.getPropertyValue("min-height")).toBe("44px");
  } finally {
    window.matchMedia = real;
  }

  blockeditorState("error");
  await drawn();
  expect(chip().textContent).toBe("Couldn't save");
  expect(chip().querySelector("button")).toBe(null);
});

test("a page state the editor's own notice explains draws no chip beside it", async () => {
  blockeditorState("stalled");
  await drawn();
  expect(chip().textContent).toBe("Saving, still in retry");
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
    detail: { state: "blocked", code: "blockeditor-full", message: "full", noticed: true },
  }));
  await drawn();
  expect(chip().textContent).toBe("");
  expect(chip().style.opacity).toBe("0");
});
