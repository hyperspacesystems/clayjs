import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { anchorRect, guardPanel, mountDialog, placePanel } from "../../../src/appkit/surfaces.js";
import { openShortcutsDialog } from "../../../src/appkit/shortcuts.js";
import { bevelDialog } from "../../../src/ui/bevel-dialog.js";
import { createMenu } from "../../../src/ui/bevel-menu.js";
import themodal from "../../../src/ui/modal.js";
import { resolveTheme } from "../../../src/ui/theme.js";

const theme = resolveTheme({ live: true });
const press = (target, key, init = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};
const mouse = (target, type) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true }));

beforeEach(() => {
  document.body.innerHTML = '<button id="app">App</button>';
  window.innerWidth = 1000;
  window.innerHeight = 600;
});
afterEach(() => {
  document.body.innerHTML = "";
});

function startDialog(options = {}) {
  const shell = bevelDialog({ width: "400px", closable: true, titled: true, theme });
  shell.body.innerHTML = '<input aria-label="Name"><div hidden><button>Hidden</button></div>';
  const settled = [];
  const app = document.getElementById("app");
  const handle = mountDialog(document, shell, {
    name: "deck-dialog",
    title: "Rename the slide",
    confirmLabel: "Rename",
    onConfirm: () => settled.push("confirm"),
    onCancel: () => settled.push("cancel"),
    getReturnFocus: () => app,
    ...options,
  });
  return { shell, handle, settled, app, host: document.querySelector('[data-clay-ui="deck-dialog"]') };
}

// Bug: Sheet's shortcuts dialog had its own copy of the dialog's focus, Escape and backdrop code.
test("a dialog settles once, for its button, Enter, Escape, Cancel or a press on the backdrop, and gives the focus back", () => {
  const ways = [
    ["confirm", ({ handle }) => handle.confirmBtn.click()],
    ["confirm", ({ shell }) => shell.panel.dispatchEvent(new Event("submit", { cancelable: true }))],
    ["cancel", ({ handle }) => handle.cancelBtn.click()],
    ["cancel", ({ shell }) => shell.close.click()],
    ["cancel", ({ shell }) => press(shell.body.querySelector("input"), "Escape")],
    ["cancel", ({ shell }) => (mouse(shell.overlay, "mousedown"), mouse(shell.overlay, "click"))],
  ];
  for (const [answer, leave] of ways) {
    const dialog = startDialog();
    expect(dialog.host).not.toBeNull();
    dialog.shell.body.querySelector("input").focus();
    leave(dialog);
    dialog.handle.close();
    expect(dialog.settled).toEqual([answer]);
    expect(dialog.host.isConnected).toBe(false);
    expect(document.activeElement).toBe(dialog.app);
  }
});

// Bug: the question is behind the dialog, where nobody can answer it, and Escape closes both.
test("a question of the page that opens over a dialog stands over it, and Escape is for the question alone", () => {
  const dialog = startDialog();
  themodal.html = "Twice?";
  themodal.yes = "Yes";
  themodal.open();
  const over = document.querySelector("[data-clay-modal]");
  expect(Number(over.firstElementChild.style.zIndex)).toBeGreaterThan(Number(dialog.shell.overlay.style.zIndex));
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
  expect([over.isConnected && over.getAttribute("aria-hidden") !== "true", dialog.settled]).toEqual([false, []]);
  press(document.body, "Escape");
  expect(dialog.settled).toEqual(["cancel"]);
});

// Bug: Escape for a menu in a dialog threw away what somebody wrote in the dialog, and left the menu there. A press on a
// row of a menu closed the panel it was opened from.
test("while a menu is open over a dialog or a panel, Escape and a press are for the menu alone", () => {
  const dialog = startDialog();
  const menu = createMenu({ container: document.body, theme });
  const openMenu = () => menu.open({ x: 5, y: 5, items: [{ label: "Row", onSelect: () => {} }] });
  const row = () => menu.surface.querySelector('[role="menuitem"]');
  openMenu();
  press(row(), "Escape");
  expect([menu.isOpen, dialog.settled]).toEqual([false, []]);
  openMenu();
  mouse(dialog.shell.overlay, "mousedown");
  mouse(dialog.shell.overlay, "click");
  expect([menu.isOpen, dialog.settled]).toEqual([false, []]);

  // A panel opened from the dialog stands over it, and closes alone too.
  const panel = document.body.appendChild(document.createElement("div"));
  panel.style.zIndex = "5";
  const closed = [];
  const release = guardPanel(panel, { onClose: (keysBack) => closed.push(keysBack) });
  expect(Number(panel.style.zIndex)).toBeGreaterThan(Number(dialog.shell.overlay.style.zIndex));
  openMenu();
  for (const type of ["pointerdown", "mousedown"]) mouse(row(), type);
  row().click();
  expect([menu.isOpen, closed]).toEqual([false, []]);
  press(document.body, "Escape");
  expect([closed, dialog.settled]).toEqual([[true], []]);
  // A real press is a pointerdown and a mousedown: the first closes the panel, and the second is none of the dialog's.
  release();
  const stop = guardPanel(panel, { onClose: () => (closed.push("press"), stop()) });
  for (const type of ["pointerdown", "mousedown", "click"]) mouse(dialog.shell.overlay, type);
  expect([closed.at(-1), dialog.settled]).toEqual(["press", []]);
  press(document.body, "Escape");
  expect(dialog.settled).toEqual(["cancel"]);
});

test("a press that closes a menu over a question of the page leaves the question there, and the next one answers it", () => {
  themodal.html = "Name of the table?";
  themodal.yes = "Save";
  const answers = [];
  themodal.onNo = () => answers.push("no");
  themodal.open();
  const ground = document.querySelector("[data-clay-modal]").firstElementChild;
  const menu = createMenu({ container: document.body, theme });
  menu.open({ x: 5, y: 5, items: [{ label: "Row", onSelect: () => {} }] });
  for (const type of ["pointerdown", "mousedown", "click"]) mouse(ground, type);
  expect([menu.isOpen, answers]).toEqual([false, []]);
  for (const type of ["pointerdown", "mousedown", "click"]) mouse(ground, type);
  expect(answers).toEqual(["no"]);
});

test("a dialog that the app takes away from under another one leaves the keys there", () => {
  const under = startDialog();
  const over = startDialog({ name: "deck-question" });
  over.handle.confirmBtn.focus();
  const has = over.handle.confirmBtn.getRootNode();
  under.handle.close();
  expect([under.settled, has.activeElement === over.handle.confirmBtn]).toEqual([["cancel"], true]);
  over.handle.close();
});

// Bug: the browser's Undo did nothing for what somebody wrote in a paragraph of a dialog's own text field.
test("in a dialog the keys of Undo are for what somebody writes there, and do nothing anywhere else", () => {
  const { shell, handle } = startDialog();
  shell.body.innerHTML = '<div contenteditable="true"><p>Note <b contenteditable="false">Ann</b></p></div><input type="checkbox">';
  const isBlocked = (selector) => press(shell.body.querySelector(selector), "z", { ctrlKey: true }).defaultPrevented;
  expect(["p", '[type="checkbox"]'].map(isBlocked)).toEqual([false, true]);
  handle.close();
});

// Bug: selecting the text in a dialog's field and letting go outside it closed the dialog.
test("a press that starts inside the dialog and ends on the backdrop does not close it", () => {
  const { shell, handle, settled } = startDialog();
  mouse(shell.body.querySelector("input"), "mousedown");
  mouse(shell.overlay, "click");
  expect(settled).toEqual([]);
  handle.close();
});

test("Tab goes round inside the dialog, past what is hidden", () => {
  const { shell, handle } = startDialog();
  const root = shell.root.getRootNode();
  handle.confirmBtn.focus();
  expect(press(handle.confirmBtn, "Tab").defaultPrevented).toBe(true);
  expect(root.activeElement).toBe(shell.close);
  expect(press(shell.close, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
  expect(root.activeElement).toBe(handle.confirmBtn);
  handle.cancelBtn.focus();
  expect(press(handle.cancelBtn, "Tab").defaultPrevented).toBe(false);
  handle.close();
});

test("a shortcuts dialog lists the app's keys by group, has one Close button, and tells the app when it closes", () => {
  const onClose = jest.fn();
  const container = document.body.appendChild(document.createElement("div"));
  const handle = openShortcutsDialog({
    name: "deck",
    groups: [{ title: "Slides", items: [{ label: "New slide", keys: "⌘M" }] }],
    doc: document,
    theme,
    container,
    onClose,
  });
  const root = container.querySelector("[data-deck-shortcuts]");
  expect(root.querySelector('[data-shortcut-group="Slides"] [data-shortcut-row]').textContent).toBe("New slide⌘M");
  expect(handle.confirmBtn).toBeNull();
  expect(document.activeElement).toBe(handle.cancelBtn);
  handle.cancelBtn.click();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(container.children.length).toBe(0);
});

const placed = (rect, options, height = 0) => {
  const panel = document.body.appendChild(document.createElement("div"));
  Object.defineProperty(panel, "scrollHeight", { value: height });
  placePanel(panel, anchorRect(rect), options);
  const { left, top, width, maxHeight } = panel.style;
  return [left, top, width, maxHeight].map(parseFloat);
};

// Each number is what Sheet's own panels gave before they shared this code.
test("a panel hangs below its button, goes above when there is no room, and never leaves the window", () => {
  expect(placed({ left: 100, top: 40, width: 80, height: 30 }, { maxHeight: 440 })).toEqual([100, 74, 300, 440]);
  expect(placed({ left: 900, top: 40, width: 80, height: 30 }, { width: 320 })).toEqual([672, 74, 320, 480]);
  expect(placed({ left: 100, top: 500, width: 80, height: 30 }, {}, 200)).toEqual([100, 296, 300, 480]);
  window.innerWidth = 300;
  expect(placed({ left: 100, top: 40, width: 80, height: 30 }, {})).toEqual([8, 74, 284, 480]);
});

test("a tall thing keeps its panel at its side, on the side with room", () => {
  const beside = { beside: true, maxHeight: 460 };
  expect(placed({ left: 100, top: 100, width: 400, height: 300 }, beside, 200)).toEqual([506, 100, 300, 460]);
  expect(placed({ left: 500, top: 100, width: 400, height: 300 }, beside, 200)).toEqual([194, 100, 300, 460]);
  expect(placed({ left: 100, top: 40, width: 80, height: 30 }, beside)).toEqual([100, 74, 300, 460]);
});

test("a button on the screen gives its own box to hang a panel from, and a hidden one gives none", () => {
  const button = document.getElementById("app");
  expect(anchorRect(button)).toBeNull();
  const box = { left: 24, top: 12, right: 104, bottom: 42, width: 80, height: 30 };
  button.getBoundingClientRect = () => box;
  expect(anchorRect(button)).toBe(box);
  expect(anchorRect(null)).toBeNull();
});

test("a panel closes on Escape or a press outside, keeps Tab inside, and stops listening when it is let go", () => {
  const panel = document.body.appendChild(document.createElement("div"));
  panel.innerHTML = "<input><button>One</button><button>Two</button>";
  const [field, one, two] = panel.children;
  const closed = [];
  const keys = [];
  const release = guardPanel(panel, { onClose: (keysBack) => closed.push(keysBack), onKey: (event) => keys.push(event.key) });
  mouse(one, "mousedown");
  press(field, "Enter");
  expect([closed, keys]).toEqual([[], ["Enter"]]);
  two.focus();
  expect(press(two, "Tab").defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field);
  expect(press(field, "Tab").defaultPrevented).toBe(false);
  // Safari sends the Escape that turns down a suggestion of a Japanese keyboard after the word, with 229.
  expect(press(field, "Escape", { keyCode: 229 }).defaultPrevented).toBe(false);
  expect(press(field, "Escape").defaultPrevented).toBe(true);
  mouse(document.getElementById("app"), "mousedown");
  expect(closed).toEqual([true, false]);
  release();
  press(field, "Escape");
  mouse(document.body, "mousedown");
  expect(closed.length).toBe(2);
});

// Bugs: Safari's Tab passes over buttons, so the colors in Sheet's chart panel could not be reached. From a library's element
// that takes the keys itself, Tab goes back to the first field, and it goes into one that is hidden.
test("with everyStop, Tab goes to each control in turn, also where a library drew them", () => {
  const panel = document.body.appendChild(document.createElement("div"));
  panel.innerHTML = '<input><button>One</button><button disabled>Off</button><input type="hidden"><my-stars tabindex="0"></my-stars><div hidden><my-field></my-field></div><button>Two</button>';
  const [field, one, , , stars, , two] = panel.children;
  for (const [el, inner] of [[stars, "<span>*</span>"], [panel.querySelector("my-field"), "<input>"]]) el.attachShadow({ mode: "open" }).innerHTML = inner;
  const release = guardPanel(panel, { onClose: () => {}, everyStop: true });
  field.focus();
  const seen = [one, stars, two, field].map((next) => (press(document.activeElement, "Tab"), document.activeElement === next));
  press(field, "Tab", { shiftKey: true });
  expect([...seen, document.activeElement === two]).toEqual([true, true, true, true, true]);
  release();
});
