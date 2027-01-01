import { expect, jest, test } from "@jest/globals";
import { createCommands } from "../../../src/appkit/commands.js";

const press = (init) => new KeyboardEvent("keydown", { cancelable: true, ...init });

// Bug: a command's label, keys and handler were written once for its button and again for its menu
// row, and the two drifted (a row that ran nothing, a hint for the wrong key).
test("a menu row takes its words, keys, state and handler from the command, in a submenu too, or says its own", () => {
  const run = jest.fn();
  const commands = createCommands({ platform: "MacIntel" })
    .define("bold", { label: "Bold", keys: "Mod+B", checked: false, run })
    .define("group", { label: "Group", keys: "Mod+Alt+G" });
  commands.setChecked("bold", true);
  const print = () => {};
  const [bold, sep, more, own] = commands.rows([
    "bold",
    { type: "separator" },
    { label: "Arrange", items: [{ command: "group", label: "Group these" }] },
    { id: "print", label: "Print", keys: "Mod+P", disabled: () => true, checked: () => false, run: print },
  ]);
  expect(bold).toMatchObject({ id: "bold", label: "Bold", detail: "⌘B", disabled: false, checked: true });
  bold.onSelect();
  expect(run).toHaveBeenCalledTimes(1);
  expect(sep).toEqual({ type: "separator" });
  expect(more.items[0]).toMatchObject({ id: "group", label: "Group these", detail: "⌘⌥G", disabled: true });
  expect(more.items[0]).not.toHaveProperty("checked");
  expect(own).toEqual({ id: "print", label: "Print", detail: "⌘P", disabled: true, checked: false, onSelect: print });
});

// Bug: on a screen without touch, the Arrange menu had a row that said "select-more": only a phone has that command.
test("a menu leaves out a command that this screen does not have, with the line it would leave behind", () => {
  const commands = createCommands().define("copy", { label: "Copy", run() {} });
  const rows = commands.rows(["copy", { type: "separator" }, "select-more", { command: "later", label: "Later" }]);
  expect(rows.map(({ label, type }) => label ?? type)).toEqual(["Copy", "separator", "Later"]);
  expect(commands.rows(["copy", { type: "separator" }, "select-more"])).toHaveLength(1);
});

// Bug: Windows showed a Mac's ⌘ in its menus and listened for the Mac's key.
test("off a Mac the same command shows and takes Ctrl, and a command can have other keys there", () => {
  const ran = [];
  const commands = createCommands({ platform: "Win32" })
    .define("new-slide", { label: "New slide", keys: "Mod+M", run: () => ran.push("new-slide") })
    .define("present", { label: "Present", keys: { mac: "Mod+Enter", other: "F5" }, run: () => ran.push("present") });
  expect(commands.rows(["new-slide", "present"]).map((row) => row.detail)).toEqual(["Ctrl+M", "F5"]);
  expect(commands.handleKey(press({ key: "m", metaKey: true }))).toBe(false);
  expect(commands.handleKey(press({ key: "m", metaKey: true, ctrlKey: true }))).toBe(false);
  expect(commands.handleKey(press({ key: "m", ctrlKey: true }))).toBe(true);
  expect(commands.handleKey(press({ key: "F5" }))).toBe(true);
  expect(ran).toEqual(["new-slide", "present"]);
});

test("a key runs its command once, and not with another modifier held or while a word is composed", () => {
  const run = jest.fn();
  const commands = createCommands({ platform: "MacIntel" }).define("new-slide", { keys: ["Mod+M", "Ctrl+M"], run });
  const key = press({ key: "m", metaKey: true });
  expect(commands.handleKey(key)).toBe(true);
  expect(key.defaultPrevented).toBe(true);
  expect(commands.handleKey(press({ key: "m", ctrlKey: true }))).toBe(true);
  for (const init of [{ key: "m" }, { key: "m", metaKey: true, shiftKey: true }, { key: "m", metaKey: true, altKey: true }, { key: "m", metaKey: true, isComposing: true }, { key: "m", metaKey: true, keyCode: 229 }]) {
    expect(commands.handleKey(press(init))).toBe(false);
  }
  expect(run).toHaveBeenCalledTimes(2);
});

// Bug: Alt+Shift+5 did nothing, because Shift makes the 5 key type %, and Ctrl+B did nothing on a
// Russian keyboard, where that key types и.
test("a digit or a letter is found by its key's place when the key types something else", () => {
  const ran = [];
  const commands = createCommands({ platform: "Win32" })
    .define("strikethrough", { keys: "Alt+Shift+5", run: () => ran.push("strikethrough") })
    .define("bold", { keys: "Mod+B", run: () => ran.push("bold") });
  expect(commands.handleKey(press({ key: "%", code: "Digit5", altKey: true, shiftKey: true }))).toBe(true);
  expect(commands.handleKey(press({ key: "и", code: "KeyB", ctrlKey: true }))).toBe(true);
  // On a Dvorak keyboard the key in B's place types x: that is Cut, not Bold.
  expect(commands.handleKey(press({ key: "x", code: "KeyB", ctrlKey: true }))).toBe(false);
  expect(ran).toEqual(["strikethrough", "bold"]);
});

// Bug: "Mod++" was cut at every +, so Zoom in showed ⌘ alone and no key ran it.
test("a sign can be a command's key, with or without the Shift that types it", () => {
  const ran = [];
  const commands = createCommands({ platform: "MacIntel" })
    .define("zoom-in", { label: "Zoom in", keys: ["Mod++", "Mod+="], run: () => ran.push("in") })
    .define("zoom-out", { label: "Zoom out", keys: "Mod+-", run: () => ran.push("out") });
  expect(commands.rows(["zoom-in", "zoom-out"]).map((row) => row.detail)).toEqual(["⌘+", "⌘-"]);
  for (const init of [{ key: "+", shiftKey: true }, { key: "+" }, { key: "=" }, { key: "-" }]) {
    expect(commands.handleKey(press({ metaKey: true, ...init }))).toBe(true);
  }
  expect(commands.handleKey(press({ key: "+" }))).toBe(false);
  expect(ran).toEqual(["in", "in", "in", "out"]);
});

// Bug: ⌘⇧. was shown and never ran, because Shift turns the key into >, and ⌘; undid on a Dvorak keyboard.
test("a sign with Shift is found by its key's place, and needs the Shift", () => {
  const ran = [];
  const commands = createCommands({ platform: "MacIntel" })
    .define("bigger", { keys: "Mod+Shift+.", run: () => ran.push("bigger") })
    .define("undo", { keys: "Mod+Z", run: () => ran.push("undo") });
  expect(commands.handleKey(press({ key: ">", code: "Period", metaKey: true, shiftKey: true }))).toBe(true);
  expect(commands.handleKey(press({ key: ".", code: "Period", metaKey: true }))).toBe(false);
  expect(commands.handleKey(press({ key: ";", code: "KeyZ", metaKey: true }))).toBe(false);
  expect(ran).toEqual(["bigger"]);
});

// Bug: Delete did nothing with no thing chosen, because the command for a thing had the key and could not run.
test("a key two commands share runs the first that can run", () => {
  const ran = [];
  let chosen = true;
  const commands = createCommands({ platform: "MacIntel" })
    .define("delete-object", { keys: "Delete", disabled: () => !chosen, run: () => ran.push("object") })
    .define("delete-slide", { keys: "Delete", run: () => ran.push("slide") });
  commands.handleKey(press({ key: "Delete" }));
  chosen = false;
  commands.handleKey(press({ key: "Delete" }));
  expect(ran).toEqual(["object", "slide"]);
});

// Bug: a row's keys written for two platforms showed "[object Object]", and "Ctrl+E" turned into ⌃E.
test("a row of the app's own shows the keys for this platform, and words with no Mod as they are", () => {
  const items = [{ keys: { mac: "Mod+Enter", other: "F5" } }, { keys: ["Mod+Y", "Mod+Shift+Z"] }, { keys: "Ctrl+E" }, { keys: "Double-click" }];
  const details = (platform) => createCommands({ platform }).rows(items).map((row) => row.detail);
  expect(details("MacIntel")).toEqual(["⌘Enter", "⌘Y", "Ctrl+E", "Double-click"]);
  expect(details("Win32")).toEqual(["F5", "Ctrl+Y", "Ctrl+E", "Double-click"]);
});

test("a command runs only while it has a handler and its app says it can", () => {
  const run = jest.fn();
  let slides = 1;
  const commands = createCommands({ platform: "Win32" }).define("delete-slide", { keys: "Mod+D", disabled: () => slides < 2 });
  const seen = [];
  const stop = commands.onChange((id, what) => seen.push(`${id} ${what}`));
  expect(commands.can("delete-slide")).toBe(false);
  slides = 2;
  expect(commands.can("delete-slide")).toBe(false);
  commands.set("delete-slide", run);
  expect(commands.can("delete-slide")).toBe(true);
  slides = 1;
  commands.run("delete-slide");
  expect(commands.handleKey(press({ key: "d", ctrlKey: true }))).toBe(false);
  expect(run).not.toHaveBeenCalled();
  commands.refresh();
  expect(seen).toEqual(["delete-slide handler", "delete-slide handler", "delete-slide state"]);
  stop();
  commands.set("delete-slide", null);
  expect(seen.length).toBe(3);
});
