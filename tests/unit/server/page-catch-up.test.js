/**
 * @jest-environment node
 */
import { articleEditedByHand, catchUpFile, composePage, foldFile, outsideClient, splitPage } from "../../../src/server/rooms/index.js";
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

const articleOf = (html) => new JSDOM(html).window.document.querySelector("article");

test("an outside edit comes back as the file a save of the new page state writes, ids stamped", () => {
  const html = file(ARTICLE.replace('<p data-id="b">Second block</p>', '<p data-id="b">Second block</p>\n<p>Agent line</p>'));
  const out = catchUp(html);
  expect(out.kind).toBe("edited");
  const saved = articleOf(out.html);
  const added = [...saved.querySelectorAll("p")].find((p) => p.textContent === "Agent line");
  const id = added.getAttribute("data-id");
  expect(id).toBeTruthy();
  expect(textOf(out.tag, id)).toBe("Agent line");
  expect(saved.getAttribute("data-rev")).not.toBe("r1");
  expect(out.html.slice(0, out.html.indexOf("<article"))).toBe(html.slice(0, html.indexOf("<article")));
  expect(new JSDOM(out.html).window.document.querySelector("article").outerHTML).toBe(saved.outerHTML);
  expect(catchUp(out.html, out.tag)).toEqual({ kind: "unchanged" });
});

test("a checkout of a file the page saved comes back byte for byte, with the later edit taken out", () => {
  const first = catchUp(file(ARTICLE.replace("Hello world", "Hello saved world")));
  const later = catchUp(first.html.replace("Second block", "Second block, edited later"), first.tag);
  expect(textOf(later.tag, "b")).toBe("Second block, edited later");
  const rollback = catchUp(first.html, later.tag);
  expect(rollback.kind).toBe("edited");
  expect(rollback.html).toBe(first.html);
  expect(textOf(rollback.tag, "b")).toBe("Second block");
  expect(textOf(rollback.tag, "a")).toBe("Hello saved world");
});

// The rollback fixture is serialized by a document, as a tab's save writes it, not by the
// converter, so the test fails if the converter writes the article differently.
test("a checkout of a tab-saved file with a non-breaking space comes back byte for byte", () => {
  const first = catchUp(file(ARTICLE.replace("Hello world", "Hello\u00a0saved world")));
  const from = first.html.indexOf("<article"), to = first.html.indexOf("</article>") + "</article>".length;
  const tabSaved = first.html.slice(0, from) + articleOf(first.html).outerHTML + first.html.slice(to);
  expect(tabSaved).toContain("&nbsp;");
  const later = catchUp(tabSaved.replace("Second block", "Second block, edited later"), first.tag);
  const rollback = catchUp(tabSaved, later.tag);
  expect(rollback.kind).toBe("edited");
  expect(rollback.html).toBe(tabSaved);
});

test("a file an editor saved reads as untouched, and a hand edit of its article does not", () => {
  const saved = catchUp(file(ARTICLE.replace("Hello world", "Hello saved world"))).html;
  expect(articleEditedByHand(saved, createDocument)).toBe(false);
  expect(articleEditedByHand(saved.replace("Second block", "Second block, by hand"), createDocument)).toBe(true);
  expect(articleEditedByHand("<!doctype html><p>no article</p>", createDocument)).toBe(false);
});

test("a long stored history folds into a tag of the same page in a new generation", () => {
  let tag = TAG;
  for (let i = 0; i < 30; i++) tag = catchUp(file(ARTICLE.replace("Hello world", `Hello world ${i}`)), tag).tag;
  const stamped = tagOf(inspectPage(tag).tags[0][1]);
  const out = foldFile({ tag: stamped, minBytes: 0 });
  expect(out.kind).toBe("folded");
  expect(out.after).toBeLessThan(out.before / 2);
  expect(out.tag).not.toContain("live-at");
  expect(inspectPage(out.tag).tags[0][1].g).toBe(1);
  expect(blocksFromYValue(inspectPage(out.tag).tags[0][1])).toEqual(blocksFromYValue(inspectPage(tag).tags[0][1]));
  expect(foldFile({ tag: stamped })).toEqual({ kind: "unchanged", code: "small" });
  expect(foldFile({ tag: "<script>not a page tag</script>", minBytes: 0 })).toEqual({ kind: "unchanged", code: "invalid-state" });
});
