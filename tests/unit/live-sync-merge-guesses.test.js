import { jest } from "@jest/globals";

/**
 * The engine's silent picks reach live sync without reaching the conflict
 * ledger: two people activating different tabs end with one active tab and no
 * notice. A merge the engine's own check flags keeps its result and says so
 * once in the console, for the developer.
 */

class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
  }
  close() {}
}

let LiveSync, save, snapshot, gate, conflicts;

beforeAll(async () => {
  window.clayEditMode = true;
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  const m = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = m);
  m.liveSync.stop();
  save = await import("../../src/core/save.js");
  snapshot = await import("../../src/core/snapshot.js");
  gate = await import("../../src/lib/dirty-gate.js");
  conflicts = (await import("../../src/sync/conflicts.js")).conflicts;
});

beforeEach(async () => {
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: false, status: 500, statusText: "mock", text: async () => "" })
  );
  window.clay = { testMode: true };
  document.body.innerHTML = "";
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
});

afterEach(() => {
  conflicts.acknowledge(conflicts.list().map((r) => r.id), { reason: "accepted" });
  delete window.clay;
});

const TABS = (active) =>
  '<div class="tabs" id="tabs">' +
  ["Home", "Docs", "Blog"]
    .map((t) => `<button class="tab${t === active ? " active" : ""}">${t}</button>`)
    .join("") +
  "</div>";

const activate = (root, name) => {
  for (const b of root.querySelectorAll("#tabs .tab")) b.classList.toggle("active", b.textContent === name);
};

const diskDoc = (inner) => `<!DOCTYPE html><html><head></head><body>${inner}</body></html>`;

/**
 * `base` becomes this tab's page, `local` edits the live DOM, `remote` edits a
 * real snapshot of it (the peer's page), and the frame or the file arrives.
 * Both paths merge from the same three sides.
 */
async function merge({ base, local, remote, via = "frame" }) {
  document.body.innerHTML = base;
  save.setLastSavedContents(snapshot.captureForComparison());
  save.setUnsavedChanges(false);
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());

  const sync = new LiveSync();
  sync.lane = "live";
  sync._resolveProfile = () => new Promise(() => {});
  sync.start("index.html");
  sync._requestFrame = () => null;

  const peer = snapshot.captureSnapshot({ flushUndo: false });
  remote(peer);
  const map = sync.identity.exportMap(peer, snapshot.originalSnapshotNode);
  const html = snapshot.serializeForSync(peer);

  local(document);
  await Promise.resolve();

  const reports = [];
  const on = (e) => reports.push(e.detail.report);
  document.addEventListener("clay:sync-applied", on);
  if (via === "frame") await sync._doApplyUpdate(html, 1, map, null);
  else await sync._doApplyExternal(diskDoc(html), 1, "E1");
  document.removeEventListener("clay:sync-applied", on);

  const outcome = {
    report: reports[0],
    conflicts: reports.flatMap((r) => r?.conflicts ?? []),
    ledger: conflicts.size,
    html: document.body.innerHTML,
    sync,
  };
  sync.stop();
  return outcome;
}


test("two people activating different tabs end with one active tab and no ledger entry", async () => {
  const out = await merge({
    base: TABS("Home"),
    local: (root) => activate(root, "Docs"),
    remote: (root) => activate(root, "Blog"),
  });
  const active = [...document.querySelectorAll("#tabs .tab.active")].map((b) => b.textContent);
  // The same pick in every tab: the one whose text sorts later.
  expect(active).toEqual(["Docs"]);
  expect(out.conflicts).toEqual([]);
  expect(out.ledger).toBe(0);
  expect(out.report.decisions.some((d) => d.detail === "one-of-many")).toBe(true);
});

test("a merge the check flags keeps its result and warns once per page load", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const list = '<ul id="list"><li>a</li><li>b</li><li>c</li></ul>';
    for (let i = 0; i < 2; i++) {
      const out = await merge({
        base: list,
        local: (root) => { root.querySelector("#list li").id = "pick"; },
        remote: (root) => { root.querySelectorAll("#list li")[2].id = "pick"; },
      });
      expect(out.report.check.ok).toBe(false);
    }
    const ours = warn.mock.calls.filter(([m]) => String(m).includes("may have lost or doubled content"));
    expect(ours).toHaveLength(1);
    expect(ours[0][0]).toContain("duplicate-id");
  } finally {
    warn.mockRestore();
  }
});
