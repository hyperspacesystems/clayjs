// The one way a typed value reaches the workbook. The tab, row and column are found again by id
// when the person commits, because a peer's merge or a rebuild can move rows or replace the
// table while the editor is open: the value lands in the cell the person chose, or nowhere.

const childOf = (el, test) => {
  for (let node = el?.firstElementChild ?? null; node !== null; node = node.nextElementSibling) if (test(node)) return node;
  return null;
};

export function tabTable(root, tab) {
  const section = childOf(root, (el) => el.localName === "section" && el.hasAttribute("item") && el.getAttribute("data-id") === tab);
  return childOf(section, (el) => el.localName === "table" && el.hasAttribute("grid"));
}

export function rowIndex(table, id) {
  let i = 0;
  for (const section of [table.tHead, ...table.tBodies]) {
    if (!section) continue;
    for (const tr of section.rows) {
      if (tr.getAttribute("data-id") === id) return i;
      i += 1;
    }
  }
  return -1;
}

export function colIndex(table, id) {
  const group = childOf(table, (el) => el.localName === "colgroup");
  let i = 0;
  for (let col = group?.firstElementChild ?? null; col !== null; col = col.nextElementSibling) {
    if (col.localName !== "col") continue;
    if (col.getAttribute("data-id") === id) return i;
    i += 1;
  }
  return -1;
}

export function colName(c) {
  let name = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export const a1 = (r, c) => `${colName(c)}${r + 1}`;

// "row 4", "rows 4 to 9", "column C", "columns C to E".
export function spanLabel(axis, first, last) {
  const [one, many, name] = axis === "rows" ? ["row", "rows", (i) => String(i + 1)] : ["column", "columns", colName];
  return first === last ? `${one} ${name(first)}` : `${many} ${name(first)} to ${name(last)}`;
}

// Today's date or the time now as a person in the file's region types it (`grid.region()`):
// "12/15/2026" or "3:07:45 PM" in the United States, "15.12.2026" or "15:07:45" in Germany. The
// grid reads it as a date or a time, as it reads typing.
export function nowText(date, time, { dateOrder, dateSep, clock }) {
  const pad = (n) => String(n).padStart(2, "0");
  if (!time) {
    const [d, m, y] = [date.getDate(), date.getMonth() + 1, date.getFullYear()];
    return dateOrder === "mdy" ? `${m}${dateSep}${d}${dateSep}${y}` : `${d}${dateSep}${m}${dateSep}${y}`;
  }
  const h = date.getHours();
  const rest = `:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return clock === 12 ? `${h % 12 || 12}${rest} ${h < 12 ? "AM" : "PM"}` : `${h}${rest}`;
}

const FILLED = ":scope > section[item] > table[grid] td:not(:empty), :scope > section[item] > table[grid] td[f]";

// A new file takes the region its creator's browser names (design 3.12), before the first person
// write: a file with no region, no commit and no cell content yet. A browser whose language names
// no launch region, or the United States, writes nothing. The region is its own step, so one undo
// takes it back. Returns whether it set one.
export function claimRegion(root, grid, language) {
  const tag = window.Sap.grid.regionFor(language);
  if (tag === null || tag === "en-US" || grid.region().tag !== "en-US") return false;
  if (/"(?:commit|parent)"/.test(root.querySelector(":scope > script[sheet-commit]")?.textContent ?? "")) return false;
  if (root.querySelector(FILLED) !== null) return false;
  grid.setRegion(tag);
  return true;
}

// Writes `text` into the cell { tab, row, col } as typed text (one `grid.set`, one action).
// Returns { ok: true, changed } or { ok: false, why } with why "gone" (the tab, row or column
// is no longer in the workbook) or "refused" (the Grid refused it; `error` says why). Text equal
// to the cell's own editor text changes nothing and makes no action.
export function commitCell(root, { tab, row, col }, text) {
  const table = tabTable(root, tab);
  const r = table ? rowIndex(table, row) : -1;
  const c = table ? colIndex(table, col) : -1;
  if (r === -1 || c === -1) return { ok: false, why: "gone" };
  const grid = window.Sap.grid(table);
  const ref = a1(r, c);
  if (grid.input(ref) === text) return { ok: true, changed: false };
  try {
    grid.set(ref, text);
  } catch (error) {
    if (error?.name !== "GridRefused") throw error;
    return { ok: false, why: "refused", error };
  }
  return { ok: true, changed: true };
}
