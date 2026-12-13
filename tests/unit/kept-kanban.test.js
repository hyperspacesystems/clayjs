/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/kanban.html"}
 */

/**
 * A real kept file, saved.
 *
 * tests/fixtures/kept/kanban.html is the kanban app as a file that says
 * <html save="marked">: 302 KB of markup whose board, board data, people and menu
 * carry `save`, and whose top bar, filter panel, stylesheets and faces do not.
 *
 * The cases below are the whole claim of kept mode on that file, in order: opening
 * and saving changes nothing; churn outside the kept parts never reaches the file;
 * an edit inside one reaches the file and nothing else moves; a removed suggestion
 * and an added person are saved like any other edit; and a rename of the page's
 * title, which lives in the head rather than in a kept part, still follows the page.
 */

import { readFileSync } from "node:fs";
import { jest } from "@jest/globals";

const SRC = readFileSync(new URL("../fixtures/kept/kanban.html", import.meta.url), "utf8");

let snapshot, session;

// The page this tab opened: the fixture's <html> tree, and the doctype and comments the
// file carries around it, which the source map checks the stored copy against.
function seedDocument(html = SRC) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const root = document.importNode(parsed.documentElement, true);
  document.replaceChild(root, document.documentElement);
  for (const node of [...document.childNodes]) if (node.nodeType !== 1) node.remove();
  for (const node of [...parsed.childNodes]) {
    if (node.nodeType !== 1) document.insertBefore(document.importNode(node, true), root);
  }
}

function sourceResponse(html) {
  return {
    ok: true,
    status: 200,
    redirected: false,
    type: "basic",
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? "text/html" : name.toLowerCase() === "etag" ? '"v1"' : null),
    },
    text: async () => html,
  };
}

beforeAll(async () => {
  window.clayEditMode = true;
  seedDocument();
  global.fetch = jest.fn(async () => sourceResponse(SRC));
  snapshot = await import("../../src/core/snapshot.js");
  session = await import("../../src/source/session.js");
  await session.start();
  expect(session.installed()).toBe(true);
});

afterAll(() => {
  snapshot.setSaveRenderer(null);
});

// The fixture's own bytes for one element, found by its opening markup: jsdom writes
// empty attributes back as name="" and the file writes them bare, so the live node's
// serialization is not the file's.
function written(el, opening) {
  const start = SRC.indexOf(opening);
  const end = SRC.indexOf(`</${el.localName}>`, start) + el.localName.length + 3;
  return SRC.slice(start, end);
}

const raw = () => snapshot.captureForSaveAndComparison({ forRequest: true, emitForSync: false }).forSave;

// Every render is timed and logged: a kept save of this file is meant to be cheap, and
// the number is the evidence.
let renders = 0;
function save(what) {
  const start = Date.now();
  const out = raw();
  const ms = Date.now() - start;
  renders++;
  console.log(`kept save #${renders} (${what}): ${ms} ms, ${out.length} bytes`);
  return out;
}

test("opening and saving the file returns its own bytes, and again", () => {
  expect(save("untouched")).toBe(SRC);
  expect(save("untouched, again")).toBe(SRC);
});

test("churn outside the kept parts never reaches the file", () => {
  const chip = document.querySelector("#save-chip > span");
  const style = document.querySelector("style#filter-style");
  const faces = document.querySelector("#faces");
  const app = document.querySelector(".board-app");
  const before = { chip: chip.firstChild.data, style: style.textContent };
  const child = document.createElement("span");
  child.textContent = "Dana";

  chip.firstChild.data = "Saved";
  style.textContent = ".card{display:none}";
  faces.append(child);
  app.setAttribute("data-state", "churn");

  try {
    expect(save("churn outside the kept parts")).toBe(SRC);
  } finally {
    chip.firstChild.data = before.chip;
    style.textContent = before.style;
    child.remove();
    app.removeAttribute("data-state");
  }
});

test("a card rename saves that title and nothing else", () => {
  const title = document.querySelector("h3.card-title");
  const before = title.firstChild.data;
  const markup = written(title, "<h3 class=\"card-title\"");
  title.firstChild.data = "Referral program for later users";

  try {
    const out = save("one card renamed");
    expect(out).toBe(SRC.replace(markup, markup.replace(before, "Referral program for later users")));
    expect(out).toContain(">Referral program for later users</h3>");
  } finally {
    title.firstChild.data = before;
  }
});

test("removing a suggestion saves it removed", () => {
  const link = document.querySelector('a[data-id="appreciation"]');
  const parent = link.parentElement;
  const next = link.nextSibling;
  const expected = SRC.replace(written(link, '<a data-id="appreciation"'), "");
  link.remove();

  try {
    const out = save("a suggestion removed");
    expect(out).not.toContain('data-id="appreciation"');
    expect(out).toBe(expected);
  } finally {
    parent.insertBefore(link, next);
  }
});

test("adding a person saves the person", () => {
  const people = document.querySelector("[clay-people]");
  const person = document.createElement("data");
  person.setAttribute("value", "p-test");
  person.textContent = "Test Person";
  people.append(person);

  try {
    const out = save("a person added");
    expect(out).toContain('<data value="p-test">Test Person</data>');
    const at = out.search(/<div save[^>]*\bclay-people\b/);
    const region = out.slice(at, out.indexOf("</div>", at));
    expect(region).toContain('<data value="p-test">Test Person</data>');
  } finally {
    person.remove();
  }
});

test("a renamed page title follows the page", () => {
  const before = document.title;
  document.title = "Ship the board";

  try {
    const out = save("the page title renamed");
    expect(out).toContain("<title>Ship the board</title>");
    expect(out).toBe(SRC.replace("<title>Launch Plan · Kanban</title>", "<title>Ship the board</title>"));
  } finally {
    document.title = before;
  }
});

describe("a menu list that is not a kept part", () => {
  const FIXTURE = SRC.replace('<div id="menu-items" save hidden>', '<div id="menu-items" hidden>');
  let ownSnapshot, ownSession;

  beforeAll(async () => {
    jest.resetModules();
    window.clayEditMode = true;
    seedDocument(FIXTURE);
    global.fetch = jest.fn(async () => sourceResponse(FIXTURE));
    ownSnapshot = await import("../../src/core/snapshot.js");
    ownSession = await import("../../src/source/session.js");
    await ownSession.start();
    expect(ownSession.installed()).toBe(true);
  });

  afterAll(() => ownSnapshot.setSaveRenderer(null));

  test("a removed suggestion comes back, because the list is not saved", () => {
    expect(FIXTURE).not.toBe(SRC);
    expect(FIXTURE).not.toContain('<div id="menu-items" save hidden>');
    document.querySelector('a[data-id="appreciation"]').remove();
    const out = ownSnapshot.captureForSaveAndComparison({ forRequest: true, emitForSync: false }).forSave;
    expect(out).toBe(FIXTURE);
    expect(out).toContain('data-id="appreciation"');
  });
});
