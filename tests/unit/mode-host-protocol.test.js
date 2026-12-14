import { jest } from "@jest/globals";
import { modeRefusalText } from "../../src/core/mode-refusal.js";

// Scenario: a host owns this page's Edit switch (spec section 9) and says so by
// serving `head > meta[name="host-mode"][no-snapshot]`. The element names the mode
// this load starts in, and every mode switch is the host's new load: ClayJS posts
// to /_/mode and never reloads the page itself. A host that does not take part
// (404, 405, "host-unsupported") leaves the local switch exactly as it was.
//
// Every case gets its own module load and its own document/window listeners: both
// host-attrs.js and is-edit-mode.js decide once, at evaluation, and a pagehide
// listener outlives jest.resetModules().

const SLOT = "/notes.html";
const RECEIPT_KEY = () => `clay:doc:${location.pathname}:mode-receipt`;

const realAdd = EventTarget.prototype.addEventListener;
const realRemove = EventTarget.prototype.removeEventListener;
const registered = [];
EventTarget.prototype.addEventListener = function (type, fn, options) {
  registered.push([this, type, fn, options]);
  return realAdd.call(this, type, fn, options);
};

function dropListeners() {
  for (const [target, type, fn, options] of registered.splice(0)) realRemove.call(target, type, fn, options);
}

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function response({ ok = true, status = 200, body = "" } = {}) {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Not Found",
    headers: { get: () => null },
    text: async () => body,
    json: async () => JSON.parse(body || "{}"),
  };
}

// The host's yes, then the replacement it promised: the page hides, the way it does when
// the host's new load takes over the frame.
function replacingHost() {
  return async (input) => {
    if (String(input).includes("/_/mode")) setTimeout(() => window.dispatchEvent(new Event("pagehide")), 0);
    return response({ body: JSON.stringify({ msg: "ok" }) });
  };
}

function clearRoot() {
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (attribute) => attribute.name)) root.removeAttribute(name);
}

// Every fetch the page makes, in order, and every event the case cares about.
let calls = [];
let events = [];
let fetchImpl = async () => response({ ok: false, status: 404 });

async function prepare({
  hostMode,
  marked = true,
  opensIn = null,
  url = SLOT,
  token = null,
  viewonly = false,
  cookie = false,
  receipt = null,
  fetch: override = null,
} = {}) {
  dropListeners();
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  if (cookie) document.cookie = "isAdminOfCurrentResource=true; path=/";
  window.history.replaceState({}, "", url);
  clearRoot();
  document.head.innerHTML = "";
  document.body.innerHTML = '<div id="content">start</div>';
  if (token) document.documentElement.setAttribute("savetoken", token);
  if (viewonly) document.documentElement.setAttribute("viewonly", "");
  if (opensIn) document.documentElement.setAttribute("opens-in", opensIn);
  if (hostMode !== undefined) {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "host-mode");
    meta.setAttribute("content", hostMode);
    if (marked) meta.setAttribute("no-snapshot", "");
    document.head.appendChild(meta);
  }
  calls = [];
  events = [];
  fetchImpl = override ?? (async () => response({ ok: false, status: 404 }));
  window.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    events.push("fetch");
    return fetchImpl(input, options);
  };
  const { storage } = await import("../../src/lib/doc-storage.js");
  window.clay = { storage };
  if (receipt) {
    const { writeReceipt } = await import("../../src/core/mode-receipt.js");
    writeReceipt(receipt);
  }
  return storage;
}

function withFakeLocation(run) {
  const real = window.location;
  const fake = {
    href: real.href,
    pathname: real.pathname,
    search: real.search,
    protocol: real.protocol,
    origin: real.origin,
    reload: jest.fn(),
  };
  Object.defineProperty(window, "location", { value: fake, configurable: true });
  return Promise.resolve()
    .then(() => run(fake))
    .finally(() => Object.defineProperty(window, "location", { value: real, configurable: true }));
}

const modeCalls = () => calls.filter((call) => call.url.includes("/_/mode"));
const receiptStored = () => sessionStorage.getItem(RECEIPT_KEY());

test("an edit element starts the tab in edit with no address parameter and no receipt", async () => {
  await prepare({ hostMode: "edit" });
  const { mode, canEdit } = await import("../../src/core/is-edit-mode.js");

  expect(mode).toBe("edit");
  expect(canEdit).toBe(true);
  expect(receiptStored()).toBeNull();
});

test("a stale view receipt does not override an edit element", async () => {
  await prepare({ hostMode: "edit", receipt: { mode: "view", canEdit: true, internal: true } });
  const { mode } = await import("../../src/core/is-edit-mode.js");

  expect(mode).toBe("edit");
});

test("a view element starts in view even when the file declares opens-in=edit", async () => {
  await prepare({ hostMode: "view", opensIn: "edit" });
  const { mode, canEdit } = await import("../../src/core/is-edit-mode.js");

  expect(mode).toBe("view");
  expect(canEdit).toBe(true);
});

test("viewonly still beats an edit element", async () => {
  await prepare({ hostMode: "edit", viewonly: true });
  const { mode, canEdit } = await import("../../src/core/is-edit-mode.js");

  expect(mode).toBe("view");
  expect(canEdit).toBe(false);
});

test("an empty element changes nothing", async () => {
  const url = "/notes.html?editmode=document";
  await prepare({ hostMode: "", url, cookie: true, opensIn: "edit" });
  const empty = await import("../../src/core/is-edit-mode.js");
  const withEmpty = { mode: empty.mode, canEdit: empty.canEdit };

  await prepare({ url, cookie: true, opensIn: "edit" });
  const absent = await import("../../src/core/is-edit-mode.js");

  expect(withEmpty).toEqual({ mode: absent.mode, canEdit: absent.canEdit });
});

test("an unmarked author meta is ignored", async () => {
  await prepare({ hostMode: "edit", marked: false });
  const { mode, canEdit } = await import("../../src/core/is-edit-mode.js");

  expect(mode).toBe("view");
  expect(canEdit).toBe(false);
});

test("setMode asks the host once with a JSON body and never reloads", async () => {
  await prepare({ hostMode: "view", fetch: replacingHost() });
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async (fake) => {
    await expect(setMode("edit")).resolves.toEqual({ ok: true, mode: "edit", changed: true, reloading: true });

    expect(modeCalls()).toHaveLength(1);
    const [{ url, options }] = modeCalls();
    expect(url.endsWith("/_/mode")).toBe(true);
    expect(options.method).toBe("POST");
    expect(options.headers["Content-Type"]).toBe("application/json");
    expect(options.headers["Document-URL"]).toBe(fake.href);
    expect(options.body).toBe('{"mode":"edit"}');
    expect(options.credentials).toBe("same-origin");
    expect(fake.reload).not.toHaveBeenCalled();
  });
});

test("with a save token the switch goes to the token route without cookies", async () => {
  await prepare({ hostMode: "view", token: "tok-123", fetch: replacingHost() });
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async (fake) => {
    await setMode("edit");

    expect(modeCalls()).toHaveLength(1);
    const [{ url, options }] = modeCalls();
    expect(url.endsWith("/_/mode/tok-123")).toBe(true);
    expect(options.credentials).toBe("omit");
    expect(fake.reload).not.toHaveBeenCalled();
  });
});

test("leaving edit saves first", async () => {
  await prepare({ hostMode: "edit", fetch: replacingHost() });
  const flush = jest.fn(async () => {
    events.push("flush");
    return { state: "saved" };
  });
  window.clay.save = { flush };
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async (fake) => {
    await setMode("view");

    expect(flush).toHaveBeenCalledTimes(1);
    expect(events[0]).toBe("flush");
    expect(modeCalls()).toHaveLength(1);
    expect(events.indexOf("flush")).toBeLessThan(events.indexOf("fetch"));
    expect(fake.reload).not.toHaveBeenCalled();
  });
});

test("a failed save keeps the page in edit and never asks the host", async () => {
  await prepare({ hostMode: "edit" });
  window.clay.save = { flush: async () => ({ state: "failed" }) };
  const { setMode } = await import("../../src/core/edit-mode.js");

  const result = await setMode("view");

  expect(result.ok).toBe(false);
  expect(result.code).toBe("save-failed");
  expect(modeCalls()).toHaveLength(0);
});

test("a host refusal returns its code and message", async () => {
  await prepare({
    hostMode: "view",
    fetch: async () => response({ ok: false, status: 403, body: JSON.stringify({ msg: "Ask the owner.", code: "forbidden" }) }),
  });
  const { setMode } = await import("../../src/core/edit-mode.js");

  const result = await setMode("edit");

  expect(result).toEqual({ ok: false, mode: "view", code: "forbidden", message: "Ask the owner." });
  expect(modeRefusalText(result)).toBe("Ask the owner.");
});

test("a cancelled switch shows nothing", async () => {
  await prepare({
    hostMode: "view",
    fetch: async () => response({ ok: false, status: 409, body: JSON.stringify({ msg: "x", code: "cancelled" }) }),
  });
  const { setMode } = await import("../../src/core/edit-mode.js");

  const result = await setMode("edit");

  expect(modeRefusalText(result)).toBeNull();
});

test("a host that never answers gives up after 15 seconds", async () => {
  await prepare({
    hostMode: "view",
    fetch: (input, options) =>
      new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      }),
  });
  const { setMode } = await import("../../src/core/edit-mode.js");

  jest.useFakeTimers();
  try {
    const pending = setMode("edit");
    await jest.advanceTimersByTimeAsync(15000);
    const result = await pending;

    expect(result.ok).toBe(false);
    expect(result.code).toBe("host-timeout");
  } finally {
    jest.useRealTimers();
  }
});

test("host-unsupported falls back to the local reload with a receipt", async () => {
  for (const answer of [
    async () => response({ ok: false, status: 400, body: JSON.stringify({ msg: "no", code: "host-unsupported" }) }),
    async () => response({ ok: false, status: 404 }),
  ]) {
    await prepare({
      hostMode: "view",
      fetch: async (input) => (String(input).includes("/_/mode") ? answer() : response({ ok: false, status: 404 })),
    });
    const { setMode } = await import("../../src/core/edit-mode.js");

    await withFakeLocation(async (fake) => {
      await setMode("edit");

      expect(fake.reload).toHaveBeenCalledTimes(1);
    });

    expect(JSON.parse(receiptStored())).toMatchObject({ mode: "edit", canEdit: true, internal: true });
  }
});

test("the element outranks the legacy hook", async () => {
  await prepare({ hostMode: "view", fetch: replacingHost() });
  const hook = jest.fn(async () => ({ ok: true }));
  window.clay._requestHostMode = hook;
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async () => {
    await setMode("edit");

    expect(modeCalls()).toHaveLength(1);
    expect(hook).not.toHaveBeenCalled();
  });
});

test("an edit element writes no receipt on pagehide", async () => {
  await prepare({ hostMode: "edit" });
  await import("../../src/core/edit-mode.js");

  window.dispatchEvent(new Event("pagehide"));
  await settle();

  expect(receiptStored()).toBeNull();
});

test("a save never carries the element", async () => {
  await prepare({ hostMode: "edit" });
  const snapshot = await import("../../src/core/snapshot.js");

  expect(document.querySelector('head > meta[name="host-mode"]')).not.toBeNull();
  const bytes = snapshot.captureForSave({ emitForSync: false });

  expect(bytes).toContain("start");
  expect(bytes).not.toContain("host-mode");
});

test("a host that says yes and never replaces the page gives up after 15 seconds", async () => {
  await prepare({ hostMode: "view", fetch: async () => response({ body: JSON.stringify({ msg: "ok" }) }) });
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async (fake) => {
    jest.useFakeTimers();
    try {
      const pending = setMode("edit");
      await jest.advanceTimersByTimeAsync(15000);
      const result = await pending;
      expect(result).toEqual({ ok: false, mode: "view", code: "host-timeout" });
      expect(modeRefusalText(result)).toBe(modeRefusalText({ ok: false, code: "host-timeout" }));
    } finally {
      jest.useRealTimers();
    }
    expect(fake.reload).not.toHaveBeenCalled();

    fetchImpl = replacingHost();
    await expect(setMode("edit")).resolves.toEqual({ ok: true, mode: "edit", changed: true, reloading: true });
    expect(modeCalls()).toHaveLength(2);
  });
});

test("edits typed while the host answers go out with keepalive as the page leaves", async () => {
  await prepare({ hostMode: "edit", fetch: replacingHost() });
  const flush = jest.fn(async () => ({ state: "saved" }));
  window.clay.save = { flush };
  window.clay.hasUnsavedChanges = () => true;
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async () => {
    await expect(setMode("view")).resolves.toEqual({ ok: true, mode: "view", changed: true, reloading: true });
    expect(flush.mock.calls).toEqual([[], [{ keepalive: true }]]);
  });
});

test("a host that does not take part hands the switch to the workspace hook when the page has one", async () => {
  await prepare({ hostMode: "", fetch: async () => response({ ok: false, status: 404 }) });
  const hook = jest.fn(async () => ({ ok: true }));
  window.clay._requestHostMode = hook;
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async (fake) => {
    await expect(setMode("edit")).resolves.toEqual({ ok: true, mode: "edit", changed: true, reloading: true });
    expect(modeCalls()).toHaveLength(1);
    expect(hook).toHaveBeenCalledWith("edit");
    expect(fake.reload).not.toHaveBeenCalled();
  });
});

test("in a frame with an opaque origin the switch posts to the page's own address", async () => {
  await prepare({ hostMode: "view", fetch: replacingHost() });
  const { setMode } = await import("../../src/core/edit-mode.js");

  await withFakeLocation(async (fake) => {
    fake.origin = "null";
    await expect(setMode("edit")).resolves.toEqual({ ok: true, mode: "edit", changed: true, reloading: true });
    expect(modeCalls()).toHaveLength(1);
    expect(modeCalls()[0].url).toBe("/_/mode");
  });
});
