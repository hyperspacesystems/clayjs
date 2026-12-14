import { jest } from "@jest/globals";

/**
 * A page with editable parts that nothing can save tells the person before they type:
 * one console line for whoever has a console open, and, where the caller asks for it,
 * a notice with somewhere to go. The host's answer is the only input, so the test
 * stubs discovery and drives each outcome.
 */

const hostMeta = jest.fn();
const hostMetaOutcome = jest.fn();
jest.unstable_mockModule("../../src/core/host-meta.js", () => ({ hostMeta, hostMetaOutcome }));

const noticeEl = () => document.querySelector("[data-clay-no-host]");
const dismissButton = () => noticeEl()?.querySelector('button[aria-label="Dismiss save notice"]');

const load = async () => {
  jest.resetModules();
  return import("../../src/core/no-host-notice.js");
};

const settles = (outcome) => {
  hostMeta.mockResolvedValue({ spec: outcome === "ok" ? 1 : null, extensions: [], document: null });
  hostMetaOutcome.mockReturnValue(outcome);
};

beforeEach(() => {
  document.body.innerHTML = "";
  hostMeta.mockReset();
  hostMetaOutcome.mockReset();
  jest.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("a page with editable parts is found however the page marks them", async () => {
  const { hasEditableParts } = await load();

  const marks = ['<p persist>x</p>', '<p contenteditable="true">x</p>', '<p editmode:contenteditable="true">x</p>', '<script type="application/json" data-rules-name="api">{}</script>'];
  for (const html of marks) {
    document.body.innerHTML = html;
    expect([html, hasEditableParts()]).toEqual([html, true]);
  }

  document.body.innerHTML = "<article><p>Just a page</p></article>";
  expect(hasEditableParts()).toBe(false);
});

test("a document, a sheet or a page that opens in edit is found by its own mark", async () => {
  const { hasEditableParts } = await load();

  const marks = [
    '<article data-blockeditor="1"><p>x</p></article>',
    '<div sheet-workbook><table></table></div>',
  ];
  for (const html of marks) {
    document.body.innerHTML = html;
    expect([html, hasEditableParts()]).toEqual([html, true]);
  }

  document.documentElement.setAttribute("opens-in", "edit");
  expect(hasEditableParts()).toBe(true);
  document.documentElement.removeAttribute("opens-in");
});

test("a page that says it is not editable gets nothing to say about saving", async () => {
  const { hasEditableParts } = await load();

  document.body.innerHTML = '<p contenteditable="false">x</p>';
  expect(hasEditableParts()).toBe(false);

  document.body.innerHTML = '<p persist>x</p>';
  document.documentElement.setAttribute("viewonly", "");
  expect(hasEditableParts()).toBe(false);
  document.documentElement.removeAttribute("viewonly");
});

test("check with show puts up one notice with both links and logs one line", async () => {
  settles("none");
  const { check } = await load();

  await check({ show: true });

  expect(console.info).toHaveBeenCalledTimes(1);
  const line = console.info.mock.calls[0][0];
  expect(line.startsWith("clayjs:")).toBe(true);
  expect(line).toContain("HTML Clay");
  expect(line).toContain("hyperclay.com");
  expect(document.querySelectorAll("[data-clay-no-host]").length).toBe(1);
  expect(noticeEl().getAttribute("clay")).toBe("no-save no-watch no-snapshot");
  expect([...noticeEl().querySelectorAll("a")].map((a) => a.href)).toEqual(["https://htmlclay.com/", "https://hyperclay.com/"]);
  const noticeText = noticeEl().querySelector("span").textContent;
  expect(noticeText).toContain("HTML Clay");
  expect(noticeText).toContain("hyperclay.com");

  await check({ show: true });

  expect(document.querySelectorAll("[data-clay-no-host]").length).toBe(1);
  expect(console.info).toHaveBeenCalledTimes(1);
});

test("a page a host answered for gets nothing, in the console or the page", async () => {
  settles("ok");
  const { check } = await load();

  await check({ show: true });

  expect(console.info).not.toHaveBeenCalled();
  expect(noticeEl()).toBeNull();
});

test("check with show false logs the line and puts up nothing", async () => {
  settles("none");
  const { check } = await load();

  await check({ show: false });

  expect(console.info).toHaveBeenCalledTimes(1);
  expect(noticeEl()).toBeNull();
});

test("the notice's Dismiss button hides it", async () => {
  settles("none");
  const { check } = await load();
  await check({ show: true });
  expect(noticeEl().style.getPropertyValue("display")).not.toBe("none");

  dismissButton().click();

  expect(noticeEl().style.getPropertyValue("display")).toBe("none");
});
