import { isComposing } from "./keys.js";
import { bevelBox, bevelButton, bevelIconButton, bevelInput, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_MONO, FONT_SANS, TOKENS } from "../ui/bevel.js";

const PREV_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
const NEXT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const CLOSE_SVG = '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z"/></svg>';

// The line under the tools that finds words and replaces them. What a match is, how it is shown and how it is changed
// is the app's. Every match has at: where it stands, as numbers that are compared one after another ([tab, row, column]),
// and they come in that order.
//   name, label        "sheet" makes it [data-sheet-find]; label is what a screen reader says
//   options            the boxes to check: [{ id, attr, label }]. How somebody searches is { query, [id]: true or false }
//   search(how)        answers the matches
//   from(match)        where to look from, as numbers: from this match, or with null from where the person is
//   select(match)      shows one
//   replace(match, text, how)        changes one, and answers where to go on from, as numbers
//   replaceAll(matches, text, how)   changes all of them, in one undo step
//   canReplace(match, how)           whether Replace all counts it
//   scope()            what else the answer of search depends on, as text
//   ready()            false when nothing can be changed now
//   onKey(event)       a key of the app's own that works here too: answers whether it was one
//   onMatches()        they are other ones, or the line was closed
//   onClose()          closed by the person: the keys go back to the work
const compare = (a, b) => a.reduce((sum, one, n) => sum || one - (b[n] ?? 0), 0);

export function createFindBar({ name, label, theme, container, options = [], search, from, select = () => {}, replace, replaceAll, canReplace = () => true, scope = () => "", ready = () => true, onKey = () => false, onMatches = () => {}, onClose }) {
  const doc = container.ownerDocument;
  let isOpen = false;
  let withReplace = false;
  let matches = [];
  let at = -1;
  let builtFor = "";
  let changing = false; // each change would search again

  const bar = bevelBox("div", [
    "display:none",
    "flex-direction:column",
    "gap:6px",
    "min-height:32px",
    "padding:4px 10px",
    `background:${TOKENS.surface}`,
    `border-bottom:1px solid ${TOKENS["line-2"]}`,
    `font:500 12.5px/1.3 ${FONT_SANS}`,
    `color:${TOKENS.ink}`,
  ], { theme });
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", label);
  bar.setAttribute("data-" + name + "-find", "");
  bar.hidden = true;

  function field(text, attr) {
    const input = bevelInput("input", { theme, rules: ["width:196px", "max-width:100%", "height:24px", "block-size:24px", "min-block-size:24px", "padding:0 8px", `font:400 12.5px/22px ${FONT_SANS}`] });
    input.type = "text";
    input.placeholder = text;
    input.spellcheck = false;
    input.setAttribute("autocomplete", "off");
    input.setAttribute("aria-label", text);
    input.setAttribute(attr, "");
    return input;
  }
  const row = (rules = []) => bevelBox("div", ["display:flex", "align-items:center", "flex-wrap:wrap", "gap:8px", ...rules], { theme });
  // The field keeps the keys.
  function tool(button, attr) {
    button.setAttribute(attr, "");
    button.addEventListener("mousedown", (event) => event.preventDefault());
    return button;
  }
  const iconTool = (svg, text, attr, onClick) => tool(bevelIconButton(svg, { label: text, onClick, theme }), attr);
  const wordTool = (text, attr, onClick) => tool(bevelButton(text, { small: true, onClick, theme, extra: ["height:24px", "padding:0 10px", "font-size:12px"] }), attr);

  const input = field("Find", "data-find-input");
  const countText = bevelText("span", ["min-width:56px", "text-align:right", `font:500 11.5px/1 ${FONT_MONO}`, "font-variant-numeric:tabular-nums", `color:${TOKENS.muted}`], "", { theme, role: "mutedText" });
  countText.setAttribute("data-find-count", "");
  const prevBtn = iconTool(PREV_SVG, "Previous match", "data-find-prev", () => step(-1));
  const nextBtn = iconTool(NEXT_SVG, "Next match", "data-find-next", () => step(1));
  const closeBtn = iconTool(CLOSE_SVG, "Close find", "data-find-close", () => close({ restoreFocus: true }));
  const steps = bevelBox("div", ["display:inline-flex", "align-items:center", "gap:2px"], { theme });
  steps.append(prevBtn, nextBtn, closeBtn);
  const findRow = row();
  findRow.append(input, countText, steps);

  const optionsRow = row(["column-gap:14px", "row-gap:2px"]);
  optionsRow.setAttribute("data-find-options", "");
  const checks = Object.fromEntries(options.map(({ id, attr, label: text }) => {
    const line = bevelBox("label", ["display:inline-flex", "align-items:center", "gap:5px", "min-height:24px", "cursor:pointer", "user-select:none", `font:500 12px/1.2 ${FONT_SANS}`, `color:${TOKENS["ink-2"]}`], { theme });
    const box = doc.createElement("input");
    box.type = "checkbox";
    box.setAttribute("data-find-" + attr, "");
    box.style.cssText = `margin:0;width:13px;height:13px;accent-color:${TOKENS.brass};cursor:pointer`;
    box.addEventListener("change", () => look({ jump: true }));
    line.append(box, bevelText("span", ["font:inherit", "color:inherit"], text, { theme, role: null }));
    optionsRow.append(line);
    return [id, box];
  }));

  const replaceInput = field("Replace with", "data-replace-input");
  const replaceBtn = wordTool("Replace", "data-find-replace", () => replaceOne());
  const replaceAllBtn = wordTool("Replace all", "data-find-replace-all", () => replaceEach());
  const replaceRow = row();
  replaceRow.setAttribute("data-find-replace-row", "");
  setShown(replaceRow, false);
  replaceRow.append(replaceInput, replaceBtn, replaceAllBtn);
  bar.append(findRow, optionsRow, replaceRow);
  container.append(bar);

  const how = () => ({ query: input.value, ...Object.fromEntries(Object.entries(checks).map(([id, box]) => [id, box.checked])) });
  const keyNow = () => JSON.stringify([how(), scope()]);

  function syncReplace() {
    replaceBtn.setDisabled(!matches.length);
    const asked = how();
    const count = matches.filter((one) => canReplace(one, asked)).length;
    replaceAllBtn.setLabel(count ? `Replace all (${count})` : "Replace all");
    replaceAllBtn.setDisabled(!count);
  }
  function sync() {
    countText.textContent = input.value ? `${at + 1} of ${matches.length}` : "";
    for (const button of [prevBtn, nextBtn]) button.setDisabled(!matches.length);
    syncReplace();
  }
  const tell = () => (sync(), onMatches());

  function find() {
    builtFor = keyNow();
    matches = input.value ? search(how()) : [];
  }
  const atOrAfter = (place) => (matches.length ? Math.max(0, matches.findIndex((one) => compare(one.at, place) >= 0)) : -1);
  function look({ jump = false } = {}) {
    const was = jump ? null : (matches[at] ?? null);
    find();
    at = matches.length ? atOrAfter(from(was)) : -1;
    tell();
    if (jump && matches.length) select(matches[at]);
  }
  const isOld = () => keyNow() !== builtFor || !matches.length;

  function step(by) {
    if (!input.value) return;
    if (isOld()) return look({ jump: true });
    at = (at + by + matches.length) % matches.length;
    tell();
    select(matches[at]);
  }

  function change(run) {
    changing = true;
    try {
      return run();
    } finally {
      changing = false;
    }
  }
  function replaceOne() {
    if (!input.value || !ready()) return;
    if (isOld()) look({ jump: true });
    if (!matches.length) return;
    const next = change(() => replace(matches[at], replaceInput.value, how()));
    find();
    at = atOrAfter(next);
    tell();
    if (matches.length) select(matches[at]);
  }
  function replaceEach() {
    if (!input.value || !ready()) return;
    if (isOld()) look();
    change(() => replaceAll(matches, replaceInput.value, how()));
    look();
  }

  function open({ replace: more = false } = {}) {
    isOpen = true;
    withReplace = Boolean(more);
    setShown(replaceRow, withReplace, "flex");
    setShown(bar, true, "flex");
    look();
    input.focus();
    input.select();
  }
  function close({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    setShown(bar, false, "flex");
    onMatches();
    if (restoreFocus) onClose?.();
  }

  input.addEventListener("input", () => look({ jump: true }));
  bar.addEventListener("keydown", (event) => {
    const act = {
      Escape: () => close({ restoreFocus: true }),
      Enter: event.target === input ? () => step(event.shiftKey ? -1 : 1) : event.target === replaceInput ? replaceOne : null,
    }[event.key];
    if (isComposing(event) || !(onKey(event) || act)) return;
    event.preventDefault();
    event.stopPropagation();
    act?.();
  });
  sync();

  return {
    el: bar,
    input,
    replaceInput,
    replaceRow,
    replaceBtn,
    replaceAllBtn,
    countText,
    checks,
    get isOpen() {
      return isOpen;
    },
    // Whether the line to replace words is there too.
    get withReplace() {
      return isOpen && withReplace;
    },
    get matches() {
      return matches.slice();
    },
    // The one that is shown, or null.
    get match() {
      return matches[at] ?? null;
    },
    open,
    close,
    step,
    // Something in the work changed.
    refresh() {
      if (isOpen && !changing) look();
    },
    // Something that scope() says may have changed.
    sync() {
      if (!isOpen) return;
      if (!changing && keyNow() !== builtFor) look();
      else syncReplace();
    },
    dispose() {
      isOpen = false;
      bar.remove();
    },
  };
}
