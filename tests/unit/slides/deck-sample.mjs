// Samples for the codec laws (checkCodec in src/live-room/codec.js): a small deck with every kind of
// thing in it, and actions of every kind on it. Half of the typing is written against the sample's own
// text, the way a tab writes it. The other half has words around it that the paragraph never had, the
// way an edit finds it that comes late.
import { codec, marking, splitting, spotOf, typing } from "../../../src/slides/deck-codec.js";
import { tidy } from "../../../src/slides/deck-words.js";

const SLIDES = ["s1", "s2", "s3"];
const OBJS = ["o1", "o2", "o3"];
const PARAS = ["p1", "p2", "p3"];
const ROWS = ["r1", "r2"];
const COLS = ["c1", "c2"];
const PEOPLE = ["person-ada", "person-ben"];
const LOOKS = [{}, {}, { b: "" }, { i: "" }, { b: "", i: "" }, { "css:color": "var(--slide-accent)" }, { a: "https://example.com/?a=1&b=2" }, { a: "https://example.com/", "a:target": "_blank" }, { kbd: "", "css:font-size": "3cqw" }, { class: "chip" }, { class: "chip", b: "", "css:color": "red" }, { "css:background": "#F6F7F9", "css:color": "red" }];
const TEXTS = ["", "Quarterly results", "caf\u00e9 \u{1F408} na\u00efve", '</p><p data-id="p9" data-pos="1">&amp;', "</script>", "one two three one two three", "a", "a\u00a0b", "Q&A &copy; &amp", "  spaced  ", "line\tbreak", "two\u2028lines"];
const LISTS = [["ul", "<li>one</li><li>two</li>", { "@data-as-is": "" }], ["ol", "<li>one</li>", { "@class": "steps" }], ["p", 'press <kbd class="key">K</kbd>'], ["p", "a<!-- why --> b"], ["hr", null]];
const BLOCKS = [["video", ""], ["div", 'loose <img src="a.png">'], ["svg", '<path d="M0 0"/>'], ["table", '<tbody><tr><td colspan="2">1</td></tr></tbody>'], ["div", "<p>x</p><!-- c -->"], ["div", "<script>x</script><p>x</p>"], ["iframe", "<b"]];
const ATTRS = { "@class": ["obj", "obj big"], "@data-kind": ["box", "line"], "@data-step": ["1", "2"], "@title": ['a "quoted" <b> &amp;', ""], "@data-from-the-future": ["glow"] };
const CSS = { "css:background": ["var(--slide-accent)", "#F6F7F9", 'url("a;b")'], "css:opacity": ["0.5"], "css:--Tone": ["#123456"], "css:min-height": ["20%"], "css:left": ["10px"] };
const DECK = { "@data-theme": ["plain", "dark"], "@data-ratio": ["16:9", "4:3"], "css:--slide-accent": ["#1F5FBF", "#0A7F5A"] };

// Whether a cut here leaves every emoji whole.
const whole = (text, from) => !/[\udc00-\udfff]/.test(text[from] ?? "");

// The same with speaker notes: on some slides already, and new ones that come to every slide, also as a part of a step.
export function withNotes(random) {
  const made = sample(random);
  const line = (at) => ({ props: { tag: "p", pos: String(at) }, text: TEXTS[Math.floor(random() * TEXTS.length)], marks: [] });
  const notes = (ids) => ({ props: { tag: "div", pos: "~", "@data-kind": "notes", "@data-nosnippet": "", "@hidden": "" }, paras: Object.fromEntries(ids.map((id, at) => [id, line(at)])) });
  for (const slide of Object.values(made.doc.slides)) if (slide.objs && random() < 0.5) slide.objs.n1 = notes(["p1", "p2"].slice(Math.floor(random() * 3)));
  const at = () => ({ slide: SLIDES[Math.floor(random() * SLIDES.length)], obj: "n1" });
  const one = () => {
    const [place, ids] = [at(), [["p3"], ["p3", "p4"], ["p2", "p3"]][Math.floor(random() * 3)]];
    const add = { t: "add", ...place, value: notes(ids) };
    const more = [typing(add.value.paras.p3.text, 0, 0, "New ", { ...place, para: "p3", next: null }), { t: "del", ...place }, { t: "add", ...place, para: "p5", value: line(5) }][Math.floor(random() * 6)];
    return more ? { t: "batch", actions: more.t === "del" ? [more, add] : [add, more] } : add;
  };
  return { ...made, actions: [...made.actions.slice(0, 6), ...Array.from({ length: 6 }, one)] };
}

export function sample(random) {
  const chance = (p) => random() < p;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const num = () => Math.round(random() * 10000) / 100;
  const pos = () => String(Math.floor(random() * 9));
  const some = (table, p) => Object.fromEntries(Object.keys(table).filter(() => chance(p)).map((key) => [key, pick(table[key])]));
  const each = (ids, p, make) => Object.fromEntries(ids.filter(() => chance(p)).map((id) => [id, make(id)]));
  const looks = (text) => {
    const half = Math.floor(random() * (text.length + 1));
    const first = whole(text, half) ? half : 0;
    return tidy([[first, pick(LOOKS)], [text.length - first, pick(LOOKS)]]);
  };
  const words = () => {
    const text = pick(TEXTS);
    return { text, marks: chance(0.5) ? looks(text) : [] };
  };
  const above = () => (chance(0.1) ? { above: pick(["<!-- Slide 2 -->", "<!-- a > b -->\n<!---->"]) } : {});
  const para = () => {
    const [tag, html, own] = chance(0.2) ? pick(LISTS) : [pick(["p", "p", "h2"]), undefined];
    const props = { pos: pos(), tag, ...own, ...(chance(0.3) ? { "@data-step": pick(["1", "2"]) } : {}), ...above() };
    return html === undefined ? { props, ...words() } : html === null ? { props } : { props, html };
  };
  const cell = () => ({ props: { tag: pick(["td", "td", "th"]), ...(chance(0.2) ? { "css:text-align": "end" } : {}) }, ...(chance(0.15) ? { html: "<p>x</p>" } : words()) });
  const grid = (props) => {
    const cols = each(COLS, 0.8, () => ({ props: { pos: pos(), ...(chance(0.3) ? { "css:width": "30%" } : {}) } }));
    return { props, cols, rows: each(ROWS, 0.8, () => ({ props: { pos: pos(), ...(chance(0.3) ? { part: pick(["head", "foot"]) } : {}) }, cells: Object.fromEntries(Object.keys(cols).map((id) => [id, cell()])) })) };
  };
  const place = () => {
    const out = Object.fromEntries(["x", "y", "w", "h", "r"].filter(() => chance(0.8)).map((key) => [key, key === "r" ? Math.round(random() * 360) : num()]));
    return out;
  };
  const obj = () => {
    const props = { pos: pos(), ...some(ATTRS, 0.4), ...some(CSS, 0.3), ...place(), ...above() };
    if (props.x !== undefined) delete props["css:left"];
    const kind = random();
    if (kind < 0.1) return { props: { ...props, tag: "img", "@src": "a.png", "@alt": pick(TEXTS) } };
    if (kind < 0.25) return { props: { ...props, tag: "table" }, grid: grid({}) };
    if (kind < 0.35) return { props: { ...props, tag: "figure" }, grid: grid({ "@hidden": "" }), art: '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>' };
    if (kind < 0.42) return { props: { ...props, tag: pick(["h1", "p"]) }, ...words() };
    if (kind < 0.5) {
      const [tag, html] = pick(BLOCKS);
      return { props: { ...props, tag }, html };
    }
    return { props: { ...props, tag: chance(0.1) ? "aside" : "div" }, paras: each(PARAS, 0.6, para) };
  };
  const slide = () => {
    if (chance(0.1)) return { props: { pos: pos(), tag: "footer", ...above() }, html: "<p>Draft</p>" };
    return { props: { pos: pos(), "@class": "slide", ...(chance(0.3) ? { "@data-skip": "yes" } : {}), ...(chance(0.2) ? { "css:--x": "1", "css:color": "red" } : {}), ...above() }, objs: each(OBJS, 0.65, obj), rest: chance(0.2) ? "<!-- kept -->" : "" };
  };
  const doc = {
    props: { "@class": "deck", ...some(DECK, 0.7) },
    people: each(PEOPLE, 0.6, () => pick(["Ada", "Ben & co", "<i>"])),
    slides: each(SLIDES, 0.7, slide),
    rest: chance(0.2) ? "<!-- end -->\n<script>if (a < b) c()</script>" : "",
    before: chance(0.1) ? "<!-- a deck -->" : "",
    after: chance(0.2) ? "<footer>Draft</footer>" : "",
  };

  // ---- actions ----

  // An action's place: mostly something that is there, sometimes something that is not.
  const at = (map, ids) => (chance(0.85) && Object.keys(map ?? {}).length ? pick(Object.keys(map)) : pick(ids));
  const slideAt = () => ({ slide: at(doc.slides, SLIDES) });
  const objAt = (holds) => {
    const all = Object.entries(doc.slides).flatMap(([id, one]) => Object.entries(one.objs ?? {}).filter(([, thing]) => !holds || thing[holds] !== undefined).map(([key]) => ({ slide: id, obj: key })));
    return chance(0.9) && all.length ? pick(all) : { ...slideAt(), obj: pick(OBJS) };
  };
  const found = (where) => doc.slides[where.slide]?.objs?.[where.obj];
  const paraAt = () => {
    const where = objAt("paras");
    return { ...where, para: at(found(where)?.paras, PARAS) };
  };
  const cellAt = () => {
    const where = objAt("grid");
    return { ...where, row: at(found(where)?.grid?.rows, ROWS), col: at(found(where)?.grid?.cols, COLS) };
  };
  const nodeAt = (where) => {
    if (where.people) return { props: doc.people };
    if (where.slide === undefined) return doc;
    if (where.obj === undefined) return doc.slides[where.slide];
    if (where.para) return found(where)?.paras?.[where.para];
    if (where.row) return where.col ? found(where)?.grid?.rows[where.row]?.cells[where.col] : found(where)?.grid?.rows[where.row];
    return where.col ? found(where)?.grid?.cols[where.col] : found(where);
  };
  const some2 = (table, p) => Object.fromEntries(Object.entries(some(table, p)).map(([key, value]) => [key, chance(0.25) ? null : value]));
  const objProps = () => {
    const out = some2({ ...ATTRS, ...CSS }, 0.2);
    for (const key of ["x", "y", "w", "h", "r"]) if (chance(0.4)) out[key] = chance(0.15) ? null : num();
    if (chance(0.3)) out.pos = pos();
    if (chance(0.1)) out.above = pick([null, "<!-- Moved -->"]);
    if (out.x !== undefined) delete out["css:left"];
    return out;
  };
  const SETS = [
    () => [{}, some2(DECK, 0.5)],
    () => [{ people: true }, some2({ "person-ada": ["Ada", "Ada L."], "person-cy": ["Cy"] }, 0.6)],
    () => [slideAt(), { ...some2({ "@data-skip": ["yes"], "@data-layout": ["title", "blank"], "css:color": ["red"] }, 0.5), ...(chance(0.3) ? { pos: pos() } : {}) }],
    () => [objAt(), objProps()],
    () => [objAt(), objProps()],
    () => [objAt("grid"), chance(0.5) ? { art: pick(["", "<svg></svg>"]) } : objProps()],
    () => [objAt("html"), { html: pick(["", "new <i>inside</i>", "<p>a</p>"]) }],
    () => [paraAt(), { ...some2({ "@data-step": ["1", "3"], above: ["<!-- Moved -->"] }, 0.6), ...(chance(0.3) ? { tag: pick(["p", "h1"]) } : {}), ...(chance(0.3) ? { pos: pos() } : {}) }],
    () => [paraAt(), { html: pick(["", "plain", "<b>all</b> bold", "<li>one</li>"]) }],
    () => {
      const { col, ...row } = cellAt();
      return [row, { ...some2({ "@class": ["odd"], part: ["head", "foot"] }, 0.6), ...(chance(0.6) ? { pos: pos() } : {}) }];
    },
    () => {
      const { row, ...col } = cellAt();
      return [col, { ...some2({ "css:width": ["20%", "40%"] }, 0.7), ...(chance(0.5) ? { pos: pos() } : {}) }];
    },
    () => [cellAt(), { ...some2({ "css:text-align": ["end"] }, 0.6), ...(chance(0.4) ? { tag: pick(["td", "th"]) } : {}) }],
    () => [cellAt(), { html: pick(["<b>5</b>", "12", "<p>x</p>"]) }],
  ];
  const settings = () => {
    const [where, props] = pick(SETS)();
    const action = { t: "set", ...where, props };
    if (chance(0.7)) return action;
    const node = nodeAt(where);
    return { ...action, was: Object.fromEntries(Object.keys(props).map((key) => [key, chance(0.5) ? (key === "html" || key === "art" ? "" : (node?.props[key] ?? null)) : props[key]])) };
  };
  // A tab says which paragraph comes after the one it writes in. One that is not there has none to say.
  const spotIn = (where) => (where.para && nodeAt(where) ? (chance(0.8) ? spotOf(doc, where) : { ...where, next: pick([null, ...PARAS]) }) : where);
  const spot = () => {
    const there = chance(0.3) ? cellAt() : chance(0.15) ? objAt("text") : paraAt();
    const where = spotIn(there);
    const text = nodeAt(where)?.text ?? pick(TEXTS);
    const from = Math.floor(random() * (text.length + 1));
    return { where, text, from, cut: Math.floor(random() * Math.min(4, text.length - from + 1)) };
  };
  const type = () => {
    const { where, text, from, cut } = spot();
    if (chance(0.3)) return { t: "type", ...where, at: Math.floor(random() * 40), del: pick(["", "two", "zz"]), ins: pick(TEXTS), pre: pick(["", "one ", "never there"]), post: pick(["", " three", "nor this"]) };
    if (!whole(text, from) || !whole(text, from + cut)) return typing(text, 0, 0, "x", where);
    const ins = pick(TEXTS);
    const typed = typing(text, from, cut, ins, where, chance(0.3) ? looks(ins) : null);
    return chance(0.2) ? { ...typed, guard: true } : typed;
  };
  const mark = () => {
    const { where, text, from, cut } = spot();
    const wanted = pick([{ b: "" }, { b: null }, { i: "", b: null }, { "css:color": "#AA3322" }, { a: null }, { a: "https://example.org/" }]);
    if (chance(0.2)) return { t: "mark", ...where, at: from, words: "two", pre: pick(["one ", "never there"]), post: "", to: [[3, wanted]] };
    if (!whole(text, from) || !whole(text, from + cut)) return marking(text, 0, 0, wanted, where);
    const marked = marking(text, from, cut, wanted, where);
    return chance(0.3) ? { ...marked, was: cut ? [[cut, { b: "" }]] : [] } : marked;
  };
  const split = () => {
    const where = spotIn(paraAt());
    const text = nodeAt(where)?.text ?? pick(TEXTS);
    const from = Math.floor(random() * (text.length + 1));
    const action = splitting(text, whole(text, from) ? from : 0, pick(["p4", "p4", "p5", ...PARAS]), { pos: pos(), tag: pick(["p", "h2"]), ...(chance(0.3) ? { "@data-step": "2" } : {}) }, where);
    if (action.into === where.para) action.into = "p6";
    return chance(0.15) ? { ...action, back: true } : action;
  };
  const join = () => {
    const where = paraAt();
    const others = PARAS.filter((id) => id !== where.para);
    return { t: "join", ...where, from: pick(others) };
  };
  const row = () => {
    const { col, ...where } = cellAt();
    return { ...where, row: chance(0.7) ? "r3" : where.row };
  };
  const column = () => {
    const { row: gone, ...where } = cellAt();
    return { ...where, col: chance(0.7) ? "c3" : where.col };
  };
  const add = () =>
    pick([
      () => ({ t: "add", slide: pick(SLIDES), value: slide() }),
      () => ({ t: "add", ...slideAt(), obj: chance(0.5) ? "o4" : pick(OBJS), value: obj() }),
      () => ({ t: "add", ...slideAt(), obj: chance(0.5) ? "o4" : pick(OBJS), value: obj() }),
      () => ({ t: "add", ...objAt("paras"), para: chance(0.5) ? "p4" : pick(PARAS), value: para() }),
      () => ({ t: "add", ...row(), value: { props: { pos: pos() }, cells: each(COLS, 0.6, cell) } }),
      () => ({ t: "add", ...column(), value: { props: { pos: pos() }, cells: each(ROWS, 0.6, cell) } }),
    ])();
  const del = () => {
    const where = pick([slideAt, objAt, objAt, paraAt, paraAt, () => (({ col, ...rest }) => rest)(cellAt()), () => (({ row: gone, ...rest }) => rest)(cellAt())])();
    // As an undo says it: how the thing is, or how it was before a coworker changed it.
    const was = chance(0.5) ? codec.seen(doc, { t: "del", ...where }) : null;
    return { t: "del", ...where, ...(chance(0.25) ? { was: was ?? "#0000000000000000" } : {}) };
  };
  const one = () => pick([settings, settings, settings, type, type, type, mark, mark, split, split, join, add, add, del, del])();
  // Parts that cannot follow one another make no batch, so another one is drawn.
  const batch = () => {
    const made = Array.from({ length: 1 + Math.floor(random() * 3) }, () => (chance(0.5) ? settings() : one()));
    if (chance(0.3)) {
      const where = objAt("paras");
      made.push({ t: "add", ...where, para: "p7", value: { props: { pos: "5", tag: "p" }, text: "new", marks: [] } }, typing("new", 3, 0, " words", { ...where, para: "p7" }));
      if (chance(0.3)) made.push({ t: "join", ...where, para: "p7", from: pick(PARAS) });
      else if (chance(0.3)) made.push(splitting("new words", 3, "p8", { pos: "6", tag: "p" }, { ...where, para: "p7", next: null }));
    }
    const action = { t: "batch", actions: made.map((part) => (part.t === "set" && part.props.html !== undefined ? del() : part)) };
    return codec.validate(action) ? action : batch();
  };
  return { doc, record: { v: 2, doc: "doc0123456789abc", gen: "1.00000001", commit: "c<1" }, actions: Array.from({ length: 12 }, () => (chance(0.15) ? batch() : one())) };
}
