import { isMacPlatform, keysHint } from "./keys.js";

const answer = (value, ...given) => (typeof value === "function" ? value(...given) : value);

// What an app gave, where a null is as good as nothing.
export const givenTo = (given) => Object.fromEntries(Object.entries(given ?? {}).filter(([, value]) => value !== null));

// A hidden item can leave a line at an end, or two together.
const tidy = (rows) => {
  const out = rows.filter((row, at) => row.type !== "separator" || (at > 0 && rows[at - 1].type !== "separator"));
  if (out.at(-1)?.type === "separator") out.pop();
  return out[0]?.type === "separator" ? out.slice(1) : out;
};

// What a menu lists, from how an app writes it to how Bevel's menu takes it (bevel-menu.js). clay.menubar and an
// app's kit both read their items here, so an item has the same fields everywhere:
//   label, id, keys, run, disabled, checked, danger, font, editOnly, and items for a submenu
//   { type: "separator" }, { type: "swatches", label, colors, current, run }
//   a command's id, or { command, ...more }, where the app has commands: rowOf(id, more) gives that row, or null
// disabled, checked, current and items can be functions, asked when the menu opens.
//   ctx       given to run and to items, with the item's own id. Without it, run gets what the menu gives
//   editing   false leaves out what is only for editing
//   call      runs what an item does: call(run, ...what it is given)
//   ask       reads what can be a function: ask(value, its name)
// what is the name of the list itself. Without rowOf there are no commands: an item that names one is drawn by its own
// label, and left out when it has none.
export function readItems(source, { ctx = null, editing = true, mac = isMacPlatform(), rowOf = null, call = (fn, ...given) => fn(...given), ask = (value) => answer(value) } = {}, what = "items") {
  const given = ask(() => answer(source, ...(ctx ? [ctx] : [])), what);
  if (!Array.isArray(given)) return [];
  const rows = given.map((entry) => {
    const item = typeof entry === "string" ? { command: entry } : entry;
    if (!item || typeof item !== "object" || (item.editOnly && !editing)) return null;
    const { command, editOnly, run, onSelect, keys, ...own } = givenTo(item);
    // As the item's own method, so `this` is the item.
    const read = (what) => ask(typeof own[what] === "function" ? () => item[what]() : own[what], `${what} of the item "${own.label ?? command}"`);
    if (command && (rowOf || own.label === undefined)) {
      if (own.checked != null) own.checked = Boolean(read("checked"));
      // A command that is off stays off, also in a row that says nothing against it.
      if (own.disabled !== undefined && !read("disabled")) delete own.disabled;
      else if (own.disabled !== undefined) own.disabled = true;
      return rowOf?.(command, own) ?? null;
    }
    if (own.type === "separator") return { type: "separator" };
    const fn = run ?? onSelect;
    const whole = own.type === "swatches" || own.type === "sizes";
    const act = fn && ctx ? (whole ? (...picked) => call(fn, ...picked, ctx) : () => call(fn, { ...ctx, id: own.id ?? own.label ?? "" })) : fn;
    const row = { ...own, ...(act ? { onSelect: act } : {}) };
    if (whole) return own.current === undefined ? row : { ...row, current: read("current") };
    const hint = keysHint(keys, mac);
    if (hint) row.detail = hint;
    if (own.disabled !== undefined) row.disabled = Boolean(read("disabled"));
    if (own.checked != null) row.checked = Boolean(read("checked"));
    if (Array.isArray(own.items) || typeof own.items === "function") {
      row.items = readItems(own.items, { ctx, editing, mac, rowOf, call, ask }, `items of the item "${own.label}"`);
      if (!row.items.length) row.disabled = true;
    }
    return row;
  });
  return tidy(rows.filter(Boolean));
}
