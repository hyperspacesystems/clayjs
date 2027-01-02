import { TABLE_PARTS, attributeList, colHtml, contentHtml, inOrder, objectHtml, own, paragraphHtml, peopleHtml, rowHtml, rowsOf, slideHtml, write } from "./deck-doc.js";
import { BREAK, difference } from "./deck-words.js";
import { lengthOf, lettersOf, offsetIn, pointAt, showWords } from "./paragraph.js";
import { isTable } from "./tables.js";

// Draws a deck in the page, and changes only what is different. An element whose part of the deck did not
// change is the same element afterwards, so a video plays on, a picture does not blink, and the caret of
// somebody who types stays where it is. What the editor puts on the page's own elements has a name that
// starts with "slides-", and stays.
const EDITOR = /^(?:slides-|contenteditable$|spellcheck$)/;
const ON_MAIN = /^(?:slides-|tabindex$|aria-label$)/;
const keyOf = ({ slide, obj, para = "", row = "", col = "" }) => [slide, obj, para, row, col].join("/");

//   composing()   the paragraph an input method is in the middle of a word in, which nobody may touch
export function createView(root, { composing = () => null } = {}) {
  const page = root.ownerDocument;
  // What of the deck an element shows, and the HTML in one whose inside is written whole.
  const shown = new WeakMap();
  const inner = new WeakMap();
  // The column a cell's element is in: a cell has no id in the page.
  const colOf = new WeakMap();
  // Elements the next draw has to look at again, although their part of the deck is the same.
  const stale = new WeakSet();
  let late = false;
  let rewritten = new Map();
  // Elements outside of the slides that show the paragraphs of a thing too, such as the field for a slide's
  // notes: { slide, obj } by element.
  const mirrors = new Map();

  function make(html) {
    const template = page.createElement("template");
    template.innerHTML = html;
    return template.content;
  }

  // False for an attribute that only the HTML parser takes, such as @click.
  function setAttributes(el, list, kept = EDITOR) {
    const wanted = new Map(list);
    for (const { name } of [...el.attributes]) if (!wanted.has(name) && !kept.test(name)) el.removeAttribute(name);
    try {
      for (const [name, value] of wanted) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
    } catch {
      return false;
    }
    return true;
  }

  function setInner(el, html) {
    if (inner.get(el) === html && !stale.has(el)) return;
    // What somebody typed is there already, and the caret is in it.
    if (el.innerHTML !== html) el.innerHTML = html;
    inner.set(el, html);
  }

  // ---- elements that are new, or that the file had ----

  function adoptParagraph(el, node) {
    if (node.text !== undefined) showWords(el, node);
    else inner.set(el, node.html ?? "");
    shown.set(el, node);
  }
  const nameOf = (kid) => kid.getAttribute("data-id");
  const kids = (el, name = nameOf) => new Map([...el.children].map((kid) => [name(kid), kid]));
  function adoptCell(el, node, col) {
    colOf.set(el, col);
    adoptParagraph(el, node);
  }
  function adoptRow(el, row, order) {
    order.forEach((col, at) => adoptCell(el.cells[at], row.cells[col], col));
    shown.set(el, row);
  }
  function adoptTable(el, { grid }) {
    const order = inOrder(grid.cols).map(([id]) => id);
    const cols = [...el.querySelectorAll(":scope > colgroup > col")];
    order.forEach((id, at) => shown.set(cols[at], grid.cols[id]));
    rowsOf(grid).forEach(([, row], at) => adoptRow(el.rows[at], row, order));
  }
  function adoptThing(el, node) {
    if (node.paras) {
      const has = kids(el);
      for (const [id, para] of Object.entries(node.paras)) adoptParagraph(has.get(id), para);
      shown.set(el, node);
    } else if (node.text !== undefined) adoptParagraph(el, node);
    else if (isTable(node)) {
      adoptTable(el, node);
      shown.set(el, node);
    } else {
      inner.set(el, contentHtml(node));
      shown.set(el, node);
    }
  }
  function adoptSlide(el, node) {
    const has = kids(el);
    for (const [id, thing] of Object.entries(node.objs ?? {})) adoptThing(has.get(id), thing);
    if (!node.objs) inner.set(el, node.html ?? "");
    shown.set(el, node);
  }

  // ---- changing what is there ----

  // The elements of one list, in order, each with its name, which is its data-id. Those that stay in order are
  // not moved, because a video starts again and a field loses the keys when it is.
  function list(parent, entries, { patch, html, adopt, name = nameOf }) {
    const wanted = new Set(entries.map(([id]) => id));
    const has = kids(parent, name);
    for (const [id, el] of has) if (id !== null && !wanted.has(id)) el.remove();
    let next = parent.firstElementChild;
    for (const [id, node] of entries) {
      let el = has.get(id);
      const stays = Boolean(el) && shown.get(el) === node;
      if (!el || !patch(el, id, node)) {
        const fresh = make(html(id, node)).firstElementChild;
        if (el && next === el) next = fresh;
        el?.replaceWith(fresh);
        el = fresh;
        adopt(el, node, id);
      }
      // The one before it went elsewhere, and is put there when its turn comes.
      if (stays && next !== el && next?.nextElementSibling === el) next = el;
      if (next === el) next = el.nextElementSibling;
      else parent.insertBefore(el, next);
    }
  }

  const known = (el, tag, node) => shown.get(el) === node && !stale.has(el) && el.localName === tag;
  const done = (el, node) => {
    if (late) stale.add(el);
    else stale.delete(el);
    shown.set(el, node);
    return true;
  };

  function words(el, node) {
    const was = showWords(el, node);
    if (was !== null) rewritten.set(el, [was, node.text]);
  }

  function patchParagraph(el, id, node) {
    if (known(el, node.props.tag, node)) return true;
    if (el === composing()) {
      stale.add(el);
      return (late = true);
    }
    if (el.localName !== node.props.tag || !setAttributes(el, attributeList(node.props, id))) return false;
    if (node.text !== undefined) words(el, node);
    else {
      const was = lettersOf(el);
      setInner(el, node.html ?? "");
      const now = lettersOf(el);
      if (now !== was) rewritten.set(el, [was, now]);
    }
    stale.delete(el);
    shown.set(el, node);
    return true;
  }

  function paragraphs(el, node) {
    // A browser that types leaves loose words or a <div> of its own behind at times.
    for (const kid of [...el.childNodes]) if (!kid.getAttribute?.("data-id")) kid.remove();
    list(el, inOrder(node.paras), { patch: patchParagraph, html: paragraphHtml, adopt: adoptParagraph });
  }

  // A table, cell by cell, so somebody who types in one keeps the caret while a coworker adds a row.
  function table(el, { grid }) {
    const cols = inOrder(grid.cols);
    const order = cols.map(([id]) => id);
    const tags = ["colgroup", ...TABLE_PARTS.map(([tag]) => tag)];
    const part = (tag, wanted) => {
      const has = [...el.children].find((kid) => kid.localName === tag);
      if (!wanted) has?.remove();
      if (has || !wanted) return has;
      const later = tags.slice(tags.indexOf(tag) + 1);
      return el.insertBefore(page.createElement(tag), [...el.children].find((kid) => later.includes(kid.localName)) ?? null);
    };
    const patchCol = (one, id, col) => known(one, "col", col) || (setAttributes(one, attributeList(col.props, id)) && done(one, col));
    list(part("colgroup", true), cols, { patch: patchCol, html: colHtml, adopt: (one, col) => shown.set(one, col) });
    const patchRow = (one, id, row) => {
      const stands = [...one.cells].map((cell) => colOf.get(cell)).join() === order.join();
      if (stands && known(one, "tr", row)) return true;
      if (!setAttributes(one, attributeList(row.props, id))) return false;
      for (const cell of [...one.cells]) if (!colOf.has(cell)) cell.remove();
      list(one, order.map((col) => [col, row.cells[col]]), {
        name: (cell) => colOf.get(cell),
        patch: (cell, col, node) => patchParagraph(cell, null, node),
        html: (col, node) => paragraphHtml(null, node),
        adopt: adoptCell,
      });
      return done(one, row);
    };
    for (const [tag, name] of TABLE_PARTS) {
      const rows = rowsOf(grid).filter(([, row]) => row.props.part === name);
      const into = part(tag, rows.length > 0);
      if (into) list(into, rows, { patch: patchRow, html: (id, row) => rowHtml(id, row, order), adopt: (one, row) => adoptRow(one, row, order) });
    }
  }

  function patchThing(el, id, node) {
    if (known(el, node.props.tag, node)) return true;
    if (el.localName !== node.props.tag || !setAttributes(el, attributeList(node.props, id))) return false;
    if (node.paras) paragraphs(el, node);
    else if (isTable(node)) table(el, node);
    else if (node.text === undefined) setInner(el, contentHtml(node));
    else if (el === composing()) late = true;
    else words(el, node);
    return done(el, node);
  }

  function patchSlide(el, id, node) {
    const tag = node.objs ? "section" : node.props.tag;
    if (known(el, tag, node)) return true;
    if (el.localName !== tag || !setAttributes(el, attributeList(node.props, id))) return false;
    if (node.objs) list(el, inOrder(node.objs), { patch: patchThing, html: objectHtml, adopt: adoptThing });
    else setInner(el, node.html ?? "");
    return done(el, node);
  }

  // What a mirror shows is empty while its thing is not in the deck, but for the line somebody types in.
  function reflect(host, { slide, obj }, doc) {
    const node = own(own(doc.slides, slide)?.objs, obj);
    if (!node?.paras) {
      if (shown.delete(host) || stale.delete(host)) host.replaceChildren();
    } else if (!known(host, host.localName, node)) {
      paragraphs(host, node);
      done(host, node);
    }
  }

  // The names of the people who wrote comments: clay.people looks for them in the page.
  let named = null;
  function names({ people }) {
    if (people === named) return;
    named = people;
    const had = root.querySelector(":scope > [clay-people]");
    const html = peopleHtml(people);
    if (!html) return had?.remove();
    const el = had ?? page.createElement("div");
    el.setAttribute("clay-people", "");
    el.hidden = true;
    if (el.innerHTML !== html) el.innerHTML = html;
    if (!had) main().after(el);
  }

  // ---- the caret, as a place in the deck ----

  const main = () => root.querySelector(":scope > main");
  const child = (el, id) => (id === undefined ? el : [...(el?.children ?? [])].find((kid) => kid.getAttribute("data-id") === id));
  const mirrorAt = ({ slide, obj }) => [...mirrors].find(([, place]) => place.slide === slide && place.obj === obj)?.[0];
  const cellAt = (thing, { row, col }) => {
    const line = [...(thing?.rows ?? [])].find((one) => one.getAttribute("data-id") === row);
    return [...(line?.cells ?? [])].find((cell) => colOf.get(cell) === col) ?? null;
  };
  function elementOf({ slide, obj, para, row, col }) {
    const thing = mirrorAt({ slide, obj }) ?? child(child(main(), slide), obj);
    return (row === undefined ? child(thing, para) : cellAt(thing, { row, col })) ?? null;
  }
  // The cell an element of the page is in, { slide, obj, row, col, el }, or null.
  function cellOn(node) {
    const el = (node?.nodeType === 1 ? node : node?.parentElement)?.closest("td, th");
    const col = el && colOf.get(el);
    if (col === undefined || !main()?.contains(el)) return null;
    const thing = el.closest("table");
    return { slide: thing.parentElement.getAttribute("data-id"), obj: thing.getAttribute("data-id"), row: el.parentElement.getAttribute("data-id"), col, el };
  }

  // { slide, obj, para, at } for a place in the page, or null outside of words. A heading straight in a
  // slide has no para.
  function where(node, offset) {
    const cell = cellOn(node);
    if (cell) {
      const { el, ...place } = cell;
      return shown.get(el)?.text === undefined ? null : { ...place, at: offsetIn(el, node, offset) };
    }
    const mirror = [...mirrors.keys()].find((host) => host.contains(node));
    if (!node || !(mirror || main()?.contains(node))) return null;
    const path = [];
    for (let el = node.nodeType === 1 ? node : node.parentElement; el !== (mirror ?? main()); el = el.parentElement) path.unshift(el);
    const [section, thing, para] = mirror ? [null, mirror, ...path] : path;
    if (!thing) return null;
    const base = mirrors.get(mirror) ?? { slide: section.getAttribute("data-id"), obj: thing.getAttribute("data-id") };
    const holds = shown.get(thing);
    if (!holds?.paras) return holds?.text === undefined ? null : { ...base, at: offsetIn(thing, node, offset) };
    // Select all, and some clicks, give a place between two paragraphs.
    const beside = para ? null : ([...thing.childNodes].slice(offset).find((one) => one.nodeType === 1) ?? null);
    const el = para ?? beside ?? thing.lastElementChild;
    if (!el?.getAttribute("data-id")) return null;
    return { ...base, para: el.getAttribute("data-id"), at: para ? offsetIn(el, node, offset) : beside ? 0 : (shown.get(el)?.text?.length ?? lengthOf(el)) };
  }

  function caret() {
    const selection = page.getSelection();
    const anchor = where(selection?.anchorNode, selection?.anchorOffset);
    const focus = where(selection?.focusNode, selection?.focusOffset);
    return anchor && focus && { anchor, focus };
  }

  function select({ anchor, focus = anchor }) {
    const [from, to] = [anchor, focus].map((one) => {
      const el = elementOf(one);
      return el && pointAt(el, one.at);
    });
    if (from && to) page.getSelection().setBaseAndExtent(...from, ...to);
  }

  // Where a place is after somebody else changed the words around it. What they type right at the caret
  // goes behind it.
  function after(place) {
    const change = rewritten.get(elementOf(place));
    if (!change) return place;
    // A line, or a point of a list, that is there as it was takes the caret along.
    const [was, now] = change.map((text) => text.split(BREAK));
    const line = change[0].slice(0, place.at).split(BREAK).length - 1;
    const most = Math.min(was.length, now.length);
    let head = 0;
    while (head < most && was[head] === now[head]) head++;
    if (line < head) return place;
    let tail = 0;
    while (tail < most - head && was.at(-1 - tail) === now.at(-1 - tail)) tail++;
    if (line >= was.length - tail) return { ...place, at: place.at + change[1].length - change[0].length };
    const { at, length, ins } = difference(...change);
    if (place.at <= at) return place;
    return { ...place, at: place.at >= at + length ? place.at + ins.length - length : at };
  }
  const samePoint = (a, b) => keyOf(a) === keyOf(b) && a.at === b.at;

  return {
    elementOf,
    cellOn,
    where,
    caret,
    select,
    main,

    // The page as the file had it, or as something else than this view left it.
    start(doc) {
      const wanted = make(write(doc, null));
      if (!main()?.isEqualNode(wanted.querySelector("main"))) {
        for (const node of [...root.childNodes]) if (!node.hasAttribute?.("slides-own")) node.remove();
        root.prepend(wanted);
      }
      const has = kids(main());
      for (const [id, slide] of Object.entries(doc.slides)) adoptSlide(has.get(id), slide);
      named = null;
      names(doc);
      for (const [host, place] of [...mirrors]) this.mirror(host, place, doc);
    },

    // Shows the paragraphs of a thing in an element outside of the slides as well, or no longer (null).
    mirror(host, place, doc) {
      mirrors.delete(host);
      shown.delete(host);
      host.replaceChildren();
      if (!place) return;
      mirrors.set(host, { slide: place.slide, obj: place.obj });
      late = false;
      reflect(host, place, doc);
    },

    // The page as the deck is now. to is where the caret goes; without it, the caret stays where it was.
    draw(doc, { to = null } = {}) {
      const held = to ? null : caret();
      const focused = page.activeElement;
      const had = main().contains(focused);
      late = false;
      rewritten = new Map();
      setAttributes(main(), attributeList(doc.props), ON_MAIN);
      list(main(), inOrder(doc.slides), { patch: patchSlide, html: slideHtml, adopt: adoptSlide });
      names(doc);
      for (const [host, place] of mirrors) reflect(host, place, doc);
      if (had && focused.isConnected && page.activeElement !== focused) focused.focus({ preventScroll: true });
      if (to) return select(to);
      if (!held) return;
      const [anchor, focus] = [after(held.anchor), after(held.focus)];
      const now = caret();
      // Before the first point of a list is the same number as its start, but what is typed there is in no point.
      const isNew = [anchor, focus].some((one) => rewritten.has(elementOf(one)));
      if (!now || isNew || !samePoint(now.anchor, anchor) || !samePoint(now.focus, focus)) select({ anchor, focus });
    },

    // The browser changed what is in this element, and the deck did not: the next draw looks at it again.
    forget(el) {
      for (let one = el; one && one !== root; one = one.parentElement) stale.add(one);
      for (const one of el.querySelectorAll("*")) stale.add(one);
    },

    // Takes back what a drag showed.
    restore({ slide, obj }, doc) {
      const el = elementOf({ slide, obj });
      const node = doc.slides[slide]?.objs?.[obj];
      if (el && node) setAttributes(el, attributeList(node.props, obj));
    },
  };
}
