import { jest } from "@jest/globals";
import { until } from "../helpers/until.js";

// The bootstrap's clay.start hands calls to the version registry (clay.__startCall) only
// once clay.ready resolves. Installed earlier, app code ran before edit mode and the
// plugins were in place: a start that read clay.undo found it missing. The undo plugin
// here holds clay.ready with a ready promise of its own.

let resolveUndo;

jest.unstable_mockModule("../../src/plugins/undo.js", () => ({
  default: {},
  undo: {},
  init: () => {},
  ready: new Promise((resolve) => { resolveUndo = resolve; }),
}));

afterEach(() => {
  delete window.clay;
  delete window.clayEditMode;
  jest.restoreAllMocks();
});

test("clay.__startCall appears with clay.ready, not while a plugin is still getting ready", async () => {
  document.documentElement.innerHTML = "<head><title>Document</title></head><body><p>Hi</p></body>";
  let readyResolved = false;
  window.clay = {};
  window.clay.ready = new Promise(() => {});
  window.clayEditMode = true;
  globalThis.fetch = jest.fn(async () => ({
    ok: true, status: 200, redirected: false, type: "basic",
    headers: { get: () => null },
    json: async () => ({}),
    text: async () => "<!DOCTYPE html><html><head><title>Document</title></head><body><p>Hi</p></body></html>",
  }));
  document.addEventListener("clay:ready", () => { readyResolved = true; }, { once: true });
  const { boot } = await import("../../src/loader.js");
  const booted = boot("https://clayjs.com/v1", new URLSearchParams("plugins=undo&exclude=richclay"), () => {});
  await until(() => typeof resolveUndo === "function" && window.clay.isEditMode !== undefined, { what: "boot to reach the plugins" });
  await new Promise((r) => setTimeout(r, 20));
  expect(readyResolved).toBe(false);
  expect(window.clay.__startCall).toBeUndefined();
  resolveUndo();
  await booted;
  expect(readyResolved).toBe(true);
  expect(typeof window.clay.__startCall).toBe("function");
});
