/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { expect, jest, test } from "@jest/globals";

// Bug: while a page waited up to 10 s to learn whether its host has a live room, the room binding
// already owned undo, so edits made then skipped the sheet's own list. On a host with no live room
// (a plain web host, file://) the binding then left and those edits could never be undone.

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

const BOOK = `<main sap plugins="grid"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Sheet1</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="1">1</td><td n v="2">2</td></tr>
<tr data-id="r2" data-pos="l"><td n v="3">3</td><td n v="4">4</td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"v":2,"doc":"doc0123456789abc","gen":"0.00000000","epoch":0,"commit":"c00000000000","parent":null,"through":0,"lineage":[],"cut":null,"floor":-1,"seen":{}}</script>
</div></main>`;

// A live room that has not answered yet: `settle(mode)` makes it answer, "ordered" to go live or
// "unavailable" for a host with none.
function waitingRoom(codec, inner) {
  let { doc } = codec.read(inner);
  let answer;
  const listeners = new Set();
  const submitted = [];
  let n = 0;
  const room = {
    ready: new Promise((resolve) => (answer = resolve)),
    status: { mode: "connecting", pending: 0, unsaved: 0, unstored: 0, unknownSave: false },
    submitted,
    view: () => (room.status.mode === "ordered" ? JSON.parse(JSON.stringify(doc)) : null),
    submit(action) {
      submitted.push(action);
      const out = codec.apply(doc, action);
      if (out.out !== "applied") return null;
      doc = out.doc ?? doc;
      n += 1;
      for (const listener of listeners) listener({ type: "change" });
      return { id: `me:${n}`, admitted: Promise.resolve("shared"), durable: Promise.resolve("saved") };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flush: () => Promise.resolve(),
    settle(mode) {
      room.status = { ...room.status, mode };
      answer();
    },
    close() {
      room.status = { ...room.status, mode: "closed" };
      for (const listener of [...listeners]) listener({ type: "status" });
    },
  };
  return room;
}

async function mountWaiting() {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  document.head.innerHTML = "";
  document.body.innerHTML = BOOK;
  window.clay = { ready: Promise.resolve() };
  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { startShell, sheetHooks } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  await import("../../helpers/sheet-parts.js");
  const { startInterface } = await import("../../../src/sheet/interface.js");
  const { createRoomBinding } = await import("../../../src/sheet/room.js");
  const shell = startShell();
  let ui = null;
  const books = ownWorkbooks({ onRebuild: () => { shell.restart(); ui?.restart(); } });
  sheetHooks.bookOf = (el) => books.books.get(el) ?? null;
  await books.ready;
  Sap.mount();
  await turn();
  ui = startInterface({ shell });
  const root = document.querySelector("[sheet-workbook]");
  const book = books.books.get(root);
  const inst = ui.of(root);
  const grid = Sap.grid(root.querySelector('section[data-id="s1"] table[grid]'));
  const original = grid.dispatch.bind(grid);
  const room = waitingRoom(Sap.grid.roomCodec, book.serialize({ purpose: "recovery" }));
  const binding = createRoomBinding(book, { Sap, notice: (text, action) => inst.notice(text, action), onLive: () => ui.forgetSteps(root), onLeave: () => { grid.dispatch = original; } });
  grid.dispatch = binding.dispatchFor(grid, original);
  const started = binding.start(room);
  return { grid, room, binding, inst, started };
}

function typeAt(inst, text) {
  const textarea = inst.editor.textarea;
  textarea.focus();
  textarea.value = text;
  textarea.setSelectionRange(text.length, text.length);
  textarea.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true, cancelable: true }));
}

const undoButton = (inst) => inst.chrome.topShadow.querySelector('[data-command="undo"]');

test("an edit made while the host is asked for a live room can be undone when it has none", async () => {
  const { grid, room, binding, inst, started } = await mountWaiting();
  expect(binding.isReady()).toBe(false);
  typeAt(inst, "77");
  expect(grid.get("A1")).toBe(77);

  room.settle("unavailable");
  await started;
  await turn();
  expect(room.submitted).toHaveLength(0);

  undoButton(inst).click();
  expect(grid.get("A1")).toBe(1);
});

test("an edit made while waiting moves to the room's undo list when the room goes live, once", async () => {
  const { grid, room, binding, inst, started } = await mountWaiting();
  typeAt(inst, "77");
  expect(grid.get("A1")).toBe(77);

  room.settle("ordered");
  await started;
  await turn();
  expect(binding.isReady()).toBe(true);
  expect(room.submitted.map((action) => action.t)).toEqual(["set"]);

  undoButton(inst).click();
  await turn();
  expect(grid.get("A1")).toBe(1);
  expect(room.submitted).toHaveLength(2);

  // The sheet's own list started over when the room went live: a second undo has nothing left.
  undoButton(inst).click();
  await turn();
  expect(grid.get("A1")).toBe(1);
  expect(room.submitted).toHaveLength(2);
});

test("an edit the room took over is not undone a second time from the sheet's own list after the room closes", async () => {
  const { grid, room, inst, started } = await mountWaiting();
  typeAt(inst, "77");
  room.settle("ordered");
  await started;
  await turn();

  room.close();
  await turn();
  undoButton(inst).click();
  await turn();
  expect(grid.get("A1")).toBe(77);
});

// Bug: the room took over every edit made while waiting, undone or not, so an undone edit came back
// when the room went live and went to everyone.
test("an edit undone while waiting never reaches the room", async () => {
  const { grid, room, inst, started } = await mountWaiting();
  typeAt(inst, "77");
  undoButton(inst).click();
  await turn();
  expect(grid.get("A1")).toBe(1);
  room.settle("ordered");
  await started;
  await turn();
  expect(grid.get("A1")).toBe(1);
  expect(room.submitted).toHaveLength(0);
});

test("an edit undone and redone while waiting reaches the room once", async () => {
  const { grid, room, inst, started } = await mountWaiting();
  typeAt(inst, "77");
  undoButton(inst).click();
  await turn();
  inst.chrome.topShadow.querySelector('[data-command="redo"]').click();
  await turn();
  expect(grid.get("A1")).toBe(77);
  room.settle("ordered");
  await started;
  await turn();
  expect(grid.get("A1")).toBe(77);
  expect(room.submitted).toHaveLength(1);
});

test("an undo while waiting takes back the person's edit, not one a page script made after it", async () => {
  const { grid, room, inst, started } = await mountWaiting();
  typeAt(inst, "77");
  grid.set("B2", 55);
  undoButton(inst).click();
  await turn();
  room.settle("ordered");
  await started;
  await turn();
  expect([grid.get("A1"), grid.get("B2")]).toEqual([1, 55]);
  expect(room.submitted).toHaveLength(1);
});

test("a command of several actions made while waiting is one undo step once live", async () => {
  const { grid, room, binding, started } = await mountWaiting();
  binding.group("s1", () => {
    grid.dispatch({ v: 1, t: "set", sheet: "s1", cells: [["r1", "c1", 50]] });
    grid.dispatch({ v: 1, t: "sort", sheet: "s1", rows: ["r2", "r1"], cols: null });
    grid.dispatch({ v: 1, t: "set", sheet: "s1", cells: [["r1", "c2", 60]] });
  });
  room.settle("ordered");
  await started;
  await turn();
  expect([grid.get("A1"), grid.get("A2"), grid.get("B2")]).toEqual([3, 50, 60]);
  expect(room.submitted).toHaveLength(3);
  binding.undo();
  await turn();
  expect([grid.get("A1"), grid.get("B1"), grid.get("A2")]).toEqual([1, 2, 3]);
});
