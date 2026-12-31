import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appFileName, documentName } from "../../src/core/download.js";
import { asAppFile, isPageName, NEW_ENDING, pageFileIn, withoutEnding } from "../../src/lib/page-name.js";
import { languageFor } from "../../src/lib/highlight-lines.js";
import { linkHref } from "../../src/plugins/blocks/image.js";
import { draftPath } from "../../src/plugins/visitor-drafts/store.js";
import slugify from "../../src/utils/slugify.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const names = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/page-names.json"), "utf8"));

test.each(Object.entries(names.pages))("%s is a page called %s", (name, stem) => {
  expect(isPageName(name)).toBe(true);
  expect(withoutEnding(name)).toBe(stem);
});

test.each(names.notPages)("%j is no page", (name) => {
  expect(isPageName(name)).toBe(false);
  expect(withoutEnding(name)).toBe(name);
});

test("the page's file in an address, with the route behind it left out", () => {
  expect(pageFileIn("/notes.hyperclay/settings")).toBe("/notes.hyperclay");
  expect(pageFileIn("/.hyperclay/versions/a.html")).toBe("/.hyperclay/versions/a.html");
  expect(pageFileIn("/pricing")).toBe(null);
  expect(draftPath("/notes.hyperclay/settings")).toBe("/notes.hyperclay");
});

test("a copy for the desktop app keeps its app ending, and any other page gets the new one", () => {
  expect(asAppFile("notes.html")).toBe("notes" + NEW_ENDING);
  expect(asAppFile("notes")).toBe("notes" + NEW_ENDING);
  expect(asAppFile("notes.htmlclay")).toBe("notes.htmlclay");
  expect(asAppFile("notes.hyperclay")).toBe("notes.hyperclay");
  expect(appFileName("/")).toBe("index" + NEW_ENDING);
  expect(appFileName("/my%20list.hyperclay")).toBe("my list.hyperclay");
  expect(documentName("/my%20list.hyperclay")).toBe("my list");
});

test("a .hyperclay page is treated as a page everywhere a name is read", () => {
  expect(slugify("My Notes.hyperclay")).toBe("my-notes.hyperclay");
  expect(languageFor("team/notes.hyperclay")).toBe("xml");
  expect(linkHref("notes.hyperclay")).toBe("notes.hyperclay");
  expect(linkHref("example.com/pricing")).toBe("https://example.com/pricing");
});

test("the endings are spelled out in one file only", () => {
  const list = /html\??\|(?:htmlclay|hyperclay)|htmlclay\|html|html\(\?:clay\)/;
  const files = readdirSync(join(ROOT, "src"), { recursive: true }).filter((file) => file.endsWith(".js") && !file.startsWith("vendor"));
  const found = files.filter((file) => list.test(readFileSync(join(ROOT, "src", file), "utf8")));
  expect(found).toEqual([join("lib", "page-name.js")]);
});
