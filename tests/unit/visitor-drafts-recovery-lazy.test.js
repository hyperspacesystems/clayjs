import { beforeEach, afterEach, expect, jest, test } from "@jest/globals";
import { IDBFactory } from "fake-indexeddb";
import { waitFor, useFactory, noDatabase } from "./helpers/visitor-drafts-idb.js";
import { $ } from "./helpers/editor-ui.js";

const loaded = jest.fn();
const openRecovery = jest.fn();
const recoveryDrafts = jest.fn(async () => "the copies");
const hasRecoveryDrafts = jest.fn();
jest.unstable_mockModule("../../src/plugins/visitor-drafts/recovery-menu.js", () => {
  loaded();
  return { openRecovery };
});
jest.unstable_mockModule("../../src/plugins/visitor-drafts.js", () => ({ recoveryDrafts, hasRecoveryDrafts }));

beforeEach(() => {
  jest.resetModules();
  loaded.mockClear();
  openRecovery.mockReset();
  hasRecoveryDrafts.mockReset().mockResolvedValue(true);
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  window.clay = {};
  useFactory(new IDBFactory());
});
afterEach(() => { jest.restoreAllMocks(); noDatabase(); });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const item = () => $('[data-menu-id="clay.earlier-drafts"]', "menu");

test("the copies are looked for when Settings opens, and the panel is fetched when somebody asks for it", async () => {
  const { start } = await import("../../src/plugins/menu/visitor.js");
  start();
  document.dispatchEvent(new CustomEvent("clay:drafts-saved"));
  window.dispatchEvent(new StorageEvent("storage", { key: "draft" }));
  await settle();
  expect(hasRecoveryDrafts).not.toHaveBeenCalled();

  window.clay.menu.open();
  await waitFor(item, "Earlier versions");
  expect(loaded).not.toHaveBeenCalled();
  item().click();
  await waitFor(() => openRecovery.mock.calls.length, "the panel");
  expect(openRecovery).toHaveBeenCalledWith("the copies", { anchor: window.clay.menu.button });
});

test("Settings has the item only once a copy exists, and an app's File menu always has it", async () => {
  hasRecoveryDrafts.mockResolvedValue(false);
  const { start } = await import("../../src/plugins/menu/visitor.js");
  start();
  const menu = window.clay.menu;
  const inFile = () => menu.fileItems().some(({ id }) => id === "clay.earlier-drafts");
  expect(inFile()).toBe(true);
  menu.open();
  await settle();
  expect(item()).toBeNull();
  menu.close();
  hasRecoveryDrafts.mockResolvedValue(true);
  menu.open();
  await waitFor(item, "Earlier versions");
  menu.close();
  hasRecoveryDrafts.mockRejectedValue(new Error("unavailable"));
  menu.open();
  await waitFor(() => !item(), "no item that cannot open");
  expect(inFile()).toBe(true);
});

test("a browser without IndexedDB has no versions and no item", async () => {
  noDatabase();
  const { start } = await import("../../src/plugins/menu/visitor.js");
  start();
  window.clay.menu.open();
  await settle();
  expect(hasRecoveryDrafts).not.toHaveBeenCalled();
  expect(window.clay.menu.fileItems().some(({ id }) => id === "clay.earlier-drafts")).toBe(false);
});

test("a panel that could not open says so, and opens on the next press", async () => {
  const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
  openRecovery.mockImplementationOnce(() => { throw new Error("load interrupted"); });
  const { start } = await import("../../src/plugins/menu/visitor.js");
  start();
  const row = window.clay.menu.fileItems().find(({ id }) => id === "clay.earlier-drafts");
  await row.run();
  await waitFor(() => $(".clay-menu-note", "menu").textContent.includes("couldn't be opened"), "the note");
  expect(warning).toHaveBeenCalledTimes(1);
  await row.run();
  await waitFor(() => openRecovery.mock.calls.length === 2, "the second try");
});
