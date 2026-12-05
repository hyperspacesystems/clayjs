import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { parseFragment, serialize, serializeOuter } from "parse5";
import { renderPageScript } from "../src/share-image/render-page.js";

const STARTERS_SOURCE = new URL("../src/share-image/starters.html", import.meta.url);
const STARTERS_TARGET = new URL("../src/share-image/starters.js", import.meta.url);
const RENDER_TARGET = new URL("../src/share-image/render-page.classic.js", import.meta.url);

function fail(message) {
  process.stderr.write("build-share-image: " + message + "\n");
  process.exit(1);
}

const order = [];
const html = {};
const inner = {};
for (const node of parseFragment(readFileSync(STARTERS_SOURCE, "utf8")).childNodes) {
  if (node.nodeName === "#text" && !node.value.trim()) continue;
  if (node.nodeName === "#comment") continue;
  if (node.nodeName !== "template") fail("only <template share-image> elements belong in starters.html, found <" + node.nodeName + ">");
  const name = node.attrs.find((a) => a.name === "share-image")?.value.trim();
  if (!name) fail("a template in starters.html has no share-image name");
  if (html[name]) fail("two starters are named " + name);
  order.push(name);
  html[name] = serializeOuter(node);
  inner[name] = serialize(node.content);
}
for (const name of ["split-folio", "leaf-frame"]) if (!html[name]) fail("the default starter " + name + " is missing");

const outputs = [
  [STARTERS_TARGET, "src/share-image/starters.js",
    "// GENERATED from src/share-image/starters.html by scripts/build-share-image.mjs. Run \u0060npm run build:share-image\u0060.\n" +
    "export const STARTER_ORDER = " + JSON.stringify(order) + ";\n" +
    "export const STARTER_HTML = " + JSON.stringify(html, null, 2) + ";\n" +
    "export const STARTER_INNER = " + JSON.stringify(inner, null, 2) + ";\n" +
    "export function defaultStarter(hasImage) {\n  return hasImage ? \"split-folio\" : \"leaf-frame\";\n}\n"],
  [RENDER_TARGET, "src/share-image/render-page.classic.js",
    "// GENERATED from src/share-image/render-page.js by scripts/build-share-image.mjs. Run \u0060npm run build:share-image\u0060.\n" +
    "// A classic script for hosts that inject text into a web view; it defines window.__shareRender.\n" +
    renderPageScript() + "\n"],
];

if (process.argv.includes("--check")) {
  const stale = outputs.filter(([url, , text]) => !existsSync(url) || readFileSync(url, "utf8") !== text).map(([, name]) => name);
  if (stale.length) fail(stale.join(" and ") + " out of date; run npm run build:share-image");
  process.exit(0);
}
for (const [url, , text] of outputs) writeFileSync(url, text);
process.stdout.write("build-share-image: wrote src/share-image/starters.js (" + order.length + " starters) and src/share-image/render-page.classic.js\n");
