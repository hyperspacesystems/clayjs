#!/usr/bin/env node
// Refuses a release or deploy while a "COPY: " placeholder waits in src/: a
// sentence a developer or a person reads is written in a copy pass, and a
// marker left in would print "COPY:" in every console. Only string literals
// count, as in htmlclay's scripts/check-copy-markers.sh: the marker right after
// a quote, a backtick, an HTML tag's >, or a \n inside a string.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const marker = /(["'`>]|\\n)\[?COPY: /;
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : /\.(m?js|html|css)$/.test(entry.name) ? [join(dir, entry.name)] : []);
const found = [];
for (const file of walk(join(root, "src"))) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (marker.test(line)) found.push(`${relative(root, file)}:${i + 1}`);
  });
}
if (found.length > 0) {
  console.error(`check-copy-markers: ${found.length} "COPY: " placeholder(s) still wait for their copy:`);
  for (const at of found) console.error(`  ${at}`);
  process.exit(1);
}
console.log('check-copy-markers: no "COPY: " placeholders in src/');
