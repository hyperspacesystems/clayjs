import { jest } from "@jest/globals";

// Bug: Cmd+S with a sheet cell still being typed saved the page without that cell, and a reload
// then lost it. An explicit save first lets the page's open edits finish.

let saveMod, unsaved;

beforeAll(async () => {
  window.clayEditMode = true;
  document.body.innerHTML = '<div id="content">start</div><button trigger-save>Save</button>';
  saveMod = await import("../../src/core/save.js");
  unsaved = await import("../../src/lib/unsaved-state.js");
  saveMod.initSaveKeyboardShortcut();
  saveMod.initHyperclaySaveButton();
});

beforeEach(() => {
  global.fetch = jest.fn(async () => ({ ok: true, text: async () => JSON.stringify({ msg: "Saved" }) }));
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const sentBody = () => String(global.fetch.mock.calls.at(-1)?.[1]?.body ?? "");

function typing(text) {
  let open = true;
  return unsaved.registerUnsavedState({
    id: "editor",
    isPending: () => open,
    flush: () => {
      document.getElementById("content").textContent = text;
      open = false;
      return { ok: true };
    },
  });
}

test("Cmd+S commits a cell still being typed before it saves", async () => {
  const handle = typing("typed-before-cmd-s");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", keyCode: 83, ctrlKey: true, metaKey: true, bubbles: true }));
  await settle();
  expect(global.fetch).toHaveBeenCalled();
  expect(sentBody()).toContain("typed-before-cmd-s");
  handle.dispose();
});

test("the Save button commits a cell still being typed before it saves", async () => {
  const handle = typing("typed-before-button");
  document.querySelector("[trigger-save]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settle();
  expect(sentBody()).toContain("typed-before-button");
  handle.dispose();
});
