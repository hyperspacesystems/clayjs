/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/notes.html"}
 */
import { webcrypto } from "node:crypto";
import { jest } from "@jest/globals";
import { until } from "../../helpers/until.js";
import * as Y from "../../../src/vendor/yjs.vendor.js";
import { seedFrom, seedValue } from "../../../src/page/ybind/seed.js";
import { createPageDoc } from "../../../src/page/ybind/layout.js";
import { pageAuthority } from "../../../src/page/ybind/recovery-replay.js";
import { renderFromTags } from "../../../src/page/save-projection.js";

const recoveryHosts = () => document.querySelectorAll('clay-editor-ui[data-clay-ui="blockeditor-recovery"]');

/**
 * Leftover typing reaches the host's version history through the page plugin's own boot,
 * with nothing drawn: a capsule this page cannot place is kept as one version through the
 * route discovery names, and leaves the store only once the host answered with it. A host
 * with no route keeps the capsule where it is, a reader opens nothing, and the composition
 * watch goes with the session that mounted it.
 */

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });

const BLOCKS = [
  { id: "h", t: "heading", text: "Notes" },
  { id: "p", t: "paragraph", text: "Hello" },
];
const NOW = "0123456789abcdef0123456789abcdef";
const BEFORE = "fedcba9876543210fedcba9876543210";
const KEEP_HREF = "/_/versions/tok/keep";
const META = { spec: 1, extensions: ["blockeditor"], document: { etag: "stamp-1", blockeditorState: { generation: NOW } } };

const clone = (v) => JSON.parse(JSON.stringify(v));
const flushAsync = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };

const pageHtml = (value = seedValue(BLOCKS)) => {
  const { html, rev } = renderFromTags([JSON.stringify(value)]);
  return `<article data-blockeditor="1" data-rev="${rev}">${html}</article>`;
};
const tagHtml = (value) =>
  `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script>`;

// Typing of another writer, as a capsule carries its work.
const ownedBy = (blocks, client = 99) => {
  const doc = new Y.Doc();
  doc.clientID = client;
  seedFrom(createPageDoc(doc), blocks);
  try {
    return Y.encodeStateAsUpdateV2(doc);
  } finally {
    doc.destroy();
  }
};

// A capsule of this page from before the host replaced it: its typing cannot be placed.
const leftoverCapsule = ({ text = "words typed before the replace" } = {}) => ({
  id: "capsule:this:w-9",
  kind: "binary",
  channel: "page.yjs",
  version: 1,
  writerId: "w-9",
  revision: 0,
  created: Date.parse("2026-12-17T14:02:00"),
  context: {
    authority: pageAuthority({ meta: META, location: window.location, root: document.documentElement }),
    lineage: { generation: BEFORE, baseDigest: "b".repeat(64), baseVector: new Uint8Array(0) },
    formatFloor: 0,
  },
  payload: {
    base: new Uint8Array(0),
    dependencies: new Uint8Array(0),
    owned: ownedBy([{ id: "q", text }]),
  },
});

// One recovery service, as much of it as the page plugin touches: the records each
// channel lists, the text a composition stages, and the receipts a journal is given.
function fakeRecovery(records = []) {
  let seq = 0;
  const staged = [];
  const registered = [];
  const service = {
    register({ channel, version = 1 } = {}) {
      registered.push(channel);
      return {
        channel,
        version,
        async stage({ key, kind = "text", payload = null } = {}) {
          const record = {
            id: [channel, String(key), "w-9"], kind, channel, version,
            writerId: "w-9", key: String(key), revision: ++seq, payload,
          };
          records.push(record);
          staged.push(record);
          return { id: record.id, revision: record.revision };
        },
        async list() {
          return {
            ok: true,
            records: records
              .filter((record) => record.channel === channel)
              .map((record) => ({ ...record, supported: record.version === version })),
          };
        },
        async dismiss(id) {
          const at = records.findIndex((record) => JSON.stringify(record.id) === JSON.stringify(id));
          if (at >= 0) records.splice(at, 1);
          return { ok: true };
        },
        async append() {
          const revision = ++seq;
          return { ok: true, id: `batch-${revision}`, revision };
        },
        async compact({ records: named = [] } = {}) {
          return { ok: true, retired: named };
        },
        async checkpoint({ records: named = [] } = {}) {
          return { ok: true, retired: named };
        },
        async markAcknowledged() {
          return { ok: true, acknowledged: 0 };
        },
        async flush() {
          return { ok: true };
        },
        subscribe() {
          return () => {};
        },
      };
    },
  };
  return { service, records, staged, registered };
}

let current = null;

async function load({ html = pageHtml(), head = tagHtml(seedValue(BLOCKS)), editMode = true, records = [], meta = META, keepAnswer = (n) => ({ ok: true, version: `v-${n}` }) } = {}) {
  jest.resetModules();
  window.clayEditMode = editMode;
  document.documentElement.removeAttribute("documentetag");
  document.head.innerHTML = head;
  document.body.innerHTML = html;

  const handlersRef = { h: null };
  const room = { epoch: "e1", seq: 0, writer: null, stores: {} };
  const keeps = [];

  await jest.unstable_mockModule("../../../src/core/host-meta.js", () => ({
    hostMeta: async () => clone(meta),
    hostSupports: async (name) => name === "blockeditor",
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
      async send(clientId, frame) {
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

  const answer = (body) => ({ ok: true, status: 200, statusText: "", headers: { get: () => null }, text: async () => JSON.stringify(body) });
  global.fetch = jest.fn(async (url, init) => {
    if (String(url).endsWith(KEEP_HREF)) {
      keeps.push({ url: String(url), init, body: JSON.parse(init.body) });
      return answer(keepAnswer(keeps.length));
    }
    return answer({});
  });

  const recovery = fakeRecovery(records);
  const { live, storeOf } = await import("../../../src/plugins/live.js");
  window.clay = { live, recovery: recovery.service };
  const { page } = await import("../../../src/plugins/page.js");
  current = page;
  return { page, storeOf, keeps, ...recovery };
}

afterEach(() => {
  try { current?.dispose(); } catch {}
  current = null;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

const withKeep = { ...META, document: { ...META.document, keepVersion: { href: KEEP_HREF } } };
const holds = (records, id) => records.some((record) => record.id === id);

test("leftover typing becomes a version through the host's route, with nothing drawn", async () => {
  const capsule = leftoverCapsule();
  const { page, keeps, records } = await load({ records: [capsule], meta: withKeep });

  await page.ready;
  await until(() => !holds(records, capsule.id), { timeout: 4000, what: "leftover capsule kept as a version and removed" });

  expect(keeps).toHaveLength(1);
  expect(keeps[0].init.method).toBe("POST");
  expect(keeps[0].body.label).toBe("Unsaved typing from 14:02");
  expect(keeps[0].body.key).toBe(`${capsule.id}:0`);
  // The version is a whole page file showing the typing, page tag included.
  expect(keeps[0].body.html).toContain("words typed before the replace");
  expect(keeps[0].body.html).toContain('merge="blockeditor"');
  // Nothing of it reached the live page, and nothing was drawn.
  expect(page.view.state.doc.textContent).toBe("NotesHello");
  expect(recoveryHosts()).toHaveLength(0);
});

test("a refused keep leaves the capsule for the next boot", async () => {
  const capsule = leftoverCapsule();
  const { page, keeps, records } = await load({ records: [capsule], meta: withKeep, keepAnswer: () => ({ ok: false, code: "unavailable" }) });

  await page.ready;
  await until(() => keeps.length === 1, { timeout: 4000, what: "keep-version request" });
  await flushAsync();

  expect(holds(records, capsule.id)).toBe(true);
  expect(recoveryHosts()).toHaveLength(0);
});

test("a host with no keep-version route keeps the capsule and asks nothing", async () => {
  const capsule = leftoverCapsule();
  const { page, keeps, records, registered } = await load({ records: [capsule] });

  await page.ready;
  await until(() => registered.includes("page.ime"), { timeout: 4000, what: "composition channel opened" });
  await flushAsync();

  expect(keeps).toEqual([]);
  expect(holds(records, capsule.id)).toBe(true);
  expect(page.view.state.doc.textContent).toBe("NotesHello");
  expect(recoveryHosts()).toHaveLength(0);
});

test("view mode opens no recovery channel and keeps nothing", async () => {
  const capsule = leftoverCapsule();
  const { keeps, records, registered } = await load({ editMode: false, records: [capsule], meta: withKeep });

  await flushAsync();

  expect(registered).toEqual([]);
  expect(keeps).toEqual([]);
  expect(holds(records, capsule.id)).toBe(true);
  expect(recoveryHosts()).toHaveLength(0);
});

test("mode exit removes the composition listeners", async () => {
  const { page, staged, registered } = await load({ records: [] });
  await page.ready;
  await until(() => registered.includes("page.ime"), { timeout: 4000, what: "composition channel opened" });

  const surface = page.view.dom;
  const block = surface.querySelector('[data-id="p"]');
  expect(block).toBeTruthy();

  page.dispose();
  await flushAsync();

  // A composition on the old surface stages nothing.
  block.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  block.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
  await flushAsync();
  expect(staged).toEqual([]);
});

test("a composition in edit mode reaches the shadow", async () => {
  const { page, staged, registered } = await load({ records: [] });
  await page.ready;
  await until(() => registered.includes("page.ime"), { timeout: 4000, what: "composition channel opened" });

  const block = page.view.dom.querySelector('[data-id="p"]');
  expect(block).toBeTruthy();
  block.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  block.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
  await flushAsync();

  // The visible text of the block being composed is staged as text, on the composition
  // channel, and no composition turned into a transaction.
  const kept = staged.filter((record) => record.channel === "page.ime");
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.at(-1).payload).toEqual({ blockId: "p", text: "Hello" });
  expect(page.view.state.doc.textContent).toBe("NotesHello");
});
