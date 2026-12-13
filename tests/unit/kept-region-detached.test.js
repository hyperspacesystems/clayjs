/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

import { jest } from "@jest/globals";

/**
 * A node that just left the page, in a kept file.
 *
 * <html save="marked"> means nothing outside the kept parts is saved, so nothing there is
 * undoable. But a card removed from a kept list has no ancestors left to ask: its old
 * parent was already judged, and the removal is exactly the edit a person expects to take
 * back. So a detached node answers as it would in any file, and the undo engine records
 * the removal.
 */

const SRC = [
  "<!DOCTYPE html>",
  '<html save="marked" autosave>',
  "<head><title>Groceries</title></head>",
  "<body>",
  '<header class=toolbar><span id=badge>0</span> &copy; shop</header>',
  '<ul id="l" save>',
  '  <li data-id="a">Apples</li>',
  '  <li data-id="b">Bread</li>',
  '  <li data-id="c">Cheese</li>',
  "</ul>",
  "<footer>end</footer>",
  "</body>",
  "</html>",
].join("\n");

let resolveRegionPolicy;
let undo;

const badge = () => document.querySelector("#badge");
const list = () => document.querySelector("#l");
const ids = () => [...list().querySelectorAll("li")].map((el) => el.dataset.id);

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeAll(async () => {
  window.clayEditMode = true;
  window.scrollTo = () => {};
  window.clay = window.clay || {};
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ msg: "Saved" }) }));

  ({ resolveRegionPolicy } = await import("../../src/lib/region-policy.js"));
  window.clay.region = { resolveRegionPolicy };
  const autosaveState = await import("../../src/lib/autosave-state.js");
  autosaveState.setAutosaveActive(true);
  const undoPlugin = await import("../../src/plugins/undo.js");
  undo = undoPlugin.undo;
  window.clay.undo = undo;
  expect(await undoPlugin.ready).not.toBe(null);
  await flush();
});

afterAll(() => {
  undo?.stop?.();
});

test("a row removed from a kept part is still undoable", () => {
  const part = list().cloneNode(true);
  const row = part.querySelector('[data-id="b"]');
  row.remove();

  const policy = resolveRegionPolicy(row);
  expect(policy.undoable).toBe(true);
  expect(policy.outsideKept).toBeUndefined();
});

test("an element on the page outside every kept part is not", () => {
  const policy = resolveRegionPolicy(badge());
  expect(policy.undoable).toBe(false);
  expect(policy.outsideKept).toBe(true);
});

test("an element inside a detached copy of the page answers by where it sat", () => {
  const copy = document.documentElement.cloneNode(true);
  const policy = resolveRegionPolicy(copy.querySelector("#badge"));
  expect(policy.undoable).toBe(false);
  expect(policy.outsideKept).toBe(true);

  const inPart = resolveRegionPolicy(copy.querySelector('[data-id="b"]'));
  expect(inPart.undoable).toBe(true);
});

test("removing a row from the kept list is one undo step that puts it back", async () => {
  const before = ids();
  expect(before).toEqual(["a", "b", "c"]);
  const row = list().querySelector('[data-id="b"]');

  undo.commit("Remove row", () => row.remove());
  expect(ids()).toEqual(["a", "c"]);

  const undone = undo.undo();
  expect(undone.ok).toBe(true);
  await flush();

  expect(ids()).toEqual(["a", "b", "c"]);
  expect(list().children[1]).toBe(row);
});
