/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { model } from "../../src/core/source-map.js";
import { composeKept, renderKept } from "../../src/source/kept-compose.js";

const OLD = '{"cards":{}}';
const NEW = '{"cards":{"c1":{"title":"x"}}}';

const S = [
  "<!DOCTYPE html>",
  '<html save="marked">',
  "<head><title>Notes</title></head>",
  "<body>",
  '<header><span id="chip">all</span></header>',
  '<main save id="notes"><h3>One</h3></main>',
  `<script type="application/json" merge="board" clay="live">${OLD}</script>`,
  "</body>",
  "</html>",
].join("\n");

const cloneOf = (html) => new DOMParser().parseFromString(html, "text/html").documentElement;

test("a live store's new text is the only thing the save changes", () => {
  const m = model(S);
  const clone = cloneOf(S);
  const store = clone.querySelector('script[merge="board"]');
  store.textContent = NEW;
  const out = renderKept(composeKept(clone, m, () => null).doc, m).text;
  expect(out).toBe(S.replace(OLD, NEW));
});
