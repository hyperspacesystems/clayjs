/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * Composing a save of a kept file.
 *
 * A file that opts in with <html save="marked"> is saved from the bytes it already
 * holds. This module is where the two copies meet: the stored copy (S) is the file, and
 * every kept part is swapped into it from the save clone. Everything else about the save
 * is an assertion about what does NOT move \u2014 the chrome the page draws for itself, the
 * attributes a host stamped on its response, the head entries nobody touched.
 *
 * The render that follows is the ordinary source-map render, over the composed tree, and
 * it verifies against the composed tree's own serialization. So a compose that keeps
 * something the page no longer has, or loses something it gained, is caught here.
 */

import { model, pair } from "../../src/core/source-map.js";
import { composeKept, renderKept } from "../../src/source/kept-compose.js";
import { KeptSaveError } from "../../src/lib/region-policy.js";

const S = [
  "<!DOCTYPE html>",
  "<!-- kept fixture -->",
  '<html lang=en save="marked">',
  "<head><title>Groceries</title></head>",
  "<body>",
  '<header class=toolbar><span id=badge>0</span> &copy; shop</header>',
  '<ul id="items" save>',
  "  <li data-id=a>Apples</li>",
  "  <li data-id=b class='x'>Bread &mdash; fresh</li>",
  "  <li data-id=c>Cheese</li>",
  "  <li data-id=d>Dates</li>",
  "</ul>",
  "<footer>end</footer>",
  "</body>",
  "</html>",
].join("\n");

const cloneOf = (html) => new DOMParser().parseFromString(html, "text/html").documentElement;

// The bytes before the kept list and after it: what a save of a kept file must not
// move, whatever else it does.
function outside(out) {
  const open = '<ul id="items"';
  const i = S.indexOf(open);
  const j = S.indexOf("</ul>") + "</ul>".length;
  const oi = out.indexOf(open);
  const oj = out.indexOf("</ul>", oi) + "</ul>".length;
  return { before: out.slice(0, oi), after: out.slice(oj), expectedBefore: S.slice(0, i), expectedAfter: S.slice(j) };
}

describe("composeKept + renderKept", () => {
  test("edits inside the kept part are the only thing that changes", () => {
    const m = model(S);
    const clone = cloneOf(S);
    const ul = clone.querySelector("#items");
    const lis = [...ul.querySelectorAll("li")];
    lis[0].remove();
    lis[1].firstChild.data = "Bread, rye";
    ul.insertBefore(lis[3], lis[2]);
    const e = clone.ownerDocument.createElement("li");
    e.setAttribute("data-id", "e");
    e.innerHTML = "Eggs &lt;6&gt;";
    ul.append(e);
    clone.setAttribute("class", "dark");
    clone.querySelector("#badge").firstChild.data = "9";

    const { doc } = composeKept(clone, m, () => null);
    const out = renderKept(doc, m).text;

    const parts = outside(out);
    expect(parts.before).toBe(parts.expectedBefore);
    expect(parts.after).toBe(parts.expectedAfter);
    expect(out).toContain("Eggs &lt;6&gt;");
    expect(out).toContain("Bread, rye");
    expect(out).toContain("class='x'");
    expect(out).not.toContain("Apples");
    expect(out.indexOf("Dates")).toBeLessThan(out.indexOf("Cheese"));
  });

  test("an untouched page renders its own bytes back, and again", () => {
    const m = model(S);
    const out = renderKept(composeKept(cloneOf(S), m, () => null).doc, m).text;
    expect(out).toBe(S);

    const m2 = model(out);
    const again = renderKept(composeKept(cloneOf(out), m2, () => null).doc, m2).text;
    expect(again).toBe(out);
  });

  test("host attributes on the response do not reach the file", () => {
    const stamped = S.replace('<html lang=en save="marked">', '<html lang=en save="marked" documentetag="v1" sitevisibility="public">');
    const m = model(stamped);
    const out = renderKept(composeKept(cloneOf(stamped), m, () => null).doc, m).text;
    const start = out.slice(out.indexOf("<html"), out.indexOf(">", out.indexOf("<html")) + 1);
    expect(start).not.toContain("documentetag");
    expect(start).not.toContain("sitevisibility");
  });

  test("a duplicate kept id is refused", () => {
    const twice = S.replace("</ul>", '</ul>\n<ul id="items" save><li>x</li></ul>');
    const m = model(twice);
    let thrown = null;
    try { composeKept(cloneOf(twice), m, () => null); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(KeptSaveError);
    expect(thrown.code).toBe("kept-duplicate-id");
  });

  test("a marked body is refused", () => {
    const m = model(S);
    const clone = cloneOf(S);
    clone.querySelector("body").setAttribute("save", "");
    let thrown = null;
    try { composeKept(clone, m, () => null); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(KeptSaveError);
    expect(thrown.code).toBe("kept-marked-root");
  });

  test("a kept part with no id is found by location", () => {
    const idless = S.replace('<ul id="items" save>', "<ul save>");
    const m = model(idless);
    const clone = cloneOf(idless);
    const { map } = pair(clone, m);
    const locOfClone = (el) => map.get(el) ?? null;
    clone.querySelector('[data-id="b"]').firstChild.data = "Bread, rye";

    const { unmatched } = composeKept(clone, m, locOfClone);
    expect(unmatched).toEqual([]);
    const out = renderKept(composeKept(clone, m, locOfClone).doc, m).text;
    expect(out).toContain("Bread, rye");
  });

  test("a kept part the stored copy does not have is reported, not written", () => {
    const m = model(S);
    const clone = cloneOf(S);
    clone.querySelector('[data-id="b"]').firstChild.data = "Bread, rye";
    const late = clone.ownerDocument.createElement("div");
    late.id = "new";
    late.setAttribute("save", "");
    late.textContent = "x";
    clone.querySelector("footer").before(late);

    const { unmatched, doc } = composeKept(clone, m, () => null);
    expect(unmatched.length).toBe(1);
    expect(unmatched[0].id).toBe("new");
    const out = renderKept(doc, m).text;
    expect(out).toContain("Bread, rye");
    expect(out).not.toContain('id="new"');
  });

  test("a managed head entry follows the page, and nothing else does", () => {
    const m = model(S);
    const clone = cloneOf(S);
    clone.querySelector("title").textContent = "Shop";
    const out = renderKept(composeKept(clone, m, () => null).doc, m).text;

    expect(out).toContain("<title>Shop</title>");
    const open = (s) => s.split("<title>")[0] + "<title>";
    const close = (s) => s.split("</title>")[1];
    expect(close(out)).toBe(close(S));
    expect(open(out)).toBe(open(S));
  });

  test("head tags that share a managed key pair by position", () => {
    const HEAD = [
      "<!DOCTYPE html>",
      '<html lang=en save="marked">',
      "<head>",
      "<title>Groceries</title>",
      '<link rel="icon" href="a.ico">',
      '<link rel="icon" href="b.svg">',
      '<meta property="og:image" content="one.png">',
      '<meta property="og:image" content="two.png">',
      "</head>",
      "<body>",
      '<ul id="items" save><li data-id=a>Apples</li></ul>',
      "</body>",
      "</html>",
    ].join("\n");
    const clone = cloneOf(HEAD.replace('content="two.png"', 'content="three.png"'));
    const m = model(HEAD);

    const out = renderKept(composeKept(clone, m, () => null).doc, m).text;
    expect(out.match(/href="[ab]\.(ico|svg)"/g)).toEqual(['href="a.ico"', 'href="b.svg"']);
    expect(out.match(/content="(one|two|three)\.png"/g)).toEqual(['content="one.png"', 'content="three.png"']);

    let bytes = out;
    for (let i = 0; i < 3; i++) {
      const mi = model(bytes);
      bytes = renderKept(composeKept(cloneOf(bytes), mi, () => null).doc, mi).text;
    }
    expect(bytes).toBe(out);
  });

  test("a kept part the clone no longer has is reported as missing", () => {
    const stored = S.replace("<footer>end</footer>", '<aside id="notes" save>notes</aside>\n<footer>end</footer>');
    const m = model(stored);
    const { missing } = composeKept(cloneOf(S), m, () => null);
    expect(missing.map((el) => el.id)).toEqual(["notes"]);
  });

  test("the host's file id stays on the root", () => {
    const stamped = S.replace('save="marked"', 'save="marked" documentid="abc"');
    const m = model(stamped);
    const out = renderKept(composeKept(cloneOf(stamped), m, () => null).doc, m).text;
    const start = out.slice(out.indexOf("<html"), out.indexOf(">", out.indexOf("<html")) + 1);
    expect(start).toContain('documentid="abc"');

    const bare = model(S);
    const clone = cloneOf(S);
    clone.setAttribute("documentid", "xyz");
    const gained = renderKept(composeKept(clone, bare, () => null).doc, bare).text;
    const head = gained.slice(gained.indexOf("<html"), gained.indexOf(">", gained.indexOf("<html")) + 1);
    expect(head).toContain('documentid="xyz"');
  });

  test("a kept look replaces the stored block it was and the others go", () => {
    const LOOKS = [
      "<!DOCTYPE html>",
      '<html lang=en save="marked" look="look-1">',
      "<head>",
      "<title>Groceries</title>",
      '<style clay-variant="look-1" clay-variant-label="Chalk">body{color:grey}</style>',
      '<style clay-variant="look-2" clay-variant-label="Paper">body{color:black}</style>',
      '<style clay-variant="look-3" clay-variant-label="Dusk" media="not all">body{color:white}</style>',
      '<meta name="description" content="A shop">',
      "</head>",
      "<body>",
      '<ul id="items" save><li data-id=a>Apples</li></ul>',
      "</body>",
      "</html>",
    ].join("\n");

    // What keep leaves of the page: the chosen block loses clay-variant, the rest are gone.
    const clone = cloneOf(LOOKS);
    clone.setAttribute("look", "look-2");
    for (const style of [...clone.querySelectorAll("head > style")]) {
      if (style.getAttribute("clay-variant-label") === "Paper") {
        style.removeAttribute("clay-variant");
        style.removeAttribute("media");
      } else style.remove();
    }

    const m = model(LOOKS);
    const { doc } = composeKept(clone, m, () => null);

    expect([...doc.head.children].map((el) => el.localName)).toEqual(["title", "style", "meta"]);
    const paper = doc.querySelector('head > style[clay-variant-label="Paper"]');
    expect(paper.getAttribute("clay-variant")).toBeNull();
    expect(paper.textContent).toBe("body{color:black}");
    expect(doc.querySelectorAll("head > style[clay-variant]").length).toBe(0);
    expect(doc.querySelectorAll("head > style").length).toBe(1);
    expect(doc.documentElement.getAttribute("look")).toBe("look-2");

    const out = renderKept(doc, m).text;
    expect(out.match(/<style/g).length).toBe(1);
    expect(out).toContain("body{color:black}");
    expect(out).not.toContain("body{color:grey}");
    expect(out).not.toContain("body{color:white}");
  });

  test("a render that does not verify is refused, never sent", () => {
    const m = model(S);
    const { doc } = composeKept(cloneOf(S), m, () => null);
    let thrown = null;
    try { renderKept(doc, m, { corrupt: "drop-first-text" }); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(KeptSaveError);
    expect(thrown.code).toBe("kept-render-failed");
  });
});
