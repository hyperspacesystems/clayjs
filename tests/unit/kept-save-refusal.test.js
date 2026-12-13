/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * A kept file never saves what it cannot save safely.
 *
 * <html save="marked"> means the file's bytes are the file: a save writes the stored
 * copy with the kept parts replaced. So the whole-page serialization is not a fallback
 * here, it is the failure \u2014 sending it would write the badge, the host's own stamps and
 * every piece of chrome the page draws back into somebody's document. Every path that
 * cannot produce the composed bytes REFUSES, with a code, and nothing goes out.
 *
 * The three paths are the three ways a save is prepared today: the one-task capture, the
 * sliced job, and a capture after an install that failed. The last block is the
 * facade's side of it: with no stored copy, every later save asks again, once.
 */

import { jest } from "@jest/globals";

// A refused kept save has to say why: the fix is the author's, and no generic
// "Couldn't save" toast names it. The toast stack is mocked so the words are readable.
const toastPersistent = jest.fn();
const dismissPersistent = jest.fn();
const preload = jest.fn();
jest.unstable_mockModule("../../src/ui/toast-lazy.js", () => ({
  default: jest.fn(),
  toastPersistent,
  dismissPersistent,
  preload,
}));

const SRC = [
  "<!DOCTYPE html>",
  '<html lang=en save="marked">',
  "<head><title>Groceries</title></head>",
  "<body>",
  '<header class=toolbar><span id=badge>0</span> &copy; shop</header>',
  '<ul id="items" save>',
  "  <li data-id=a>Apples</li>",
  "  <li data-id=b class='x'>Bread &mdash; fresh</li>",
  "</ul>",
  "<footer>end</footer>",
  "</body>",
  "</html>",
].join("\n");

function seed() {
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
}

const missing = () => ({
  ok: false,
  status: 404,
  redirected: false,
  type: "basic",
  headers: { get: () => null },
  text: async () => "",
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const caught = (fn) => {
  try { fn(); } catch (err) { return err; }
  return null;
};

describe("with no session installed", () => {
  let snapshot;

  beforeAll(async () => {
    jest.resetModules();
    window.clayEditMode = true;
    seed();
    snapshot = await import("../../src/core/snapshot.js");
  });

  afterAll(() => snapshot.setSaveRenderer(null));

  test("a save headed to a host is refused, not sent as the whole page", () => {
    const err = caught(() => snapshot.captureForSaveAndComparison({ forRequest: true, emitForSync: false }));
    expect(err).not.toBeNull();
    expect(err.code).toBe("kept-no-source");
  });

  test("a capture that reaches no host is still the whole page", () => {
    const { forSave } = snapshot.captureForSaveAndComparison({ emitForSync: false });
    expect(forSave).toBe("<!DOCTYPE html>" + document.documentElement.outerHTML);
  });

  test("the sliced save path refuses the same way", async () => {
    const { beginSaveCapture } = await import("../../src/core/save-job.js");
    const job = beginSaveCapture({ forRequest: true, emitForSync: false });
    try {
      const err = caught(() => {
        const steps = job.steps();
        for (;;) if (steps.next().done) return;
      });
      expect(err).not.toBeNull();
      expect(err.code).toBe("kept-no-source");
    } finally {
      job.drop();
    }
  });
});

describe("after a failed install", () => {
  let snapshot, session;

  beforeAll(async () => {
    jest.resetModules();
    window.clayEditMode = true;
    seed();
    global.fetch = jest.fn(async () => missing());
    snapshot = await import("../../src/core/snapshot.js");
    session = await import("../../src/source/session.js");
    await session.start();
  });

  afterAll(() => snapshot.setSaveRenderer(null));

  test("the save is refused rather than falling back", () => {
    expect(session.installed()).toBe(false);
    const err = caught(() => snapshot.captureForSaveAndComparison({ forRequest: true, emitForSync: false }));
    expect(err).not.toBeNull();
    expect(err.code).toBe("kept-no-source");
  });
});

describe("the facade asks again, once per save", () => {
  let plugin;

  beforeAll(async () => {
    jest.resetModules();
    window.clayEditMode = true;
    seed();
    global.fetch = jest.fn(async () => missing());
    plugin = await import("../../src/plugins/source.js");
  });

  test("a failed install is retried on the save after the one that waited for it", async () => {
    // The boot read a kept file starts by itself has already failed, and no save waited
    // on it, so it cost one read and no save.
    expect(global.fetch).toHaveBeenCalledTimes(0);
    await settle();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(plugin.source.stats().installed).toBe(false);

    const first = plugin.source.ensureForSave();
    expect(typeof first?.then).toBe("function");
    await first;
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(plugin.source.stats().installed).toBe(false);

    expect(plugin.source.ensureForSave()).toBe(null);
    expect(global.fetch).toHaveBeenCalledTimes(2);

    const third = plugin.source.ensureForSave();
    expect(typeof third?.then).toBe("function");
    await third;
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });
});

describe("a failed boot read", () => {
  let plugin;

  beforeAll(async () => {
    jest.resetModules();
    window.clayEditMode = true;
    seed();
    global.fetch = jest.fn(async () => { throw new Error("offline"); });
    plugin = await import("../../src/plugins/source.js");
  });

  test("is retried by the next save instead of being refused as the save that waited", async () => {
    await settle();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(plugin.source.stats().installed).toBe(false);

    const retry = plugin.source.ensureForSave();
    expect(typeof retry?.then).toBe("function");
    await retry;
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe("the notice a refused save shows", () => {
  let notice, feedback;

  beforeAll(async () => {
    jest.resetModules();
    window.clay = {};
    toastPersistent.mockClear();
    notice = await import("../../src/core/save-failure-notice.js");
    feedback = await import("../../src/core/save-feedback.js");
  });

  afterAll(() => {
    feedback.saveFeedback.chip = false;
  });

  test("names the reason for a refused kept save, even where a chip already reports failures", () => {
    feedback.saveFeedback.chip = true;
    notice.reportFailure("error", "kept-duplicate-id");
    expect(toastPersistent).toHaveBeenCalledWith("Can't save while two kept parts share an id. Each needs its own id.", "error");
  });

  test("a failure with no kept code still shows the generic text", () => {
    feedback.saveFeedback.chip = false;
    toastPersistent.mockClear();
    notice.reportFailure("error");
    expect(toastPersistent).toHaveBeenCalledWith("Couldn't save", "error");
  });

  test("a failure of another kind takes the named kept toast down first", () => {
    feedback.saveFeedback.chip = true;
    notice.reportFailure("error", "kept-duplicate-id");
    dismissPersistent.mockClear();
    toastPersistent.mockClear();
    notice.reportFailure("error");
    expect(dismissPersistent).toHaveBeenCalledWith("Can't save while two kept parts share an id. Each needs its own id.");
    expect(toastPersistent).not.toHaveBeenCalled();
  });

  test("warms the toast stack in a kept file even where a chip reports failures", () => {
    feedback.saveFeedback.chip = true;
    preload.mockClear();
    notice.warm();
    expect(preload).toHaveBeenCalledTimes(1);
  });
});

describe("the generic save toast", () => {
  beforeAll(async () => {
    jest.resetModules();
    window.clay = {};
    window.clayEditMode = true;
    seed();
    await import("../../src/ui/index.js");
  });

  afterAll(() => {
    toastPersistent.mockClear();
  });

  test("stands aside for a named kept refusal", async () => {
    const { toastText } = await import("./helpers/editor-ui.js");
    document.dispatchEvent(new CustomEvent("clay:save-error", { detail: { code: "kept-duplicate-id" } }));
    await settle();
    expect(toastText()).not.toContain("Couldn't save");

    document.dispatchEvent(new CustomEvent("clay:save-error", { detail: {} }));
    await settle();
    expect(toastText()).toContain("Couldn't save");
  });
});
