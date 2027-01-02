/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/deck.html"}
 */
import { afterEach, expect, test } from "@jest/globals";
import { createCommands } from "../../../src/appkit/commands.js";
import { createDock } from "../../../src/appkit/dock.js";
import { createAppFrame } from "../../../src/appkit/frame.js";
import { buildMenus } from "../../../src/appkit/menus.js";
import { buildStatus } from "../../../src/appkit/status.js";
import { buildToolbar } from "../../../src/appkit/toolbar.js";
import { resolveTheme, theme } from "../../../src/ui/theme.js";
import { watchStyles } from "../../helpers/watch-styles.js";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 4; i++) await turn();
};
const shown = (el) => Boolean(el) && el.style.display !== "none" && !el.hidden;
const off = (el) => el.disabled === true || el.getAttribute("aria-disabled") === "true";

// A second app on the frame Sheet uses: a deck, with its own menus and tools and none of Sheet's.
const TOOLBAR = {
  label: "Slide tools",
  groups: [
    { name: "slide", tools: ["new-slide", "delete-slide"] },
    { name: "insert", tools: ["text-box", "shape"] },
    { name: "text", tools: ["bold"] },
    { name: "view", tools: ["zoom", "present"] },
  ],
  foldOrder: ["zoom", "shape", "text-box"],
  narrowOrder: ["new-slide", "text-box", "bold"],
};
const PAGE = '<rect x="4" y="6" width="16" height="12"/>';

function startDeck({ leaveOut = [], toolbar = TOOLBAR, present = {} } = {}) {
  document.body.innerHTML = '<main><div id="stage"></div></main>';
  const ran = [];
  const deck = { slides: 1, bold: false };
  const commands = createCommands({ platform: "MacIntel" });
  commands
    .define("new-slide", { label: "New slide", icon: PAGE + '<path d="M12 9.5v5M9.5 12h5"/>', keys: "Mod+M", run: () => ran.push("new-slide") })
    .define("delete-slide", { label: "Delete slide", icon: PAGE + '<path d="M9.5 12h5"/>', disabled: () => deck.slides < 2, run: () => ran.push("delete-slide") })
    .define("text-box", { label: "Text box", icon: PAGE + '<path d="M9 9h6M12 9v6"/>', run: () => ran.push("text-box") })
    .define("shape", { label: "Shape", icon: '<circle cx="9" cy="14" r="5"/>', kind: "menu", run: () => ran.push("shape") })
    .define("bold", {
      label: "Bold",
      keys: "Mod+B",
      checked: false,
      run() {
        deck.bold = !deck.bold;
        commands.setChecked("bold", deck.bold);
        ran.push("bold");
      },
    })
    .define("zoom", { label: "Zoom", kind: "value", value: "Fit", run: () => ran.push("zoom") })
    .define("present", { label: "Present", icon: '<path d="M8 5.5v13l10-6.5-10-6.5Z"/>', keys: { mac: "Mod+Enter", other: "F5" }, run: () => ran.push("present"), ...present });
  const parts = new Map([
    ["menus", (kit) => buildMenus({ ...kit, label: "Deck menus" })],
    ["toolbar", (kit) => buildToolbar({ ...kit, spec: toolbar })],
    ["status", buildStatus],
  ]);
  for (const part of leaveOut) parts.delete(part);
  const frame = createAppFrame({
    name: "deck",
    workArea: document.getElementById("stage"),
    commands,
    parts,
    rows: { top: ["menus", "toolbar"], bottomEnd: ["status"] },
    menus: [
      { id: "file", label: "File", items: [{ id: "print", label: "Print", keys: "Mod+P", run: () => ran.push("print") }] },
      { id: "slide", label: "Slide", items: () => ["new-slide", "delete-slide", { type: "separator" }, "present"] },
      { id: "format", label: "Format", items: ["text-box", "bold"] },
      { id: "help", label: "Help", items: () => new Promise((resolve) => (deck.helpLoaded = () => resolve(["present"]))) },
    ],
  });
  const top = frame.topShadow;
  const tool = (id) => top.querySelector(`[data-command="${id}"]`);
  const name = (id) => top.querySelector(`[data-top-menu="${id}"]`);
  const openMenu = async (id) => {
    name(id).click();
    await settle();
  };
  const row = (id) => top.querySelector(`[data-menu-item="${id}"]`);
  return { frame, commands, ran, deck, top, tool, name, openMenu, row };
}

afterEach(() => {
  document.body.innerHTML = "";
});

// Bug: a second app could not get its own bars without copying Sheet's, so the two drifted apart.
test("a second app draws its own menus and tools in hosts named for it, around its work area", async () => {
  const { frame, top } = startDeck();
  const hosts = [...document.querySelector("main").children].map((el) => el.getAttribute("data-clay-ui") ?? el.id);
  expect(hosts).toEqual(["deck-top", "stage", "deck-bottom"]);
  expect([...top.querySelectorAll("[data-top-menu]")].map((btn) => btn.textContent)).toEqual(["File", "Slide", "Format", "Help"]);
  expect(top.querySelector("[data-deck-menubar]").getAttribute("aria-label")).toBe("Deck menus");
  expect(top.querySelector('[role="toolbar"]').getAttribute("aria-label")).toBe("Slide tools");
  expect([...top.querySelectorAll("[data-toolbar-group]")].map((group) => [group.getAttribute("data-toolbar-group"), [...group.children].map((btn) => btn.getAttribute("data-command"))])).toEqual([
    ["slide", ["new-slide", "delete-slide"]],
    ["insert", ["text-box", "shape"]],
    ["text", ["bold"]],
    ["view", ["zoom", "present"]],
  ]);
  // None of Sheet's tools or menus came with the frame.
  expect(top.querySelector('[data-command="number-format"], [data-top-menu="Data"], [data-sheet-menubar]')).toBeNull();
  expect(top.querySelector('[data-command="zoom"]').textContent).toBe("Fit");
  // Bold has the drawing every app shares, and New slide its own.
  expect(["bold", "new-slide"].map((id) => top.querySelectorAll(`[data-command="${id}"] svg > *`).length)).toEqual([1, 2]);
  frame.part("status").set("Slide 1 of 3");
  expect(frame.bottomShadow.querySelector("[data-deck-status]").textContent).toBe("Slide 1 of 3");
});

// Bug: a command's label, keys and handler were written once for its button, again for its menu
// row and again for its key, and the three drifted (a row that ran nothing, a hint for the wrong key).
test("a command declared once is a tool, a menu row with its keys, and a shortcut, and all three run it", async () => {
  const { commands, ran, tool, openMenu, row } = startDeck();
  expect(tool("new-slide").getAttribute("aria-label")).toBe("New slide");
  tool("new-slide").click();
  expect(ran).toEqual(["new-slide"]);

  await openMenu("slide");
  expect(row("new-slide").textContent).toContain("New slide");
  expect(row("new-slide").querySelector("[data-menu-detail]").textContent).toBe("⌘M");
  expect(row("present").querySelector("[data-menu-detail]").textContent).toBe("⌘Enter");
  row("new-slide").click();
  await settle();
  expect(ran).toEqual(["new-slide", "new-slide"]);

  expect(commands.handleKey(new KeyboardEvent("keydown", { key: "m", metaKey: true }))).toBe(true);
  expect(ran).toEqual(["new-slide", "new-slide", "new-slide"]);
});

// Bug: a menu row stayed live while its button was greyed out, so the menu ran what the toolbar refused.
test("a command that cannot run is off on its button, in its menu and on its key, and comes back together", async () => {
  const { commands, ran, deck, tool, openMenu, row } = startDeck();
  expect(off(tool("delete-slide"))).toBe(true);
  await openMenu("slide");
  expect(off(row("delete-slide"))).toBe(true);
  row("delete-slide").click();
  expect(commands.run("delete-slide")).toBeUndefined();
  expect(ran).toEqual([]);

  deck.slides = 2;
  commands.refresh(["delete-slide"]);
  expect(off(tool("delete-slide"))).toBe(false);
  await openMenu("file");
  await openMenu("slide");
  expect(off(row("delete-slide"))).toBe(false);
  row("delete-slide").click();
  await settle();
  expect(ran).toEqual(["delete-slide"]);
});

// Bug: Bold's button showed pressed while Format ▸ Bold showed no check mark.
// Bugs it catches: with each letter somebody types, the whole toolbar is drawn again, and on a slow computer the letters
// lag. Or a screen reader calls New slide a switch that is off.
test("when the app says its tools may have changed, and none did, the toolbar is left alone", async () => {
  const { frame, commands } = startDeck();
  await settle();
  const watch = new MutationObserver(() => {});
  watch.observe(frame.topRoot, { subtree: true, childList: true, attributes: true, characterData: true });
  commands.refresh();
  expect(watch.takeRecords().map(({ target, attributeName }) => target.outerHTML.slice(0, 60) + " " + attributeName)).toEqual([]);
  commands.set("new-slide", null);
  expect(watch.takeRecords().some(({ attributeName }) => attributeName === "aria-disabled")).toBe(true);
});

test("a tool that is on is pressed on its button and checked in its menu", async () => {
  const { tool, openMenu, row, commands } = startDeck();
  expect(tool("bold").getAttribute("aria-pressed")).toBe("false");
  expect(tool("new-slide").hasAttribute("aria-pressed")).toBe(false);
  await openMenu("format");
  expect(row("bold").getAttribute("aria-checked")).toBe("false");
  row("bold").click();
  await settle();
  expect(tool("bold").getAttribute("aria-pressed")).toBe("true");
  expect(commands.isChecked("bold")).toBe(true);
  await openMenu("format");
  expect(row("bold").getAttribute("aria-checked")).toBe("true");
});

// Bug: the keyboard opened a menu on its checked row, so Down from the menu's name skipped the rows above it.
test("a menu opened with a key starts on its first row, and one opened with a click on its checked row", async () => {
  const { name, openMenu, row, commands, top } = startDeck();
  commands.setChecked("bold", true);
  name("format").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  await settle();
  expect(top.activeElement).toBe(row("text-box"));
  row("text-box").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await openMenu("format");
  expect(top.activeElement).toBe(row("bold"));
});

// Bug: Escape gave the focus to the first menu ever opened, so a person using the keys lost their place.
test("Escape goes back to the name of the menu that was open", async () => {
  const { name, openMenu, top } = startDeck();
  const escape = () => top.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await openMenu("file");
  escape();
  expect(top.activeElement).toBe(name("file"));
  await openMenu("slide");
  escape();
  expect(top.activeElement).toBe(name("slide"));
});

// Bug: Right in an open menu did nothing, so a person using the keys had to close it to reach the next one.
test("Left and Right in an open menu go on to the menu beside it", async () => {
  const { name, openMenu, top } = startDeck();
  await openMenu("slide");
  const arrow = async (key) => {
    top.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await settle();
  };
  const open = () => ["file", "slide", "format"].filter((id) => name(id).getAttribute("aria-expanded") === "true");
  await arrow("ArrowRight");
  expect(open()).toEqual(["format"]);
  await arrow("ArrowLeft");
  await arrow("ArrowLeft");
  expect(open()).toEqual(["file"]);
});

// Bug: a menu that was still loading opened over the menu the person had gone on to.
test("a menu whose list comes late gives way to the menu opened after it", async () => {
  const { deck, name, openMenu, row } = startDeck();
  await openMenu("help");
  expect(row("present")).toBeNull();
  await openMenu("format");
  deck.helpLoaded();
  await settle();
  expect(row("present")).toBeNull();
  expect(row("bold")).not.toBeNull();
  expect(["help", "format"].map((id) => name(id).getAttribute("aria-expanded"))).toEqual(["false", "true"]);
});

// Bug it catches: a list that a menu item opens stood in the far corner of the page, and people looked for it.
test("what a menu item opens hangs where the menu was, and at its own button when the toolbar has one", async () => {
  const { frame, commands, name, openMenu, row, tool } = startDeck();
  const at = [];
  commands.define("text-box", { label: "Text box", run: () => at.push(frame.anchorFor("layout"), frame.anchorFor("shape")) });
  await openMenu("format");
  row("text-box").click();
  expect([at[0] === name("format"), at[1] === tool("shape"), at.length]).toEqual([true, true, 2]);
  await settle();
  expect(frame.anchorFor("layout") === name("format")).toBe(false);
});

// Bug: a page that left a part out still got its empty row, or the frame called into the missing part and threw.
test("a part the app leaves out is not drawn, and the others still work", async () => {
  const noBar = startDeck({ leaveOut: ["toolbar"] });
  expect(noBar.top.querySelector('[role="toolbar"]')).toBeNull();
  expect(noBar.frame.part("toolbar")).toBeNull();
  noBar.frame.setLayout("narrow");
  expect(shown(noBar.top.querySelector("[data-deck-menubar]").parentElement)).toBe(true);
  await noBar.openMenu("file");
  noBar.row("print").click();
  await settle();
  expect(noBar.ran).toEqual(["print"]);
  expect(noBar.frame.anchorFor("shape")).toBe(noBar.frame.topRoot);

  const bare = startDeck({ leaveOut: ["menus", "status"] });
  expect(bare.top.querySelector("[data-top-menu]")).toBeNull();
  expect(shown(bare.frame.bottomRoot)).toBe(false);
  bare.tool("text-box").click();
  expect(bare.ran).toEqual(["text-box"]);
  expect(bare.frame.anchorFor("shape")).toBe(bare.tool("shape"));
});

// Bug: on a phone the menu bar and the toolbar fought for one row, or the menus were lost.
test("on a phone the bar keeps its phone tools, and More lists the rest and the menus", async () => {
  const { frame, top, tool, row, ran } = startDeck();
  frame.setLayout("narrow");
  expect(shown(top.querySelector("[data-deck-menubar]").parentElement)).toBe(false);
  expect(["new-slide", "text-box", "bold", "shape", "zoom"].map((id) => shown(tool(id)))).toEqual([true, true, true, false, false]);
  expect(tool("new-slide").style.minWidth).toBe("44px");
  tool("more").click();
  await settle();
  expect(row("shape")).not.toBeNull();
  expect(row("menu-slide")).not.toBeNull();
  row("menu-slide").click();
  await settle();
  row("present").click();
  await settle();
  expect(ran).toEqual(["present"]);
});

// Bug: More said nothing about Bold being on, while Format ▸ Bold had its check mark.
// Bug: the tools of a phone stayed at the bottom after the screen turned to a wide one, or stood there twice.
test("an app can have its tools at the bottom edge of a phone, and they go back up on a wider screen", () => {
  const { frame, top, commands, ran } = startDeck({ toolbar: { ...TOOLBAR, narrowPlace: "bottom" } });
  const low = document.querySelector('[data-clay-ui="deck-tools"]').shadowRoot;
  const row = (root) => root.querySelector('[role="toolbar"]');
  const order = () => [...frame.topRoot.children].map((el) => el.getAttribute("role") ?? "other");
  const wide = order();
  expect(shown(row(top))).toBe(true);
  expect(row(low)).toBeNull();
  frame.setLayout("narrow");
  expect(row(top)).toBeNull();
  row(low).querySelector('[data-command="text-box"]').click();
  expect(ran).toEqual(["text-box"]);
  frame.setLayout("compact");
  expect(row(low)).toBeNull();
  expect(order()).toEqual(wide);
  expect(commands.can("text-box")).toBe(true);
  frame.dispose();
  expect(document.querySelectorAll("clay-editor-ui")).toHaveLength(0);
});

// Bug: a panel opened over another one left the first believing it was still open, or Escape left the keys
// in a panel that was gone.
test("a docked panel shows one thing at a time and says when it ends", () => {
  document.body.innerHTML = '<div id="work" tabindex="0"></div>';
  const work = document.getElementById("work");
  const said = [];
  const dock = createDock({ name: "deck", parent: document.body, theme: resolveTheme(), tone: (_, color) => color, getReturnFocus: () => work, onChange: (id) => said.push(id) });
  dock.setLayout("wide");
  const root = dock.host.shadowRoot.querySelector("[data-deck-dock]");
  const panel = (id) => {
    const content = document.createElement("input");
    dock.open(id, { title: "The " + id, content, onClose: () => said.push(id + " ended") });
    return content;
  };
  expect(shown(root)).toBe(false);
  panel("format");
  expect(shown(root)).toBe(true);
  const field = panel("theme");
  expect(root.querySelector("h2").textContent).toBe("The theme");
  expect(root.querySelectorAll("input")).toHaveLength(1);
  field.focus();
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
  expect(shown(root)).toBe(false);
  expect(document.activeElement).toBe(work);
  dock.close();
  expect(said).toEqual(["format", "format ended", "theme", "theme ended", null]);
  dock.dispose();
});

test("a tool in More has the state and the keys its menu row has", async () => {
  const { frame, commands, tool, row } = startDeck();
  commands.define("zoom", { checked: true, keys: "Mod+0" });
  frame.setLayout("narrow");
  tool("more").click();
  await settle();
  expect(row("zoom").getAttribute("aria-checked")).toBe("true");
  expect(row("zoom").querySelector("[data-menu-detail]").textContent).toBe("⌘0");
});

// Bug: an app that gave no order for folding had its last tools cut off, with no More to find them in.
test("with no order given, the last tools go into More first", () => {
  const { frame, top, tool } = startDeck({ toolbar: { ...TOOLBAR, foldOrder: undefined } });
  const bar = top.querySelector('[role="toolbar"]');
  const ids = ["new-slide", "delete-slide", "text-box", "shape", "bold", "zoom", "present"];
  Object.defineProperties(bar, { clientWidth: { value: 200 }, scrollWidth: { get: () => ids.filter((id) => shown(tool(id))).length * 40 } });
  frame.part("toolbar").fold();
  expect(ids.filter((id) => shown(tool(id)))).toEqual(ids.slice(0, 5));
  expect(shown(tool("more"))).toBe(true);
});

// Bug: a tool with no drawing was an empty square.
test("a tool with no drawing shows its name", () => {
  const { tool } = startDeck({ present: { icon: null } });
  expect(tool("present").textContent).toBe("Present");
  expect(tool("new-slide").textContent).toBe("");
});

// Bug: a visitor finds no word about where their work is, and closes the page thinking it is lost, or reads that it is
// kept when the browser refused it.
test("in a visitor's own draft the status line says where the work is, once the browser has kept some", () => {
  let kept = false;
  window.clay = { ...window.clay, visitorDrafts: { active: true, hasDraft: () => kept } };
  const tell = (what) => document.dispatchEvent(new CustomEvent("clay:drafts-" + what));
  try {
    const { frame } = startDeck();
    const words = () => frame.bottomShadow.querySelector("[data-deck-status]").textContent;
    frame.part("status").set("Slide 1 of 3");
    expect(words()).toBe("Slide 1 of 3");
    kept = true;
    tell("saved");
    expect(words()).toBe("Saved in this browser  ·  Slide 1 of 3");
    tell("store-failed");
    expect(words()).toBe("Slide 1 of 3");
    tell("saved");
    frame.part("status").set("Slide 2 of 3");
    expect(words()).toBe("Saved in this browser  ·  Slide 2 of 3");
  } finally {
    delete window.clay.visitorDrafts;
  }
});

// Bug: a long status line pushed the tabs off a phone's bottom row.
test("on a phone the status shows its short form and keeps the whole one in its title", () => {
  const { frame } = startDeck();
  const status = frame.bottomShadow.querySelector("[data-deck-status]");
  frame.part("status").set("Slide 1 of 3, 2 things selected", "1 / 3");
  expect(status.textContent).toBe("Slide 1 of 3, 2 things selected");
  frame.setLayout("narrow");
  expect([status.textContent, status.title]).toEqual(["1 / 3", "Slide 1 of 3, 2 things selected"]);
  frame.setLayout("wide");
  expect([status.textContent, status.hasAttribute("title")]).toEqual(["Slide 1 of 3, 2 things selected", false]);
});

// Bug: an app that was taken down left its bottom row on the page, so the next one drew a second.
test("an app taken down leaves only its work area", () => {
  startDeck().frame.dispose();
  expect([...document.querySelector("main").children].map((el) => el.id)).toEqual(["stage"]);
});

// Bug: each app wrote its own notice bar, with its own look and its own idea of what Dismiss does.
test("the frame's notice says one thing, offers what to do about it, and goes away", async () => {
  const { frame, top } = startDeck();
  const bar = top.querySelector("[data-deck-notice]");
  expect(shown(bar)).toBe(false);
  let fixed = 0;
  frame.notice.show("This picture is too large to keep in the file.", { label: "Make it smaller", run: () => (fixed += 1) });
  expect(shown(bar)).toBe(true);
  expect(bar.textContent).toContain("too large");
  top.querySelector("[data-deck-notice-action]").click();
  expect(fixed).toBe(1);
  frame.notice.hide("another notice");
  expect(shown(bar)).toBe(true);
  frame.notice.hide();
  expect(shown(bar)).toBe(false);
});

// Bug: the row behind the tools stayed Bevel's cream on a page with its own colors.
test("the frame's own ground and ink are the page's", () => {
  theme({ tokens: { background: "#101418", text: "#f0f2f5" } });
  const { topRoot, bottomRoot } = startDeck().frame;
  theme(null);
  for (const row of [topRoot, bottomRoot]) {
    expect([row.style.background, row.style.color]).toEqual(["rgb(16, 20, 24)", "rgb(240, 242, 245)"]);
  }
});

// Bug it catches: on a dark page whose browser colors are light, a notice is a light bar, and the words and "Dismiss" on
// it are the page's light ink.
test("a notice has the page's own colors, and its buttons keep theirs", () => {
  const tokens = { background: "#101418", surface: "#181c22", text: "#f0f2f5", border: "#303840", danger: "#ff8a80" };
  theme({ tokens });
  const styles = watchStyles();
  const { frame, top } = startDeck();
  const bar = top.querySelector("[data-deck-notice]");
  const words = bar.firstElementChild;
  const look = () => [styles.of(bar, "background"), styles.of(bar, "border-color"), styles.of(words, "color")];
  frame.notice.show("Not saved.", { label: "Try again", run() {} });
  const warning = look();
  frame.notice.show("Uploading.", { calm: true });
  const calm = look();
  styles.stop();
  theme(null);
  for (const [ground, line, ink] of [warning, calm]) expect([ground.includes(tokens.background), [tokens.danger, tokens.border].includes(line), ink]).toEqual([true, true, tokens.text]);
  expect(warning).not.toEqual(calm);
  expect(bar.querySelector("[data-deck-notice-action] > span").textContent).toBe("Try again");
});
