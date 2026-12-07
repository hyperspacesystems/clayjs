import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";

// Rows of each= are saved in the file (sapjs 0.12). Every tab draws them from the
// records, so a merge must never insert, empty or strip a row: the records merge, and
// the engine draws the rows again.

class FakeEventSource extends EventTarget {
  constructor(url) { super(); this.url = url; this.readyState = 0; }
  close() {}
}

let LiveSync, snapshot, gate, save, Sap;

beforeAll(async () => {
  window.clayEditMode = true;
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  jest.spyOn(console, "log").mockImplementation(() => {});
  const liveSyncModule = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = liveSyncModule);
  liveSyncModule.liveSync.stop();
  snapshot = await import("../../src/core/snapshot.js");
  gate = await import("../../src/lib/dirty-gate.js");
  save = await import("../../src/core/save.js");
  const { derived } = await import("../../src/lib/derived.js");
  const Mutation = (await import("../../src/lib/mutation.js")).default;
  window.clay = { derived, Mutation, addDocumentTransform: snapshot.addDocumentTransform };
  new Function(readFileSync(new URL("../../entries/sap.js", import.meta.url), "utf8"))();
  Sap = window.Sap;
});

beforeEach(async () => {
  global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 500, statusText: "mock", text: async () => "" }));
  Sap._reset();
  document.body.innerHTML = "";
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
});

function makeSync() {
  const sync = new LiveSync();
  sync.lane = "live";
  sync._requestFrame = () => null;
  return sync;
}
const captureFrame = () => snapshot.serializeForSync(snapshot.captureSnapshot({ flushUndo: false }));

async function open(body) {
  document.body.innerHTML = body;
  const baseline = snapshot.captureForComparison();
  save.setLastSavedContents(baseline);
  save.setUnsavedChanges(false);
  Sap.mount(document.querySelector("[sap]"));
  await Promise.resolve();
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  return baseline;
}

const note = (id, label) => `<article item data-id="${id}" state="data-label" data-label="${label}"></article>`;
const page = (each = "state.notes", state = "") =>
  `<main sap${state}><section items="notes" hidden>${note("a", "Alpha")}${note("b", "Beta")}</section>` +
  `<ul id="list" each="${each}"><template><li class="row" text="item.label"></li></template></ul></main>`;
const items = () => [...document.querySelectorAll("#list > :not(template)")];
const shown = () => items().map((r) => (r.getAttribute("data-key") || "-") + ":" + r.textContent);
// Another tab's copy of this page with note c added and drawn.
function withC(html) {
  const art = html.match(/<article[^>]*data-id="b"[^>]*><\/article>/)[0];
  const row = html.match(/<li[^>]*data-key="b"[^>]*>Beta<\/li>/)[0];
  const out = html.replace(art, art + art.replace('data-id="b"', 'data-id="c"').replace('data-label="Beta"', 'data-label="Gamma"'))
    .replace(row, row + row.replace('data-key="b"', 'data-key="c"').replace(">Beta<", ">Gamma<"));
  if (!out.includes('data-id="c"') || !out.includes('data-key="c"')) throw new Error("the frame did not gain note c");
  return out;
}

test("a peer adds a record: its row is drawn once, existing rows are kept, nothing conflicts", async () => {
  const sync = makeSync();
  await open(page());
  const [ra, rb] = items();
  sync.lastHtml = captureFrame();
  expect(sync.lastHtml).toContain('data-key="b"');
  let report = null;
  const on = (e) => { report = e.detail.report; };
  document.addEventListener("clay:sync-applied", on);
  await sync._doApplyUpdate(withC(sync.lastHtml), 5, null);
  document.removeEventListener("clay:sync-applied", on);
  expect(shown()).toEqual(["a:Alpha", "b:Beta", "c:Gamma"]);
  expect(items()[0]).toBe(ra);
  expect(items()[1]).toBe(rb);
  expect(report.conflicts).toEqual([]);
  expect(gate.pageMaybeDirty()).toBe(false);
  sync.stop();
});

test("a disk edit adds a record: one row each, no empty rows", async () => {
  const sync = makeSync();
  await open(page());
  const file = "<!DOCTYPE html><html><head></head><body>" + document.body.innerHTML + "</body></html>";
  sync._setDiskBase(file, sync._ticket());
  let report = null;
  const on = (e) => { report = e.detail.report; };
  document.addEventListener("clay:sync-applied", on);
  await sync._doApplyExternal(withC(file), 31, "disk-1");
  document.removeEventListener("clay:sync-applied", on);
  expect(shown()).toEqual(["a:Alpha", "b:Beta", "c:Gamma"]);
  expect(report.conflicts).toEqual([]);
  sync.stop();
});

test("a filtered tab takes a peer's new record without drawing a row the filter hides", async () => {
  const sync = makeSync();
  await open(page("state.notes.filter((n) => n.label.includes(state.q))", ' state="q:transient"'));
  sync.lastHtml = captureFrame();
  Sap(document.querySelector("[sap]")).q = "Al";
  Sap.refresh();
  expect(shown()).toEqual(["a:Alpha"]);
  const other = withC(sync.lastHtml);
  let report = null;
  const on = (e) => { report = e.detail.report; };
  document.addEventListener("clay:sync-applied", on);
  await sync._doApplyUpdate(other, 6, null);
  document.removeEventListener("clay:sync-applied", on);
  expect(shown()).toEqual(["a:Alpha"]);
  expect(document.querySelectorAll("[data-id]").length).toBe(3);
  expect(report.conflicts).toEqual([]);
  sync.stop();
});
