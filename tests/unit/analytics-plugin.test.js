import { jest } from "@jest/globals";

/**
 * Site analytics. The tracker half drives src/plugins/analytics/tracker.js directly: nothing is
 * sent before a trusted interaction, the config decides, the pageview, the goals, the leave
 * beacon, Web Vitals, frustration and errors all end up in /_/collect, and every privacy gate
 * (self view, automation, GPC, the visitor's own opt-out, the European time zone) goes silent.
 *
 * The plugin half checks the two things a page depends on: the owner's own visits never count,
 * and the host's injected tag never reaches the document the visitor saves.
 */

const mode = { canEdit: false, isOwner: false, isDraftMode: false };
jest.unstable_mockModule("../../src/core/is-edit-mode.js", () => ({
  canEdit: mode.canEdit,
  isOwner: mode.isOwner,
  isDraftMode: mode.isDraftMode,
}));

const { createTracker, startAnalytics } = await import("../../src/plugins/analytics/tracker.js");

const COLLECT = `/_/collect?document-url=${encodeURIComponent(window.location.href)}`;
const wait = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

let sections = [];

function sectionObserver() {
  window.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      sections.push(this);
    }
    observe(element) {
      this.element = element;
    }
    unobserve() {}
    disconnect() {}
  };
}

function intersect(element) {
  for (const observer of sections) observer.callback([{ isIntersecting: true, target: element }], observer);
}

function harness(over = {}) {
  const sent = [];
  let reporter = null;
  const readConfig = over.config ?? (async () => ({ ok: true, active: true }));
  let reads = 0;
  const tracker = createTracker({
    win: window,
    doc: document,
    selfView: over.selfView ?? (() => false),
    send: (url, body) => sent.push({ url, body: JSON.parse(body) }),
    config: () => {
      reads += 1;
      return readConfig();
    },
    vitals: (callback) => {
      reporter = callback;
    },
    trusted: over.trusted ?? ((event) => event.__trusted === true),
  });
  return { tracker, sent, report: (name, value) => reporter?.(name, value), reads: () => reads };
}

const events = (sent) => sent.flatMap((beacon) => beacon.body.events);

function trustedEvent(target, type, properties = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  event.__trusted = true;
  for (const [key, value] of Object.entries(properties)) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  target.dispatchEvent(event);
  return event;
}

function click(target, x = 10, y = 10) {
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y });
  event.__trusted = true;
  target.dispatchEvent(event);
  return event;
}

async function active(over = {}) {
  const page = harness(over);
  trustedEvent(window, "pointerdown");
  await wait();
  return page;
}

beforeEach(() => {
  document.body.innerHTML = "";
  sections = [];
  sectionObserver();
  delete window.__clayAnalytics;
  try { window.localStorage.clear(); } catch {}
});

test("nothing is sent and the config is not read before the first trusted interaction", async () => {
  const { sent, reads } = harness();
  await wait();
  expect(reads()).toBe(0);
  expect(sent).toHaveLength(0);
});

test("an untrusted pointerdown does not start the tracker", async () => {
  const sent = [];
  let reads = 0;
  createTracker({
    win: window,
    doc: document,
    send: (url, body) => sent.push({ url, body }),
    config: async () => {
      reads += 1;
      return { ok: true, active: true };
    },
    vitals: () => {},
  });
  window.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  await wait();
  expect(reads).toBe(0);
  expect(sent).toHaveLength(0);
});

test("the first trusted interaction sends one beacon with the pageview and goals queued before it", async () => {
  const page = harness();
  expect(page.tracker.track("early")).toBe(true);
  trustedEvent(window, "pointerdown");
  await wait();

  expect(page.sent).toHaveLength(1);
  expect(page.sent[0].url).toBe(COLLECT);
  expect(page.sent[0].body.pv).toMatch(/^[0-9a-f]{16}$/);
  expect(typeof page.sent[0].body.tz).toBe("string");
  expect(page.sent[0].body.events).toEqual([
    { t: "pageview", ref: "" },
    { t: "goal", name: "early", props: {} },
  ]);
});

test("a click on data-clay-goal sends the goal at once with its data-clay-* values", async () => {
  document.body.innerHTML = '<a href="/checklist.html" data-clay-goal="checklist-open" data-clay-where="hero">Open</a>';
  const page = await active();
  expect(page.sent).toHaveLength(1);

  click(document.querySelector("a"));
  await wait();

  expect(page.sent).toHaveLength(2);
  expect(page.sent[1].body.events).toEqual([
    { t: "goal", name: "checklist-open", props: { where: "hero" } },
  ]);
});

test("a submit of a form with data-clay-goal sends the goal", async () => {
  document.body.innerHTML = '<form data-clay-goal="signup"><input name="email"></form>';
  const page = await active();

  trustedEvent(document.querySelector("form"), "submit");
  await wait();

  expect(events(page.sent)).toContainEqual({ t: "goal", name: "signup", props: {} });
});

test("clay:comment-posted and clay:newsletter-subscribed record the built-in goals", async () => {
  const page = await active();

  document.dispatchEvent(new window.Event("clay:comment-posted"));
  document.dispatchEvent(new window.Event("clay:newsletter-subscribed"));
  await wait();

  const names = events(page.sent).filter((event) => event.t === "goal").map((event) => event.name);
  expect(names).toEqual(["comment-submitted", "newsletter-signup-submitted"]);
});

test("going hidden sends one leave beacon with scroll, engaged time, the sections reached and the Web Vitals so far, and going hidden again sends no second leave", async () => {
  document.body.innerHTML = '<section data-clay-section="pay-progression">Pay</section>';
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 2000, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 1000, configurable: true });
  Object.defineProperty(window, "scrollY", { value: 500, configurable: true });

  const page = await active();
  window.dispatchEvent(new window.Event("scroll"));
  intersect(document.querySelector("section"));
  page.report("LCP", 1200);

  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new window.Event("visibilitychange"));
  await wait();

  const leave = events(page.sent).find((event) => event.t === "leave");
  expect(leave).toEqual({ t: "leave", scroll: 0.75, engaged: expect.any(Number) });
  expect(leave.engaged).toBeGreaterThanOrEqual(0);
  expect(events(page.sent)).toContainEqual({ t: "section", name: "pay-progression" });
  expect(events(page.sent)).toContainEqual({ t: "vital", name: "LCP", value: 1200 });

  const before = page.sent.length;
  document.dispatchEvent(new window.Event("visibilitychange"));
  await wait();
  expect(page.sent).toHaveLength(before);

  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

test("a Web Vital reported after the leave beacon goes in its own small beacon", async () => {
  const page = await active();
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();
  const before = page.sent.length;

  page.report("INP", 240);
  await wait();

  expect(page.sent).toHaveLength(before + 1);
  expect(page.sent.at(-1).body.events).toEqual([{ t: "vital", name: "INP", value: 240 }]);
});

test("three clicks in one spot within a second are one rage click and no dead clicks", async () => {
  document.body.innerHTML = '<button class="buy">Buy</button>';
  const page = await active();
  const button = document.querySelector("button");

  click(button, 100, 100);
  click(button, 102, 101);
  click(button, 99, 103);
  await wait(1100);
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();

  const all = events(page.sent);
  expect(all.filter((event) => event.t === "rage")).toEqual([{ t: "rage", selector: "button.buy" }]);
  expect(all.filter((event) => event.t === "dead")).toEqual([]);
});

test("a click on a button that changes nothing within a second is a dead click; one that changes the DOM is not", async () => {
  document.body.innerHTML = '<button id="save">Save</button>';
  const page = await active();

  click(document.querySelector("#save"));
  await wait(1100);
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();
  expect(events(page.sent).filter((event) => event.t === "dead")).toEqual([
    { t: "dead", selector: "button#save" },
  ]);

  document.body.innerHTML = '<button id="next">Next</button>';
  const second = await active();
  click(document.querySelector("#next"));
  document.body.appendChild(document.createElement("div"));
  await wait(1100);
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();
  expect(events(second.sent).filter((event) => event.t === "dead")).toEqual([]);
});

test("errors are grouped and capped at five per pageview", async () => {
  const page = await active();

  for (let i = 1; i <= 6; i += 1) {
    window.dispatchEvent(new window.ErrorEvent("error", { message: `boom-${i}`, filename: "app.js", lineno: i }));
  }
  await wait();
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();

  const errors = events(page.sent).filter((event) => event.t === "error");
  expect(errors).toHaveLength(5);
  expect(errors.map((event) => event.message)).toEqual(["boom-1", "boom-2", "boom-3", "boom-4", "boom-5"]);
});

test("an inactive answer sends nothing and track answers false", async () => {
  const page = harness({ config: async () => ({ ok: true, active: false }) });
  trustedEvent(window, "pointerdown");
  await wait();

  expect(page.sent).toHaveLength(0);
  expect(page.tracker.track("late")).toBe(false);
});

test("a self view, GPC, navigator.webdriver, #clay-analytics-off and a European time zone with exclusion each send nothing", async () => {
  const cases = [
    { over: { selfView: () => true }, reason: "self" },
    { over: {}, reason: "gpc", patch: () => Object.defineProperty(window.navigator, "globalPrivacyControl", { value: true, configurable: true }) },
    { over: {}, reason: "automation", patch: () => Object.defineProperty(window.navigator, "webdriver", { value: true, configurable: true }) },
    { over: {}, reason: "opted-out", patch: () => { window.location.hash = "#clay-analytics-off"; } },
    { over: { config: async () => ({ ok: true, active: true, excludeEu: true }) }, reason: "", zone: "Europe/Paris" },
  ];

  for (const item of cases) {
    const undo = item.patch?.();
    const spy = item.zone
      ? jest.spyOn(Intl, "DateTimeFormat").mockReturnValue({ resolvedOptions: () => ({ timeZone: item.zone }) })
      : null;
    try {
      const page = harness(item.over);
      if (item.reason) expect(page.tracker.reason).toBe(item.reason);
      trustedEvent(window, "pointerdown");
      await wait();
      expect(page.sent).toHaveLength(0);
      if (!item.reason) expect(page.tracker.active()).toBe(false);
    } finally {
      spy?.mockRestore();
      if (item.reason === "opted-out") {
        window.location.hash = "";
        window.localStorage.clear();
      }
      if (item.reason === "gpc") delete window.navigator.globalPrivacyControl;
      if (item.reason === "automation") delete window.navigator.webdriver;
    }
  }
});

// Guards British visitors being dropped by the exclusion switch, which covers only the EU, the EEA
// and Switzerland since UK law allows a site's own statistics without consent.
test("a British time zone with exclusion on still counts the visit", async () => {
  const spy = jest.spyOn(Intl, "DateTimeFormat").mockReturnValue({ resolvedOptions: () => ({ timeZone: "Europe/London" }) });
  try {
    const page = harness({ config: async () => ({ ok: true, active: true, excludeEu: true }) });
    trustedEvent(window, "pointerdown");
    await wait();
    expect(page.tracker.active()).toBe(true);
    expect(page.sent.length).toBeGreaterThan(0);
  } finally {
    spy.mockRestore();
  }
});

test("startAnalytics returns the same tracker the second time", () => {
  const options = { config: async () => ({ ok: false }), send: () => {} };
  const first = startAnalytics(options);
  const second = startAnalytics(options);
  expect(second).toBe(first);
  delete window.__clayAnalytics;
});

test("the plugin never starts for an owner or an editor, even on a viewonly page", async () => {
  mode.isOwner = true;
  mode.canEdit = false;
  const { analytics } = await import("../../src/plugins/analytics.js");

  expect(window.__clayAnalytics.reason).toBe("self");
  expect(analytics.track("owner-click")).toBe(false);
  expect(analytics.active()).toBe(false);

  mode.isOwner = false;
  mode.canEdit = true;
  delete window.__clayAnalytics;
  const editor = await import("../../src/plugins/analytics.js?editor");
  expect(window.__clayAnalytics.reason).toBe("self");
  expect(editor.analytics.track("editor-click")).toBe(false);
  mode.canEdit = false;
});

test("the injected tag never reaches a save", async () => {
  document.body.innerHTML =
    '<script data-clay-analytics src="/_/analytics.js?v=1" defer clay="no-save no-snapshot no-watch no-copy"></script>';
  const { captureSaveClone, serializeClone } = await import("../../src/core/snapshot.js");
  const html = serializeClone(captureSaveClone({ flushUndo: false, authored: false }));
  expect(html).not.toContain("data-clay-analytics");
});

test("the collect URL keeps only utm parameters and ref, so no fragment or token is sent", async () => {
  window.history.replaceState({}, "", "/page?token=SECRET&utm_source=news#share=abc");
  try {
    const page = await active();
    expect(page.sent).toHaveLength(1);
    const sentUrl = new URL(page.sent[0].url, window.location.origin);
    const documentUrl = sentUrl.searchParams.get("document-url");
    expect(documentUrl).toContain("utm_source=news");
    expect(documentUrl).not.toContain("SECRET");
    expect(documentUrl).not.toContain("share");
  } finally {
    window.history.replaceState({}, "", "/");
  }
});

test("quoted text inside an error message is replaced before the error is sent", async () => {
  const page = await active();

  window.dispatchEvent(new window.ErrorEvent("error", {
    message: "Unexpected token 'a', \"alice@example.com\" is not valid",
    filename: "app.js",
    lineno: 3,
  }));
  await wait();
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();

  const error = events(page.sent).find((event) => event.t === "error");
  expect(error.message).toBe('Unexpected token "\u2026", "\u2026" is not valid');
});

test("a goal carries the sections reached and the scroll snapshot ahead of it in the same beacon", async () => {
  document.body.innerHTML =
    '<section data-clay-section="pricing">Pricing</section><a href="/start" data-clay-goal="signup">Start</a>';
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 2000, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 1000, configurable: true });
  Object.defineProperty(window, "scrollY", { value: 500, configurable: true });

  const page = await active();
  window.dispatchEvent(new window.Event("scroll"));
  intersect(document.querySelector("section"));
  click(document.querySelector("a"));
  await wait();

  expect(page.sent.at(-1).body.events).toEqual([
    { t: "leave", scroll: 0.75, engaged: expect.any(Number) },
    { t: "section", name: "pricing" },
    { t: "goal", name: "signup", props: {} },
  ]);
});

test("coming back to the tab and reading deeper sends an updated leave, and dead clicks still fire, while repeated hides with no new activity send nothing", async () => {
  document.body.innerHTML = '<button id="next">Next</button>';
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 2000, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 1000, configurable: true });
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true });

  const page = await active();
  window.dispatchEvent(new window.Event("scroll"));

  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new window.Event("visibilitychange"));
  const first = events(page.sent).find((event) => event.t === "leave");
  expect(first.scroll).toBe(0.5);

  const afterFirstHide = page.sent.length;
  document.dispatchEvent(new window.Event("visibilitychange"));
  expect(page.sent).toHaveLength(afterFirstHide);

  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  document.dispatchEvent(new window.Event("visibilitychange"));
  await wait(30);
  Object.defineProperty(window, "scrollY", { value: 900, configurable: true });
  window.dispatchEvent(new window.Event("scroll"));

  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new window.Event("visibilitychange"));

  const leaves = events(page.sent).filter((event) => event.t === "leave");
  const second = leaves.at(-1);
  expect(leaves.length).toBeGreaterThan(1);
  expect(second.scroll).toBe(0.95);
  expect(second.engaged).toBeGreaterThan(first.engaged);

  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  document.dispatchEvent(new window.Event("visibilitychange"));
  click(document.querySelector("#next"));
  await wait(1100);
  window.dispatchEvent(new window.Event("pagehide"));
  await wait();
  expect(events(page.sent).filter((event) => event.t === "dead")).toEqual([
    { t: "dead", selector: "button#next" },
  ]);
});
