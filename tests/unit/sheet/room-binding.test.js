/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, expect, jest, test } from "@jest/globals";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

function page(body) {
  jest.resetModules();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  delete window.clayEditMode;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = body;
}

const FIGURE =
  '<figure chart="k1" sap-ignore=""><svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80" role="img" aria-label="Chart: column"><title>Chart: column</title><desc>Series 1: 1: 3</desc><g><rect x="10" y="10" width="20" height="60" fill="#3170b8"></rect></g></svg></figure>';

const BOOK = () => `<main sap plugins="grid"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Sheet1</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="1">1</td><td n v="2">2</td><td n f="=A1+B1" v="3">3</td></tr>
<tr data-id="r2" data-pos="l"><td n v="4">4</td><td n v="5">5</td><td n></td></tr>
<tr data-id="r3" data-pos="t"><td n></td><td n></td><td n></td></tr>
</tbody><template rules>
<rule data-id="k1" data-pos="V" kind="chart" range="A1:B3" source="A1:B3" type="column"></rule>
</template></table>
${FIGURE}</section>
<script type="application/json" sheet-commit>{"rev":2}</script>
</div>
</main>`;

async function start(body = BOOK()) {
  page(body);
  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  const { createRoomBinding } = await import("../../../src/sheet/room.js");
  const books = ownWorkbooks({});
  await books.ready;
  Sap.mount();
  await turn();
  const root = document.querySelector("[sheet-workbook]");
  const book = books.books.get(root);
  const grid = Sap.grid(root.querySelector('section[data-id="s1"] table[grid]'));
  const room = fakeRoom(Sap.grid.roomCodec, book.serialize({ purpose: "recovery" }));
  const notice = jest.fn();
  const binding = createRoomBinding(book, { Sap, notice });
  const original = grid.dispatch.bind(grid);
  grid.dispatch = binding.dispatchFor(grid, original);
  return { Sap, books, book, root, grid, room, binding, notice, original };
}

// A room that keeps one doc and lets a test play a coworker.
function fakeRoom(codec, inner) {
  let { doc } = codec.read(inner);
  const listeners = new Set();
  const submitted = [];
  let n = 0;
  return {
    ready: Promise.resolve(),
    status: { mode: "ordered", pending: 0 },
    submitted,
    view: () => JSON.parse(JSON.stringify(doc)),
    submit(action) {
      submitted.push(action);
      if (!codec.validate(action)) return null;
      const out = codec.apply(doc, action);
      if (out.out !== "applied") return null;
      doc = out.doc ?? doc;
      n += 1;
      for (const listener of listeners) listener({ type: "change" });
      return { id: `me:${n}`, admitted: Promise.resolve(), durable: Promise.resolve() };
    },
    peer(action) {
      const out = codec.apply(doc, action);
      if (out.out !== "applied") throw new Error(`the peer's action was ${out.out}`);
      doc = out.doc ?? doc;
      for (const listener of listeners) listener({ type: "change" });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const tableOf = (id = "s1") => document.querySelector(`section[data-id="${id}"] table[grid]`);
const cellAt = (r, c) => tableOf().querySelectorAll("tbody tr")[r].children[c];
const ROW_ABOVE = { v: 1, t: "insertRows", sheet: "s1", rows: [{ id: "r0", pos: "d" }] };

afterEach(() => {
  window.Sap?.unmount?.();
  delete window.Sap;
  delete window.clay;
  jest.restoreAllMocks();
});

// Bug: the dispatch hook applied the edit and never sent it, so no coworker saw it.
test("a local edit shows at once, goes to the room, and moves no revision", async () => {
  const { book, grid, room, binding } = await start();
  await binding.start(room);

  grid.set("B2", "7");

  expect(cellAt(1, 1).textContent).toBe("7");
  expect(room.submitted).toHaveLength(1);
  expect(room.view().tabs[0].sheet.rows[1].cells[1].text).toBe("7");
  expect(book.revision).toBe(0);
  expect(binding.canUndo("s1")).toBe(true);
});

// Bug: a peer's change never reached the page, so the two tabs drifted apart.
test("a peer's change reaches the DOM without an undo entry and without a revision", async () => {
  const { book, room, binding } = await start();
  await binding.start(room);

  room.peer({ v: 1, t: "set", sheet: "s1", cells: [["r3", "c2", 9]] });

  expect(cellAt(2, 1).textContent).toBe("9");
  expect(book.revision).toBe(0);
  expect(binding.canUndo("s1")).toBe(false);
});

// Bug: reconcile left rows out, so a peer's insert never moved the cells below it.
test("a peer's row insert above a cell moves that cell down the page", async () => {
  const { room, binding } = await start();
  await binding.start(room);

  room.peer(ROW_ABOVE);

  expect(tableOf().querySelectorAll("tbody tr")).toHaveLength(4);
  expect(cellAt(2, 1).textContent).toBe("5");
});

// Bug: the action went to the room unbound, so a peer's insert admitted first changed what its
// formulas meant.
test("a formula is submitted with the refs it means in this tab's frame", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);

  grid.set("C2", "=A1+B1");

  const sent = room.submitted.at(-1);
  expect(sent.cells[0][2].refs.length).toBeGreaterThan(0);
  expect(sent.cells[0][2].f).toBe("=A1+B1");
});

// Bug: undo submitted its revert without the probe, so it overwrote a coworker's later change.
test("undo leaves a value a coworker changed since and says why", async () => {
  const { grid, room, binding, notice } = await start();
  await binding.start(room);
  grid.set("B2", "7");
  room.peer({ v: 1, t: "set", sheet: "s1", cells: [["r2", "c2", 9]] });

  const result = binding.undo("s1");

  expect(result).toEqual({ ok: false, why: "changed", skipped: ["s1/r2/c2"], tab: "s1" });
  expect(cellAt(1, 1).textContent).toBe("9");
  expect(notice).toHaveBeenCalledWith(expect.stringContaining("Sheet1!B2"));
});

// Bug: an undo or redo replayed the DOM inverse instead of the room's, so it landed on a row a
// coworker's insert had moved.
test("undo and redo of a value a peer's insert moved land on the moved row", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);
  grid.set("B2", "7");
  room.peer(ROW_ABOVE);
  expect(cellAt(2, 1).textContent).toBe("7");

  expect(binding.undo("s1").ok).toBe(true);
  expect(cellAt(2, 1).textContent).toBe("5");

  expect(binding.redo("s1").ok).toBe(true);
  expect(cellAt(2, 1).textContent).toBe("7");
});

// Bug: extras ignored whether the room was quiet, so a save wrote results from a drifted page and
// dropped a drawing it never had.
test("the room's save carries results and the page's drawing only while quiet", async () => {
  const { Sap, room, binding, root } = await start();
  await binding.start(room);
  const figure = root.querySelector('section[data-id="s1"] figure[chart]');
  figure.innerHTML = figure.innerHTML.replace("#3170b8", "#ff0000");
  const inner = binding.committedInner();
  const base = `<html><body><main sap plugins="grid"><div items="sheets" sheet-workbook>${inner}</div></main></body></html>`;

  room.status.pending = 1;
  const pending = binding.page(inner, base);
  expect(pending).toMatch(/<table grid[^>]*stale/);
  expect(pending).toContain("#3170b8");
  expect(pending).not.toContain("#ff0000");

  room.status.pending = 0;
  const quiet = binding.page(inner, base);
  expect(quiet).not.toMatch(/<table grid[^>]*stale/);
  expect(quiet).toMatch(/>3</);
  expect(quiet).toContain("#ff0000");
  expect(Sap).toBeTruthy();
});

// Bug: a page save in a room wrote the live tabs, so it raced the room's own save.
// Bug: a workbook gets a new name, and the page's save goes on top of a coworker's with the rows from before it.
test("a page save while bound hands back the committed region byte for byte", async () => {
  const { book, grid, room, binding } = await start();
  await binding.start(room);
  const committed = binding.committedInner();

  grid.set("B2", "7");

  expect(book.serialize({ purpose: "save" })).toBe(committed);
  expect(book.serialize({ purpose: "recovery" })).not.toBe(committed);

  const named = committed + "<!-- as the version has it that this save builds on -->";
  room.inPage = () => named;
  expect(book.serialize({ purpose: "save" })).toBe(named);
});

// Bug: the quiet check always passed, so a write around the room stayed in the page and the next
// save made the file disagree with the room.
test("the quiet check repairs a cell written around the room and fires one drift event", async () => {
  const { grid, room, binding, original } = await start();
  await binding.start(room);
  const drift = jest.fn();
  document.addEventListener("sheet:view-drift", drift);

  original({ v: 1, t: "set", sheet: "s1", cells: [["r1", "c1", 99]] });
  expect(cellAt(0, 0).textContent).toBe("99");

  expect(binding.quietCheck()).toBe(false);
  expect(cellAt(0, 0).textContent).toBe("1");
  expect(drift).toHaveBeenCalledTimes(1);
  expect(drift.mock.calls[0][0].detail.differences).toBeGreaterThan(0);
  expect(binding.quietCheck()).toBe(true);
});

// Bug: an edit made before the room was ready was dropped, so the first seconds of work were lost.
test("an edit before ready is in the DOM at once and is submitted when ready", async () => {
  const { grid, room, binding } = await start();

  const joined = binding.start(room);
  grid.set("B2", "7");

  expect(cellAt(1, 1).textContent).toBe("7");
  expect(room.submitted).toHaveLength(0);

  await joined;

  expect(room.submitted).toHaveLength(1);
  expect(cellAt(1, 1).textContent).toBe("7");
  expect(room.view().tabs[0].sheet.rows[1].cells[1].text).toBe("7");
});

const NEW_TAB = '<table grid><colgroup><col data-id="cx" data-pos="V"></colgroup>\n<tbody>\n<tr data-id="rx" data-pos="V"><td n></td></tr>\n</tbody></table>';

// Bug: each tab kept its own undo list and tab changes kept none, so undo after adding a tab
// skipped the tab and undid an older edit on another tab.
test("one undo list for the workbook: a tab insert and a cell edit undo newest first and each answers its tab", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);
  grid.set("A3", "first");
  grid.dispatch({ v: 1, t: "insertSheet", sheet: { id: "s2", name: "Draft", pos: "l", html: NEW_TAB } });

  expect(binding.undo()).toEqual(expect.objectContaining({ ok: true, tab: "s2" }));
  expect(room.view().tabs.map((tab) => tab.id)).toEqual(["s1"]);
  expect(binding.undo()).toEqual(expect.objectContaining({ ok: true, tab: "s1" }));
  expect(cellAt(2, 0).textContent).toBe("");
  expect(binding.canUndo()).toBe(false);
  expect(binding.redo()).toEqual(expect.objectContaining({ ok: true, tab: "s1" }));
  expect(binding.redo()).toEqual(expect.objectContaining({ ok: true, tab: "s2" }));
  expect(room.view().tabs.map((tab) => tab.id)).toEqual(["s1", "s2"]);
  expect(cellAt(2, 0).textContent).toBe("first");
});

// Bug: undo of an edit on a tab a coworker deleted failed with a cell message and blocked every
// older step behind it.
test("an undo step whose tab a coworker deleted is dropped with one notice, and the next undo goes on", async () => {
  const { grid, room, binding, notice } = await start();
  await binding.start(room);
  room.peer({ v: 1, t: "insertSheet", sheet: { id: "s2", name: "Draft", pos: "l", html: NEW_TAB } });
  grid.set("A3", "mine");
  binding.group("s2", () => grid.dispatch({ v: 1, t: "renameSheet", sheet: "s2", name: "Mine" }));
  room.peer({ v: 1, t: "deleteSheet", sheet: "s2" });

  expect(binding.undo()).toEqual({ ok: false, why: "gone", tab: "s2" });
  expect(notice).toHaveBeenLastCalledWith("That tab was deleted by someone else.");
  expect(binding.undo()).toEqual(expect.objectContaining({ ok: true, tab: "s1" }));
  expect(cellAt(2, 0).textContent).toBe("");
});

// Bug: undo of my tab insert deleted the tab with a coworker's typing in it, with no word.
test("undo of a tab insert a coworker typed into since keeps the tab and names the cell", async () => {
  const { grid, room, binding, notice } = await start();
  await binding.start(room);
  grid.dispatch({ v: 1, t: "insertSheet", sheet: { id: "s2", name: "Draft", pos: "l", html: NEW_TAB } });
  room.peer({ v: 1, t: "set", sheet: "s2", cells: [["rx", "cx", "ben's data"]] });

  expect(binding.undo()).toEqual({ ok: false, why: "changed", skipped: ["s2/rx/cx"], tab: "s2" });
  expect(room.view().tabs.map((tab) => tab.id)).toEqual(["s1", "s2"]);
  expect(notice).toHaveBeenLastCalledWith("Can't undo: Draft!A1 changed after your edit.");
});

// Bug: undo of my row insert deleted the row with a coworker's typing in it, with no word.
test("undo of a row insert a coworker typed into since keeps the row and names the cell", async () => {
  const { grid, room, binding, notice } = await start();
  await binding.start(room);
  grid.insertRows(4, 1);
  const row = room.view().tabs[0].sheet.rows[3].id;
  room.peer({ v: 1, t: "set", sheet: "s1", cells: [[row, "c1", "ben's data"]] });

  expect(binding.undo()).toEqual({ ok: false, why: "changed", skipped: [`s1/${row}/c1`], tab: "s1" });
  expect(room.view().tabs[0].sheet.rows).toHaveLength(4);
  expect(notice).toHaveBeenLastCalledWith("Can't undo: Sheet1!A4 changed after your edit.");
});

// Bug: undo of a cut pasted on another tab answered the tab it was pasted on, so the page stayed
// there while the cells went back to the first tab out of sight.
test("undo of a cut pasted on another tab answers the tab the cells went back to, and redo the tab they went to", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);
  room.peer({ v: 1, t: "insertSheet", sheet: { id: "s2", name: "Draft", pos: "l", html: NEW_TAB } });
  binding.group("s2", () => grid.dispatch({ v: 1, t: "move", sheet: "s1", rows: ["r2"], cols: ["c1"], to: { sheet: "s2", rows: ["rx"], cols: ["cx"] } }));
  expect(cellAt(1, 0).textContent).toBe("");

  expect(binding.undo()).toEqual(expect.objectContaining({ ok: true, tab: "s1" }));
  expect(cellAt(1, 0).textContent).toBe("4");
  expect(binding.redo()).toEqual(expect.objectContaining({ ok: true, tab: "s2" }));
  expect(cellAt(1, 0).textContent).toBe("");
});

// Bug: when the room refused a cut's paste (a coworker deleted one of its rows at the same moment),
// the cells snapped back with no word.
test("a cut's paste the room refuses says the cut cells changed and leaves no undo step", async () => {
  const { grid, room, binding, notice } = await start();
  await binding.start(room);
  const submit = room.submit.bind(room);
  room.submit = (action) => {
    const handle = submit(action);
    return action.t === "move" ? { ...handle, durable: Promise.resolve("dropped") } : handle;
  };

  binding.group("s1", () => grid.dispatch({ v: 1, t: "move", sheet: "s1", rows: ["r2"], cols: ["c1"], to: { sheet: "s1", rows: ["r3"], cols: ["c1"] } }));
  await turn();

  expect(notice).toHaveBeenLastCalledWith("The cells you cut have changed. Copy them again.");
  expect(binding.canUndo()).toBe(false);
});

// Bug: a command's group folded its sort into a batch, which the room refuses, so the sort
// was rolled back on the page.
test("a sort inside a command's group is sent alone and the command stays one undo step", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);
  const was = grid.get("A1:B3");
  binding.group("s1", () => {
    grid.setRange("A1", [
      [3, 30],
      [1, 10],
      [2, 20],
    ]);
    grid.dispatch({ v: 1, t: "sort", sheet: "s1", rows: ["r2", "r3", "r1"], cols: ["c1", "c2"] });
  });

  expect(room.submitted.at(-1)).toEqual(expect.objectContaining({ t: "sort" }));
  expect(grid.get("A1:B3")).toEqual([
    [1, 10],
    [2, 20],
    [3, 30],
  ]);
  expect(binding.undo().ok).toBe(true);
  expect(grid.get("A1:B3")).toEqual(was);
  expect(binding.canUndo()).toBe(false);
});

// Bug: a range sort's undo wrote each cell back by position and was skipped whole once a coworker
// edited a sorted cell, so the coworker's record lost its place.
test("a range sort's undo is the sort back, and a coworker's later edit goes home with its row", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);
  grid.setRange("A1", [
    [3, 30],
    [1, 10],
    [2, 20],
  ]);
  grid.dispatch({ v: 1, t: "sort", sheet: "s1", rows: ["r2", "r3", "r1"], cols: ["c1", "c2"] });
  room.peer({ v: 1, t: "set", sheet: "s1", cells: [["r2", "c1", 7]] });

  const result = binding.undo("s1");

  expect(result).toEqual(expect.objectContaining({ ok: true, skipped: [] }));
  expect(room.submitted.at(-1).step.action).toEqual(expect.objectContaining({ t: "sort", to: ["r2", "r3", "r1"] }));
  expect(grid.get("A1:B3")).toEqual([
    [3, 30],
    [1, 10],
    [7, 20],
  ]);
  expect(binding.redo("s1").ok).toBe(true);
  expect(grid.get("A1:B3")).toEqual([
    [1, 10],
    [7, 20],
    [3, 30],
  ]);
});

// Bug: the all-or-nothing range sort undo also blocked the plain undo of a range sort nobody else changed.
test("undoing a range sort nobody else touched puts every cell back", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);

  grid.setRange("A1", [
    [3, 30],
    [1, 10],
    [2, 20],
  ]);
  grid.dispatch({ v: 1, t: "sort", sheet: "s1", rows: ["r2", "r3", "r1"], cols: ["c1", "c2"] });

  const result = binding.undo("s1");
  expect(result.ok).toBe(true);
  expect(grid.get("A1:B3")).toEqual([
    [3, 30],
    [1, 10],
    [2, 20],
  ]);
});

// Bug: reconcile compared tab names and places only, so a coworker's tab color and region never
// reached the page.
test("a peer's tab color and region reach the page", async () => {
  const { root, room, binding } = await start();
  await binding.start(room);

  room.peer({ v: 1, t: "changeSheet", sheet: "s1", color: "#4a90e2" });
  room.peer({ v: 1, t: "settings", set: { locale: "en-GB" } });

  expect(root.querySelector('section[data-id="s1"]').getAttribute("tab-color")).toBe("#4a90e2");
  expect(JSON.parse(root.querySelector("script[sheet-settings]").textContent)).toEqual({ locale: "en-GB" });
});

// Bug: a tab color change rode inside a command's batch, which the room refuses, so it was rolled
// back on the page and never reached a coworker.
test("a tab color change inside a command's group is sent alone and undoes on the page", async () => {
  const { grid, root, room, binding } = await start();
  await binding.start(room);

  binding.group("s1", () => {
    grid.set("A3", "x");
    grid.dispatch({ v: 1, t: "changeSheet", sheet: "s1", color: "#4a90e2" });
  });

  expect(room.submitted.at(-1)).toEqual({ v: 1, t: "changeSheet", sheet: "s1", color: "#4a90e2" });
  expect(room.view().tabs[0].color).toBe("#4a90e2");
  expect(binding.undo()).toEqual(expect.objectContaining({ ok: true, tab: "s1" }));
  expect(root.querySelector('section[data-id="s1"]').hasAttribute("tab-color")).toBe(false);
  expect(cellAt(2, 0).textContent).toBe("");
});

// Bug: a region change rode inside a command's batch, which the room refuses.
test("a region change inside a command's group is sent alone and undoes on the page", async () => {
  const { grid, root, room, binding } = await start();
  await binding.start(room);

  binding.group("s1", () => {
    grid.set("A3", "x");
    grid.dispatch({ v: 1, t: "settings", set: { locale: "en-GB" } });
  });

  expect(room.submitted.at(-1)).toEqual({ v: 1, t: "settings", set: { locale: "en-GB" } });
  expect(room.view().settings).toEqual({ locale: "en-GB" });
  expect(binding.undo().ok).toBe(true);
  expect(room.view().settings).toBeUndefined();
  expect(root.querySelector("script[sheet-settings]")).toBeNull();
});

// Bug: the room keeps no filled values, so every coworker change rewrote the cells an array fills
// and the quiet check reported them as drift; and the room's save left them out of the file.
test("the cells an array fills stay through a coworker's change and the quiet check, and the room's save writes them", async () => {
  const { grid, room, binding } = await start();
  await binding.start(room);
  const drift = jest.fn();
  document.addEventListener("sheet:view-drift", drift);

  grid.set("C2", "=A1:A2");
  expect([cellAt(1, 2).textContent, cellAt(2, 2).textContent, cellAt(2, 2).hasAttribute("spill")]).toEqual(["1", "4", true]);
  room.peer({ v: 1, t: "set", sheet: "s1", cells: [["r3", "c2", 9]] });
  expect([cellAt(2, 1).textContent, cellAt(2, 2).textContent]).toEqual(["9", "4"]);

  expect(binding.quietCheck()).toBe(true);
  expect(drift).not.toHaveBeenCalled();
  const inner = binding.committedInner();
  const saved = binding.page(inner, `<html><body><main sap plugins="grid"><div items="sheets" sheet-workbook>${inner}</div></main></body></html>`);
  expect(saved).toMatch(/<td[^>]* spill[^>]*>4<\/td>/);
  document.removeEventListener("sheet:view-drift", drift);
});

// Guards: a command that changes two tabs (an edit on one that grows an array on another) reaches
// the room, and one undo takes back both tabs. Bug: the group folded both tabs' changes into one
// batch the room refuses, so the edit was rolled back on the page; and the undo checked only the
// first tab, so the other tab's part was dropped as unchanged.
test("a command that changes two tabs goes to the room as one step per tab and undoes both", async () => {
  const two = BOOK().replace('<script type="application/json" sheet-commit>', `<section item data-id="s2" data-pos="l"><h2 bind="name">Sheet2</h2><table grid><colgroup><col data-id="c1" data-pos="V"></colgroup>
<tbody><tr data-id="r1" data-pos="V"><td n v="5">5</td></tr></tbody></table></section>
<script type="application/json" sheet-commit>`);
  const { Sap, grid, room, binding } = await start(two);
  const other = Sap.grid(tableOf("s2"));
  other.dispatch = binding.dispatchFor(other, other.dispatch.bind(other));
  await binding.start(room);

  binding.group("s1", () => {
    grid.set("A3", "x");
    other.set("A1", "6");
  });

  const tab = (id) => room.view().tabs.find((one) => one.id === id).sheet;
  expect([tab("s1").rows[2].cells[0].text, tab("s2").rows[0].cells[0].text]).toEqual(["x", "6"]);
  expect([cellAt(2, 0).textContent, tableOf("s2").querySelector("td").textContent]).toEqual(["x", "6"]);
  expect(binding.undo().ok).toBe(true);
  expect([tab("s1").rows[2].cells[0]?.text ?? "", tab("s2").rows[0].cells[0].text]).toEqual(["", "5"]);
  expect([cellAt(2, 0).textContent, tableOf("s2").querySelector("td").textContent]).toEqual(["", "5"]);
});

// Guards: a coworker's region change redraws every formula result on this page, and its save
// writes them in the new region. Bug: with only whole numbers typed, no cell changed on the page,
// so nothing was computed again: 10/4 stayed 2.5, TEXT stayed 1.50, VALUE("1,5") stayed #VALUE!,
// and the save wrote those into the German file.
test("a coworker's region change redraws formula results, and the save writes them", async () => {
  const body = BOOK()
    .replace('<td n f="=A1+B1" v="3">3</td>', '<td f="=10/4">2.5</td>')
    .replace('<td n v="5">5</td><td n></td>', '<td f="=TEXT(1.5,&quot;0.00&quot;)">1.50</td><td f="=VALUE(&quot;1,5&quot;)">#VALUE!</td>')
    .replace('<tr data-id="r3" data-pos="t"><td n></td>', '<tr data-id="r3" data-pos="t"><td f="=ARRAYFORMULA(A1/4)">0.25</td>');
  const { room, binding } = await start(body);
  await binding.start(room);

  room.peer({ v: 1, t: "settings", set: { locale: "de" } });

  expect([cellAt(0, 2).textContent, cellAt(1, 1).textContent, cellAt(1, 2).textContent, cellAt(2, 0).textContent]).toEqual(["2,5", "1,50", "1,5", "0,25"]);
  const inner = binding.committedInner();
  const saved = binding.page(inner, `<html><body><main sap plugins="grid"><div items="sheets" sheet-workbook>${inner}</div></main></body></html>`);
  expect(saved).toContain(">2,5<");
  expect(saved).not.toContain(">2.5<");
});
