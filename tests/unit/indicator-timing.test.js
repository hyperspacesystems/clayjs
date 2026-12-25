import { jest } from "@jest/globals";
import { captureAsync, last } from "./helpers/injected-ui.js";

// When the chip shows and goes: saving draws nothing, a failure stays until a later save
// clears it, and a reader who asked for reduced motion gets no transition.

const chip = () => document.querySelector("[data-clay-indicator]");
// The drawing is a module the first save state fetches, so a reading waits for it.
const drawn = async () => {
  await import("../../src/plugins/indicator-chip.js");
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const fire = (state) => document.dispatchEvent(new CustomEvent("clay:save-" + state));

let activeLease = null;

async function load({ reduced = false } = {}) {
  activeLease?.dispose();
  activeLease = null;
  jest.resetModules();
  document.body.innerHTML = "";
  window.clayEditMode = true;
  window.matchMedia = (query) => ({ matches: reduced && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} });
  const mod = await import("../../src/plugins/indicator.js");
  activeLease = mod.indicatorParticipant().prepare({ initial: true });
}

beforeEach(() => jest.useFakeTimers());
afterEach(async () => {
  activeLease?.dispose();
  activeLease = null;
  const loaded = await import("../../src/plugins/indicator-chip.js");
  loaded.remove();
  jest.useRealTimers();
  delete window.clayEditMode;
});

test("saving draws nothing, and leaves a standing failure up", async () => {
  await load();
  fire("saving");
  await drawn();
  expect(chip()).toBeNull();

  fire("error");
  await drawn();
  jest.advanceTimersByTime(60000);
  expect(chip().textContent).toBe("Couldn't save");
  expect(chip().style.opacity).toBe("1");

  fire("saving");
  await drawn();
  expect(chip().textContent).toBe("Couldn't save");
  expect(chip().style.opacity).toBe("1");
});

test("a failure chip stays up for as long as it takes, and a later save hides it", async () => {
  await load();
  fire("error");
  await drawn();
  jest.advanceTimersByTime(10000);
  expect(chip().style.opacity).toBe("1");
  expect(chip().textContent).toBe("Couldn't save");

  fire("saved");
  await drawn();
  expect(chip().style.opacity).toBe("0");
  expect(chip().textContent).toBe("");
});

test("reduced motion: no fade transition", async () => {
  let calls = [];
  await load({ reduced: true });
  calls = await captureAsync(async () => {
    fire("error");
    await drawn();
  });
  expect(last(calls, chip(), "transition")).toBe("none");
});

test("an indicator imported during a transition arms nothing", async () => {
  // A late import lands while the committed mode is still the one being left, so its
  // own start would be a chip no exit holds a lease over.
  jest.resetModules();
  document.body.innerHTML = "";
  window.clayEditMode = true;
  const mode = await import("../../src/core/is-edit-mode.js");
  const { saveFeedback } = await import("../../src/core/save-feedback.js");
  mode.commitModeFacts({ mode: "edit", isEditMode: true, phase: "leaving" });

  const added = [];
  const realAdd = document.addEventListener;
  document.addEventListener = function (type, ...rest) {
    added.push(type);
    return realAdd.call(this, type, ...rest);
  };
  try {
    await import("../../src/plugins/indicator.js");
  } finally {
    document.addEventListener = realAdd;
  }

  expect(saveFeedback.chip).toBe(false);
  expect(added).not.toContain("clay:save-saved");
});

test("manual-save pages show Not saved yet with a Save button after 3 quiet seconds and clear on save, undo, or conflict", async () => {
  await load();
  document.documentElement.removeAttribute("autosave");
  document.documentElement.removeAttribute("savestatus");
  const { startDirtyGate, gateMarkDirty } = await import("../../src/lib/dirty-gate.js");
  const { _simulateGestureTurn } = await import("../../src/lib/user-gesture.js");
  const { saveFeedback } = await import("../../src/core/save-feedback.js");
  await import("../../src/core/save.js");
  startDirtyGate();

  const note = document.createElement("p");
  note.setAttribute("contenteditable", "true");
  note.textContent = "initial";
  document.body.appendChild(note);
  const { setLastSavedBaselines } = await import("../../src/core/save.js");
  const { captureForComparison, captureForDirtyCheck } = await import("../../src/core/snapshot.js");
  jest.advanceTimersByTime(4000);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  setLastSavedBaselines(captureForComparison(), captureForDirtyCheck());
  const savedText = note.textContent;

  // Even when clay-ui toasts are active, manual-save pages still show the calm unsaved chip.
  saveFeedback.toasts = true;
  _simulateGestureTurn();
  note.textContent = "edited words";
  note.dispatchEvent(new Event("input", { bubbles: true }));
  gateMarkDirty();
  await drawn();

  jest.advanceTimersByTime(2000);
  expect(chip()?.dataset.state).not.toBe("unsaved");

  // Typing again before 3 seconds resets the quiet window.
  _simulateGestureTurn();
  note.textContent = "edited words again";
  note.dispatchEvent(new Event("input", { bubbles: true }));
  gateMarkDirty();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  jest.advanceTimersByTime(2000);
  expect(chip()?.dataset.state).not.toBe("unsaved");

  jest.advanceTimersByTime(1100);
  expect(chip()).not.toBeNull();
  expect(chip().dataset.state).toBe("unsaved");
  expect(chip().style.opacity).toBe("1");
  expect(chip().textContent).toContain("Not saved yet");
  const button = chip().querySelector("button[trigger-save]");
  expect(button).not.toBeNull();
  expect(button.textContent).toBe("Save");

  // Starting a save immediately hides the unsaved chip.
  fire("saving");
  await drawn();
  expect(chip().style.opacity).toBe("0");
  expect(chip().dataset.state).toBeUndefined();

  // If the page is still dirty after saved fires (edits made mid-save), it re-arms for 3s later.
  fire("saved");
  await drawn();
  jest.advanceTimersByTime(3100);
  expect(chip().dataset.state).toBe("unsaved");

  // Undoing back to the saved bytes clears the chip without saving.
  note.textContent = savedText;
  note.dispatchEvent(new Event("input", { bubbles: true }));
  jest.advanceTimersByTime(200);
  expect(chip().dataset.state).toBeUndefined();
  expect(chip().style.opacity).toBe("0");

  // A later conflict also clears an unsaved chip so two bars do not stack.
  _simulateGestureTurn();
  note.textContent = "conflict edit";
  note.dispatchEvent(new Event("input", { bubbles: true }));
  jest.advanceTimersByTime(3100);
  expect(chip().dataset.state).toBe("unsaved");
  document.dispatchEvent(new CustomEvent("clay:save-conflict"));
  expect(chip().dataset.state).toBeUndefined();
});

test("pages with autosave never show Not saved yet", async () => {
  await load();
  await import("../../src/core/save.js");
  const { setAutosaveActive } = await import("../../src/lib/autosave-state.js");
  const { gateMarkDirty } = await import("../../src/lib/dirty-gate.js");
  const { _simulateGestureTurn } = await import("../../src/lib/user-gesture.js");
  setAutosaveActive(true);
  _simulateGestureTurn();
  const note = document.createElement("p");
  note.textContent = "auto";
  document.body.appendChild(note);
  gateMarkDirty();
  await drawn();
  jest.advanceTimersByTime(5000);
  expect(chip()).toBeNull();
});
