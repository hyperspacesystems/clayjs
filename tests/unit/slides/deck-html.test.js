// The deck's own HTML reader (src/slides/deck-html.js) against the browser's: decks are written by
// people, by AI and by other programs, and every tab and every host has to read the same deck.
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { NAMES, declarations, decode, encodeAttribute, encodeText, nodes, whole } from "../../../src/slides/deck-html.js";

const window_ = seedWindowHelpers.seedWindow({ name: "deck html reader", full: 6000, routine: 300 });

function randomOf(seed) {
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) random();
  return { random, chance: (p) => random() < p, pick: (list) => list[Math.floor(random() * list.length)], many: (max, make) => Array.from({ length: Math.floor(random() * (max + 1)) }, make) };
}

// ---- both readers' answers in one form ----

const RAW = /^(?:script|style)$/;
const joined = (parts) => {
  const out = [];
  for (const part of parts) if (typeof part === "string" && typeof out.at(-1) === "string") out[out.length - 1] += part;
  else out.push(part);
  return out.filter((part) => part !== "");
};
// The inside of a drawing is one piece here, so only its element is compared.
const mine = (html) => joined(nodes(html).filter((node) => node.type !== "aside").map((node) => (node.type === "text" ? decode(node.raw) : [node.tag, Object.fromEntries(node.attrs), node.tag === "svg" ? [] : RAW.test(node.tag) ? [node.inner] : node.tag === "textarea" ? joined([decode(node.inner)]) : mine(node.inner)])));
const browsers = (el) => joined([...el.childNodes].filter((node) => node.nodeType !== 8).map((node) => (node.nodeType === 3 ? node.data : [node.localName, Object.fromEntries([...node.attributes].map((attr) => [attr.name.toLowerCase(), attr.value])), node.localName === "svg" ? [] : browsers(node)])));
const inBrowser = (html) => {
  const el = document.createElement("section");
  el.innerHTML = html;
  return el;
};

// ---- HTML the way people write it: end tags left out where they may be, any case, any quotes ----

const TEXTS = ["Q3 results", "a &amp; b", "AT&T", "x < y", "&copy 2026", "&copy; 2026", "caf\u00e9 \u{1F408}", "&#8217;s", "&nbsp;", "&hellip;", "1 &lt; 2 &gt; 0", "tea & cake", " "];
const VALUES = ["a", "one two", "a&b=1", "?a=1&copy=2", "?a=1&amp;b=2", "it's", "x>y", "", "&quot;q&quot;", "5%"];
function writer({ chance, pick, many }) {
  const tag = (name) => (chance(0.1) ? name.toUpperCase() : name);
  const attr = () => {
    const [name, value] = [pick(["class", "data-x", "title", "Hidden", "style"]), pick(VALUES)];
    if (chance(0.15)) return " " + name;
    if (chance(0.2) && /^[^\s"'<>=]+$/.test(value)) return " " + name + "=" + value;
    return " " + name + pick(["=", "=", " = "]) + (value.includes("'") || chance(0.7) ? '"' + value + '"' : "'" + value + "'");
  };
  const start = (name) => "<" + tag(name) + many(2, attr).join("") + pick(["", "", " "]) + ">";
  const end = (name) => "</" + tag(name) + pick(["", "", " "]) + ">";
  const el = (name, inside) => start(name) + inside + end(name);
  const aside = () => pick(["", "", "", "<!-- a > b -->", "<!---->"]);
  const inline = (depth) => many(3, () => {
    const kind = pick(["text", "text", "text", "b", "i", "span", "a", "code", "br", "img", "svg", "button"]);
    if (kind === "text" || depth > 3) return pick(TEXTS);
    if (kind === "br" || kind === "img") return start(kind).replace(/ ?>$/, pick([">", " />"]));
    if (kind === "svg") return "<svg viewBox='0 0 1 1'><g><path d=\"M0 0\"/><circle r='1'></circle></g></svg>";
    // A link in a link and a button in a button are the two that end each other.
    return el(kind, (kind === "a" || kind === "button" ? pick(TEXTS) : inline(depth + 1)) + aside());
  }).join("");
  // Siblings in a list, where an end tag can be left out when nothing but the next one follows.
  const list = (names, make, least = 1) => Array.from({ length: least + (chance(0.5) ? 1 : 0) }, () => {
    const name = pick(names);
    return start(name) + make(name) + (chance(0.4) ? "" : end(name) + pick(["", "\n"]));
  }).join("");
  const blocks = (depth) => many(3, () => {
    const kind = pick(["p", "p", "h", "div", "div", "ul", "dl", "table", "section", "blockquote", "pre", "script", "textarea", "select"]);
    if (kind === "h") {
      const name = pick(["h1", "h2", "h6"]);
      return el(name, inline(1));
    }
    if (kind === "p") return chance(0.3) ? start("p") + inline(1) + pick(["<hr>", "<ul></ul>", "<div>x</div>", "<h2>y</h2>"]) : el("p", inline(1));
    if (kind === "script") return pick(["<script>if (a < b) '</p>'</script>", "<style>p > b { content: '</div>' }</style>"]);
    if (kind === "textarea") return "<textarea></div> &amp; <b></textarea>";
    if (kind === "select") return el("select", list(["option"], () => pick(["one", "two"])));
    if (kind === "pre") return el("pre", "x" + inline(2));
    if (depth > 2) return el("div", inline(1));
    if (kind === "ul") return el(pick(["ul", "ol"]), list(["li"], () => (chance(0.5) ? inline(1) : blocks(depth + 1))));
    if (kind === "dl") return el("dl", list(["dt", "dd"], () => inline(1)));
    if (kind === "table") {
      const rows = () => list(["tr"], () => list(["td", "th"], () => (chance(0.7) ? inline(1) : blocks(depth + 1))));
      return el("table", (chance(0.3) ? "<caption>c</caption>" : "") + (chance(0.4) ? "<colgroup><col><col></colgroup>" : "") + (chance(0.3) ? start("thead") + rows() + (chance(0.5) ? "" : end("thead")) : "") + start("tbody") + rows() + (chance(0.5) ? "" : end("tbody")));
    }
    return el(kind, blocks(depth + 1) + aside() + pick(["", "", "loose text"]));
  }).join(pick(["", "\n", "\n  "]));
  return blocks(0);
}

// Bug it catches: a tag somebody left open, or an attribute with odd quotes, that ends in another
// place here than on the screen, so the editor and the page show two different decks.
test("HTML that a person wrote reads the same here as in the browser, and with every tag closed it is kept letter for letter", () => {
  let tags = 0;
  for (const html of ["<p><a href=x>One <a href=y>Two</a> three", "<button>Yes<button>No</button>", "<h1>One</h2>two", "<ul><li>One</li></ul></li>x", "a</br>b"]) expect(mine(html)).toEqual(browsers(inBrowser(html)));
  // A row that a script clones, in a cell: its own cell is left open.
  expect(nodes("<div><table><tr><td><template><td>x</template></td></tr></table></div><p>after</p>").map((node) => node.tag)).toEqual(["div", "p"]);
  for (const seed of window_.seeds) {
    const html = writer(randomOf(seed));
    const wanted = browsers(inBrowser(html));
    tags += inBrowser(html).querySelectorAll("*").length;
    expect({ seed, html, read: mine(html) }).toEqual({ seed, html, read: wanted });
    expect({ seed, html, read: browsers(inBrowser(whole(html))) }).toEqual({ seed, html, read: wanted });
    const kept = inBrowser(html).innerHTML;
    expect({ seed, kept: whole(kept) }).toEqual({ seed, kept });
  }
  expect(tags).toBeGreaterThan(window_.seeds.length);
});

// Bug it catches: a <button> or an <svg> somebody forgot to close, and every slide after it is read as a
// part of that one, so the first save puts them inside it.
test("a slip in one slide takes in no other slide that a browser keeps apart", () => {
  const NAMES_ = "div p button h1 h2 h3 a b span i svg path g title foreignObject ul li table tr td form label figure video details summary pre textarea em font math mi blockquote".split(" ");
  const SLIPS = ["<button>Next", "<svg><path>", "<h2>Plan</h3>", "<td>x", "<svg><mi>", "<math><title>", "<svg><math><foreignObject>", "<math><font><textarea>", "<svg><font color=red><textarea>", "<table>x<table>"];
  for (const seed of [...SLIPS.keys()].map((at) => -1 - at).concat(window_.seeds)) {
    const { chance, pick, many } = randomOf(seed + 4242);
    const slip = SLIPS[-1 - seed] ?? many(3, () => (chance(0.6) ? "<" + pick(NAMES_) + ">" : chance(0.6) ? "</" + pick(NAMES_) + ">" : "x")).join("");
    const html = "<main><section>one</section><section><div>" + slip + "</div></section><section>three</section></main>";
    const wanted = inBrowser(html).querySelectorAll("main > section").length;
    expect({ seed, html, slides: nodes(nodes(html)[0].inner).filter((node) => node.tag === "section").length }).toEqual({ seed, html, slides: wanted });
  }
});

// Bug it catches: a piece of broken HTML that the deck keeps as it is, and that ends the slide around
// it, so everything after it moves out of its slide on the next save.
test("no piece of HTML, however broken, reaches out of the element it is in", () => {
  const TAGS = ["p", "div", "b", "span", "ul", "li", "h1", "h2", "svg", "path", "br", "img", "a", "dl", "dd", "section", "figure", "button", "blockquote", "table", "tbody", "tr", "td"];
  const ODD = ["text", "<", "</", "<!", "<!--", "<!-->", "<!--->", "--!>", "<?x", "<b", "<a href='", '<a href="x">', "</section", "</section>", "</main >", "<script>", "</script>", "<style></p>", "<textarea>", "<title>", "<x-y a='>'>", "</x-y>", "<br/>", "<div/>", "<path/>", "&", "&lt", "</</b>", "<</b>"];
  const known = ["<button><b><tbody></button>", "<svg><tr><h2><li>", "<svg><a><title><dd></svg>", "<dd><p><tbody><dd>x", "<b><p></b>x</p>", "<<b>/section>", "<</b>/section>", "<script><!--<script>x</script>", "<script><!--<script>x", "<script><!--><script></script><textarea>"];
  for (const seed of [...known.keys()].map((at) => -1 - at).concat(window_.seeds)) {
    const { chance, pick, many } = randomOf(seed + 77777);
    const html = known[-1 - seed] ?? many(9, () => (chance(0.4) ? "<" + pick(TAGS) + ">" : chance(0.6) ? "</" + pick(TAGS) + ">" : pick(ODD))).join("");
    const piece = whole(html);
    expect({ seed, html, piece: whole(piece) }).toEqual({ seed, html, piece });
    const read = nodes("<main><section>" + piece + "</section><i>after</i></main>");
    const inner = nodes(read[0].inner);
    expect({ seed, html, here: [read.length, inner.length, inner[0].inner, inner[1]?.inner] }).toEqual({ seed, html, here: [1, 2, piece, "after"] });
    // A browser moves what stands in a table outside of its cells to before the table, and it makes
    // a formatting tag that was open go on after its parent. Neither can be in a piece that is closed.
    const main = inBrowser("<main><section>" + piece + "</section><i>after</i></main>").firstChild;
    expect({ seed, html, piece, browser: [main.children.length, main.lastChild.textContent] }).toEqual({ seed, html, piece, browser: [2, "after"] });
  }
});

// Bug it catches: a name such as &rsquo; read as six letters, or a link's ?a=1&copy=2 read as a
// copyright sign, so words and addresses change by being opened.
test("a character written as a reference is the character the browser shows, and one with an unknown name is written back as it was", () => {
  const pieces = [...[...NAMES.keys()].flatMap((name) => ["&" + name + ";", "&" + name, "&" + name + "x", "&" + name + "=1"]), "&#65;", "&#65", "&#x41;", "&#X1f600;", "&#128;", "&#x9f;", "&#0;", "&#xD800;", "&#x110000;", "&#;", "&;", "&", "& ", "&&amp;", "&amp;amp;"].filter((piece) => !/^&[a-zA-Z0-9]+;$/.test(piece) || NAMES.has(piece.slice(1, -1)));
  expect(pieces.length).toBeGreaterThan(900);
  const text = (piece) => inBrowser(piece).textContent;
  const attribute = (piece) => inBrowser('<a title="' + piece + '"></a>').firstChild.title;
  expect(pieces.filter((piece) => decode(piece) !== text(piece))).toEqual([]);
  expect(pieces.filter((piece) => decode(piece, true) !== attribute(piece))).toEqual([]);
  expect(pieces.filter((piece) => text(encodeText(decode(piece))) !== text(piece) || attribute(encodeAttribute(decode(piece, true))) !== attribute(piece))).toEqual([]);
  for (const piece of ["&zopf;", "&NotEqualTilde;", "&nosuchname;"]) {
    expect(encodeText(decode(piece))).toBe(piece);
    expect(encodeAttribute(decode(piece, true))).toBe(piece);
  }
});

// Bug it catches: a picture kept in a style (its address holds a semicolon) cut in two, or a broken
// declaration taking the ones after it along.
test("a style is read as its declarations", () => {
  expect(declarations("left: 5% ; TOP:6%;background:url(data:image/png;base64,AA==) , url(\"a;b\");--Tone: { a;b };")).toEqual([["left", "5%"], ["top", "6%"], ["background", 'url(data:image/png;base64,AA==) , url("a;b")'], ["--Tone", "{ a;b }"]]);
  expect(declarations("color:red;;width;:5px;/* a;b:c */ height:1px; font: 'x")).toEqual([["color", "red"], ["height", "1px"]]);
});
