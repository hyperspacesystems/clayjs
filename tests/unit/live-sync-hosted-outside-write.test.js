import { jest } from "@jest/globals";

/**
 * A hosted server (conditional saves) tells an edit-mode tab about a write no
 * tab made with an external-change notice; these tests pin how ClayJS takes it.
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
let save;
let snapshot;
let gate;
let etag;

const META = { spec: 1, extensions: ["conditional"], document: { etag: "served-1" } };

beforeAll(async () => {
  window.clayEditMode = true;
  eventSourceInstances = [];
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => META, text: async () => JSON.stringify(META) }));

  const liveSyncModule = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = liveSyncModule);
  liveSyncModule.liveSync.stop();

  save = await import("../../src/core/save.js");
  snapshot = await import("../../src/core/snapshot.js");
  gate = await import("../../src/lib/dirty-gate.js");
  etag = await import("../../src/core/etag.js");
});

const page = (checked, command) =>
  `<!DOCTYPE html><html><head></head><body>` +
  `<input type="checkbox" data-id="step"${checked ? " checked" : ""}>` +
  `<code data-id="cmd">${command}</code>` +
  `<div data-id="ed" editmode:contenteditable inert-contenteditable="true">notes</div>` +
  `</body></html>`;

async function bootTab() {
  document.body.innerHTML =
    '<input type="checkbox" data-id="step">' +
    '<code data-id="cmd">old command</code>' +
    '<div data-id="ed" editmode:contenteditable contenteditable="true">notes</div>';
  save.setLastSavedContents(snapshot.captureForComparison());
  save.setUnsavedChanges(false);
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  const sync = new LiveSync();
  sync.lane = "live";
  sync._requestFrame = () => null;
  sync.start("index.html");
  await sync._ready;
  sync._requestFrame = () => null;
  return sync;
}

test("the host announces conditional saves", async () => {
  expect(await etag.learnConditionalSaves()).toBe(true);
  expect(etag.conditionalSaves()).toBe(true);
});

test("today's device lane frame (no etag) never reaches an edit tab", async () => {
  const sync = await bootTab();
  const sse = eventSourceInstances.at(-1);
  sse.onmessage({ data: JSON.stringify({ html: page(true, "new command"), sender: "device-1", seq: 100, by: { id: "p", name: "David" } }) });
  expect(sync._pendingHtml).toBeNull();
  expect(sync._pendingExternal).toBeNull();
  await sync._runPending();
  expect(document.querySelector('[data-id="cmd"]').textContent).toBe("old command");
  expect(document.querySelector('[data-id="step"]').checked).toBe(false);
  sync.stop();
});

test("an external-change notice shaped like livesync-hyperclay notify() applies the file and its stamp", async () => {
  const sync = await bootTab();
  window.toast = jest.fn();
  const applied = [];
  const onApplied = (e) => applied.push(e.detail);
  document.addEventListener("clay:sync-applied", onApplied);
  const sse = eventSourceInstances.at(-1);
  // No seq on the payload: livesync-hyperclay's notify() puts none there.
  sse.onmessage({
    data: JSON.stringify({
      type: "notification",
      msgType: "warning",
      msg: "index.html changed on disk outside this tab",
      data: { kind: "external-change", html: page(true, "new command"), sender: "device-1", etag: "stored-2", by: { id: "p", name: "David" } },
    }),
  });
  expect(window.toast).not.toHaveBeenCalled();
  expect(sync._pendingExternal).not.toBeNull();
  await sync._runPending();
  document.removeEventListener("clay:sync-applied", onApplied);

  expect(document.querySelector('[data-id="cmd"]').textContent).toBe("new command");
  expect(document.querySelector('[data-id="step"]').checked).toBe(true);
  expect(etag.lastSeenEtag()).toBe("stored-2");
  const ed = document.querySelector('[data-id="ed"]');
  expect(ed.getAttribute("contenteditable")).toBe("true");
  expect(applied).toHaveLength(1);
  expect(applied[0].source).toBe("disk");
  expect(applied[0].by).toEqual({ id: "p", name: "David" });
  expect(save.getUnsavedChanges()).toBe(false);
  delete window.toast;
  sync.stop();
});

test("an edit tab with unsaved typing keeps it when the outside edit arrives", async () => {
  const sync = await bootTab();
  const sse = eventSourceInstances.at(-1);
  document.querySelector('[data-id="ed"]').textContent = "notes I am typing";
  await Promise.resolve();
  gate.gateMarkDirty();
  sse.onmessage({
    data: JSON.stringify({
      type: "notification",
      msgType: "warning",
      msg: "index.html changed on disk outside this tab",
      data: { kind: "external-change", html: page(true, "new command"), sender: "device-1", etag: "stored-4" },
    }),
  });
  await sync._runPending();
  expect(document.querySelector('[data-id="cmd"]').textContent).toBe("new command");
  expect(document.querySelector('[data-id="step"]').checked).toBe(true);
  expect(document.querySelector('[data-id="ed"]').textContent).toBe("notes I am typing");
  expect(etag.lastSeenEtag()).toBe("stored-4");
  sync.stop();
});
