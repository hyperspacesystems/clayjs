import { inOrder, own, rowsOf, wordsOf } from "./deck-doc.js";
import { removing, spotOf } from "./deck-codec.js";
import { BREAK, cutRuns, difference, marking, runsOf, splice, splitting, stable, tidy, typing, wordsHtml } from "./deck-words.js";
import { newId, placeAfter } from "./make.js";
import { lengthOf, offsetIn, pointAt, wordsOn } from "./paragraph.js";
import { asCells, asClipboard, clean, joinedUp, leavesOut, readCells, readParagraphs } from "./paste.js";
import { isFiles } from "./files.js";
import { cellOf, cellsOf, draft, fillCells } from "./tables.js";

// Typing in a box. The browser puts the letters in, because it knows accents, input methods, spelling
// and phones. Then the paragraph is read, and what is different goes to the deck as an edit. What would
// change more than one paragraph (Enter, Backspace at the start of one, a selection over several) is done
// here, on the deck, and the page is drawn from it. A cell of a table is a box with one paragraph, and a place
// in it has row and col. Several cells can be chosen around the one somebody types in.
//   deck, view   deck.js and view.js
//   run(name)    a command of the app: "bold", "italic", "underline", "strike", "undo", "redo"
//   onSelect()   the caret moved, or what is under it changed
//   onCut()      some of the pasted cells did not fit
//   onLeft()     something in the pasted words, such as a picture, did not come along
//   onRefused(how)  an edit was not made: deck.tooLarge or deck.unsure says why, and how.isCut that it was a cut
//   missing(place, words, id)   the edits that make a thing the deck does not have yet (the notes of a
//                slide) with one paragraph of these words
const samePlace = (a, b) => ["slide", "obj", "para", "row", "col"].every((key) => a?.[key] === b?.[key]);
const samePoint = (a, b) => samePlace(a, b) && a.at === b.at;
// What a browser does well by itself, inside one paragraph.
const NATIVE = /^(?:insert(?:Text|ReplacementText|Transpose|FromComposition)|deleteCompositionText)$/;
// What a line of words stands in by itself.
const BLOCK = "address, blockquote, dd, div, dt, figcaption, h1, h2, h3, h4, h5, h6, li, p, pre, td, th";
const FORMATS = { formatBold: "bold", formatItalic: "italic", formatUnderline: "underline", formatStrikeThrough: "strike", historyUndo: "undo", historyRedo: "redo" };

export function createTyping({ deck, view, run = () => {}, onSelect = () => {}, onCut = () => {}, onLeft = () => {}, onRefused = () => {}, missing = () => null }) {
  let open = null; // { host, place }
  let composing = null; // the paragraph an input method is at work in
  let shows = null; // the words in it, which are not the deck's when a coworker typed there meanwhile
  let lines = null; // what is in the box while Safari takes a composed word out, to put the accepted one in
  let look = null; // chosen with no words selected: for the next letters
  let last = null; // where the last letter went, and how many went there one after another
  let known = null; // where the caret was when this file last looked
  let kept = null; // the selection, for coming back from a menu or a dialog
  let cells = null; // the first and the last of several chosen cells: { from, to }, each { row, col }

  const whole = (doc = deck.view()) => own(doc.slides[open.place.slide]?.objs, open.place.obj);
  const thing = (doc) => (open.place.row === undefined ? whole(doc) : (cellOf(whole(doc), open.place) ?? undefined));
  // A heading straight in a slide is one paragraph with no id.
  const paraOf = ({ para }, doc) => (para === undefined ? thing(doc) : own(thing(doc)?.paras, para));
  const list = () => (thing()?.paras ? inOrder(thing().paras) : []);
  const target = (para) => (para === undefined ? open.place : { ...open.place, para });
  const spot = (para) => spotOf(deck.view(), target(para));

  // The caret or the selection, from its first letter to its last, or null when it is not in this box.
  function selected() {
    const now = open && view.caret();
    if (!now || [now.anchor, now.focus].some((one) => ["slide", "obj", "row", "col"].some((key) => one[key] !== open.place[key]))) return null;
    const order = list().map(([id]) => id);
    const rank = ({ para, at }) => order.indexOf(para) * 1e9 + at;
    const [from, to] = rank(now.anchor) <= rank(now.focus) ? [now.anchor, now.focus] : [now.focus, now.anchor];
    return { from, to, empty: samePoint(from, to), ...now };
  }

  function make(actions, more, how) {
    if (deck.edit(actions, more)) return;
    redraw();
    if (deck.tooLarge || deck.unsure) onRefused(how);
  }
  const edit = (actions, to, how) => {
    look = null;
    last = null;
    make(actions, { to }, how);
  };
  function redraw(to = null) {
    view.forget(open.host);
    view.draw(deck.view(), { to });
    line();
  }
  // A box with no line gets one to type in, which is in the deck from the first letter on.
  function line() {
    const { host } = open;
    if (thing()?.text !== undefined || host.querySelector("[data-id]")) return;
    const el = page.createElement("p");
    el.setAttribute("data-id", newId());
    el.append(page.createElement("br"));
    host.replaceChildren(el);
    if (page.activeElement === host) page.getSelection().collapse(el, 0);
  }

  // ---- letters the browser put in ----

  // What an element says. A browser wraps words in a <font> of its own at times: then only the text counts,
  // and new letters look like the ones beside them.
  const said = (text) => clean(text).replaceAll("\n", BREAK);
  const wordsIn = (el) => wordsOn(el) ?? { text: said(el.textContent), marks: null };

  // One paragraph as an edit, or null when nothing is different. at is the caret in it.
  function changeOf(para, node, words, at) {
    const { at: from, length, ins } = difference(node.text, words.text, at);
    if (!length && !ins) return null;
    let marks = words.marks ? cutRuns(runsOf(words), from, from + ins.length) : [[ins.length, lookAt(node, from)]];
    if (look) marks = marks.map(([n, one]) => [n, looking(one, look)]);
    const plain = splice(node, from, length, ins).next;
    const asIs = !look && (!words.marks || stable(plain.marks) === stable(tidy(words.marks)));
    const goesOn = last && last.para === para && last.at === from && !length ? { own: last.count } : {};
    return { ...typing(node.text, from, length, ins, { ...spot(para), ...goesOn }), ...(asIs || !ins ? {} : { marks: tidy(marks) }) };
  }

  function read() {
    if (!open) return;
    const { host, place } = open;
    const caret = view.caret()?.focus;
    const node = thing();
    const change = (el, para, now, at) => {
      const words = wordsIn(el);
      const was = el === composing && shows ? shows : now;
      if (el === composing) shows = splice(was, 0, was.text.length, words.text, words.marks).next;
      return changeOf(para, was, words, at);
    };
    if (node?.text !== undefined) return typed(undefined, change(host, undefined, node, caret?.at), caret);
    const paras = { ...node?.paras };
    const seen = new Set();
    const [types, others] = [[], []];
    let before = null;
    let to = null;
    for (const el of [...host.childNodes]) {
      const id = el.getAttribute?.("data-id") ?? null;
      const para = id !== null && !seen.has(id) ? own(paras, id) : undefined;
      if (para) {
        seen.add(id);
        before = id;
        if (para.text === undefined) {
          // More than words, which somebody wrote by hand: its inside goes to the deck as it is.
          const whole = { t: "set", ...target(id), props: { html: el.innerHTML } };
          if (el.innerHTML !== para.html && deck.codec.validate(whole)) make(whole, { typing: true });
          continue;
        }
        const one = change(el, id, para, caret?.para === id ? caret.at : undefined);
        if (one) types.push(one);
        continue;
      }
      // A browser that did not ask first: words with no paragraph around them, or one it made itself.
      const words = el.nodeType === 1 ? wordsIn(el) : { text: said(el.data ?? ""), marks: [] };
      words.marks ??= [];
      if (!words.text && !(el.nodeType === 1 && el.localName !== "br")) continue;
      const fresh = id !== null && !own(paras, id) && !seen.has(id) ? id : newId();
      seen.add(fresh);
      const selection = host.ownerDocument.getSelection();
      if (el !== composing && el.contains(selection.focusNode)) to = { anchor: { ...target(fresh), at: el.nodeType === 3 ? selection.focusOffset : offsetIn(el, selection.focusNode, selection.focusOffset) } };
      if (look) words.marks = tidy(runsOf(words).map(([n, one]) => [n, looking(one, look)]));
      if (el.nodeType === 1) el.setAttribute("data-id", fresh);
      if (!node) {
        const made = missing(place, words, fresh);
        if (made) others.push(...made);
        continue;
      }
      const { pos, moves } = placeAfter(paras, before);
      const value = { props: { ...propsLike(own(paras, before)), pos }, ...words };
      others.push(...moves.map(([one, next]) => ({ t: "set", ...target(one), props: { pos: next } })), { t: "add", ...target(fresh), value });
      for (const [one, next] of moves) paras[one] = { ...paras[one], props: { ...paras[one].props, pos: next } };
      paras[fresh] = value;
      before = fresh;
    }
    const gone = Object.keys(paras).filter((id) => !seen.has(id));
    // The browser emptied the box, as Safari does with the line too. It keeps one line to type in, with the caret in it.
    if (gone.length && gone.length === Object.keys(paras).length && !others.length) {
      const [first, node0] = list()[0];
      gone.splice(gone.indexOf(first), 1);
      if (node0.text) types.push(typing(node0.text, 0, node0.text.length, "", spot(first)));
      to = { anchor: { ...target(first), at: 0 } };
    }
    if (types.length === 1 && !others.length && !gone.length) return typed(types[0].para, types[0], to?.anchor ?? caret, to);
    const actions = [...types, ...others, ...gone.map((id) => ({ t: "del", ...target(id) }))];
    if (!actions.length) return typed(undefined, null, caret, to);
    view.forget(host);
    edit(actions, to);
  }

  // Letters in one paragraph: the ordinary case.
  function typed(para, change, caret, to = null) {
    if (!change) {
      if (to || !composing) redraw(to);
      return;
    }
    const goesOn = last && last.para === para && last.at === change.at && !change.del;
    const count = goesOn ? last.count + change.ins.length : change.ins.length;
    last = change.ins ? { para, at: change.at + change.ins.length, count } : null;
    look = null;
    known = caret ?? known;
    make(change, { typing: true, to });
  }

  // ---- edits over more than one paragraph ----

  const propsLike = (node) => {
    const { pos, above, "@id": id, tag = "p", ...props } = node?.props ?? {};
    return { ...props, tag };
  };
  const looking = (marks, change) => Object.fromEntries(Object.entries({ ...marks, ...change }).filter(([, value]) => value !== null));
  // A paragraph with more in it than words has no look to go by.
  const lookAt = (node, at) => (node?.text === undefined ? null : cutRuns(runsOf(node), at - 1, at)[0]?.[1] ?? cutRuns(runsOf(node), at, at + 1)[0]?.[1]) ?? {};

  // A paragraph with more in it than words, such as a list somebody wrote by hand, from one letter to another: null
  // when nothing is there. from and to are left out for the start and the end of it.
  function cutOut(para, { from, to }) {
    const el = view.elementOf(target(para));
    const copy = el.cloneNode(true);
    const cut = page.createRange();
    for (const [at, before] of [[to, false], [from, true]]) {
      if (at === undefined) continue;
      cut.selectNodeContents(copy);
      cut[before ? "setEnd" : "setStart"](...pointAt(copy, at));
      cut.deleteContents();
    }
    for (const line of copy.querySelectorAll("li")) if (!line.textContent.trim() && !line.querySelector("img, svg")) line.remove();
    return copy.textContent.trim() || copy.querySelector("img, svg") ? copy.innerHTML : null;
  }

  // The edits that take out a selection, and where the caret is then. What is left of a paragraph with more in it
  // than words is a new one at its place.
  function taking({ from, to }) {
    if (from.para === to.para) {
      const node = paraOf(from);
      if (node.text === undefined) return { actions: [], at: from };
      return { actions: from.at === to.at ? [] : [typing(node.text, from.at, to.at - from.at, "", spot(from.para))], at: from };
    }
    const all = list();
    const [a, b] = [from, to].map((one) => all.findIndex(([id]) => id === one.para));
    const [first, second] = [all[a][1], all[b][1]];
    const words = [first, second].map((node) => node.text !== undefined);
    const drop = (ids) => ids.map(([id]) => ({ t: "del", ...target(id) }));
    const actions = [];
    if (words[0] && from.at < first.text.length) actions.push(typing(first.text, from.at, first.text.length - from.at, "", spot(from.para)));
    if (words[1] && to.at) actions.push(typing(second.text, 0, to.at, "", spot(to.para)));
    actions.push(...drop(all.slice(a + 1, b)));
    for (const [n, part] of [[a, { to: from.at }], [b, { from: to.at }]]) {
      const [para, { props, text }] = all[n];
      const html = text === undefined ? cutOut(para, part) : null;
      if (html !== null) actions.push({ t: "add", ...target(newId()), value: { props, ...wordsOf(props.tag, html) } });
    }
    if (words[0] && words[1]) return { actions: [...actions, { t: "join", ...target(from.para), from: to.para }], at: from };
    if (words[0]) return { actions: [...actions, ...drop([all[b]])], at: from };
    if (words[1]) return { actions: [...actions, ...drop([all[a]])], at: { ...to, at: 0 } };
    const id = newId();
    const { pos } = placeAfter(Object.fromEntries(all), from.para);
    return { actions: [...actions, { t: "add", ...target(id), value: { props: { pos, tag: "p" }, text: "", marks: [] } }, ...drop([all[a], all[b]])], at: { ...target(id), at: 0 } };
  }

  function takeOut(range, how) {
    const { actions, at } = taking(range);
    edit(actions, { anchor: at }, how);
  }

  // What the edits so far leave of the deck, for the ones after them.
  function then(actions) {
    const next = { ...deck.view() };
    for (const action of actions) deck.codec.apply(next, action);
    return next;
  }

  // Paragraphs for a box that has none yet, or for one that is not in the deck.
  const placeBefore = (paras, id) => {
    const order = inOrder(paras).map(([one]) => one);
    return placeAfter(paras, id === null ? (order.at(-1) ?? null) : (order[order.indexOf(id) - 1] ?? null)).pos;
  };
  function begin(paragraphs) {
    // From the last one up, each right above the one before, so that they stay together when a coworker starts here too.
    const [last, ...rest] = paragraphs.map(({ text, marks, props }) => [newId(), { text, marks: marks ?? [], props: props ?? {} }]).reverse();
    const actions = [];
    const doc = { ...deck.view() };
    const put = (...more) => more.forEach((action) => (actions.push(action), deck.codec.apply(doc, action)));
    if (!thing()) put(...(missing(open.place, last[1], last[0]) ?? []));
    if (!thing(doc)) return;
    let before = thing(doc).paras[last[0]] ? last[0] : null;
    for (const [id, { text, marks, props }] of before ? rest : [last, ...rest]) {
      put({ t: "add", ...target(id), value: { props: { tag: "p", ...props, pos: placeBefore(thing(doc).paras, before) }, text, marks }, ...(before === null ? {} : { before }) });
      before = id;
    }
    edit(actions, { anchor: { ...target(last[0]), at: last[1].text.length } });
  }

  // Puts paragraphs in the place of the selection: the first goes on in the line the caret is in, and
  // what stood behind the caret goes on after the last.
  function insert(paragraphs) {
    if (!open || !paragraphs.length) return;
    if (thing()?.text === undefined && !list().length) return begin(paragraphs);
    const range = selected();
    if (!range) return;
    const { actions, at } = taking(range);
    const doc = then(actions);
    const node = paraOf(at, doc);
    if (node?.text === undefined) return intoWhole(range, paragraphs);
    const put = (action) => {
      actions.push(action);
      deck.codec.apply(doc, action);
    };
    // Words with no look of their own look like the ones before them.
    const add = (para, from, { text, marks }) => text && put(typing(paraOf({ para }, doc).text, from, 0, text, spotOf(doc, target(para)), marks && tidy(marks.length ? marks : [[text.length, {}]])));
    if (paragraphs.length === 1 || at.para === undefined) {
      const words = joinedUp(paragraphs);
      add(at.para, at.at, words);
      return edit(actions, { anchor: { ...at, at: at.at + words.text.length } });
    }
    const [first, ...rest] = paragraphs;
    const last = rest.at(-1);
    // Lines that say nothing about their look all look like the line they land in. When one of them does, each
    // keeps its own, and an empty line takes the look of the first.
    const like = propsLike(node);
    const isPlain = paragraphs.every(({ props }) => !props);
    const end = newId();
    const place = placeAfter(thing(doc).paras, at.para);
    for (const [id, pos] of place.moves) put({ t: "set", ...target(id), props: { pos } });
    if (!node.text && !isPlain) put({ t: "set", ...target(at.para), props: { "@data-list": null, "@data-level": null, ...first.props } });
    const goesOn = isPlain || at.at < node.text.length;
    put(splitting(node.text, at.at, end, { ...(goesOn ? like : { tag: "p" }), ...last.props, pos: placeAfter(thing(doc).paras, at.para).pos }, spotOf(doc, target(at.para))));
    add(at.para, at.at, first);
    for (const { text, marks, props } of rest.slice(0, -1)) put({ t: "add", ...target(newId()), value: { props: { ...(isPlain ? like : { tag: "p" }), ...props, pos: placeBefore(thing(doc).paras, end) }, text, marks: marks ?? [] }, before: end });
    add(end, 0, last);
    edit(actions, { anchor: { ...target(end), at: last.text.length } });
  }
  const lineBreak = () => insert([{ text: BREAK, marks: null }]);

  // Into a paragraph with more in it than words, such as a line with a picture or a block of code. In a list somebody
  // wrote by hand the browser makes a point of each line, and read takes the result. Any other line it would cut in
  // two, so there all pasted lines go in the one line, with line breaks, as in a cell.
  function intoWhole({ from, to }, paragraphs) {
    const el = view.elementOf(target(from.para));
    const [at] = el ? pointAt(el, from.at) : [];
    const { text, marks } = joinedUp(paragraphs);
    if ((at?.nodeType === 3 ? at.parentElement : at)?.closest(BLOCK) !== el) return void page.execCommand?.("insertText", false, text.replaceAll(BREAK, "\n"));
    const words = page.createElement("template");
    words.innerHTML = wordsHtml({ text, marks: marks ?? [] });
    if (el.localName === "pre") for (const end of words.content.querySelectorAll("br")) end.replaceWith("\n");
    const copy = el.cloneNode(true);
    const cut = page.createRange();
    cut.setStart(...pointAt(copy, from.at));
    cut.setEnd(...pointAt(copy, to.at));
    cut.deleteContents();
    cut.insertNode(words.content);
    edit({ t: "set", ...target(from.para), props: { html: copy.innerHTML } }, { anchor: { ...from, at: from.at + text.length } });
  }

  // A cell that became a header, or is none any more, is another element of the page. Typing goes on in it.
  function moved() {
    const host = open.place.row !== undefined && thing() ? view.elementOf(open.place) : null;
    if (!host || host === open.host) return false;
    const { activeElement: busy } = page;
    open.host = host;
    composing = shows = null;
    host.setAttribute("contenteditable", "true");
    if (busy && busy !== page.body) return true;
    host.focus({ preventScroll: true });
    if (kept) view.select(kept);
    return true;
  }

  // ---- several cells ----

  const tableOf = ({ slide, obj }) => ({ slide, obj });
  const chosenCells = () => (cells ? cellsOf(whole(), cells).map(({ row, col, node }) => ({ place: { ...tableOf(open.place), row, col }, from: 0, to: (node.text ?? "").length, node })) : []);
  function showCells() {
    const table = open?.host.closest("table");
    const now = new Set(open ? chosenCells().map(({ place }) => view.elementOf(place)) : []);
    for (const cell of table?.querySelectorAll("td, th") ?? []) if (cell.hasAttribute("slides-chosen") !== now.has(cell)) cell.toggleAttribute("slides-chosen");
  }
  function setCells(next) {
    if (stable(next) === stable(cells)) return;
    cells = next;
    showCells();
    onSelect();
  }
  const emptied = () => chosenCells().filter(({ node }) => node.text).map(({ node, place }) => typing(node.text, 0, node.text.length, "", place));
  // As many rows as were chosen, for a clipboard.
  const linesOf = (list) => rowsOf(whole().grid).map(([row]) => list.filter(({ place }) => place.row === row).map(({ node }) => node)).filter((line) => line.length);

  function enter() {
    if (thing()?.text === undefined && !list().length) return begin([{ text: "" }, { text: "" }]);
    const range = selected();
    if (!range) return;
    if (range.from.para === undefined) return lineBreak();
    const { actions, at } = taking(range);
    const node = paraOf(at, then(actions));
    if (!node) return;
    // Enter in an empty line of a list ends the list.
    if (node.text === "" && node.props["@data-list"]) return edit([...actions, { t: "set", ...target(at.para), props: { "@data-list": null, "@data-level": null } }], { anchor: at });
    const into = newId();
    const { pos, moves } = placeAfter(thing(then(actions)).paras, at.para);
    actions.push(...moves.map(([id, next]) => ({ t: "set", ...target(id), props: { pos: next } })));
    const props = { ...propsLike(node), pos };
    // Words with more in them than words are not cut in two: the new line comes after them.
    actions.push(node.text === undefined ? { t: "add", ...target(into), value: { props: { ...props, tag: "p" }, text: "", marks: [] } } : splitting(node.text, at.at, into, props, spotOf(then(actions), target(at.para))));
    edit(actions, { anchor: { ...target(into), at: 0 } });
  }

  // Backspace at the start of a line (by -1), or Delete at the end of one (by 1).
  function joining(at, by) {
    const drop = (para, caret) => edit(removing(deck.view(), target(para)), { anchor: caret });
    const all = list();
    const n = all.findIndex(([id]) => id === at.para);
    const [here, other] = [all[n], all[n + by]];
    if (by < 0 && here?.[1].props["@data-list"]) return edit({ t: "set", ...target(at.para), props: { "@data-list": null, "@data-level": null } }, { anchor: at });
    if (!other) return;
    // A line with more in it than words is not joined to another. An empty one beside it goes.
    if ([here, other].some(([, node]) => node.html)) {
      const empty = [other, here].find(([, node]) => node.text === "");
      const next = empty === here ? { ...target(other[0]), at: by < 0 ? lengthOf(view.elementOf(target(other[0]))) : 0 } : at;
      return empty && drop(empty[0], next);
    }
    const [[firstId, first], [secondId, second]] = by < 0 ? [other, here] : [here, other];
    if (other[1].text === undefined) return drop(other[0], at);
    // An empty line goes, and the other keeps its look.
    if (!first.text) return drop(firstId, { ...target(secondId), at: 0 });
    if (!second.text) return drop(secondId, { ...target(firstId), at: first.text.length });
    edit({ t: "join", ...target(firstId), from: secondId }, { anchor: { ...target(firstId), at: first.text.length } });
  }

  // ---- what the browser asks and says ----

  function onBefore(event) {
    if (!open?.host.contains(event.target)) return;
    const { inputType: type } = event;
    if (type === "deleteCompositionText") lines = [...open.host.childNodes];
    if (type === "insertCompositionText" || event.isComposing) return;
    const range = selected();
    const node = range && paraOf(range.from);
    const take = (fn) => {
      event.preventDefault();
      fn?.();
    };
    if (FORMATS[type]) return take(() => run(FORMATS[type]));
    if (cells && type.startsWith("delete")) return take(() => edit(emptied()));
    setCells(null);
    if (type === "insertParagraph") return take(enter);
    // In words with more in them than words the browser does it, and read takes the result.
    if (type === "insertLineBreak") return node?.html !== undefined && range.from.para === range.to.para ? undefined : take(lineBreak);
    if (NATIVE.test(type)) {
      if (range && range.from.para !== range.to.para && event.data) take(() => insert([{ text: said(event.data), marks: [[said(event.data).length, looking(lookAt(paraOf(range.from), range.from.at), look ?? {})]] }]));
      return;
    }
    if (type.startsWith("delete") && type !== "deleteByDrag") {
      if (!range) return take();
      if (!range.empty) return range.from.para === range.to.para ? undefined : take(() => takeOut(range));
      const back = !/Forward$/.test(type);
      if (back ? range.from.at === 0 : range.from.at === (node?.text?.length ?? lengthOf(view.elementOf(range.from)))) take(() => joining(range.from, back ? -1 : 1));
      return;
    }
    take();
  }

  function onInput(event) {
    if (!open?.host.contains(event.target)) return;
    if (event.inputType === "deleteCompositionText" && composing) return keepLine();
    read();
  }

  // The word comes back in a moment, so this is no edit. A line with no other words went with it, and the word would
  // be in a line of its own.
  function keepLine() {
    if (composing.isConnected || !lines?.includes(composing)) return;
    composing.replaceChildren(page.createElement("br"));
    open.host.replaceChildren(...lines);
    page.getSelection().collapse(composing, 0);
  }

  function onCompose(event) {
    if (!open?.host.contains(event.target)) return;
    if (event.type === "compositionstart") {
      setCells(null);
      // Chrome leaves the first letter in the wrong line when the selection goes over two.
      const range = selected();
      if (range && range.from.para !== range.to.para) takeOut(range);
    }
    if (event.type === "compositionend") {
      read();
      composing = shows = null;
      if (open) view.draw(deck.view());
      return;
    }
    const at = view.caret()?.focus;
    // A line that is not in the deck before its first letter, such as the first one in the notes, has no place there.
    const el = at ? view.elementOf(at) : [...open.host.children].find((one) => one.contains(page.getSelection().focusNode)) ?? composing;
    if (el === composing) return;
    composing = el;
    shows = at ? paraOf(at, deck.view()) : null;
    if (shows?.text === undefined) shows = null;
  }

  // The words that are selected, one for each paragraph.
  function ranges() {
    if (cells) return chosenCells();
    const range = selected();
    if (!range) return [];
    if (range.from.para === undefined) return [{ place: open.place, from: range.from.at, to: range.to.at, node: thing() }];
    const all = list();
    const [a, b] = [range.from, range.to].map((one) => all.findIndex(([id]) => id === one.para));
    return all.slice(a, b + 1).map(([id, node], n) => ({ place: target(id), from: n ? 0 : range.from.at, to: a + n === b ? range.to.at : (node.text ?? "").length, node }));
  }

  // Answers whether there were words in the clipboard.
  function paste(data) {
    const rows = open.place.row === undefined ? null : readCells(data);
    if (rows) {
      const first = cells ? cellsOf(whole(), cells)[0] : open.place;
      const more = draft(deck);
      if (fillCells(more, tableOf(open.place), first, rows)) onCut();
      setCells(null);
      edit(more.actions);
      return true;
    }
    const paragraphs = readParagraphs(data);
    if (!paragraphs) return false;
    setCells(null);
    insert(paragraphs);
    if (leavesOut(data)) onLeft();
    return true;
  }

  function onClipboard(event) {
    if (!open?.host.contains(event.target) || !event.clipboardData) return;
    const copies = (out) => {
      event.preventDefault();
      event.clipboardData.setData("text/plain", out.text);
      event.clipboardData.setData("text/html", out.html);
    };
    if (event.type === "paste") return void (!isFiles(event.clipboardData) && paste(event.clipboardData) && event.preventDefault());
    if (cells) {
      copies(asCells(linesOf(chosenCells())));
      return event.type === "cut" ? edit(emptied(), undefined, { isCut: true }) : undefined;
    }
    const range = selected();
    if (!range || range.empty) return;
    // Part of a list somebody wrote by hand: the browser does it.
    if (range.from.para === range.to.para && paraOf(range.from)?.html !== undefined) return;
    const chosen = ranges().map(({ place, node, from, to }, n, all) => {
      if (node.text !== undefined) return { ...node, text: node.text.slice(from, to), marks: tidy(cutRuns(runsOf(node), from, to)) };
      const html = cutOut(place.para, { ...(n ? {} : { from }), ...(n === all.length - 1 ? { to } : {}) });
      return html === null ? null : { ...node, html };
    });
    copies(asClipboard(chosen.filter(Boolean)));
    if (event.type === "cut") takeOut(range, { isCut: true });
  }

  // A drag of selected words would take them out of one paragraph and into another by itself.
  function onDrag(event) {
    if (open?.host.contains(event.target)) event.preventDefault();
  }

  function onMove() {
    if (open && selected()) kept = view.caret();
    const now = open && view.caret()?.focus;
    if (!now || samePoint(now, known)) return;
    known = now;
    if (!last || last.para !== now.para || last.at !== now.at) {
      last = null;
      look = null;
      deck.pause();
    }
    onSelect();
  }

  const page = view.main().ownerDocument;
  const listeners = { beforeinput: onBefore, input: onInput, compositionstart: onCompose, compositionupdate: onCompose, compositionend: onCompose, paste: onClipboard, copy: onClipboard, cut: onClipboard, dragstart: onDrag, drop: onDrag, selectionchange: onMove };
  for (const [name, fn] of Object.entries(listeners)) page.addEventListener(name, fn);

  function close() {
    if (!open) return;
    if (composing) read();
    const { host } = open;
    setCells(null);
    composing = shows = look = last = known = kept = open = null;
    host.removeAttribute("contenteditable");
    deck.pause();
  }

  return {
    composing: () => composing,
    get place() {
      return open?.place ?? null;
    },
    // Starts typing in the element that shows a thing. to is the caret, "all", "start" or "end"; without it, it is where
    // the browser puts it.
    open(host, place, to = null) {
      close();
      open = { host, place };
      host.setAttribute("contenteditable", "true");
      this.refresh();
      host.focus({ preventScroll: true });
      const all = list();
      const [first, last] = all.length ? [all[0], all.at(-1)] : [[, thing()], [, thing()]];
      const ends = [{ ...target(first[0]), at: 0 }, { ...target(last[0]), at: last[1]?.html ? lengthOf(view.elementOf(target(last[0]))) : (last[1]?.text?.length ?? 0) }];
      if (to === "all") view.select({ anchor: ends[0], focus: ends[1] });
      else if (to === "start" || to === "end") view.select({ anchor: ends[to === "end" ? 1 : 0] });
      else if (to) view.select(to);
      known = view.caret()?.focus ?? null;
    },
    close,
    // Back from a menu or a dialog, to the words that were chosen.
    focus() {
      if (!open) return;
      const was = selected() ? view.caret() : kept;
      open.host.focus({ preventScroll: true });
      // Some browsers put the caret at the start of the box.
      if (was) view.select(was);
    },
    // After a draw. Answers false when the box is gone.
    refresh() {
      if (!open) return true;
      // The field for the notes of a slide stays, also while the slide has none.
      if (open.host.isConnected ? view.main().contains(open.host) && !thing() : !moved()) {
        cells = composing = shows = look = last = known = kept = open = null;
        return false;
      }
      line();
      if (cells && !chosenCells().length) cells = null;
      if (open.place.row !== undefined) showCells();
      return true;
    },
    selected,
    insert,
    paste,
    // Takes away the chosen words, or the words of the chosen cells.
    erase() {
      if (cells) return edit(emptied());
      const range = selected();
      if (!range || range.empty) return;
      const { actions, at } = taking(range);
      edit(actions, { anchor: at });
    },
    // Several cells of the table somebody types in: { from, to }, or null for none.
    get cells() {
      return cells;
    },
    setCells,
    // [{ place, from, to, node }]
    ranges,
    // How the next letters look, on top of the letter before them: { b: "" } or { b: null }.
    get look() {
      return look;
    },
    setLook(change) {
      look = { ...look, ...change };
      onSelect();
    },
    // Where the caret goes after an undo or a redo: to the end of what came back or went.
    after(before) {
      if (!open) return null;
      const [was, now] = [before, deck.view()].map((doc) => thing(doc));
      if (!was || !now || was === now) return null;
      const pairs = now.text !== undefined ? [[undefined, was, now]] : inOrder(now.paras ?? {}).map(([id, node]) => [id, own(was.paras ?? {}, id), node]);
      const hit = pairs.find(([, old, node]) => node.text !== undefined && old?.text !== node.text);
      if (!hit) return null;
      const [para, old, node] = hit;
      const { at, ins } = difference(old?.text ?? "", node.text);
      return { anchor: { ...target(para), at: at + ins.length } };
    },
    marks: (range, change) => marking(range.node.text, range.from, range.to - range.from, change, spotOf(deck.view(), range.place)),
    dispose() {
      close();
      for (const [name, fn] of Object.entries(listeners)) page.removeEventListener(name, fn);
    },
  };
}
