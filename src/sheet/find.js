import { createFindBar as createKitFindBar } from "../appkit/find-bar.js";
import { a1 } from "./commit.js";
import { keyIntent } from "./keys.js";
import { createSelection, selectCell } from "./selection.js";

const isFormulaCell = (cell) =>
  Boolean(cell && cell.content !== null && typeof cell.content === "object" && typeof cell.content.f === "string");

// A test of one cell's text under the find options: Match case, and Match entire cell.
export function textMatcher(query, { matchCase = false, wholeCell = false } = {}) {
  const q = String(query ?? "");
  if (!q) return () => false;
  const norm = matchCase ? (text) => String(text ?? "") : (text) => String(text ?? "").toLowerCase();
  const needle = norm(q);
  return wholeCell ? (text) => norm(text) === needle : (text) => norm(text).includes(needle);
}

// A whole-cell match holds the query once, so replacing every occurrence covers it too.
export function replaceOccurrences(source, query, replacement, { matchCase = false } = {}) {
  const q = String(query ?? "");
  const src = String(source ?? "");
  if (!q) return src;
  const repl = String(replacement ?? "");
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return src.replace(new RegExp(escaped, matchCase ? "g" : "gi"), () => repl);
}

export function replaceNoticeText({ replaced, refused = 0, kept = 0, tabs = 1 }) {
  const cells = `Replaced ${replaced} ${replaced === 1 ? "cell" : "cells"}`;
  const parts = [tabs > 1 ? `${cells} on ${tabs} tabs.` : `${cells}.`];
  if (refused > 0) parts.push(`${refused} ${refused === 1 ? "formula" : "formulas"} would not be valid and ${refused === 1 ? "was" : "were"} left alone.`);
  if (kept > 0) parts.push(kept === 1 ? "1 cell was left alone because replacing would damage its value." : `${kept} cells were left alone because replacing would damage their values.`);
  return parts.join(" ");
}

// What Replace types into a cell, or why it leaves the cell: "skipped" (the text does not match),
// "refused" (it would be a broken formula) or "kept". A number is replaced in the text it shows,
// "$2,200.00", so it is changed only when that text stands for exactly the number the cell holds: a
// rounded 1,234.57 would lose the rest of its decimals. A search with no digit in it, such as the
// comma in "Smith, John", never takes the marks a number is shown with: 1,000 keeps its comma. The
// new text is typed without its grouping marks, so $2,200.00 with "200" made "20" is $220.00 and not
// the text "$2,20.00", and it is "kept" when it reads as no number and nobody typed letters.
function replacedText(grid, cell, ref, { query, replacement, searchFormulas, matchCase, wholeCell }) {
  const options = { matchCase, wholeCell };
  const hit = textMatcher(query, options);
  const swap = (text) => replaceOccurrences(text, query, replacement, options);
  const input = grid.input(ref);
  if (isFormulaCell(cell)) {
    if (!searchFormulas || !hit(input)) return { outcome: "skipped" };
    const next = swap(input);
    return grid.ruleFormula(next) === null ? { outcome: "refused" } : { next };
  }
  if (cell.content === null || !hit(cell.text)) return { outcome: "skipped" };
  if (typeof cell.content === "number") {
    if (!/\d/.test(query)) {
      const bare = String(cell.content);
      return hit(bare) ? { next: swap(bare) } : { outcome: "skipped" };
    }
    if (grid.readNumber(cell.text) !== cell.content) return { outcome: "kept" };
    const bare = (text) => text.split(grid.region().group).join("").replace(/^(\D*)0+(?=\d)/, "$1");
    // A German date's dots are not grouping marks.
    const next = grid.readNumber(bare(cell.text)) === cell.content ? bare(swap(cell.text)) : swap(cell.text);
    return next === "" || /\p{L}/u.test(replacement) || grid.readNumber(next) !== null ? { next } : { outcome: "kept" };
  }
  // Text the editor shows with an apostrophe, such as '0123, stays text.
  const mark = input === `'${cell.text}` ? "'" : "";
  const next = mark + swap(cell.text);
  if (cell.effectiveFmt !== "@" && next.startsWith("=") && next.length > 1 && grid.ruleFormula(next) === null) return { outcome: "refused" };
  return { next };
}

function applyCellReplacement(grid, ref, options) {
  const cell = grid?.cell?.(ref);
  if (!cell || cell.covered || !options.query) return "skipped";
  const { next, outcome } = replacedText(grid, cell, ref, options);
  if (outcome) return outcome;
  try {
    grid.set(ref, next);
  } catch (error) {
    if (error?.name !== "GridRefused") throw error;
    return "refused";
  }
  return "replaced";
}

export function replaceAllOnTab(tab, { query, replacement, searchFormulas = false, matchCase = false, wholeCell = false, history = null, runWrite = (fn) => fn() } = {}) {
  const grid = tab?.grid;
  const counts = { replaced: 0, refused: 0, kept: 0, skipped: 0 };
  if (!grid || !query) return counts;
  const options = { query, replacement, searchFormulas, matchCase, wholeCell };
  const matches = findMatches([tab], options);
  const exec = () => {
    for (const match of matches) counts[applyCellReplacement(grid, match.ref, options)] += 1;
  };
  runWrite(() => {
    if (history?.group) history.group(tab.id, exec);
    else exec();
  });
  return counts;
}

// Replace all over several tabs: one outer group makes it one undo entry.
export function replaceAllOnTabs(tabs, activeTab, options = {}) {
  const total = { replaced: 0, refused: 0, kept: 0, tabs: 0 };
  const all = () => {
    for (const tab of tabs) {
      const { replaced, refused, kept } = replaceAllOnTab(tab, options);
      total.replaced += replaced;
      total.refused += refused;
      total.kept += kept;
      if (replaced > 0) total.tabs += 1;
    }
  };
  if (options.history?.group) options.history.group(activeTab, all);
  else all();
  return total;
}

export function findMatches(tabs, { query, searchFormulas = false, matchCase = false, wholeCell = false } = {}) {
  const raw = String(query ?? "");
  if (!raw) return [];
  const hit = textMatcher(raw, { matchCase, wholeCell });
  const matches = [];

  for (const tab of tabs) {
    const size = tab.grid ? tab.grid.size : (tab.size ?? { rows: 0, cols: 0 });
    const rows = size.rows ?? 0;
    const cols = size.cols ?? 0;
    for (let r = 0; r < rows; r++) {
      if (tab.rowHidden?.(r)) continue;
      for (let c = 0; c < cols; c++) {
        const ref = a1(r, c);
        const cell = tab.grid ? tab.grid.cell(ref) : tab.cell?.(r, c);
        if (!cell || cell.covered) continue;
        const hasFormula = isFormulaCell(cell);
        // A formula as the editor shows it, in the file's region, which is what Replace changes.
        const haystack = searchFormulas && hasFormula ? (tab.grid?.input(ref) ?? cell.content.f) : (cell.text ?? "");
        if (haystack && hit(haystack)) {
          matches.push({ tab: tab.id, tabName: tab.name ?? "", r, c, ref, formula: hasFormula });
        }
      }
    }
  }
  return matches;
}

const OPTIONS = [
  { id: "matchCase", attr: "case", label: "Match case" },
  { id: "wholeCell", attr: "whole", label: "Match entire cell" },
  { id: "searchFormulas", attr: "formulas", label: "Search formulas" },
  { id: "thisTab", attr: "tab", label: "This tab only" },
];
const NOT_REPLACED = {
  refused: "1 formula would not be valid and was left alone.",
  kept: "Replace would damage this cell's value, so it was left alone. Edit it in the cell.",
};

export function createFindBar({
  theme,
  container,
  getTabs,
  getActivePos,
  getActiveTab = () => getActivePos()?.tab ?? getTabs()[0]?.id ?? "",
  history = null,
  runWrite = (fn) => {
    fn();
    return true;
  },
  onSelectMatch,
  onNotice,
  onAfterReplace,
  onBeforeAction,
  onClose,
}) {
  const platform = container.ownerDocument.defaultView?.navigator?.platform ?? "";
  // The tabs a search covers: every tab, or the shown one with This tab only.
  const tabsFor = ({ thisTab }) => getTabs().filter((tab) => !thisTab || tab.id === getActiveTab());
  let order = new Map();
  const at = ({ tab, r, c }) => [order.get(tab) ?? 0, r, c];
  const bar = createKitFindBar({
    name: "sheet",
    label: "Find in sheet",
    theme,
    container,
    options: OPTIONS,
    search(how) {
      const tabs = tabsFor(how);
      order = new Map(tabs.map(({ id }, n) => [id, n]));
      return findMatches(tabs, how).map((match) => ({ ...match, at: at(match) }));
    },
    from: (match) => at((order.has(match?.tab) ? match : getActivePos()) ?? { r: 0, c: 0 }),
    select: (match) => onSelectMatch?.(match),
    // A formula's result matches the search, but only the formula text can be replaced.
    canReplace: ({ formula }, { searchFormulas }) => searchFormulas || !formula,
    replace(match, replacement, how) {
      const grid = getTabs().find(({ id }) => id === match.tab)?.grid;
      // Undo is kept per tab, so the match's tab is shown before its cell changes.
      if (match.tab !== getActiveTab()) onSelectMatch?.(match);
      let outcome = "skipped";
      runWrite(() => (outcome = applyCellReplacement(grid, match.ref, { ...how, replacement })));
      if (NOT_REPLACED[outcome]) onNotice?.(NOT_REPLACED[outcome]);
      else if (outcome === "skipped" && match.formula && !how.searchFormulas) onNotice?.("That match is a formula's result. Turn on Search formulas to change the formula.");
      onAfterReplace?.();
      return at({ ...match, c: match.c + 1 });
    },
    replaceAll(matches, replacement, how) {
      const result = replaceAllOnTabs(tabsFor(how).filter(({ grid }) => grid), getActiveTab(), { ...how, replacement, history, runWrite });
      onAfterReplace?.();
      onNotice?.(replaceNoticeText(result));
    },
    scope: () => (bar?.checks.thisTab.checked ? getActiveTab() : ""),
    ready: onBeforeAction,
    // Inside the bar, Ctrl+H would open the browser's history and Ctrl+F the browser's find.
    onKey(event) {
      const { type } = keyIntent(event, { platform }) ?? {};
      if (type !== "find" && type !== "findReplace") return false;
      bar.open({ replace: type === "findReplace" || bar.withReplace });
      return true;
    },
    onClose,
  });
  return bar;
}

export function createFindController(ctx) {
  let bar = null;

  function ensureBar() {
    bar ??= createFindBar({
      theme: ctx.chrome.theme,
      container: ctx.chrome.findSlot,
      getTabs: () => ctx.tabs.shown().map((t) => ({ id: t.id, name: t.name, grid: ctx.gridOf(t.table), rowHidden: ctx.viewOf(t.id).rowHidden })),
      getActiveTab: () => ctx.tabs.activeId || ctx.getSel()?.tab || "",
      getActivePos: () => {
        const info = ctx.activeCellInfo();
        const sel = ctx.getSel();
        return info
          ? { tab: info.tab, r: Math.max(0, info.r), c: Math.max(0, info.c) }
          : { tab: sel?.tab ?? "", r: 0, c: 0 };
      },
      history: ctx.history,
      runWrite: (fn) => ctx.writeGrid(fn),
      onBeforeAction: () => ctx.ensureReadyForAction(),
      onAfterReplace: () => {
        ctx.refreshStatus();
        ctx.syncUI({ announce: true });
      },
      onNotice: (msg) => ctx.chrome.showNotice(msg),
      onSelectMatch: (match) => {
        if (!ctx.ensureReadyForAction()) return;
        const view = ctx.viewOf(match.tab);
        if (view.rows.length === 0 || view.cols.length === 0) return;
        const sel = ctx.getSel();
        const entered = match.tab !== sel?.tab;
        if (entered) ctx.tabs.show(match.tab);
        const base = entered ? createSelection(view, match.tab) : sel;
        ctx.applyMove(selectCell(view, base, match.r, match.c, { extend: false }), { announce: true, enteredTab: entered });
      },
      onClose: () => ctx.editor.focus(),
    });
    return bar;
  }

  return {
    open: (opts) => ensureBar().open(opts),
    syncTab: () => bar?.sync(),
    refresh: () => bar?.refresh(),
    dispose: () => bar?.dispose(),
  };
}
