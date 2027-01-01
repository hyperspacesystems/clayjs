// Order as a short string: slides, things and paragraphs sort by it, so moving one changes only its
// own. A key is a base-62 fraction, and there is always room between two that do not end in "0".
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function middle(a, b) {
  if (b !== null) {
    let n = 0;
    while (n < b.length && (a[n] || "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + middle(a.slice(n), b.slice(n));
  }
  const from = a ? DIGITS.indexOf(a[0]) : 0;
  const to = b ? DIGITS.indexOf(b[0]) : DIGITS.length;
  if (to - from > 1) return DIGITS[Math.round((from + to) / 2)];
  if (b && b.length > 1) return b.slice(0, 1);
  return DIGITS[from] + middle(a.slice(1), null);
}

// A key between a and b, where null is the start or the end. A key somebody wrote by hand may leave
// no room or hold other characters: then the answer is null, and the list needs new keys.
export function keyBetween(a = null, b = null) {
  if ([a, b].some((key) => key !== null && !/^[0-9A-Za-z]+$/.test(key))) return null;
  if (b !== null && /^0*$/.test(b.startsWith(a ?? "") ? b.slice((a ?? "").length) : "1")) return null;
  if (a !== null && b !== null && a >= b) return null;
  return middle(a ?? "", b);
}

// So many keys between a and b. Nulls where there is no room.
export function keysBetween(a, b, count) {
  if (!count) return [];
  const key = keyBetween(a, b);
  if (key === null) return Array(count).fill(null);
  const before = count >> 1;
  return [...keysBetween(a, key, before), key, ...keysBetween(key, b, count - before - 1)];
}

// Keys for a whole list, with room before, between and after them.
export const keysFor = (count) => Array.from({ length: count }, (_, at) => String(at).padStart(5, "0") + "V");
