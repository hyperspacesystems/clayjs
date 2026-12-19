/**
 * @jest-environment jsdom
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { createEditor } from "../../../src/sheet/editor.js";

// Bug (David, 2026-12-18): typing over a cell and pressing ⌘Z undid the typing, but the next ⌘Z
// did nothing: the cell's old value only came back after leaving the cell. The browser's undo for
// the box knew nothing of the cell before the edit, and lost track whenever the sheet set the
// box's text. The editor now keeps each edit's own steps.

let clock = 0;
afterEach(() => jest.restoreAllMocks());

function harness(input = "Expense Category") {
  document.body.innerHTML = "";
  jest.spyOn(Date, "now").mockImplementation(() => clock);
  const editorSlot = document.createElement("div");
  const formulaInput = document.createElement("input");
  document.body.append(editorSlot, formulaInput);
  const past = [];
  const cell = { tab: "s1", row: "r1", col: "c1", r: 0, c: 0, input, effectiveFmt: "" };
  const editor = createEditor({
    workbook: document.createElement("div"),
    editorSlot,
    formulaInput,
    getActiveCell: () => cell,
    getView: () => ({ rows: ["r1", "r2"], cols: ["c1", "c2"], rowHidden: () => false, colHidden: () => false, cell: () => ({}) }),
    getTabs: () => [{ id: "s1", name: "Sheet1" }],
    getShownTab: () => "s1",
    showTab: () => {},
    onStepPast: (kind) => past.push(kind),
  });
  const box = editor.textarea;
  // One keystroke in the box, as the browser reports it.
  const type = (text, { gap = 50, field = box } = {}) => {
    for (const ch of text) {
      clock += gap;
      field.value += ch;
      field.setSelectionRange(field.value.length, field.value.length);
      field.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: ch, bubbles: true }));
    }
  };
  return { editor, box, formulaInput, past, type };
}

test("⌘Z after typing over a cell gives the cell its old value back", () => {
  const { editor, formulaInput, past, type } = harness();
  type("1123");
  expect(editor.editing).toBe(true);
  expect(editor.buffer).toBe("1123");

  editor.undo();
  expect(editor.editing).toBe(false);
  expect(formulaInput.value).toBe("Expense Category");
  expect(past).toEqual([]);
});

test("slow typing is undone a run at a time, then the edit is cancelled", () => {
  const { editor, past, type } = harness();
  type("12");
  type("34", { gap: 1500 });
  expect(editor.buffer).toBe("1234");

  editor.undo();
  expect(editor.buffer).toBe("123");
  editor.undo();
  expect(editor.buffer).toBe("12");
  editor.undo();
  expect(editor.editing).toBe(false);
  expect(past).toEqual([]);
});

test("an edit opened on the cell's text steps back to it, then hands ⌘Z to the sheet", () => {
  const { editor, past, type } = harness();
  editor.openWithInput();
  expect(editor.buffer).toBe("Expense Category");
  type(" X");

  editor.undo();
  expect(editor.editing).toBe(true);
  expect(editor.buffer).toBe("Expense Category");

  editor.redo();
  expect(editor.buffer).toBe("Expense Category X");
  editor.undo();

  editor.undo();
  expect(editor.editing).toBe(false);
  expect(past).toEqual(["undo"]);
});

test("text the sheet puts in the box (⌥Enter, a function name) is an undo step", () => {
  const { editor, type } = harness("=A1");
  editor.openWithInput();
  editor.insertNewline();
  expect(editor.buffer).toBe("=A1\n");
  editor.replaceRange(4, 4, "SUM(");
  type("B");

  editor.undo();
  expect(editor.buffer).toBe("=A1\nSUM(");
  editor.undo();
  expect(editor.buffer).toBe("=A1\n");
  editor.undo();
  expect(editor.buffer).toBe("=A1");
});

test("an autocomplete suggestion is its own step", () => {
  const { editor, box, type } = harness();
  type("Gro");
  editor.breakStep();
  box.value = "Groceries";
  box.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "ceries", bubbles: true }));
  editor.breakStep();
  type("!");

  editor.undo();
  expect(editor.buffer).toBe("Groceries");
  editor.undo();
  expect(editor.buffer).toBe("Gro");
});

test("typing after an undo drops the steps redo would have brought back", () => {
  const { editor, type } = harness();
  editor.openWithInput();
  type(" A");
  editor.undo();
  type("!");
  expect(editor.canRedo).toBe(false);
  editor.undo();
  expect(editor.buffer).toBe("Expense Category");
});

test("the browser's own Undo and Redo take the same steps", () => {
  const { editor, box, type } = harness();
  editor.openWithInput();
  type(" X");
  const undo = new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true });
  box.dispatchEvent(undo);
  expect(undo.defaultPrevented).toBe(true);
  expect(editor.buffer).toBe("Expense Category");
  box.dispatchEvent(new InputEvent("beforeinput", { inputType: "historyRedo", bubbles: true, cancelable: true }));
  expect(editor.buffer).toBe("Expense Category X");
});
