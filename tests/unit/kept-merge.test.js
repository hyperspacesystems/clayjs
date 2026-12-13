/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { jest } from "@jest/globals";

class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
  }
  close() {}
}

const BASE = [
  "<!DOCTYPE html>",
  '<html save="marked">',
  "<head><title>Board</title></head>",
  "<body>",
  '<header id="bar"><span id="chip" class="chip">all</span></header>',
  '<main id="board" save>',
  '<div class="card" id="c1"><h3>A</h3></div>',
  '<div class="card" id="c2"><h3>B</h3></div>',
  "</main>",
  "</body>",
  "</html>",
].join("");

let LiveSync;
let gate;

beforeAll(async () => {
  window.clayEditMode = true;
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  global.fetch = jest.fn(async () => ({ ok: false, status: 404, text: async () => "" }));
  const module = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = module);
  module.liveSync.stop();
  gate = await import("../../src/lib/dirty-gate.js");
});

function seed() {
  const parsed = new DOMParser().parseFromString(BASE, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
}

function script() {
  const chip = document.querySelector("#chip");
  chip.className = "chip on";
  chip.textContent = "mine";
}

async function merge(frame, prepare = () => {}, { dirty = false } = {}) {
  seed();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  script();
  prepare(document);
  if (dirty) gate.gateMarkDirty();
  await Promise.resolve();
  const sync = new LiveSync();
  sync.lane = "live";
  sync._requestFrame = () => null;
  sync.lastHtml = BASE;
  sync._lastIdentityMap = null;
  const reports = [];
  let held = false;
  const onApplied = (event) => reports.push(event.detail.report);
  const onHeld = () => { held = true; };
  document.addEventListener("clay:sync-applied", onApplied);
  document.addEventListener("clay:sync-held", onHeld);
  try {
    await sync._doApplyUpdate(frame, 1, null);
  } finally {
    document.removeEventListener("clay:sync-applied", onApplied);
    document.removeEventListener("clay:sync-held", onHeld);
    sync.stop();
  }
  return { reports, held, sync };
}

const ABC = "<h3>A</h3>";
const chipHeld = () => {
  const chip = document.querySelector("#chip");
  expect(chip.className).toBe("chip on");
  expect(chip.textContent).toBe("mine");
};

test("a frame changing c1 keeps this tab's c2 edit and its own chrome", async () => {
  const { reports, held } = await merge(BASE.replace(ABC, "<h3>Peer</h3>"), (doc) => {
    doc.querySelector("#c2 h3").textContent = "Local";
  }, { dirty: true });
  expect(document.querySelector("#c1 h3").textContent).toBe("Peer");
  expect(document.querySelector("#c2 h3").textContent).toBe("Local");
  chipHeld();
  expect(reports.flatMap((r) => r?.conflicts ?? [])).toHaveLength(0);
  expect(held).toBe(false);
});

test("a clean tab takes the frame and still keeps its own chrome", async () => {
  const { reports } = await merge(BASE.replace(ABC, "<h3>Peer</h3>"));
  expect(document.querySelector("#c1 h3").textContent).toBe("Peer");
  chipHeld();
  expect(reports.flatMap((r) => r?.conflicts ?? [])).toHaveLength(0);
});

test("cards both tabs appended with fresh ids both survive", async () => {
  const frame = BASE.replace(
    "</main>",
    '<div class="card" id="c4"><h3>D</h3></div></main>',
  );
  const { reports } = await merge(frame, (doc) => {
    const card = doc.createElement("div");
    card.className = "card";
    card.id = "c3";
    card.innerHTML = "<h3>C</h3>";
    doc.querySelector("#board").append(card);
  }, { dirty: true });
  expect(document.querySelector("#c3 h3").textContent).toBe("C");
  expect(document.querySelector("#c4 h3").textContent).toBe("D");
  expect(reports.flatMap((r) => r?.conflicts ?? [])).toHaveLength(0);
});

test("both tabs changing c1's title is one conflict", async () => {
  const { reports } = await merge(BASE.replace(ABC, "<h3>Yours</h3>"), (doc) => {
    doc.querySelector("#c1 h3").textContent = "Mine";
  }, { dirty: true });
  expect(reports.flatMap((r) => r?.conflicts ?? [])).toHaveLength(1);
});

test("a frame moves the kept parts through the spine but leaves its attributes alone", async () => {
  await merge(BASE.replace("<body>", '<body class="x">'));
  expect(document.body.hasAttribute("class")).toBe(false);

  seed();
  const sync = new LiveSync();
  sync.lane = "live";
  sync._requestFrame = () => null;
  sync.lastHtml = BASE;
  sync._lastIdentityMap = null;
  try {
    await sync._doApplyUpdate(BASE.replace('<html save="marked">', '<html lang="fr" save="marked">'), 1, null);
  } finally {
    sync.stop();
  }
  expect(document.documentElement.getAttribute("lang")).toBe("fr");
});
