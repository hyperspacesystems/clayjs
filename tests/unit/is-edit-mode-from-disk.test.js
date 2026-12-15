/**
 * @jest-environment-options {"url": "file:///tmp/app.html"}
 */
import { jest } from "@jest/globals";

// Scenario: a page opened from disk has no host, and whoever opened the file owns it,
// so they may edit it. An authored <html viewonly> still refuses.

test("a page opened from disk is editable", async () => {
  jest.resetModules();
  const mod = await import("../../src/core/is-edit-mode.js");
  expect(mod.fromDisk).toBe(true);
  expect(mod.canEdit).toBe(true);
});

test("an authored viewonly still refuses on a page opened from disk", async () => {
  jest.resetModules();
  document.documentElement.setAttribute("viewonly", "");
  const mod = await import("../../src/core/is-edit-mode.js");
  expect(mod.fromDisk).toBe(true);
  expect(mod.canEdit).toBe(false);
});
