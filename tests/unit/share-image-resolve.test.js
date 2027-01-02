/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs";
import { parse } from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";
import { selectAll, is } from "css-select";
import { createParse5Dom } from "../../src/share-image/parse5-dom.js";
import { resolveShareCard, findCardTemplate, bindingElements, starterTemplates } from "../../src/share-image/resolve.js";
import { STARTER_ORDER, STARTER_HTML } from "../../src/share-image/starters.js";
import { createShareRender } from "../../src/share-image/render-page.js";

/**
 * A host without a browser resolves a share card from the saved file with parse5,
 * and the editor resolves it from the live DOM. Both must reach the same plan, so
 * the conformance vectors run here through the parse5 adapter, and through real
 * browsers in tests/browser/share-image.test.js.
 */

const vectors = JSON.parse(readFileSync(new URL("../fixtures/share-image/vectors.json", import.meta.url), "utf8"));
const { parseDocument } = createParse5Dom({ parse, adapter, selectAll, is });
const options = { ...vectors.options, starterTemplate: starterTemplates(parseDocument, vectors.options.starters) };

const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
const comparable = (plan) => canon(plan.problems ? { ...plan, problems: plan.problems.map(({ i, attr, value }) => ({ i, attr, value })) } : plan);
const bindings = (template) => bindingElements(template).map((el) => ["share-image-field", "share-image-text", "share-image-count-items", "share-image-src"].map((a) => el.getAttribute(a)).join("|"));

describe("share image vectors through parse5", () => {
  it.each(vectors.cases.map((c) => [c.name, c]))("%s", (_name, c) => {
    expect(comparable(resolveShareCard(parseDocument(c.html), options))).toEqual(c.expect);
  });
});

// Bug it catches: a draft slide in front is skipped, so no reader sees it, and the link's card shows its title and picture.
it("a skipped slide gives the card neither its title nor its picture", () => {
  const slide = (words, more = "") => `<section class="slide"${more}><h1>${words}</h1><img src="/_/uploads/${words}.png"></section>`;
  const plan = resolveShareCard(parseDocument('<!doctype html><html><head><template share-image><h1 share-image-field="title"></h1><img share-image-field="image"></template></head><body><div deck><main class="deck">' + slide("Draft", ' data-skip="yes"') + slide("Plan") + "</main></div></body></html>"), options);
  expect(JSON.stringify(plan)).toContain("Plan");
  expect(JSON.stringify(plan)).toContain("/_/uploads/Plan.png");
  expect(JSON.stringify(plan)).not.toContain("Draft");
});

describe("starters", () => {
  it.each(STARTER_ORDER.map((name) => [name]))("%s binds the title on its first h1", (name) => {
    const doc = parseDocument("<!doctype html><html><head>" + STARTER_HTML[name] + "</head><body><h1>Page heading</h1></body></html>");
    const h1 = findCardTemplate(doc).content.querySelector("h1");
    expect(h1.getAttribute("share-image-field")).toBe("title");
    const plan = resolveShareCard(doc, vectors.options);
    expect(plan.starter).toBe(name);
    expect(plan.slots.find((s) => s.text === "Page heading")).toBeTruthy();
  });

  it.each(Object.keys(vectors.options.starters).map((name) => [name]))("the vectors' %s binds like the real starter", (name) => {
    const real = starterTemplates(parseDocument, STARTER_HTML)(name);
    const vector = options.starterTemplate(name);
    expect(bindings(vector)).toEqual(bindings(real));
  });
});

describe("render page", () => {
  it("imports only the stylesheets a font host serves when it cannot read them", () => {
    const unreadable = (href) => ({ href, get cssRules() { throw new Error("SecurityError"); } });
    const doc = {
      defaultView: { CSSRule: { IMPORT_RULE: 3, FONT_FACE_RULE: 5, NAMESPACE_RULE: 10, CHARSET_RULE: 2 } },
      baseURI: "https://notes.example/page.html",
      styleSheets: [unreadable("https://cdn.example/framework.css"), unreadable("https://fonts.googleapis.com/css2?family=Newsreader"), unreadable("https://fonts.bunny.net/css?family=inter")],
    };
    const render = createShareRender(doc);
    expect(render.fontFaceCss()).toBe('@import url("https://fonts.googleapis.com/css2?family=Newsreader");\n@import url("https://fonts.bunny.net/css?family=inter");');
    expect(render.collectPageCss()).not.toContain("cdn.example");
  });
});
