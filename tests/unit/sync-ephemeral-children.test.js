import { jest } from "@jest/globals";

/**
 * An ephemeral:children element merges with its record, and its child nodes stay
 * this tab's: a peer's frame changes the element's attributes and the record around
 * it, never what this tab drew inside, and a new record arrives with it empty.
 */

class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
  }
  close() {}
}

const PAGE =
  '<ul id="cards">' +
  '<li data-id="c1"><h3>One</h3><span class="due" ephemeral:children data-for="c1"></span></li>' +
  "</ul>";

let LiveSync, snapshot, gate, save, conflicts, revert;

beforeAll(async () => {
  window.clayEditMode = true;
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  // save-freeze records each region's authored innerHTML at import time, so the
  // page has to look like a freshly served one before the module loads.
  document.body.innerHTML = PAGE;
  await import("../../src/attrs/save-freeze.js");
  const m = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = m);
  m.liveSync.stop();
  snapshot = await import("../../src/core/snapshot.js");
  gate = await import("../../src/lib/dirty-gate.js");
  save = await import("../../src/core/save.js");
  ({ conflicts } = await import("../../src/sync/conflicts-facade.js"));
  revert = await import("../../src/sync/conflict-revert.js");
});

beforeEach(async () => {
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: false, status: 500, statusText: "mock", text: async () => "" })
  );
  window.clay = { testMode: true };
  document.body.innerHTML = PAGE;
  // The fresh scratch is empty on the served page; let save-freeze capture it
  // before anything writes this tab's own contents into it.
  await new Promise((r) => setTimeout(r, 0));
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
});

afterEach(() => {
  conflicts.acknowledge(conflicts.list().map((record) => record.id), { reason: "accepted" });
  delete window.clay;
});

/** A booted clean tab on the page, holding the peer's base. */
async function cleanTab() {
  save.setLastSavedContents(snapshot.captureForComparison());
  save.setUnsavedChanges(false);
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  const sync = new LiveSync();
  sync.lane = "live";
  sync._resolveProfile = () => new Promise(() => {});
  sync.start("index.html");
  sync._requestFrame = () => null;
  sync.lastHtml = captureFrame();
  return sync;
}

function captureFrame() {
  return snapshot.serializeForSync(snapshot.captureSnapshot({ flushUndo: false }));
}

/** What a peer running this runtime sends after editing its own DOM. */
function peerFrame(edit) {
  const doc = new DOMParser().parseFromString(captureFrame(), "text/html");
  edit(doc);
  return "<!DOCTYPE html>" + doc.documentElement.outerHTML;
}

const due = (id) => document.querySelector(`[data-id="${id}"] .due`);

test("a peer's frame merges the record and the element's attributes and keeps this tab's drawing", async () => {
  const sync = await cleanTab();
  const host = due("c1");
  host.innerHTML = "<b>Due tomorrow</b>";
  await Promise.resolve();

  const frame = peerFrame((doc) => {
    doc.querySelector('[data-id="c1"] h3').textContent = "Uno";
    doc.querySelector('[data-id="c1"] .due').setAttribute("data-for", "c1-moved");
  });

  await sync._doApplyUpdate(frame, 2, null, null);

  expect(document.querySelector('[data-id="c1"] h3').textContent).toBe("Uno");
  expect(due("c1")).toBe(host);
  expect(host.getAttribute("data-for")).toBe("c1-moved");
  expect(host.innerHTML).toBe("<b>Due tomorrow</b>");
  sync.stop();
});

test("a new record arrives with its ephemeral:children element empty", async () => {
  const sync = await cleanTab();
  const frame = peerFrame((doc) => {
    doc.querySelector("#cards").insertAdjacentHTML(
      "beforeend",
      '<li data-id="c2"><h3>Two</h3><span class="due" ephemeral:children data-for="c2">peer drawing</span></li>'
    );
  });

  await sync._doApplyUpdate(frame, 3, null, null);

  const badge = due("c2");
  expect(badge).not.toBeNull();
  expect(badge.getAttribute("data-for")).toBe("c2");
  expect(badge.textContent).toBe("");
  sync.stop();
});
