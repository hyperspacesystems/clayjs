import { jest } from "@jest/globals";

/**
 * The fast lane's plumbing: SyncStream forwards the three named events, live
 * sync reports open, events and close into the bridge, the data routes client
 * sends what the host expects, and setSaveHeader reaches the save request.
 */

let eventSourceInstances;
class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
    eventSourceInstances.push(this);
  }
  close() {}
}

let LiveSync;
let bridge;

beforeAll(async () => {
  window.clayEditMode = true;
  eventSourceInstances = [];
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  const liveSyncModule = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = liveSyncModule);
  liveSyncModule.liveSync.stop();
  bridge = await import("../../src/live/stream-bridge.js");
});

beforeEach(() => {
  eventSourceInstances = [];
  global.fetch = jest.fn(() => new Promise(() => {}));
  document.body.innerHTML = "";
});

async function started(lane = "live") {
  const sync = new LiveSync();
  sync.lane = lane;
  sync._requestFrame = () => null;
  sync.start("index.html");
  await sync._ready;
  return { sync, sse: eventSourceInstances.at(-1) };
}

describe("stream bridge", () => {
  test("open, every event, error and stop reach a handler", async () => {
    const seen = [];
    const off = bridge.onStream({
      open: (info) => seen.push(["open", info]),
      close: () => seen.push(["close"]),
      event: (type, data) => seen.push([type, data]),
    });
    const { sync, sse } = await started();
    sse.onopen();
    sse.dispatchEvent(new MessageEvent("data", { data: JSON.stringify({ seq: 1 }) }));
    sse.dispatchEvent(new MessageEvent("data-state", { data: JSON.stringify({ epoch: "e" }) }));
    sse.dispatchEvent(new MessageEvent("data-writer", { data: JSON.stringify({ writer: "w" }) }));
    sse.dispatchEvent(new MessageEvent("pointers", { data: JSON.stringify({ people: [] }) }));
    sse.dispatchEvent(new MessageEvent("data", { data: "{not json" }));
    expect(bridge.currentStream()).toEqual({ clientId: sync.clientId, lane: "live" });
    sse.onerror();
    expect(bridge.currentStream()).toBeNull();
    sse.onopen();
    sync.stop();
    off();
    expect(seen).toEqual([
      ["open", { clientId: sync.clientId, lane: "live" }],
      ["data", { seq: 1 }],
      ["data-state", { epoch: "e" }],
      ["data-writer", { writer: "w" }],
      ["pointers", { people: [] }],
      ["close"],
      ["open", { clientId: sync.clientId, lane: "live" }],
      ["close"],
    ]);
  });

  test("a handler added while the stream is open hears about it at once; unsubscribe stops it", async () => {
    const { sync, sse } = await started();
    sse.onopen();
    const open = jest.fn();
    const event = jest.fn();
    const off = bridge.onStream({ open, event });
    expect(open).toHaveBeenCalledWith({ clientId: sync.clientId, lane: "live" });
    off();
    sse.dispatchEvent(new MessageEvent("data", { data: "{}" }));
    expect(event).not.toHaveBeenCalled();
    sync.stop();
  });

  // Bug it catches: a host's flush before a quit or an update restart (Hyperclay Desktop) stops live sync
  // for good, so a tab still open after the restart never hears the file again; or the stream
  // closes before a live room saved what it held, so the quit loses the room's last edits.
  test("a host's flush waits for every live room's save, then closes the stream and opens it again", async () => {
    const { sync, sse } = await started();
    sse.onopen();
    let release;
    const off = bridge.onHostFlush(() => new Promise((resolve) => (release = resolve)));
    jest.useFakeTimers();
    try {
      sse.onmessage({ data: JSON.stringify({ type: "flush", seq: 5 }) });
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect(bridge.currentStream()).not.toBeNull();
      release();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect(bridge.currentStream()).toBeNull();
      const opened = eventSourceInstances.length;
      jest.advanceTimersByTime(3000);
      expect(eventSourceInstances.length).toBe(opened + 1);
      expect(sync.isDestroyed).toBe(false);
      // After a restart, the new server numbers events from seq=1 again; reset watermarks so they are not dropped.
      expect(sync.lastSeenSeq).toBe(0);
      const sse2 = eventSourceInstances.at(-1);
      const received = [];
      const offMsg = bridge.onStream({ message: (data) => received.push(data) });
      sse2.onopen();
      sse2.onmessage({ data: JSON.stringify({ type: "notification", seq: 1, data: { kind: "external-change", etag: '"e2"' } }) });
      expect(received).toHaveLength(1);
      expect(received[0].seq).toBe(1);
      offMsg();
    } finally {
      jest.useRealTimers();
      off();
      sync.stop();
    }
  });

  // A stream that opened and was then closed for good. `answers` is what the host says next, in
  // order: the stream's own address first, and /_/meta when that was a refusal.
  async function refusedStream(answers, lane = "live") {
    const blocked = jest.fn();
    document.addEventListener("clay:save-blocked", blocked);
    const { sync, sse } = await started(lane);
    await import("../../src/sync/stream-refused.js");
    const realTimeout = setTimeout;
    jest.useFakeTimers();
    const asked = [];
    global.fetch = jest.fn(async (url) => {
      asked.push(new URL(url, location.href).pathname);
      const { status, body } = answers.shift() ?? { status: 502 };
      return { ok: status < 300, status, text: async () => (body ? JSON.stringify(body) : "") };
    });
    const settle = () => new Promise((resolve) => realTimeout(resolve, 20));
    return {
      sync, sse, blocked, asked,
      refuse: async (source = sse) => {
        source.readyState = 2;
        source.onerror();
        await settle();
      },
      wait: async (ms) => { jest.advanceTimersByTime(ms); await settle(); },
      done: () => {
        jest.useRealTimers();
        document.removeEventListener("clay:save-blocked", blocked);
        sync.stop();
      },
    };
  }
  const meta = (writable) => ({ status: 200, body: { spec: 1, extensions: [], document: { writable } } });

  // Bug it catches: an edit link is turned off while its guest types. The host closes the stream
  // and refuses the reconnect, every later edit waits for a stream that never comes, and the page
  // goes on looking saved.
  test.each([
    [401, { status: 401 }], [403, meta(false)], [404, { status: 404 }], [410, { status: 410 }],
  ])("a stream refused for good (%i) says the page cannot be saved", async (status, answer) => {
    const page = await refusedStream([{ status }, answer]);
    try {
      page.sse.onopen();
      await page.refuse();
      expect(page.asked).toEqual([new URL(page.sse.url).pathname, "/_/meta"]);
      expect(page.blocked).toHaveBeenCalledTimes(1);
      await page.wait(120000);
      expect(eventSourceInstances).toHaveLength(1);
      const chip = document.querySelector("[data-clay-indicator]");
      expect([chip.firstChild.textContent, chip.querySelector("button").textContent]).toEqual(["You can no longer edit this page. Download a copy to keep your changes.", "Download"]);
    } finally {
      page.done();
    }
  });

  // Bug it catches: the owner makes an edit link, so the page gets an address of its own, and the
  // owner's tab at the old address goes on taking words that are saved nowhere. The second row is a
  // tab that still holds something: loading again would lose it.
  test.each([["nothing unsaved loads again there", false, 1, 0], ["unsaved words says it cannot save", true, 0, 1]])(
    "a page that got another address: a tab with %s", async (_, unsaved, loads, reports) => {
      const { reloader } = await import("../../src/sync/stream-refused.js");
      const reload = jest.spyOn(reloader, "reload").mockImplementation(() => {});
      window.clay = { ...window.clay, hasUnsavedChanges: () => unsaved };
      const page = await refusedStream([{ status: 404 }, { status: 409, body: { code: "moved" } }]);
      try {
        page.sse.onopen();
        await page.refuse();
        expect([reload.mock.calls.length, page.blocked.mock.calls.length]).toEqual([loads, reports]);
        await page.wait(120000);
        expect(eventSourceInstances).toHaveLength(1);
      } finally {
        page.done();
        reload.mockRestore();
        delete window.clay.hasUnsavedChanges;
      }
    });

  // Bug it catches: the same file is open in two windows, a newer one replaces this one's stream,
  // and this window says "Can't save here" while its saves go on landing. The second row is a host
  // whose database hiccuped: it refused the stream and could not say who may save.
  test.each([["still takes saves", meta(true)], ["could not say", { status: 503 }]])(
    "a refused stream on a host that %s opens again and reports nothing", async (_, answer) => {
      const page = await refusedStream([{ status: 404 }, answer]);
      try {
        page.sse.onopen();
        await page.refuse();
        await page.wait(2000);
        expect(eventSourceInstances).toHaveLength(2);
        expect(page.blocked).not.toHaveBeenCalled();
      } finally {
        page.done();
      }
    });

  // Bug it catches: a host answers one reconnect with an error page while it restarts, and the tab
  // stays without a stream until somebody reloads it. A reader's tab loses its updates the same way.
  test.each(["live", "saved"])("a host that was only restarting gets its %s stream back, and nothing is reported", async (lane) => {
    const page = await refusedStream([{ status: 502 }, { status: 200 }], lane);
    try {
      page.sse.onopen();
      await page.refuse();
      expect(eventSourceInstances).toHaveLength(1);
      await page.wait(2000);
      expect(eventSourceInstances).toHaveLength(2);
      await page.refuse(eventSourceInstances[1]);
      await page.wait(3999);
      expect(eventSourceInstances).toHaveLength(2);
      await page.wait(1);
      expect(eventSourceInstances).toHaveLength(3);
      eventSourceInstances[2].onopen();
      expect(bridge.currentStream()).toEqual({ clientId: page.sync.clientId, lane });
      expect(page.blocked).not.toHaveBeenCalled();
    } finally {
      page.done();
    }
  });

  test("a throwing handler does not stop the others", () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const event = jest.fn();
    const offA = bridge.onStream({ event: () => { throw new Error("boom"); } });
    const offB = bridge.onStream({ event });
    bridge.streamEvent("data", { x: 1 });
    bridge.streamEvent("not-a-live-event", { x: 2 });
    expect(event).toHaveBeenCalledTimes(1);
    offA();
    offB();
    err.mockRestore();
  });
});

describe("server lane", () => {
  test("relayData posts the frame with client-id and Document-URL", async () => {
    const { relayData } = await import("../../src/live/server-lane.js");
    global.fetch = jest.fn(async () => ({
      status: 200,
      json: async () => ({ seq: 3, epoch: "e1" }),
      headers: { get: () => null },
    }));
    const result = await relayData("tab-1", { name: "game", n: 1, ops: [] });
    expect(result).toEqual({ status: 200, body: { seq: 3, epoch: "e1" }, retryAfter: 0 });
    const [url, init] = global.fetch.mock.calls[0];
    expect(new URL(url).pathname).toBe("/_/sync/data");
    expect(new URL(url).searchParams.get("client-id")).toBe("tab-1");
    expect(init.method).toBe("POST");
    expect(init.headers["Document-URL"]).toBe(window.location.href);
    expect(JSON.parse(init.body)).toEqual({ name: "game", n: 1, ops: [] });
  });

  test("relayData reports Retry-After, and status 0 when the request fails", async () => {
    const { relayData } = await import("../../src/live/server-lane.js");
    global.fetch = jest.fn(async () => ({ status: 429, json: async () => ({ code: "rate-limited" }), headers: { get: () => "1" } }));
    expect(await relayData("t", {})).toEqual({ status: 429, body: { code: "rate-limited" }, retryAfter: 1 });
    global.fetch = jest.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await relayData("t", {})).toEqual({ status: 0, body: null, retryAfter: 0 });
  });

  test("fetchLiveState returns the room, a refusal, or null", async () => {
    const { fetchLiveState } = await import("../../src/live/server-lane.js");
    const room = { epoch: "e", seq: 2, writer: null, stores: {} };
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => room }));
    expect(await fetchLiveState()).toEqual(room);
    expect(global.fetch.mock.calls[0][1].headers["Document-URL"]).toBe(window.location.href);
    global.fetch = jest.fn(async () => ({ ok: false, status: 401 }));
    expect(await fetchLiveState()).toEqual({ status: 401, code: null, retryAfter: 0 });
    global.fetch = jest.fn(async () => ({ ok: false, status: 503, headers: { get: (h) => (h === "Retry-After" ? "60" : null) }, json: async () => ({ code: "busy" }) }));
    expect(await fetchLiveState()).toEqual({ status: 503, code: "busy", retryAfter: 60 });
    global.fetch = jest.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await fetchLiveState()).toBeNull();
  });
});

describe("setSaveHeader", () => {
  test("a header set is on the next save request, and removed with null", async () => {
    const saveCore = await import("../../src/core/save-core.js");
    const requests = [];
    global.fetch = jest.fn(async (url, init) => {
      requests.push(init);
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => "" };
    });
    saveCore.setSaveHeader("Live-Epoch", "e7");
    await new Promise((resolve) => saveCore.saveHtml("<html><body>a</body></html>", resolve));
    saveCore.setSaveHeader("Live-Epoch", null);
    await new Promise((resolve) => saveCore.saveHtml("<html><body>b</body></html>", resolve));
    expect(requests).toHaveLength(2);
    expect(requests[0].headers["Live-Epoch"]).toBe("e7");
    expect(requests[1].headers["Live-Epoch"]).toBeUndefined();
  });
});
