import { jest } from "@jest/globals";
import { $$ } from "./helpers/editor-ui.js";

// Bug: Cmd+S with a sheet cell still being typed saved the page without that cell, and a reload
// then lost it. An explicit save first lets the page's open edits finish.

let saveMod, unsaved;

const savedToasts = () => $$('[data-clay-toast="success"]', "toasts").map((el) => el.textContent);

beforeAll(async () => {
  window.clayEditMode = true;
  document.body.innerHTML = '<div id="content">start</div><button trigger-save>Save</button>';
  saveMod = await import("../../src/core/save.js");
  unsaved = await import("../../src/lib/unsaved-state.js");
});

beforeEach(() => {
  document.querySelector('clay-editor-ui[data-clay-ui="toasts"]')?.remove();
  global.fetch = jest.fn(async () => ({ ok: true, text: async () => JSON.stringify({ msg: "Saved" }) }));
});

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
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

test("Cmd+S says Saved only after the server has confirmed a save", async () => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", keyCode: 83, ctrlKey: true, metaKey: true, bubbles: true }));
  await settle();
  expect(global.fetch).not.toHaveBeenCalled();
  expect(savedToasts()).toEqual([]);

  let finishServer;
  global.fetch = jest.fn(() => new Promise((resolve) => { finishServer = resolve; }));
  document.getElementById("content").textContent = "edited-for-cmd-s";
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", keyCode: 83, ctrlKey: true, metaKey: true, bubbles: true }));
  await settle();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(savedToasts()).toEqual([]);

  finishServer({ ok: true, text: async () => JSON.stringify({ msg: "Saved" }) });
  await settle(150);
  expect(savedToasts()).toEqual(["Saved"]);

  document.querySelector('clay-editor-ui[data-clay-ui="toasts"]')?.remove();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", keyCode: 83, ctrlKey: true, metaKey: true, bubbles: true }));
  await settle(120);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(savedToasts()).toEqual(["Saved"]);

  document.querySelector('clay-editor-ui[data-clay-ui="toasts"]')?.remove();
  global.fetch = jest.fn(async () => ({ ok: false, status: 500, statusText: "500", text: async () => JSON.stringify({ msg: "boom" }) }));
  document.getElementById("content").textContent = "edited-then-failed";
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", keyCode: 83, ctrlKey: true, metaKey: true, bubbles: true }));
  await settle(150);
  expect(savedToasts()).toEqual([]);
});

test("on a page opened from disk Cmd+S says that the changes are in this browser", async () => {
  const pressSave = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", keyCode: 83, ctrlKey: true, metaKey: true, bubbles: true }));
  const clay = (window.clay ??= {});
  clay.demo = {};
  try {
    document.getElementById("content").textContent = "edited-from-disk";
    pressSave();
    await settle(150);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(savedToasts()).toEqual(["Saved in your browser"]);

    document.querySelector('clay-editor-ui[data-clay-ui="toasts"]')?.remove();
    pressSave();
    await settle(120);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(savedToasts()).toEqual(["Saved in your browser"]);
  } finally {
    delete clay.demo;
  }
});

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
