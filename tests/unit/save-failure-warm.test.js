/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";

// A save fails offline most of all, when nothing more can be downloaded. So core fetches
// the failure notice and its toast stack just after boot or at the person's first input,
// whichever comes first, and only on a page where nothing else reports failures.

const preload = jest.fn();
jest.unstable_mockModule("../../src/ui/toast-lazy.js", () => ({
  default: jest.fn(),
  toastPersistent: jest.fn(),
  dismissPersistent: jest.fn(),
  preload,
}));

const chipLoaded = jest.fn();
jest.unstable_mockModule("../../src/plugins/indicator-chip.js", () => {
  chipLoaded();
  return { show: jest.fn(), showPage: jest.fn(), remove: jest.fn() };
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  window.clayEditMode = true;
  window.clay = {};
  document.body.innerHTML = '<div id="content">start</div>';
  globalThis.fetch = window.fetch = jest.fn(async () => ({
    ok: false, status: 404, statusText: "Not Found", headers: { get: () => null }, text: async () => "",
  }));
  await import("../../src/core/save.js");
  await sleep(50);
}, 20000);

test("an untouched page gets the toast stack just after boot, for a network that goes before the first key", async () => {
  await sleep(1000);
  expect(preload).not.toHaveBeenCalled();
  await sleep(1500);
  expect(preload).toHaveBeenCalledTimes(1);
});

test("the first input fetches it at once", async () => {
  jest.resetModules();
  preload.mockClear();
  await import("../../src/core/save.js");
  document.getElementById("content").dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "a" }));
  await sleep(100);
  expect(preload).toHaveBeenCalled();
});

test("a page with the save chip gets the chip's drawing instead", async () => {
  const { saveFeedback } = await import("../../src/core/save-feedback.js");
  const { warm } = await import("../../src/core/save-failure-notice.js");
  preload.mockClear();
  expect(chipLoaded).not.toHaveBeenCalled();
  saveFeedback.chip = true;
  warm();
  await sleep(50);
  saveFeedback.chip = false;
  expect(chipLoaded).toHaveBeenCalledTimes(1);
  expect(preload).not.toHaveBeenCalled();
});

test("a page with its own feedback never fetches the toast stack", async () => {
  const { warm } = await import("../../src/core/save-failure-notice.js");
  preload.mockClear();
  window.clay.saveFeedback = "own";
  warm();
  expect(preload).not.toHaveBeenCalled();
  delete window.clay.saveFeedback;
  warm();
  expect(preload).toHaveBeenCalledTimes(1);
});
