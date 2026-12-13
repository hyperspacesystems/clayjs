/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { jest } from "@jest/globals";

/**
 * A kept file's merge takes the frame's kept parts and managed entries and nothing else: the
 * incoming side is this tab's own page with those swapped in, so a wrapper a script put
 * around the parts, or a part a script made, is never something the merge can lose. The
 * merge also reads this tab's save capture and activates the result, so a clean receiving
 * tab keeps editing.
 */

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
  '<html lang="en" save="marked">',
  "<head><title>Board</title></head>",
  "<body>",
  '<header id="bar"><span id="chip" class="chip">all</span></header>',
  '<div class="toolbar"><span class="label">filter</span></div>',
  '<h1 id="title" editable="plain">Board</h1>',
  '<div class="card" id="c1" save><h3>A</h3></div>',
  '<div class="card" id="c2" save><h3>B</h3></div>',
  '<p id="note" editable>foot</p>',
  "</body>",
  "</html>",
].join("");

let LiveSync;
let overlayKept;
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
  ({ overlayKept } = await import("../../src/source/kept-compose.js"));
  gate = await import("../../src/lib/dirty-gate.js");
});

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

// What this tab's own scripts did to the page: a filter control they made inside an authored
// toolbar, and a layout wrapper they put around the cards.
function page(root) {
  const select = root.ownerDocument.createElement("select");
  select.id = "filter";
  select.setAttribute("persist", "");
  select.innerHTML = "<option>a</option>";
  root.querySelector(".toolbar").append(select);
  const columns = root.ownerDocument.createElement("div");
  columns.className = "columns";
  const cards = [...root.querySelectorAll(".card")];
  cards[0].before(columns);
  for (const card of cards) columns.append(card);
  return root;
}

function seed() {
  const parsed = parse(BASE);
  document.replaceChild(document.importNode(page(parsed.documentElement), true), document.documentElement);
}

const peerFrame = () =>
  BASE.replace('<html lang="en"', '<html lang="fr"')
    .replace("<title>Board</title>", "<title>Peer</title>")
    .replace("<h3>A</h3>", "<h3>Peer</h3>")
    .replace(">Board</h1>", ">Peer board</h1>");

async function merge(frame, prepare = () => {}, { dirty = false } = {}) {
  seed();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  prepare(document);
  if (dirty) gate.gateMarkDirty();
  await Promise.resolve();
  const sync = new LiveSync();
  sync.lane = "live";
  sync._requestFrame = () => null;
  sync.lastHtml = BASE;
  sync._lastIdentityMap = null;
  try {
    await sync._doApplyUpdate(frame, 1, null);
  } finally {
    sync.stop();
  }
}

// ------------------------------------------------------------------ overlayKept

test("the overlay takes the frame's parts and managed entries into this tab's own page", () => {
  const out = overlayKept(
    page(parse(BASE).documentElement),
    parse(peerFrame()),
  );

  // A part this tab's scripts made: the frame has no twin for it, so it stays.
  const select = out.querySelector(".toolbar select#filter");
  expect(select).not.toBeNull();
  expect(select.hasAttribute("persist")).toBe(true);

  // A wrapper this tab's layout script made stays, and the parts inside it change.
  const columns = out.querySelector(".columns");
  expect(columns).not.toBeNull();
  expect(columns.querySelector("#c1 h3").textContent).toBe("Peer");
  expect(columns.querySelector("#c2 h3").textContent).toBe("B");

  expect(out.querySelector("title").textContent).toBe("Peer");
  expect(out.documentElement.getAttribute("lang")).toBe("fr");
});

test("id-less parts pair by order among their own kind, and one with no twin stays", () => {
  const local = parse(
    '<html save="marked"><head><title>T</title></head><body>' +
      '<section save id="s"><p editable>one</p><p editable>two</p></section>' +
      '<p editable id="other">keep me</p>' +
      "</body></html>",
  ).documentElement;
  const incoming = parse(
    '<html save="marked"><head><title>T</title></head><body>' +
      '<section save id="s"><p editable>ONE</p><p editable>TWO</p></section>' +
      "</body></html>",
  );

  const out = overlayKept(local, incoming);

  expect([...out.querySelectorAll("#s p")].map((p) => p.textContent)).toEqual(["ONE", "TWO"]);
  // `other` has no twin in the frame, so this tab's own copy is left as it is.
  expect(out.querySelector("#other").textContent).toBe("keep me");
});

// ------------------------------------------------------------ through a merge

test("a clean tab keeps the script-made part and the layout wrapper, and takes the frame's text", async () => {
  await merge(peerFrame());

  expect(document.querySelector(".toolbar select#filter")).not.toBeNull();
  expect(document.querySelector(".columns")).not.toBeNull();
  expect(document.querySelector("#c1 h3").textContent).toBe("Peer");
  expect(document.querySelector("#c2 h3").textContent).toBe("B");
  expect(document.querySelector("title").textContent).toBe("Peer");
  expect(document.documentElement.getAttribute("lang")).toBe("fr");
});

test("a clean tab's merged parts are live: an editable title keeps its contenteditable", async () => {
  await merge(peerFrame());

  expect(document.querySelector("#title").getAttribute("contenteditable")).toBe("plaintext-only");
});

test("a dirty tab keeps its own edit to one card and takes the frame's edit to another", async () => {
  await merge(
    peerFrame(),
    (doc) => {
      doc.querySelector("#c2 h3").textContent = "Mine";
    },
    { dirty: true },
  );

  expect(document.querySelector("#c1 h3").textContent).toBe("Peer");
  expect(document.querySelector("#c2 h3").textContent).toBe("Mine");
  expect(document.querySelector(".toolbar select#filter")).not.toBeNull();
  expect(document.querySelector(".columns")).not.toBeNull();
});
