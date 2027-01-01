// What a kit says in the console when an app's code names something it does not have: the slip, with the closest
// right name. Each is said once, however often the kit looks.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// What other libraries call it.
const ELSEWHERE = { onclick: "run", action: "run", handler: "run", callback: "run", title: "label", text: "label", shortcut: "keys", shortcuts: "keys", hotkey: "keys", children: "items", submenu: "items", active: "checked", selected: "current" };

export function meant(name, names) {
  const other = ELSEWHERE[String(name).toLowerCase()];
  if (names.includes(other)) return `; did you mean "${other}"?`;
  const [near] = names.map((known) => [distance(String(name).toLowerCase(), known.toLowerCase()), known]).sort((a, b) => a[0] - b[0]);
  return near && near[0] <= 3 ? `; did you mean "${near[1]}"?` : "";
}

export function createSlips(owner) {
  const said = new Set();
  // A list as the app gave it, without what is no entry. Anything else is an empty list.
  function listOf(value, where, call) {
    if (Array.isArray(value)) return value.filter((entry) => entry != null || say(`${where} has an empty entry`, call));
    if (value != null) say(`${where} has to be an array`, call);
    return [];
  }
  function say(message, call = "mount") {
    const text = `${owner}.${call}: ${message}`;
    if (said.has(text)) return;
    said.add(text);
    console.warn(text);
  }
  return {
    say,
    listOf,
    names(given, known, where, call) {
      for (const name of Object.keys(given ?? {})) if (!known.includes(name)) say(`${where} has no "${name}"${meant(name, known)}`, call);
    },
    oneOf(value, known, where, call) {
      if (!known.includes(value)) say(`${where} is "${value}", and it can be ${known.map((name) => `"${name}"`).join(" or ")}`, call);
    },
  };
}
