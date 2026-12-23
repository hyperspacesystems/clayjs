import { jest } from "@jest/globals";
import { expectHostileProof, expectCallsResolved, captureAsync, last } from "./helpers/injected-ui.js";
import { TOKENS } from "../../src/ui/bevel.js";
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
  ["blocked", "unsupported-host", "Can't save here"],
  ["unavailable", "unsupported-host", "Can't save changes"],
  ["blocked", "revoked", "You can no longer edit this page. Download a copy to keep your changes."],
])("a page that cannot save (%s, %s) says so in the chip, with its download", async (state, code, label) => {
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
    detail: { state, code, message: "", action: { label: "Download copy", onClick: () => {} } },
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
  expect(chip().textContent).toBe("Saving, still retrying");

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
    detail: { state: "browser", code: null, message: "", action: { label: "Download copy", onClick: () => clicks.push("download") } },
  }));
  await drawn();
  expect(chip().dataset.state).toBe("browser");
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
      detail: { state: "browser", code: null, message: "", action: { label: "Download copy", onClick: () => {} } },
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
  expect(chip().textContent).toBe("Saving, still retrying");
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
    detail: { state: "blocked", code: "blockeditor-full", message: "full", noticed: true },
  }));
  await drawn();
  expect(chip().textContent).toBe("");
  expect(chip().style.opacity).toBe("0");
});

// A page changed again within half a minute: Reload stays in the chip, in the calm look, until
// the page takes it down. A late save, a retry clock or another plugin's state never clears it.
test("Reload after a second outside change stays in the chip until the page stands down", async () => {
  const chipModule = await import("../../src/plugins/indicator-chip.js");
  const clicks = [];
  const calls = await captureAsync(async () => {
    document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
      detail: { state: "reload", code: null, message: "", action: { label: "Reload", onClick: () => clicks.push("reload") } },
    }));
    await drawn();
  });
  try {
    expect(chip().dataset.state).toBe("reload");
    expect(chip().firstChild.textContent).toBe("Page updated, reload to keep editing");
    expect(last(calls, chip(), "background")).toBe(TOKENS.surface);
    expect(chip().querySelector("button").textContent).toBe("Reload");
    for (const toasts of [false, true]) {
      saveFeedback.toasts = toasts;
      for (const type of ["saved", "error", "offline", "blocked"]) document.dispatchEvent(new CustomEvent(`clay:save-${type}`, { detail: {} }));
      blockeditorState("stalled");
      document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state: "saved", code: null, message: "" } }));
      document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state: "blocked", code: "blockeditor-full", message: "", noticed: true } }));
      await drawn();
      expect(chip().dataset.state).toBe("reload");
      expect(chip().style.opacity).toBe("1");
    }
    chip().remove();
    blockeditorState("stalled");
    await drawn();
    expect(chip().dataset.state).toBe("reload");
    chip().querySelector("button").click();
    expect(clicks).toEqual(["reload"]);
  } finally {
    saveFeedback.toasts = false;
    chipModule.standDown();
  }
  expect(chip().dataset.state).toBeUndefined();
  blockeditorState("blocked");
  await drawn();
  expect(chip().dataset.state).toBe("blocked");
});

// A change the room refused for its size stays in the chip, with its two buttons, whatever
// late save state arrives; both buttons keep the hostile-CSS contract.
test("a change too large to save stays in the chip with Reload and Download copy", async () => {
  const chipModule = await import("../../src/plugins/indicator-chip.js");
  const clicks = [];
  const calls = await captureAsync(async () => {
    document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
      detail: {
        state: "too-large",
        code: "too-large",
        message: "Change too large to save",
        actions: [
          { label: "Reload", onClick: () => clicks.push("reload") },
          { label: "Download copy", onClick: () => clicks.push("download") },
        ],
      },
    }));
    await drawn();
  });
  try {
    expect(chip().dataset.state).toBe("too-large");
    expect(chip().firstChild.textContent).toBe("Change too large to save");
    expect(last(calls, chip(), "background")).toBe(TOKENS["ox-soft"]);
    expect([...chip().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Reload", "Download copy"]);
    expect(expectHostileProof(chip())).toBeGreaterThanOrEqual(4);
    expectCallsResolved(calls, chip());
    for (const toasts of [false, true]) {
      saveFeedback.toasts = toasts;
      for (const type of ["saved", "error", "offline", "blocked"]) document.dispatchEvent(new CustomEvent(`clay:save-${type}`, { detail: {} }));
      blockeditorState("stalled");
      document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
        detail: { state: "blocked", code: "blockeditor-full", message: "", noticed: true },
      }));
      await drawn();
      expect(chip().dataset.state).toBe("too-large");
      expect(chip().style.opacity).toBe("1");
    }
    chip().remove();
    blockeditorState("stalled");
    await drawn();
    expect(chip().dataset.state).toBe("too-large");
    const buttons = [...chip().querySelectorAll("button")];
    buttons[0].click();
    buttons[1].click();
    expect(clicks).toEqual(["reload", "download"]);
  } finally {
    saveFeedback.toasts = false;
    chipModule.standDown();
  }
  expect(chip().dataset.state).toBeUndefined();
});

// A full page stops editing with only its download in the chip, in the alarm look, and stays
// put against a late save or retry.
test("a full page stays in the chip with only Download copy", async () => {
  const chipModule = await import("../../src/plugins/indicator-chip.js");
  const clicks = [];
  const calls = await captureAsync(async () => {
    document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", {
      detail: {
        state: "full",
        code: "blockeditor-full",
        message: "Page is full, can't save changes",
        action: { label: "Download copy", onClick: () => clicks.push("download") },
      },
    }));
    await drawn();
  });
  try {
    expect(chip().dataset.state).toBe("full");
    expect(chip().firstChild.textContent).toBe("Page is full, can't save changes");
    expect(last(calls, chip(), "background")).toBe(TOKENS["ox-soft"]);
    expect([...chip().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Download copy"]);
    document.dispatchEvent(new CustomEvent("clay:save-saved", { detail: {} }));
    blockeditorState("stalled");
    await drawn();
    expect(chip().dataset.state).toBe("full");
    chip().querySelector("button").click();
    expect(clicks).toEqual(["download"]);
  } finally {
    saveFeedback.toasts = false;
    chipModule.standDown();
  }
  expect(chip().dataset.state).toBeUndefined();
});
