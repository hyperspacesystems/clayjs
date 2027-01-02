import { chordHint, isComposing, isMacPlatform, keysHere, parseChord } from "./keys.js";
import { readItems } from "./menu-items.js";

const SIGN_PLACES = { "-": "Minus", "=": "Equal", "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash", ";": "Semicolon", "'": "Quote", "`": "Backquote", ",": "Comma", ".": "Period", "/": "Slash" };

// A key is also read by its place: Shift turns 5 into % and . into >, ⌥5 types ∞ on a Mac, and a
// Russian keyboard types и where B is. A place that types another Latin letter or sign is that key's.
function keyMatches(chord, event) {
  const key = event.key?.length === 1 ? event.key.toLowerCase() : (event.key ?? "");
  if (key === chord.key) return true;
  const place = event.code ?? "";
  if (/^\d$/.test(chord.key)) return place === `Digit${chord.key}` && !/^[a-z]$/.test(key);
  if (/^[a-z]$/.test(chord.key)) return place === `Key${chord.key.toUpperCase()}` && !/^[ -~]$/.test(key);
  return chord.shift && Object.hasOwn(SIGN_PLACES, chord.key) && place === SIGN_PLACES[chord.key];
}

// Shift is only how some keyboards type a sign: + is Shift and = on one, and a key of its own on another.
const isSign = (key) => key.length === 1 && !/[\s\p{L}\p{N}]/u.test(key);

function chordMatches(chord, event, mac) {
  if (chord.unknown || isComposing(event) || !keyMatches(chord, event)) return false;
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  return (
    Boolean(mod) === (chord.mod || (!mac && chord.ctrl)) &&
    Boolean(other) === (mac && chord.ctrl) &&
    Boolean(event.altKey) === chord.alt &&
    (chord.shift ? event.shiftKey : isSign(chord.key) || !event.shiftKey)
  );
}

const answer = (value) => Boolean(typeof value === "function" ? value() : value);

// An app's commands, each declared once: its label, its keys, whether it can run and whether it is
// on. The menu bar, the toolbar, More and the keyboard all read this list, so they cannot disagree.
//   define(id, { label, keys, run, disabled, checked, icon, kind, value, ... })
//     keys      "Mod+B", or { mac, other } where the two differ; a list for more than one
//     disabled  true, or a function that answers from the app's own state, read each time
//     checked   the command is on or off, and its menu row has a check mark: a function that
//               answers, or true or false to start from, and setChecked says it from then on
//     local     its keys work only while the work area is in use (handleKey)
//     hint      keys to show that the browser has by itself, such as those for copy and paste
//     the rest is how its button looks (toolbar.js)
//   A command with no `run` is off. The app sets one with set(id, fn), and null takes it away.
export function createCommands({ platform = globalThis.navigator?.platform } = {}) {
  const mac = isMacPlatform(platform);
  const specs = new Map();
  const handlers = new Map();
  const doubles = new Map();
  const pressed = new Map();
  const listeners = new Set();
  const emit = (id, what) => {
    for (const fn of listeners) fn(id, what);
  };

  const chordsOf = (id) => keysHere(specs.get(id)?.keys, mac).map(parseChord);

  function set(id, fn) {
    if (typeof fn === "function") handlers.set(id, fn);
    else handlers.delete(id);
    emit(id, "handler");
  }

  const can = (id) => handlers.has(id) && !answer(specs.get(id)?.disabled);

  const run = (id) => (can(id) ? handlers.get(id)() : undefined);

  function isChecked(id) {
    const checked = specs.get(id)?.checked;
    return typeof checked === "function" ? Boolean(checked()) : (pressed.get(id) ?? checked === true);
  }

  const label = (id) => specs.get(id)?.label ?? id;

  // The command's row in a menu: the same words, keys, state and handler as its button.
  function row(id, more) {
    const spec = specs.get(id);
    const [first] = spec?.hint ? [parseChord(spec.hint)] : chordsOf(id);
    return {
      id,
      label: label(id),
      ...(first ? { detail: chordHint(first, mac) } : {}),
      disabled: !can(id),
      ...(spec?.checked !== undefined ? { checked: isChecked(id) } : {}),
      onSelect: () => run(id),
      ...more,
    };
  }

  const api = {
    mac,
    define(id, { run: fn, ...spec } = {}) {
      specs.set(id, { ...specs.get(id), ...spec });
      if (fn !== undefined) set(id, fn);
      return api;
    },
    set,
    // What the second click of a double-click on a toolbar button runs (a tool kept on).
    setDouble(id, fn) {
      if (typeof fn === "function") doubles.set(id, fn);
      else doubles.delete(id);
    },
    can,
    run,
    runTool: (id, event) => (event?.detail === 2 && doubles.has(id) ? doubles.get(id)() : run(id)),
    isChecked,
    // Whether the command can be on at all: it says so itself, or the app has told its state.
    isSwitch: (id) => specs.get(id)?.checked !== undefined || pressed.has(id),
    setChecked(id, on) {
      if (pressed.get(id) === Boolean(on)) return;
      pressed.set(id, Boolean(on));
      emit(id, "state");
    },
    ids: () => [...specs.keys()],
    spec: (id) => specs.get(id) ?? null,
    label,
    // A menu as an app writes it: see menu-items.js. A command that this screen does not have has no row.
    rows: (items) => readItems(items, { mac, rowOf: (id, more) => (specs.has(id) || more.label ? row(id, more) : null) }),
    row,
    // For the app's own keydown listener, which knows when a field has the keys. Two commands can have
    // one key (Delete takes the chosen thing, or the slide): the first that can run now has it. A command
    // with `local` has its keys only while the work area is in use, so Tab still walks through the toolbar.
    // skip has the ids whose keys do something else just now, such as select all while somebody types.
    handleKey(event, { local = true, skip = [] } = {}) {
      const id = [...specs.keys()].find((name) => !skip.includes(name) && (local || !specs.get(name).local) && chordsOf(name).some((chord) => chordMatches(chord, event, mac)) && can(name));
      if (!id) return false;
      event.preventDefault();
      run(id);
      return true;
    },
    // After the app's own state changes what a command's `disabled` or `checked` answers.
    refresh(ids = [...specs.keys()]) {
      for (const id of ids) {
        emit(id, "handler");
        emit(id, "state");
      }
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}
