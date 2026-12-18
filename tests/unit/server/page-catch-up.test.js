/**
 * @jest-environment node
 */
import { catchUpFile, composePage, outsideClient, splitPage } from "../../../src/server/rooms/index.js";
import { inspectPage } from "../../../src/server/rooms/page-admission.js";
import { seedPageFromArticle } from "../../../src/page/ybind/migrate.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";

const { JSDOM } = await import("jsdom");
const createDocument = () => new JSDOM("<!doctype html><html><body></body></html>").window.document;

const ARTICLE = '<article data-blockeditor="1" data-rev="r1">\n<h1 data-id="h">Title</h1>\n<p data-id="a">Hello world</p>\n<p data-id="b">Second block</p>\n</article>';
const file = (article, head = "<title>t</title>") => `<!doctype html>\n<html><head>${head}</head><body>\n${article}\n</body></html>\n`;
const tagOf = (value) => `<script type="application/json" merge="blockeditor" clay="live" live-at="e1:3:0123abcd">${JSON.stringify(value)}</script>`;
const TAG = tagOf(seedPageFromArticle(new JSDOM(file(ARTICLE)).window.document.querySelector("article")));
const clientID = outsideClient("history-1", "file");
const catchUp = (html, tag = TAG) => catchUpFile({ tag, html, createDocument, clientID });
const textOf = (tag, id) => blocksFromYValue(inspectPage(tag).tags[0][1])[id]?.c;

test("a file with no Block editor article is left alone", () => {
  expect(catchUp("<!doctype html><html><body><p>Just a page</p></body></html>")).toEqual({ kind: "unmanaged" });
});

test("an article still being written waits instead of deleting the rest of the page", () => {
  const half = file(ARTICLE).slice(0, file(ARTICLE).indexOf('<p data-id="b">'));
  expect(catchUp(half)).toEqual({ kind: "pending", code: "unclosed-article" });
});

test("two Block editor articles wait for the file to settle", () => {
  expect(catchUp(file(ARTICLE + ARTICLE))).toEqual({ kind: "pending", code: "ambiguous-article" });
});

test("a change outside the article is unchanged for the page", () => {
  expect(catchUp(file(ARTICLE, "<title>Renamed</title><style>p { color: red }</style>"))).toEqual({ kind: "unchanged" });
});

test("an edited article comes back as a page tag the host can store and put back", () => {
  const html = file(ARTICLE.replace("Hello world", "Hello outside world"));
  const out = catchUp(html);
  expect(out.kind).toBe("edited");
  expect(out.update).toBeInstanceOf(Uint8Array);
  expect(textOf(out.tag, "a")).toBe("Hello outside world");
  expect(textOf(out.tag, "b")).toBe("Second block");
  expect(out.tag).not.toContain("live-at");
  expect(splitPage(composePage(html, { v: 1, rev: "r1", tag: out.tag })).state.tag).toBe(out.tag);
});

test("a stored state that cannot carry a history asks the host to start fresh from the file", () => {
  expect(catchUp(file(ARTICLE), tagOf({ v: 1, g: 0, y: {} }))).toEqual({ kind: "fresh", code: "empty-state" });
  expect(catchUp(file(ARTICLE), "<script>not a page tag</script>")).toEqual({ kind: "fresh", code: "invalid-state" });
});
