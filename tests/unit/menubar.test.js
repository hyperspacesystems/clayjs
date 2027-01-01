/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/app.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 4; i++) await turn();
};
const press = (el, key, init = {}) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...init }));

async function bootMenubar(html, mode = "edit") {
  jest.resetModules();
  document.body.innerHTML = html;
  window.clay = { mode };
  await import("../../src/lib/region-policy.js");
  const { cleanSaveCopy } = await import("../../src/lib/region-policy.js");
  const { menubar } = await import("../../src/plugins/menubar.js");
  window.clay.menubar = menubar;
  return { menubar, cleanSaveCopy };
}

beforeEach(() => {
  delete window.clay;
  document.body.innerHTML = "";
});

afterEach(() => {
  window.clay?.menubar?.clear?.();
  delete window.clay;
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

// Bug: mounting a menu bar into [clay-menubar-slot] left editor chrome in saved HTML,
// or failed to run the selected command and switch menus on pointer hover and arrow keys.
test("mounts into [clay-menubar-slot], switches menus on hover and arrow keys, runs commands, and strips cleanly on save", async () => {
  const ran = [];
  let showGrid = true;
  const { menubar, cleanSaveCopy } = await bootMenubar('<header><h1>Diagram</h1><div clay-menubar-slot></div></header>');

  menubar.set([
    {
      id: "file",
      label: "File",
      items: [
        { id: "export", label: "Export SVG", keys: "⌘E", run: () => ran.push("export") },
        { type: "separator" },
        { id: "more", label: "Export as", items: [{ id: "png", label: "PNG", run: () => ran.push("png") }] },
      ],
    },
    {
      id: "view",
      label: "View",
      items: () => [
        { id: "grid", label: "Show grid", shown: showGrid, checked() { return this.shown; }, run: () => { showGrid = !showGrid; ran.push(`grid:${showGrid}`); } },
      ],
    },
  ], { label: "Diagram menus" });

  expect(menubar.embedded).toBe(true);
  const host = document.querySelector('[clay-menubar-slot] > clay-editor-ui[data-clay-ui="menubar"]');
  expect(host).not.toBeNull();
  const shadow = host.shadowRoot;
  expect(shadow.querySelector('[role="menubar"]').getAttribute("aria-label")).toBe("Diagram menus");

  const fileBtn = shadow.querySelector('[data-top-menu="file"]');
  const viewBtn = shadow.querySelector('[data-top-menu="view"]');
  expect([fileBtn.textContent, viewBtn.textContent]).toEqual(["File", "View"]);

  // Clicking File opens its dropdown; hovering View switches straight to View's fresh items.
  fileBtn.click();
  await settle();
  expect(fileBtn.getAttribute("aria-expanded")).toBe("true");
  expect(shadow.querySelector('[data-menu-item="export"]').textContent).toContain("Export SVG");
  expect(shadow.querySelector("[data-menu-detail]").textContent).toBe("⌘E");

  viewBtn.dispatchEvent(new Event("pointerenter"));
  await settle();
  expect(fileBtn.getAttribute("aria-expanded")).toBe("false");
  expect(viewBtn.getAttribute("aria-expanded")).toBe("true");
  expect(shadow.querySelector('[data-menu-item="grid"]').getAttribute("aria-checked")).toBe("true");

  // ArrowLeft inside the open dropdown steps back to File, and selecting an item runs it and closes.
  press(shadow.querySelector('[role="menu"]'), "ArrowLeft");
  await settle();
  expect(fileBtn.getAttribute("aria-expanded")).toBe("true");

  shadow.querySelector('[data-menu-item="export"]').click();
  await settle();
  expect(ran).toEqual(["export"]);
  expect(fileBtn.getAttribute("aria-expanded")).toBe("false");

  // Re-opening View runs the items thunk freshly.
  await menubar.open("view");
  shadow.querySelector('[data-menu-item="grid"]').click();
  await settle();
  expect(ran).toEqual(["export", "grid:false"]);
  await menubar.open("view");
  expect(shadow.querySelector('[data-menu-item="grid"]').getAttribute("aria-checked")).toBe("false");
  menubar.close();

  // Save clone keeps [clay-menubar-slot] completely empty.
  const clone = document.documentElement.cloneNode(true);
  cleanSaveCopy(clone);
  expect(clone.querySelector("[clay-menubar-slot]").innerHTML).toBe("");
});

// Bug: Escape gave the focus to the first menu ever opened, so a person using the keys lost their place.
test("Escape goes back to the name of the menu that was open", async () => {
  const { menubar } = await bootMenubar("<main></main>");
  menubar.set(["File", "View"].map((label) => ({ label, items: [{ label: `${label} row`, run: () => {} }] })));
  const shadow = document.querySelector('[data-clay-ui="menubar"]').shadowRoot;
  for (const label of ["File", "View"]) {
    await menubar.open(label);
    press(shadow.activeElement, "Escape");
    expect(shadow.activeElement).toBe(shadow.querySelector(`[data-top-menu="${label}"]`));
  }
});

// Bug: an item written the way the app kit's are showed "Mod+E" as it stands, and a hidden row left its line behind.
test("an item's keys are shown for this computer, and a color pick still gets the menu it came from", async () => {
  const { menubar } = await bootMenubar("<main></main>", "view");
  const picked = [];
  menubar.set([{ label: "File", items: [
    { label: "New", editOnly: true, run: () => {} },
    { type: "separator" },
    { label: "Export", keys: "Mod+Shift+E", run: () => {} },
    { label: "Close", keys: "Esc", run: () => {} },
    { type: "swatches", label: "Color", colors: ["#8F6310"], current: () => "#8F6310", run: (hex, at) => picked.push([hex, at.menu]) },
    { type: "separator" },
  ] }]);
  await menubar.open("File");
  const shadow = document.querySelector('[data-clay-ui="menubar"]').shadowRoot;
  expect([...shadow.querySelectorAll("[data-menu-detail]")].map((el) => el.textContent)).toEqual(["Ctrl+Shift+E", "Esc"]);
  expect(shadow.querySelectorAll('[role="separator"]')).toHaveLength(0);
  expect(shadow.querySelector("[data-swatch]").getAttribute("aria-checked")).toBe("true");
  shadow.querySelector("[data-swatch]").click();
  expect(picked).toEqual([["#8F6310", "File"]]);
});

// Bug: editOnly menus or clay-menubar-slot="edit" stayed visible to view-mode readers,
// or left double separators when edit-only items were filtered out.
test("hides editOnly items, menus, and clay-menubar-slot='edit' bars in view mode, and restores them on clay:modechange", async () => {
  const { menubar } = await bootMenubar('<header><div clay-menubar-slot></div></header>', "view");

  menubar.set([
    {
      id: "file",
      label: "File",
      items: [
        { id: "new", label: "New", editOnly: true, run: () => {} },
        { type: "separator" },
        { id: "download", label: "Download", run: () => {} },
      ],
    },
    {
      id: "insert",
      label: "Insert",
      editOnly: true,
      items: [{ id: "shape", label: "Shape", run: () => {} }],
    },
  ]);

  const shadow = document.querySelector('[data-clay-ui="menubar"]').shadowRoot;
  expect([...shadow.querySelectorAll("[data-top-menu]")].map((b) => b.getAttribute("data-top-menu"))).toEqual(["file"]);

  await menubar.open("file");
  expect(shadow.querySelector('[data-menu-item="new"]')).toBeNull();
  expect(shadow.querySelector('[role="separator"]')).toBeNull();
  expect(shadow.querySelector('[data-menu-item="download"]')).not.toBeNull();

  // Switching live to edit reveals Insert and File > New.
  window.clay.mode = "edit";
  document.dispatchEvent(new CustomEvent("clay:modechange"));
  expect([...shadow.querySelectorAll("[data-top-menu]")].map((b) => b.getAttribute("data-top-menu"))).toEqual(["file", "insert"]);
  await menubar.open("file");
  expect(shadow.querySelector('[data-menu-item="new"]')).not.toBeNull();
  expect(shadow.querySelector('[role="separator"]')).not.toBeNull();

  // clay-menubar-slot="edit" hides the whole bar in view mode.
  menubar.clear();
  document.querySelector("[clay-menubar-slot]").setAttribute("clay-menubar-slot", "edit");
  window.clay.mode = "view";
  menubar.addMenu({ id: "file", label: "File", items: [{ label: "Download", run: () => {} }] });
  const editSlotShadow = document.querySelector('[data-clay-ui="menubar"]').shadowRoot;
  const editSlotBar = editSlotShadow.querySelector('[role="menubar"]');
  expect(editSlotBar.hidden).toBe(true);
  expect(editSlotShadow.querySelectorAll("[data-top-menu]")).toHaveLength(0);
  window.clay.mode = "draft";
  document.dispatchEvent(new CustomEvent("clay:modechange"));
  expect(editSlotBar.hidden).toBe(false);
  expect([...editSlotShadow.querySelectorAll("[data-top-menu]")].map((b) => b.getAttribute("data-top-menu"))).toEqual(["file"]);
});

// Bug: a page that keeps a `command` or a `type` of its own on its items lost those rows, or had them always off,
// because an app's kit reads the same fields.
test("an item keeps the fields a page has on it for itself", async () => {
  const ran = [];
  const { menubar } = await bootMenubar("<main></main>");
  menubar.set([{ label: "File", items: [{ label: "Save", command: "save", run: () => ran.push("save") }, { label: "Print", type: "item", disabled: () => false, run: () => ran.push("print") }] }]);
  for (const name of ["Save", "Print"]) {
    expect(await menubar.open("File")).toBe(true);
    const host = document.querySelector('[data-clay-ui="menubar"]');
    [...host.shadowRoot.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === name).click();
  }
  expect(ran).toEqual(["save", "print"]);
});
