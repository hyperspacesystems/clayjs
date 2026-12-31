import { jest } from "@jest/globals";

/**
 * An HTML file opened from disk keeps its edits in this browser, and once the person has used
 * it for a while a card offers Hyperclay Desktop. The host's answer and the person's clicks and keys
 * are the inputs, so the test stubs discovery and drives events.
 */

const hostMeta = jest.fn();
const hostMetaOutcome = jest.fn();
jest.unstable_mockModule("../../src/core/host-meta.js", () => ({ hostMeta, hostMetaOutcome }));
const downloadHtml = jest.fn(async () => true);
jest.unstable_mockModule("../../src/core/download.js", () => ({ documentName: () => "weekend", appFileName: () => "weekend.htmlclay", downloadHtml }));

const card = () => document.querySelector("[data-clay-offer]");
const button = (name) => [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

const load = async () => {
  jest.resetModules();
  return import("../../src/core/no-host-notice.js");
};

const settles = (outcome) => {
  hostMeta.mockResolvedValue({ spec: outcome === "ok" ? 1 : null, extensions: [], document: null });
  hostMetaOutcome.mockReturnValue(outcome);
};

function page() {
  document.body.innerHTML = '<h1 editable="plain">Title</h1><p persist>Note</p><input type="checkbox" persist><ul><li data-id="a">A</li></ul>';
  return [...document.body.querySelectorAll("h1, p, input, li")];
}

function use(targets, times) {
  for (let i = 0; i < times; i += 1) {
    const el = targets[i % targets.length];
    el.dispatchEvent(new Event(i % 2 ? "keydown" : "pointerdown", { bubbles: true }));
  }
}

beforeEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
  delete window.clay;
  hostMeta.mockReset();
  hostMetaOutcome.mockReset();
  downloadHtml.mockClear();
  jest.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  card()?.remove();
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

test("the card waits until the page has been used across several parts, then offers Hyperclay Desktop", async () => {
  settles("none");
  const { check, MIN_ACTIONS, COPY } = await load();
  const targets = page();

  await check({ show: true });
  expect(console.info).toHaveBeenCalledTimes(1);
  expect(card()).toBeNull();

  use(targets, MIN_ACTIONS - 1);
  await flush();
  expect(card()).toBeNull();

  use(targets, 1);
  await flush();
  expect(card()).not.toBeNull();
  expect(card().getAttribute("clay")).toBe("no-save no-watch no-snapshot");
  expect(card().textContent).toContain(COPY.title);
  expect(button(COPY.primary)).toBeTruthy();
  expect(card().querySelector('a[href^="https://github.com/"]').textContent).toBe(COPY.footerSource);
});

test("many clicks on one spot are not use of the page", async () => {
  const { watchUse, MIN_ACTIONS } = await load();
  const targets = page();
  const show = jest.fn();
  const stop = watchUse(show);

  use([targets[0]], MIN_ACTIONS * 3);
  expect(show).not.toHaveBeenCalled();

  use(targets, MIN_ACTIONS);
  expect(show).toHaveBeenCalledTimes(1);
  stop();
});

test("Close holds the card for three days, and Don't show again holds it for good", async () => {
  settles("none");
  let mod = await load();
  const targets = page();
  await mod.check({ show: true });
  use(targets, mod.MIN_ACTIONS);
  await flush();

  const before = Date.now();
  button(mod.COPY.close).click();
  const held = JSON.parse(localStorage.getItem(mod.STATE_KEY));
  expect(held.until).toBeGreaterThanOrEqual(before + mod.SNOOZE_MS);
  expect(mod.offerHeld()).toBe(true);
  expect(mod.offerHeld(held.until + 1)).toBe(false);

  await new Promise((resolve) => setTimeout(resolve, 250));
  mod = await load();
  await mod.check({ show: true });
  use(targets, mod.MIN_ACTIONS * 2);
  await flush();
  expect(card()).toBeNull();

  localStorage.clear();
  mod = await load();
  await mod.check({ show: true });
  use(targets, mod.MIN_ACTIONS);
  await flush();
  button(mod.COPY.never).click();
  expect(JSON.parse(localStorage.getItem(mod.STATE_KEY))).toEqual({ never: true });
  expect(mod.offerHeld(Date.now() + 10 * mod.SNOOZE_MS)).toBe(true);
});

test("the first card already downloads the page with its changes, as a file that every computer opens", async () => {
  settles("none");
  const { check, MIN_ACTIONS, COPY } = await load();
  const targets = page();
  window.clay = { getHTML: () => "<!DOCTYPE html><html><body>edited page</body></html>" };
  await check({ show: true });
  use(targets, MIN_ACTIONS);
  await flush();

  expect([...card().querySelectorAll("button")].map((one) => one.textContent).filter(Boolean)).toEqual([COPY.primary, COPY.nextButtonChanged, COPY.never]);
  button(COPY.nextButtonChanged).click();
  await flush();
  expect(downloadHtml).toHaveBeenCalledWith({ html: "<!DOCTYPE html><html><body>edited page</body></html>", name: "weekend.html" });
  expect(card().textContent).toContain(COPY.afterPage);
  expect(button(COPY.primary)).toBeTruthy();

  downloadHtml.mockResolvedValueOnce(false);
  card().remove();
  const again = await load();
  await again.check({ show: true });
  use(targets, MIN_ACTIONS);
  await flush();
  button(COPY.nextButtonChanged).click();
  await flush();
  expect(card().textContent).not.toContain(COPY.afterPage);
});

test("Get Hyperclay Desktop turns the card into the next step, which saves a Hyperclay Desktop file with the changes", async () => {
  settles("none");
  const { check, MIN_ACTIONS, COPY } = await load();
  const targets = page();
  const open = jest.spyOn(window, "open").mockImplementation(() => null);
  let edited = false;
  window.clay = { demo: { hasEdits: () => edited }, getHTML: () => "<!DOCTYPE html><html><body>edited page</body></html>" };
  await check({ show: true });
  use(targets, MIN_ACTIONS);
  await flush();

  button(COPY.primary).click();
  expect(open).toHaveBeenCalledWith("https://htmlclay.com/", "_blank", "noopener");
  expect(card().textContent).toContain(COPY.nextUnchanged);
  expect(button(COPY.nextButtonUnchanged)).toBeTruthy();

  card().remove();
  edited = true;
  const again = await load();
  page();
  await again.check({ show: true });
  use([...document.body.querySelectorAll("h1, p, input, li")], MIN_ACTIONS);
  await flush();
  button(COPY.primary).click();
  button(COPY.nextButtonChanged).click();
  await flush();
  expect(downloadHtml).toHaveBeenCalledWith({ html: "<!DOCTYPE html><html><body>edited page</body></html>", name: "weekend.htmlclay" });
  expect(card().textContent).toContain(COPY.after);
});

test("older edits moved aside are offered at once, even when the card is held", async () => {
  settles("none");
  const { check, STATE_KEY } = await load();
  localStorage.setItem(STATE_KEY, JSON.stringify({ never: true }));
  const downloadEarlier = jest.fn();
  window.clay = { demo: { movedAside: () => true, downloadEarlier } };
  page();

  await check({ show: true });
  await flush();

  expect(card()).not.toBeNull();
  button("Download earlier edits").click();
  expect(downloadEarlier).toHaveBeenCalledTimes(1);
});

test("a page a host answered for gets nothing, in the console or the page", async () => {
  settles("ok");
  const { check, MIN_ACTIONS } = await load();
  const targets = page();

  await check({ show: true });
  use(targets, MIN_ACTIONS * 2);
  await flush();

  expect(console.info).not.toHaveBeenCalled();
  expect(card()).toBeNull();
});

test("the card stays away while the Block editor's save chip says where the page is kept, and leaves if it was up", async () => {
  settles("none");
  const { check } = await load();
  const targets = page();
  const chipSays = (state) => document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state } }));

  await check({ show: true });
  use(targets, 10);
  await flush();
  expect(card()).not.toBe(null);
  chipSays("browser");
  expect(card()).toBe(null);

  const fresh = await load();
  chipSays("unavailable");
  await fresh.check({ show: true });
  use(targets, 10);
  await flush();
  expect(card()).toBe(null);
});
