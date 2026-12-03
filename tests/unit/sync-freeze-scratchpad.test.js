import { jest } from "@jest/globals";

/**
 * A frozen element is a scratchpad, not a hole in the document.
 *
 * clay="freeze" keeps an element's contents per-tab: they are never saved and
 * never synced, and the page's runtime owns them. Live sync used to ignore the
 * element itself, so a record that arrived new (a card with a frozen due badge)
 * lost the badge and a peer's change to a frozen element's own attributes never
 * applied. Only the descendants are ignored now.
 *
 * What a save writes inside a frozen element is the file's own contents there,
 * and those follow the file: when an agent, a code editor or another tab's save
 * changes them, this tab's next save writes the new contents. A tab used to
 * write the contents it loaded with, which put the older markup back.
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
  '<li data-id="c1"><h3>One</h3><span class="due" clay="freeze" data-for="c1"></span></li>' +
  "</ul>" +
  '<figure id="demo" clay="freeze"><b>old label</b></figure>';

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

test("a new record arrives with its scratchpad, empty", async () => {
  const sync = await cleanTab();
  const frame = peerFrame((doc) => {
    doc.querySelector("#cards").insertAdjacentHTML(
      "beforeend",
      '<li data-id="c2"><h3>Two</h3>' +
        '<span class="due" clay="freeze" data-for="c2">peer scratch</span></li>'
    );
  });

  await sync._doApplyUpdate(frame, 1, null, null);

  const badge = due("c2");
  expect(badge).not.toBeNull();
  expect(badge.getAttribute("data-for")).toBe("c2");
  expect(badge.textContent).toBe("");
  sync.stop();
});

test("an existing scratchpad keeps its own contents", async () => {
  const sync = await cleanTab();
  const scratch = due("c1");
  scratch.textContent = "overdue";
  await Promise.resolve();

  const frame = peerFrame((doc) => {
    doc.querySelector('[data-id="c1"] h3').textContent = "Uno";
    doc.querySelector('[data-id="c1"] .due').textContent = "their scratch";
  });

  await sync._doApplyUpdate(frame, 2, null, null);

  expect(document.querySelector('[data-id="c1"] h3').textContent).toBe("Uno");
  expect(due("c1")).toBe(scratch);
  expect(due("c1").textContent).toBe("overdue");
  sync.stop();
});

test("a frozen element's own attributes merge", async () => {
  const sync = await cleanTab();
  const scratch = due("c1");
  scratch.textContent = "overdue";
  await Promise.resolve();

  const frame = peerFrame((doc) => {
    doc.querySelector('[data-id="c1"] .due').setAttribute("data-for", "changed");
  });

  await sync._doApplyUpdate(frame, 3, null, null);

  expect(due("c1")).toBe(scratch);
  expect(due("c1").getAttribute("data-for")).toBe("changed");
  expect(due("c1").textContent).toBe("overdue");
  sync.stop();
});

test("scratch never travels", async () => {
  await cleanTab();
  const scratch = due("c1");
  scratch.textContent = "overdue";
  await Promise.resolve();

  const html = captureFrame();
  const doc = new DOMParser().parseFromString(html, "text/html");

  expect(html).not.toContain("overdue");
  expect(doc.querySelector('[data-id="c1"] .due')).not.toBeNull();
  expect(doc.querySelector('[data-id="c1"] .due').textContent).toBe("");
});

test("a frozen element's live contents survive as the same nodes", async () => {
  const sync = await cleanTab();
  const scratch = due("c1");
  const overdue = document.createElement("b");
  overdue.textContent = "overdue";
  scratch.appendChild(overdue);
  await Promise.resolve();

  const frame = peerFrame((doc) => {
    doc.querySelector('[data-id="c1"] .due').setAttribute("data-for", "changed");
    doc.querySelector('[data-id="c1"] h3').textContent = "Uno";
  });

  await sync._doApplyUpdate(frame, 4, null, null);

  expect(due("c1")).toBe(scratch);
  expect(due("c1").getAttribute("data-for")).toBe("changed");
  expect(due("c1").querySelector("b")).toBe(overdue);
  expect(document.querySelector('[data-id="c1"] h3').textContent).toBe("Uno");
  sync.stop();
});

test("a dirty tab takes the three-way path and still keeps its scratch", async () => {
  const sync = await cleanTab();
  const frame = peerFrame((doc) => {
    doc.querySelector('[data-id="c1"] h3').textContent = "Uno";
    doc.querySelector('[data-id="c1"] .due').setAttribute("data-for", "changed");
  });
  const scratch = due("c1");
  scratch.textContent = "overdue";
  document.querySelector("#cards").insertAdjacentHTML(
    "beforeend",
    '<li data-id="c9"><h3>Mine</h3></li>'
  );
  await Promise.resolve();
  expect(gate.pageMaybeDirty()).toBe(true);

  await sync._doApplyUpdate(frame, 5, null, null);

  expect(document.querySelector('[data-id="c1"] h3').textContent).toBe("Uno");
  expect(due("c1")).toBe(scratch);
  expect(due("c1").getAttribute("data-for")).toBe("changed");
  expect(due("c1").textContent).toBe("overdue");
  expect(document.querySelector('[data-id="c9"]')).not.toBeNull();
  sync.stop();
});

/** The bytes this tab would write to the file now. */
const savedBytes = () => snapshot.captureForSaveAndComparison({ emitForSync: false }).forSave;

/** The file after something that is not this tab rewrote it. */
function fileAfter(edit) {
  const doc = new DOMParser().parseFromString(savedBytes(), "text/html");
  edit(doc);
  return "<!DOCTYPE html>" + doc.documentElement.outerHTML;
}

/** A clean tab that agrees with the file. */
async function tabOnFile() {
  const sync = await cleanTab();
  sync._diskBase = savedBytes();
  return sync;
}

const relabel = (label) => (doc) => {
  doc.querySelector("#demo").innerHTML = `<b>${label}</b>`;
};

const savedDemo = (label) => `<figure id="demo" clay="freeze"><b>${label}</b></figure>`;

async function addOwnCard() {
  document.querySelector("#cards").insertAdjacentHTML(
    "beforeend",
    '<li data-id="c9"><h3>Mine</h3></li>'
  );
  await Promise.resolve();
  expect(gate.pageMaybeDirty()).toBe(true);
}

test("a save writes what the newest file holds inside a frozen element", async () => {
  const sync = await tabOnFile();
  const demo = document.querySelector("#demo");
  demo.innerHTML = "<i>running</i>";
  await Promise.resolve();
  expect(savedBytes()).toContain(savedDemo("old label"));

  await sync._doApplyExternal(fileAfter(relabel("new label")), 1, null);

  expect(document.querySelector("#demo")).toBe(demo);
  expect(demo.outerHTML).toBe('<figure id="demo" clay="freeze"><i>running</i></figure>');
  const bytes = savedBytes();
  expect(bytes).toContain(savedDemo("new label"));
  expect(bytes).not.toContain("old label");
  sync.stop();
});

test("a tab with unsaved edits takes the file's frozen contents too", async () => {
  const sync = await tabOnFile();
  const file = fileAfter(relabel("new label"));
  await addOwnCard();

  await sync._doApplyExternal(file, 1, null);

  const bytes = savedBytes();
  expect(bytes).toContain(savedDemo("new label"));
  expect(bytes).toContain("<h3>Mine</h3>");
  sync.stop();
});

test("a frozen element the file gained is saved with the file's contents", async () => {
  const sync = await tabOnFile();
  const file = fileAfter((doc) => {
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<figure id="late" clay="freeze"><b>authored</b></figure>'
    );
  });

  await sync._doApplyExternal(file, 1, null);
  await new Promise((r) => setTimeout(r, 0));

  expect(document.querySelector("#late").outerHTML).toBe('<figure id="late" clay="freeze"></figure>');
  expect(savedBytes()).toContain('<figure id="late" clay="freeze"><b>authored</b></figure>');
  sync.stop();
});

test("what a peer saved inside a frozen element is what this tab saves", async () => {
  const sync = await cleanTab();

  await sync._doApplyUpdate(peerFrame(relabel("peer label")), 6, null, null);

  expect(savedBytes()).toContain(savedDemo("peer label"));
  sync.stop();
});

test("the file wins a frozen element's contents and leaves no conflict to resolve", async () => {
  const sync = await tabOnFile();
  // The tab loaded with "old label" while the version it last agreed with says
  // otherwise: all three sides differ, and only the file's side is anyone's work.
  sync._diskBase = fileAfter(relabel("base label"));
  const file = fileAfter(relabel("new label"));
  await addOwnCard();
  const before = conflicts.list().length;

  await sync._doApplyExternal(file, 1, null);

  expect(savedBytes()).toContain(savedDemo("new label"));
  expect(conflicts.list()).toHaveLength(before);
  sync.stop();
});

/** A served page other than the default one, its frozen contents recorded. */
async function servedPage(html) {
  document.body.innerHTML = html;
  await new Promise((r) => setTimeout(r, 0));
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
}

/** Revert to mine ends in a save: let it land. */
function savesLand() {
  window.clay.conflicts = conflicts;
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: true, status: 200, statusText: "OK", text: async () => '{"msg":"Saved"}', json: async () => ({ msg: "Saved" }) })
  );
}

// The saved contents ride through a merge on every side alike, so a tab with
// unsaved edits pairs, deletes and inserts frozen elements as it would without them.

test("a tab with unsaved edits keeps what it deleted, frozen elements included", async () => {
  await servedPage(
    '<ul id="cards">' +
      '<li data-id="c1"><h3>One</h3><span class="due" clay="freeze"></span></li>' +
      '<li data-id="c2"><h3>Two</h3></li>' +
      "</ul>" +
      '<p id="note">Call Bob <span clay="freeze"><b>tag</b></span> tomorrow</p>'
  );
  const sync = await tabOnFile();
  const file = fileAfter((doc) => {
    doc.querySelector('[data-id="c2"] h3').textContent = "Dos";
  });
  document.querySelector('[data-id="c1"]').remove();
  document.querySelector("#note").textContent = "Nothing tomorrow";
  await Promise.resolve();
  expect(gate.pageMaybeDirty()).toBe(true);

  await sync._doApplyExternal(file, 1, null);

  expect(document.querySelector('[data-id="c2"] h3').textContent).toBe("Dos");
  expect(document.querySelector('[data-id="c1"]')).toBeNull();
  expect(document.querySelector("#note").textContent).toBe("Nothing tomorrow");
  expect(conflicts.list()).toHaveLength(0);
  sync.stop();
});

test("frozen elements with no id keep their own scratch and saved contents when the file gains one above them", async () => {
  await servedPage(
    '<ul id="cards"><li data-id="c1"><h3>One</h3></li></ul>' +
      '<div id="gallery">' +
      '<figure clay="freeze"><img src="a.png"></figure>' +
      '<figure clay="freeze"><img src="b.png"></figure>' +
      "</div>"
  );
  const sync = await tabOnFile();
  const [figA, figB] = document.querySelectorAll("#gallery figure");
  figA.innerHTML = '<canvas data-chart="A"></canvas>';
  figB.innerHTML = '<canvas data-chart="B"></canvas>';
  const file = fileAfter((doc) => {
    doc.querySelector("#gallery").insertAdjacentHTML("afterbegin", '<figure clay="freeze"><img src="first.png"></figure>');
  });
  await addOwnCard();

  await sync._doApplyExternal(file, 1, null);
  await new Promise((r) => setTimeout(r, 0));

  const figures = [...document.querySelectorAll("#gallery figure")];
  expect(figures.map((f) => f.innerHTML)).toEqual(["", '<canvas data-chart="A"></canvas>', '<canvas data-chart="B"></canvas>']);
  expect(figures.slice(1)).toEqual([figA, figB]);
  const saved = new DOMParser().parseFromString(savedBytes(), "text/html");
  expect([...saved.querySelectorAll("#gallery figure")].map((f) => f.innerHTML)).toEqual([
    '<img src="first.png">',
    '<img src="a.png">',
    '<img src="b.png">',
  ]);
  sync.stop();
});

test("a block this tab and the file both gained, frozen child included, is no conflict", async () => {
  const sync = await tabOnFile();
  document.querySelector("#cards").insertAdjacentHTML(
    "beforeend",
    '<li data-id="c7"><h3>Shared</h3><span class="due" clay="freeze"><b>due</b></span></li>'
  );
  await new Promise((r) => setTimeout(r, 0));
  expect(gate.pageMaybeDirty()).toBe(true);
  // The file as this tab's own save wrote it, arriving before the lane's base has moved.
  const file = fileAfter(() => {});

  await sync._doApplyExternal(file, 1, null);

  expect(conflicts.list()).toHaveLength(0);
  expect(savedBytes()).toContain('<span class="due" clay="freeze"><b>due</b></span>');
  sync.stop();
});

test("a <noscript> inside a frozen element is saved as the file wrote it", async () => {
  await servedPage(
    '<ul id="cards"><li data-id="c2"><h3>Two</h3></li></ul>' +
      '<div id="fallback" clay="freeze"><noscript>Enable JS &amp; reload</noscript></div>'
  );
  const sync = await tabOnFile();
  const file = fileAfter((doc) => {
    doc.querySelector('[data-id="c2"] h3').textContent = "Dos";
  });

  await sync._doApplyExternal(file, 1, null);

  expect(savedBytes()).toContain('<div id="fallback" clay="freeze"><noscript>Enable JS &amp; reload</noscript></div>');
  sync.stop();
});

// The folded value never rests on the page, so nothing that reads the page after a
// merge (a conflict's footprint, Revert to mine, a save) meets it.

test("a frame that adds a frozen element leaves an older conflict elsewhere free to go back", async () => {
  await servedPage(
    '<div id="sec1"><p id="plain">Alpha beta</p></div>' +
      '<div id="sec2"><p id="other">Gamma delta</p></div>'
  );
  savesLand();
  const sync = await tabOnFile();
  const lose = async (selector, mine, theirs, seq) => {
    gate.gateClearIfUnchanged(gate.gateCaptureToken());
    sync.lastHtml = captureFrame();
    document.querySelector(selector).textContent = mine;
    await Promise.resolve();
    await sync._doApplyUpdate(fileAfter((doc) => { doc.querySelector(selector).textContent = theirs; }), seq, null, null);
  };
  await lose("#other", "My gamma", "Their gamma", 2);
  expect(conflicts.list()).toHaveLength(1);
  const older = conflicts.list()[0].id;
  await lose("#plain", "My alpha", "Their alpha", 3);
  expect(conflicts.list()).toHaveLength(2);

  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  await sync._doApplyUpdate(
    fileAfter((doc) => {
      doc.querySelector("#plain").remove();
      doc.querySelector("#sec1").insertAdjacentHTML("beforeend", '<span clay="freeze"><b>meta</b></span>');
    }),
    4, null, null
  );

  const result = await revert.revertConflicts([older]);

  expect(result.revertedIds).toEqual([older]);
  expect(document.querySelector("#other").textContent).toBe("My gamma");
  sync.stop();
});

test("Revert to mine brings a block back with what its frozen element would have saved", async () => {
  savesLand();
  const sync = await cleanTab();
  document.body.insertAdjacentHTML(
    "beforeend",
    '<section id="mine"><h2>Mine</h2><figure clay="freeze"><b>authored</b></figure></section>'
  );
  await new Promise((r) => setTimeout(r, 0));
  const theirs = sync.lastHtml.replace("</body>", '<section id="mine"><h2>Theirs</h2></section></body>');
  await sync._doApplyUpdate(theirs, 10, null, null);
  expect(conflicts.list()).toHaveLength(1);

  const result = await revert.revertConflicts([conflicts.list()[0].id]);

  expect(result.revertedIds).toHaveLength(1);
  expect(document.querySelector("#mine").outerHTML).toBe('<section id="mine"><h2>Mine</h2><figure clay="freeze"></figure></section>');
  expect(savedBytes()).toContain('<section id="mine"><h2>Mine</h2><figure clay="freeze"><b>authored</b></figure></section>');
  sync.stop();
});

test("Revert to mine brings a line of text back the same way", async () => {
  await servedPage('<p id="line">Call Bob tomorrow</p>');
  savesLand();
  const sync = await cleanTab();
  document.querySelector("#line").innerHTML = 'Ring <span clay="freeze"><b>authored</b></span> now';
  await new Promise((r) => setTimeout(r, 0));
  const theirs = sync.lastHtml.replace("Call Bob tomorrow", "Call Alice tomorrow");
  await sync._doApplyUpdate(theirs, 10, null, null);
  expect(document.querySelector("#line").textContent).toBe("Call Alice tomorrow");

  const result = await revert.revertConflicts(conflicts.list().map((record) => record.id));

  expect(result.revertedIds).toHaveLength(1);
  expect(document.querySelector("#line").outerHTML).toBe('<p id="line">Ring <span clay="freeze"></span> now</p>');
  expect(savedBytes()).toContain('<p id="line">Ring <span clay="freeze"><b>authored</b></span> now</p>');
  sync.stop();
});

