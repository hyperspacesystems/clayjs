/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { model } from "../../src/core/source-map.js";
import { composeKept, renderKept } from "../../src/source/kept-compose.js";
import { MANAGED_SELECTOR, resolveRegionPolicy } from "../../src/lib/region-policy.js";
import { FIELDS, applyHead } from "../../src/plugins/menu/seo-head.js";

const SAMPLE = {
  title: "A board",
  description: "A description",
  lang: "en",
  canonical: "https://example.com/board.html",
  index: false,
  follow: false,
  ogTitle: "Shared title",
  ogDescription: "Shared description",
  ogImage: "https://example.com/share.png",
  ogImageAlt: "A share image",
  siteName: "Example",
  twitterSite: "@example",
  titleMode: "custom",
};

const cloneOf = (html) => new DOMParser().parseFromString(html, "text/html").documentElement;

const S = [
  "<!DOCTYPE html>",
  '<html lang="en" save="marked">',
  "<head><title>A</title></head>",
  '<body><main id="board" save><h3>One</h3></main></body>',
  "</html>",
].join("\n");

const compose = (stored, edit) => {
  const m = model(stored);
  const clone = cloneOf(stored);
  edit(clone);
  return renderKept(composeKept(clone, m, () => null).doc, m).text;
};

test("every head entry the settings panel writes is a managed entry", () => {
  const doc = new DOMParser().parseFromString("<html><head></head><body></body></html>", "text/html");
  for (const key of Object.keys(FIELDS)) FIELDS[key].write(doc, SAMPLE[key]);
  applyHead(doc, { ogTitle: "Shared title", ogImage: "https://x.test/a.png" }, { largeImage: true });

  const entries = [...doc.head.querySelectorAll("meta, link, title")].filter(
    (el) => !el.matches('meta[charset], meta[name="viewport"]'),
  );
  expect(entries.length).toBeGreaterThan(0);
  expect(entries).toContainEqual(expect.objectContaining({ localName: "meta" }));
  expect(entries).toContainEqual(expect.objectContaining({ localName: "link" }));
  for (const el of entries) expect(el.matches(MANAGED_SELECTOR)).toBe(true);
});

test("the clone's title and added head entries reach the file, and nothing else does", () => {
  const titled = compose(S, (clone) => {
    clone.querySelector("title").textContent = "B";
  });
  expect(titled).toContain("<title>B</title>");
  expect(titled).not.toContain("<title>A</title>");

  const classed = compose(S, (clone) => clone.setAttribute("class", "js"));
  const html = classed.slice(classed.indexOf("<html"), classed.indexOf(">", classed.indexOf("<html")) + 1);
  expect(html).not.toContain("js");

  let running = S;
  for (let i = 0; i < 3; i++) {
    running = compose(running, (clone) => {
      let meta = clone.querySelector('meta[property="og:image"]');
      if (!meta) {
        meta = clone.ownerDocument.createElement("meta");
        meta.setAttribute("property", "og:image");
        clone.querySelector("head").append(meta);
      }
      meta.setAttribute("content", `https://example.com/share-${i}.png`);
    });
    expect((running.match(/property="og:image"/g) || []).length).toBe(1);
  }
});

test("a share-image template replaces the stored og:image", () => {
  const stored = S.replace(
    "<head><title>A</title></head>",
    '<head><title>A</title><meta property="og:image" content="https://example.com/share.png"></head>',
  );
  const out = compose(stored, (clone) => {
    clone.querySelector('meta[property="og:image"]').remove();
    const template = clone.ownerDocument.createElement("template");
    template.setAttribute("share-image", "leaf-frame");
    clone.querySelector("head").append(template);
  });
  expect(out).toContain('<template share-image="leaf-frame">');
  expect(out).not.toContain("og:image");
});

test("a robots meta added in the clone reaches the file", () => {
  const out = compose(S, (clone) => {
    const meta = clone.ownerDocument.createElement("meta");
    meta.setAttribute("name", "robots");
    meta.setAttribute("content", "noindex");
    clone.querySelector("head").append(meta);
  });
  expect(out).toContain('<meta name="robots" content="noindex">');
});

test("the root's lang is an ordinary saved change and its class is not", () => {
  document.documentElement.setAttribute("save", "marked");
  try {
    expect(resolveRegionPolicy(document.documentElement, "lang").autosaveTriggered).toBe(true);
    expect(resolveRegionPolicy(document.documentElement, "class").autosaveTriggered).toBe(false);
  } finally {
    document.documentElement.removeAttribute("save");
  }
});
