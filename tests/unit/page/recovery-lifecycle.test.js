/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/notes.html"}
 */
import { webcrypto } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { jest } from "@jest/globals";
import { until, untilBaselineSettled } from "../../helpers/until.js";
import { $$ } from "../helpers/editor-ui.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { pageStateFor } from "../../../src/page/save-states.js";

const recoveryHosts = () => document.querySelectorAll('clay-editor-ui[data-clay-ui="blockeditor-recovery"]');

/**
 * Step 7: the save indicator says where the typing lives, and the recovery pieces live and
 * die with the page's own mode lease. Every state in the table is drawn from the evidence
 * that earns it: a write in flight is Pending, a committed transaction is Stored, a room's
 * acknowledgement is Shared, and only a checkpoint that covers the records is Saved. A
 * journal that cannot write says so once, and the copy it offers holds the blocked edit.
 * Edit, view, edit leaves one observer and one composition watch, and draws nothing; a
 * refused exit resumes the same document; an exit waits for every append; a reader creates
 * nothing at all.
 */

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });

const BLOCKS = [
  { id: "h", t: "heading", text: "Notes" },
  { id: "p", t: "paragraph", text: "Hello" },
];
const TAG_SEL = 'script[type="application/json"][merge="blockeditor"][clay~="live"]';
const ARTICLE_SEL = "article[data-blockeditor]";

const clone = (v) => JSON.parse(JSON.stringify(v));
const tick = async (turns = 40) => { for (let i = 0; i < turns; i++) await Promise.resolve(); };

const pageHtml = (value = seedValue(BLOCKS)) => {
  const { html, rev } = renderFromTags([JSON.stringify(value)]);
  return `<article data-blockeditor="1" data-rev="${rev}">${html}</article>`;
};
const tagHtml = (value = seedValue(BLOCKS)) =>
  `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script>`;

// One recovery service, as much of it as the page journal, its review and its copies use.
// An append commits when the test releases it, or at once; a refusal names its code; a
// compaction retires only the records it was handed and only when it says it did.
function fakeRecovery() {
  const gate = { manual: false, waiting: [], fail: null, compactFails: false };
  const records = new Map();
  const calls = { registers: [], appends: 0, compactions: [], acknowledgements: 0, checkpoints: [], flushes: 0 };
  let seq = 0;
  const store = (channel) => {
    if (!records.has(channel)) records.set(channel, []);
    return records.get(channel);
  };
  const retire = (channel, named) => {
    const list = store(channel);
    for (const name of named) {
      const at = list.findIndex((record) => record.id === name?.id);
      if (at >= 0) list.splice(at, 1);
    }
  };
  const service = {
    register({ channel, version = 1 } = {}) {
      calls.registers.push(channel);
      const list = store(channel);
      const commit = (key) => {
        const revision = ++seq;
        const record = { id: `${channel}:${revision}`, revision, channel, version, key };
        list.push(record);
        return { ok: true, id: record.id, revision };
      };
      return {
        channel,
        version,
        append({ key } = {}) {
          calls.appends += 1;
          if (gate.fail) return Promise.resolve({ ok: false, code: gate.fail });
          if (!gate.manual) return Promise.resolve(commit(key));
          return new Promise((resolve) => gate.waiting.push(() => resolve(commit(key))));
        },
        async list() {
          return { ok: true, records: list.map((record) => ({ ...record, supported: true })) };
        },
        async dismiss(id) {
          retire(channel, [{ id }]);
          return { ok: true };
        },
        async compact({ records: named = [] } = {}) {
          calls.compactions.push(named.length);
          if (gate.compactFails) return { ok: false, code: "busy" };
          retire(channel, named);
          return { ok: true, retired: named };
        },
        async checkpoint({ records: named = [] } = {}) {
          calls.checkpoints.push(named.length);
          retire(channel, named);
          return { ok: true, retired: named };
        },
        async markAcknowledged({ records: named = [] } = {}) {
          calls.acknowledgements += 1;
          return { ok: true, acknowledged: named.length };
        },
        async stage({ key, kind = "text", payload = null } = {}) {
          const revision = ++seq;
          const record = { id: `${channel}:stage:${revision}`, revision, channel, version, kind, key, payload };
          list.push(record);
          return { ok: true, id: record.id, revision };
        },
        async flush() {
          calls.flushes += 1;
          return { ok: true };
        },
        subscribe() {
          return () => {};
        },
      };
    },
  };
  return {
    service,
    gate,
    calls,
    recordsOf: (channel) => store(channel),
    commitNext() {
      const next = gate.waiting.shift();
      next?.();
      return Boolean(next);
    },
  };
}

let current = null;
let downloads = null;

// The host answers a save with the stamp of the bytes it stored: that stamp and the
// state pinned to the capture are the pair a covering proof is made of.
const STAMPED = () => ({ status: 200, body: { msg: "Saved", etag: "stamp-2" } });

async function load({ editMode = true, liveData = true, answer = STAMPED } = {}) {
  jest.resetModules();
  window.clayEditMode = editMode;
  if (liveData) document.documentElement.setAttribute("documentetag", "stamp-1");
  else document.documentElement.removeAttribute("documentetag");
  document.head.innerHTML = tagHtml();
  document.body.innerHTML = pageHtml();

  const handlersRef = { h: null };
  const room = { epoch: "e1", seq: 0, writer: null, stores: {} };
  const saves = [];
  // `live-provenance` is what lets a capture carry the room position its ops came from,
  // so a page holding unconfirmed ops can still be saved to the file.
  const extensions = liveData ? ["blockeditor", "live-data", "live-provenance", "conditional"] : ["blockeditor"];

  await jest.unstable_mockModule("../../../src/core/host-meta.js", () => ({
    hostMeta: async () => ({ spec: 1, extensions, document: { etag: "stamp-1" } }),
    hostSupports: async (name) => extensions.includes(name),
    hostPageStateHref: async () => null,
    hostMetaOutcome: () => "ok",
    querySaveOutcome: () => null,
    resetHostMeta: () => ({}),
  }));

  await jest.unstable_mockModule("../../../src/live/local-lane.js", () => ({
    localLaneSupported: () => false,
    localTransport: () => ({}),
  }));

  await jest.unstable_mockModule("../../../src/live/server-lane.js", () => ({
    serverTransport: () => ({
      start(handlers) {
        handlersRef.h = handlers;
        handlers.open({ clientId: "tab-1", lane: "live" });
        handlers.state({ epoch: room.epoch, seq: room.seq, writer: room.writer, conn: 0, stores: clone(room.stores) });
        return () => {};
      },
      async send(clientId) {
        room.seq += 1;
        if (room.writer === null) room.writer = clientId;
        handlersRef.h?.writer({ epoch: room.epoch, writer: room.writer, landed: null });
        return { status: 200, body: { seq: room.seq, epoch: room.epoch } };
      },
      async fetchState() {
        return { epoch: room.epoch, seq: room.seq, writer: room.writer, conn: 0, stores: clone(room.stores) };
      },
    }),
  }));

  // The one file a copy is: captured, never written to a server.
  downloads = [];
  await jest.unstable_mockModule("../../../src/core/download.js", () => ({
    downloadHtml: ({ html, name }) => { downloads.push({ html, name }); return true; },
    documentName: () => "notes",
  }));

  global.fetch = jest.fn(async (url, options) => {
    if ((options?.method ?? "GET") !== "POST") {
      return { ok: false, status: 404, statusText: "Not Found", headers: { get: () => null }, text: async () => "" };
    }
    const reply = answer(saves.length);
    saves.push({ url: String(url), options, headers: options?.headers ?? {}, body: String(options?.body ?? "") });
    const doc = new DOMParser().parseFromString(String(options?.body ?? ""), "text/html");
    const tag = doc.querySelector(TAG_SEL);
    const status = reply.status ?? 200;
    const headers = reply.headers ?? {};
    if (status < 400 && tag) room.stores.page = { value: JSON.parse(tag.textContent), ephemeral: false, last: 0, landed: 0 };
    return {
      ok: status < 400,
      status,
      statusText: "",
      headers: {
        get: (name) => {
          const key = Object.keys(headers).find((k) => k.toLowerCase() === String(name).toLowerCase());
          return key ? headers[key] : null;
        },
      },
      text: async () => JSON.stringify(reply.body ?? {}),
    };
  });

  if (liveData) {
    const etag = await import("../../../src/core/etag.js");
    await etag.seedEtag();
  }

  const recovery = fakeRecovery();
  const { live, storeOf, checkpointWithin } = await import("../../../src/plugins/live.js");
  window.clay = { live: (name) => live(name), recovery: recovery.service };
  const { page, preparePageSession, pageParticipant } = await import("../../../src/plugins/page.js");
  const save = await import("../../../src/core/save.js");
  current = page;
  return { page, preparePageSession, pageParticipant, storeOf, checkpointWithin, saves, save, ...recovery };
}

let states = [];
let onState = null;
// An indicator a test armed stops listening when the test ends, so a later test's page
// states reach only the chip that test loaded.
const disarms = [];

function watchStates() {
  states = [];
  onState = (event) => states.push(event.detail?.state);
  document.addEventListener("clay:blockeditor-save-state", onState);
}

afterEach(() => {
  for (const disarm of disarms.splice(0)) disarm();
  if (onState) document.removeEventListener("clay:blockeditor-save-state", onState);
  onState = null;
  try { current?.dispose(); } catch {}
  current = null;
  jest.useRealTimers();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("documentetag");
  document.documentElement.removeAttribute("savestatus");
  delete window.clay;
});

// The chip's drawing is a module the first save state fetches, so a reading waits for it.
const drawn = async () => {
  await import("../../../src/plugins/indicator-chip.js");
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const context = (generation = 1) => ({ generation, destination: "host", signal: new AbortController().signal, isCurrent: () => true });

// The table, in the one order that never overstates the evidence, and the quiet the
// indicator keeps for every one of these five states: where the typing lives is not a save.
test("the five states answer to the table, and the indicator draws none of them", async () => {
  const facts = { pending: 1, journaled: 1, acknowledged: 1, checkpointed: true };
  expect(pageStateFor({ unavailable: true, ...facts })).toBe("unavailable");
  expect(pageStateFor(facts)).toBe("pending");
  expect(pageStateFor({ journaled: 1, acknowledged: 1, checkpointed: true })).toBe("journaled");
  expect(pageStateFor({ acknowledged: 1, checkpointed: true })).toBe("acknowledged");
  expect(pageStateFor({ checkpointed: true })).toBe("checkpointed");
  // A page with no journal has nothing to say about its bytes.
  expect(pageStateFor()).toBe(null);
  // Nothing is acknowledged and nothing is covered while a write has not committed.
  expect(pageStateFor({ pending: 2 })).toBe("pending");

  jest.resetModules();
  window.clayEditMode = true;
  document.body.innerHTML = "";
  const indicator = await import("../../../src/plugins/indicator.js");
  disarms.push(() => indicator.indicatorParticipant().prepare({}).dispose());
  const quiet = ["pending", "acknowledged", "checkpointed"];
  for (const state of quiet) {
    document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state } }));
    await drawn();
    const chip = document.querySelector("[data-clay-indicator]");
    expect({ state, chip }).toEqual({ state, chip: null });
  }
  // A page that cannot store its changes says so in the chip, the one place save problems show.
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state: "unavailable" } }));
  await drawn();
  expect(document.querySelector("[data-clay-indicator]").textContent).toBe("Can't store changes: download a copy");
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state: "checkpointed" } }));
  await drawn();
  // The journal is not a save: it draws no chip of its own, so typing stays quiet.
  document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state: "journaled" } }));
  await drawn();
  expect(document.querySelector("[data-clay-indicator]").textContent).toBe("");
});

// The page's recovery pieces are its own children: the page participant prepares,
// quiesces and disposes them through its lease, and neither is a live switch row.
test("the recovery modules are page children, and the page stays an export", async () => {
  const { MODULE_SUPPORT, PAGE_FEATURE_SUPPORT } = await import("../../../src/core/mode-support.js");

  expect(Object.keys(PAGE_FEATURE_SUPPORT).sort()).toEqual(["page/ybind/recovery.js"]);
  for (const [path, row] of Object.entries(PAGE_FEATURE_SUPPORT)) {
    expect({ path, row }).toEqual({ path, row: { owner: "plugins/page.js", lifecycle: "child" } });
  }
  // Adding a child row never turns its owner into something else, and a page feature is
  // never a row a live switch resolves on its own.
  expect(MODULE_SUPPORT["plugins/page.js"]).toBe("export");
  expect(MODULE_SUPPORT["core/recovery.js"]).toBe("neutral");
  expect(Object.keys(MODULE_SUPPORT).filter((path) => path in PAGE_FEATURE_SUPPORT)).toEqual([]);
});

test("a failure stays on screen while the journal reports, and a checkpointed page hides it", async () => {
  jest.resetModules();
  window.clayEditMode = true;
  document.body.innerHTML = "";
  const indicator = await import("../../../src/plugins/indicator.js");
  disarms.push(() => indicator.indicatorParticipant().prepare({}).dispose());
  jest.useFakeTimers();

  const fire = (state) => document.dispatchEvent(new CustomEvent("clay:blockeditor-save-state", { detail: { state } }));
  fire("journaled");
  await drawn();
  expect(document.querySelector("[data-clay-indicator]")).toBeNull();

  document.dispatchEvent(new CustomEvent("clay:save-error"));
  await drawn();
  const chip = document.querySelector("[data-clay-indicator]");
  expect(chip.textContent).toBe("Couldn't save");
  jest.advanceTimersByTime(10_000);
  expect(chip.style.opacity).toBe("1");

  fire("pending");
  await drawn();
  expect(chip.textContent).toBe("Couldn't save");
  expect(chip.style.opacity).toBe("1");

  fire("checkpointed");
  await drawn();
  expect(chip.textContent).toBe("");
  expect(chip.style.opacity).toBe("0");
  expect(chip.dataset.state).toBeUndefined();
});

test("nothing is Stored before the transaction commits, and a room's word is not Saved", async () => {
  const harness = await load();
  const { page, storeOf, gate, commitNext } = harness;
  watchStates();
  gate.manual = true;

  await page.ready;
  await untilBaselineSettled(harness.save);
  await until(() => !!page.view, { timeout: 5000, what: "page editor view" });

  const view = page.view;
  view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
  await tick();

  // Handed over and not committed: Pending, and never Stored or Saved.
  expect(states).toContain("pending");
  expect(states).not.toContain("journaled");
  expect(states).not.toContain("checkpointed");

  commitNext();
  await until(() => states.includes("journaled"), { timeout: 5000, what: "journaled save state" });
  expect(states).not.toContain("checkpointed");

  // The room's confirmation is metadata: Shared, still not Saved.
  const store = storeOf("blockeditor");
  store.confirm(store.mark);
  await tick();
  expect(states).toContain("acknowledged");
  expect(states).not.toContain("checkpointed");
  expect(harness.calls.acknowledgements).toBe(1);
});

test("only a checkpoint that covers the records says Saved, and a save that proves nothing keeps them", async () => {
  const harness = await load({ answer: () => ({ status: 200, body: { msg: "Saved" } }) });
  const { page, preparePageSession, checkpointWithin, calls, recordsOf } = harness;
  watchStates();

  const lease = preparePageSession(context());
  try {
    await lease.ready;
    await untilBaselineSettled(harness.save);
    lease.enable();
    const view = page.view;
    view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
    await until(() => states.includes("journaled"), { timeout: 5000, what: "journaled save state" });
    const stored = recordsOf("page.yjs").length;
    expect(stored).toBeGreaterThan(0);

    // An accepted save with no ETag proves no stored pair: the records stay and no
    // state ever claims Saved.
    checkpointWithin(0);
    await until(() => harness.saves.length > 0, { timeout: 5000, what: "save request" });
    await tick(120);
    expect(calls.checkpoints).toEqual([]);
    expect(recordsOf("page.yjs").length).toBe(stored);
    expect(states).not.toContain("checkpointed");
  } finally {
    lease.dispose();
  }
});

test("a checkpoint that covers the records retires them and only then says Saved", async () => {
  const harness = await load();
  const { page, preparePageSession, checkpointWithin, calls, recordsOf } = harness;
  watchStates();

  const lease = preparePageSession(context());
  try {
    await lease.ready;
    await untilBaselineSettled(harness.save);
    lease.enable();
    const view = page.view;
    view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
    await until(() => states.includes("journaled"), { timeout: 5000, what: "journaled save state" });
    expect(recordsOf("page.yjs").length).toBeGreaterThan(0);

    // The save's own ETag and the state pinned to its capture are the pair the proof
    // needs: it covers the records it names, the channel retires those, and no others.
    checkpointWithin(0);
    await until(() => recordsOf("page.yjs").length === 0, { timeout: 5000, what: "journal records retired" });
    await until(() => states.includes("checkpointed"), { timeout: 5000, what: "checkpointed save state" });
    expect(calls.checkpoints.length).toBeGreaterThan(0);
    expect(states).not.toContain("unavailable");

    // A new edit after the checkpoint is work no checkpoint covers: Stored again, and
    // never Saved on the strength of the earlier one.
    view.dispatch(view.state.tr.insertText("?", view.state.doc.content.size - 1));
    await until(() => states.lastIndexOf("journaled") > states.indexOf("checkpointed"), { timeout: 5000, what: "new journaled state after checkpoint" });
  } finally {
    lease.dispose();
  }
});

test("a journal that cannot write says so once, and the copy it offers holds the blocked edit", async () => {
  const harness = await load();
  const { page, gate, storeOf } = harness;
  watchStates();

  await page.ready;
  await untilBaselineSettled(harness.save);
  await until(() => !!page.view, { timeout: 5000, what: "page editor view" });
  const view = page.view;
  view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
  await until(() => states.includes("journaled"), { timeout: 5000, what: "journaled save state" });

  // The device refuses the next bytes: Unavailable, and nothing is called saved.
  gate.fail = "quota";
  view.dispatch(view.state.tr.insertText("!", view.state.doc.content.size - 1));
  await until(() => states.includes("unavailable"), { timeout: 5000, what: "unavailable save state" });
  expect(states).not.toContain("checkpointed");
  expect(states).not.toContain("saved");
  // Not silently evicted: the records the store did confirm are still there.
  expect(harness.recordsOf("page.yjs").length).toBeGreaterThan(0);
  expect(storeOf("blockeditor").value).toBeTruthy();

  const action = await until(() => $$("button", "toasts").find((button) => button.textContent === "Download copy"), { timeout: 5000, what: "Download copy toast button" });
  expect(action).toBeTruthy();
  action.click();
  await until(() => downloads.length > 0, { timeout: 5000, what: "downloaded copy" });
  // The copy is the blocked edit, not the last file the host took.
  expect(downloads[0].html).toContain("Hello there!");
  expect(harness.saves.at(-1)?.body ?? "").not.toContain("Hello there!");
});

// A device that cannot open the journal says where the work has nowhere to live, once. That
// toast belongs to the session that raised it: leaving edit takes its node out of the page
// before it can fade to nobody, and the next session raises one again, not two.
test("a journal that cannot open says so in the chip in edit, and leaving edit takes it down", async () => {
  const real = globalThis.crypto;
  const noDigest = new Proxy(real, {
    get(target, property) {
      if (property === "subtle") return undefined;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  Object.defineProperty(globalThis, "crypto", { value: noDigest, configurable: true, writable: true });
  const shown = () => {
    const chip = document.querySelector("[data-clay-indicator]");
    return chip?.dataset.state === "unavailable" && chip.style.opacity === "1" && chip.querySelector("button")?.textContent === "Download copy";
  };
  let second = null;
  try {
    const harness = await load();
    const { preparePageSession } = harness;
    watchStates();

    const first = preparePageSession(context());
    try {
      await first.ready;
      await untilBaselineSettled(harness.save);
      first.enable();
      await until(shown, { timeout: 5000, what: "storage warning in the chip" });
    } finally {
      first.dispose();
    }
    await drawn();
    expect(shown()).toBe(false);

    second = preparePageSession(context());
    await second.ready;
    await untilBaselineSettled(harness.save);
    second.enable();
    await until(shown, { timeout: 5000, what: "storage warning in the chip" });
    await tick(40);
    expect(shown()).toBe(true);
    expect($$("[data-clay-toast]", "toasts").filter((el) => el.textContent.includes("Changes cannot be stored"))).toHaveLength(0);
  } finally {
    try { second?.dispose(); } catch {}
    Object.defineProperty(globalThis, "crypto", { value: real, configurable: true, writable: true });
  }
});

test("the journal compacts at sixty-four batches, and a refused compaction evicts nothing", async () => {
  const harness = await load();
  const { page, gate, calls, recordsOf } = harness;
  watchStates();
  gate.compactFails = true;

  await page.ready;
  await untilBaselineSettled(harness.save);
  await until(() => !!page.view, { timeout: 5000, what: "page editor view" });
  const view = page.view;
  for (let i = 0; i < 64; i++) {
    view.dispatch(view.state.tr.insertText("x", view.state.doc.content.size - 1));
    await tick(4);
  }
  await until(() => calls.compactions.length > 0, { timeout: 5000, what: "journal compaction" });
  // Bounded: the first compaction names the sixty-four batches it holds.
  expect(calls.compactions[0]).toBe(64);
  await tick(80);
  // A compaction the store refused retires nothing, and nothing is called Saved.
  expect(recordsOf("page.yjs").length).toBe(64);
  expect(states).not.toContain("checkpointed");
});

// The leave-page warning (core/unsaved-warning.js) asks whether leaving loses work. Typing
// the journal holds comes back when the page opens again, so it does not hold the leave;
// typing still on its way to the journal does, and so does a page that cannot save.
test("leaving stays quiet once the journal holds the typing, and warns before that and when saving is impossible", async () => {
  const harness = await load({ liveData: false, answer: () => ({ status: 503, body: { msg: "Busy", code: "busy" } }) });
  const { page, gate, commitNext } = harness;
  await page.ready;
  await untilBaselineSettled(harness.save);
  await until(() => !!page.view, { timeout: 5000, what: "page editor view" });
  const { hasUnsavedChanges } = await import("../../../src/core/unsaved-warning.js");
  const { hasUnsavedState, pendingIds } = await import("../../../src/lib/unsaved-state.js");

  gate.manual = true;
  const view = page.view;
  view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
  await tick();
  expect(pendingIds()).toContain("page:journal");
  expect(hasUnsavedChanges({ leaving: true })).toBe(true);

  while (commitNext()) await tick(0);
  await until(() => !pendingIds().includes("page:journal"), { timeout: 5000, what: "the journal's write" });
  expect(hasUnsavedState()).toBe(true);
  expect(hasUnsavedChanges()).toBe(true);
  expect(hasUnsavedChanges({ leaving: true })).toBe(false);
  const quiet = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(quiet);
  expect(quiet.defaultPrevented).toBe(false);

  document.dispatchEvent(new CustomEvent("clay:save-error", { detail: { code: "too-large", msg: "This page is too large to save" } }));
  expect(hasUnsavedChanges({ leaving: true })).toBe(true);
  const held = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
});

test("an exit waits for every append the journal handed over", async () => {
  const harness = await load();
  const { page, gate, calls, commitNext } = harness;
  gate.manual = true;

  await page.ready;
  await untilBaselineSettled(harness.save);
  await until(() => !!page.view, { timeout: 5000, what: "page editor view" });
  const view = page.view;
  view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
  await tick();

  const { flushUnsaved, pendingIds } = await import("../../../src/lib/unsaved-state.js");
  expect(pendingIds()).toContain("page:journal");
  let answered = null;
  const barrier = flushUnsaved().then((result) => { answered = result; });
  await tick(60);
  // The append has not committed, so the exit has not been answered.
  expect(answered).toBe(null);

  commitNext();
  await barrier;
  expect(answered?.ok).toBe(true);
  expect(calls.flushes).toBeGreaterThan(0);
  expect(pendingIds()).not.toContain("page:journal");
});

test("edit, view, edit leaves one observer and one composition watch", async () => {
  const harness = await load();
  const { preparePageSession } = harness;
  watchStates();

  const first = preparePageSession(context());
  try {
    await first.ready;
    await untilBaselineSettled(harness.save);
    first.enable();
    // Recovery draws nothing of its own.
    expect(recoveryHosts()).toHaveLength(0);
    const firstSurface = harness.page.view.dom;
    const staged = (channel) => harness.recordsOf(channel).filter((record) => String(record.id).startsWith(`${channel}:stage:`));

    first.dispose();
    await tick(20);
    // The view is gone, and so is everything the session listened to.
    expect(recoveryHosts()).toHaveLength(0);
    const before = staged("page.ime").length;
    firstSurface.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    firstSurface.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
    await tick(10);
    expect(staged("page.ime").length).toBe(before);

    const second = preparePageSession(context());
    try {
      await second.ready;
      await untilBaselineSettled(harness.save);
      second.enable();
      expect(recoveryHosts()).toHaveLength(0);
      // One shadow listens: a composition pair stages its text twice, not four times.
      const block = harness.page.view.dom.querySelector('[data-id="p"]');
      expect(block).toBeTruthy();
      const mark = staged("page.ime").length;
      block.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      block.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
      await tick(10);
      expect(staged("page.ime").length - mark).toBe(2);
    } finally {
      second.dispose();
    }
  } finally {
    try { first.dispose(); } catch {}
  }
});

test("a refused exit resumes the same document and the same records", async () => {
  const harness = await load();
  const { preparePageSession, page } = harness;
  watchStates();

  const lease = preparePageSession(context());
  try {
    await lease.ready;
    await untilBaselineSettled(harness.save);
    lease.enable();
    const view = page.view;
    view.dispatch(view.state.tr.insertText(" there", view.state.doc.content.size - 1));
    await until(() => states.includes("journaled"), { timeout: 5000, what: "journaled save state" });
    const records = harness.recordsOf("page.yjs").length;

    // A refused exit closes admission and gives everything back exactly as it was.
    await lease.quiesce();
    expect(page.view).toBe(view);
    expect(view.dom.textContent).toContain("Hello there");

    lease.resume();
    expect(page.view).toBe(view);
    expect(view.editable).toBe(true);
    expect(view.dom.textContent).toContain("Hello there");
    // The records the refused exit kept are the records this session still holds.
    expect(harness.recordsOf("page.yjs").length).toBe(records);
  } finally {
    lease.dispose();
  }
});

test("a reader creates no channel and makes no IndexedDB request", async () => {
  const opened = [];
  const factory = new IDBFactory();
  globalThis.indexedDB = new Proxy(factory, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property === "open") return (...args) => { opened.push(args[0]); return value.apply(target, args); };
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const harness = await load({ editMode: false });
  watchStates();
  await tick(120);

  expect(harness.calls.registers).toEqual([]);
  expect(harness.calls.appends).toBe(0);
  expect(opened).toEqual([]);
  expect(await harness.page.ready).toBe(null);
  expect(states).toEqual([]);
  expect(recoveryHosts()).toHaveLength(0);
});
