import { jest } from "@jest/globals";
import { editor } from "./view-helpers.js";

/**
 * The toolbar's gear opens the page menu: the menu's own button stays out of sight, its
 * list hangs below this toolbar, and the gear shows only once there is a menu to open.
 */

afterEach(() => {
  document.body.innerHTML = "";
  delete window.clay;
});

const DOC = [["a", "paragraph", "First"], ["b", "paragraph", "Second"]];

const dock = (view) => view.dom.parentElement.querySelector(".blockeditor-dock");
const gear = (view) => dock(view).querySelector(".blockeditor-tool-settings");
const wait = () => new Promise((done) => setTimeout(done, 0));

const pageMenu = () => ({ attach: jest.fn(), open: jest.fn(), close: jest.fn() });

const withPhone = async (run) => {
  const media = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === "(max-width: 560px)", media: query, addEventListener() {}, removeEventListener() {} });
  try {
    return await run();
  } finally {
    window.matchMedia = media;
  }
};

test("with no page menu the gear stays hidden", () => {
  window.clay = {};
  const view = editor(DOC);
  expect(gear(view).hidden).toBe(true);
  expect(gear(view).getAttribute("aria-label")).toBe("Document settings");
});

test("the gear hands itself to the page menu, with the toolbar as the bar the list hangs below", () => {
  const menu = pageMenu();
  window.clay = { menu };
  const view = editor(DOC);
  expect(menu.attach).toHaveBeenCalledTimes(1);
  expect(menu.attach).toHaveBeenCalledWith(gear(view), { below: dock(view) });
  expect(gear(view).hidden).toBe(false);
});

test("a menu that arrives after the toolbar takes the gear when it says it is ready", () => {
  window.clay = {};
  const view = editor(DOC);
  const menu = pageMenu();
  window.clay.menu = menu;
  document.dispatchEvent(new CustomEvent("clay:menu-ready"));
  expect(menu.attach).toHaveBeenCalledWith(gear(view), { below: dock(view) });
  expect(gear(view).hidden).toBe(false);
});

test("opening one of the toolbar's own menus closes the page menu", () => {
  const menu = pageMenu();
  window.clay = { menu };
  const view = editor(DOC);
  dock(view).querySelector(".blockeditor-tool-more").click();
  expect(menu.close).toHaveBeenCalled();
});

test("on a phone the More menu carries Document settings, which opens the page menu after the tap", async () => {
  const menu = pageMenu();
  window.clay = { menu };
  await withPhone(async () => {
    const view = editor(DOC);
    dock(view).querySelector(".blockeditor-tool-more").click();
    const list = view.dom.parentElement.querySelector(".blockeditor-menu");
    const row = [...list.querySelectorAll(".blockeditor-menu-item")].find((r) => r.querySelector(".blockeditor-menu-label").textContent === "Document settings");
    expect(row).toBeTruthy();
    row.click();
    expect(menu.open).not.toHaveBeenCalled();
    await wait();
    expect(menu.open).toHaveBeenCalledTimes(1);
  });
});

test("on a phone with no page menu, More has no Document settings", async () => {
  window.clay = {};
  await withPhone(async () => {
    const view = editor(DOC);
    dock(view).querySelector(".blockeditor-tool-more").click();
    const labels = [...view.dom.parentElement.querySelectorAll(".blockeditor-menu-label")].map((label) => label.textContent);
    expect(labels).not.toContain("Document settings");
  });
});

test("an editor that goes away gives the menu its own button back", () => {
  const menu = pageMenu();
  window.clay = { menu };
  const view = editor(DOC);
  view.destroy();
  expect(menu.attach).toHaveBeenLastCalledWith(null);
});
