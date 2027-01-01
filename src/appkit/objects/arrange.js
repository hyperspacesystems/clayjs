import { align, changeOf, distribute } from "./geometry.js";

const DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const FAR = 10; // an arrow key, in the stage's units, and 1 with Shift

// The layer order after some layers moved, as the things to put somewhere else, one after another:
// [{ id, after }], where `after` is what lies right behind it then, or null at the very back.
//   layers     lists of ids that move as one, from the back to the front
//   isChosen   (layer) => boolean
export function reorder(layers, isChosen, how) {
  const others = layers.filter((layer) => !isChosen(layer));
  const chosen = layers.filter(isChosen);
  let next = how === "front" ? [...others, ...chosen] : how === "back" ? [...chosen, ...others] : [...layers];
  if (how === "forward" || how === "backward") {
    const by = how === "forward" ? 1 : -1;
    for (let i = by > 0 ? next.length - 2 : 1; i >= 0 && i < next.length; i -= by) {
      if (isChosen(next[i]) && !isChosen(next[i + by])) [next[i], next[i + by]] = [next[i + by], next[i]];
    }
  }
  const before = layers.flat();
  const after = next.flat();
  const moving = new Set(chosen.flat());
  return after.map((id, i) => ({ id, after: after[i - 1] ?? null })).filter(({ id }, i) => moving.has(id) && before[i] !== id);
}

// What the menus, the toolbar and the keys do with the chosen things, declared once on the app's list of
// commands. Each one hands the app a list of changes, as a drag does. Returns what turns them off.
//   adding   { get(), set(on) }, where a finger needs a way to choose several
export function defineArrange({ commands, selection, objects, box, frame, commit, open, newGroup, adding = null }) {
  const units = () => selection.units().map((ids) => ids.map((id) => ({ id, ...box(id) })));
  const chosen = () => objects().filter(({ id }) => selection.has(id));
  const movable = () => selection.units().flat();
  const fewer = (count) => () => selection.units().length < count;

  function place(boxes, how) {
    const changes = boxes.map(({ id, ...one }) => ({ id, box: changeOf(box(id), one) })).filter((change) => change.box);
    if (changes.length) commit(changes, how);
  }

  const defined = ["lock"];
  const define = (id, label, keys, run, disabled, more = {}) => {
    commands.define(id, { label, keys, run, disabled, ...more });
    defined.push(id);
  };
  // Tab, Enter, Escape and the arrows are the stage's own. Elsewhere they walk through menus and fields.
  const local = { local: true };

  for (const [how, label] of Object.entries({
    left: "Align left",
    center: "Align center",
    right: "Align right",
    top: "Align top",
    middle: "Align middle",
    bottom: "Align bottom",
  })) {
    define("align-" + how, label, undefined, () => place(align(units(), how, frame()), "align"), fewer(1));
  }
  define("distribute-across", "Distribute horizontally", undefined, () => place(distribute(units(), "x"), "distribute"), fewer(3));
  define("distribute-down", "Distribute vertically", undefined, () => place(distribute(units(), "y"), "distribute"), fewer(3));

  const isChosen = (layer) => layer.some((id) => movable().includes(id));
  const order = (how) => reorder(selection.layers(), isChosen, how);
  for (const [how, label, keys] of [
    ["front", "Bring to front", "Mod+Shift+ArrowUp"],
    ["forward", "Bring forward", "Mod+ArrowUp"],
    ["backward", "Send backward", "Mod+ArrowDown"],
    ["back", "Send to back", "Mod+Shift+ArrowDown"],
  ]) {
    define("order-" + how, label, keys, () => commit(order(how), "order"), () => !order(how).length);
  }

  // One group is not grouped again, and things of two groups become one.
  define("group", "Group", ["Mod+G", "Mod+Alt+G"], () => {
    const group = newGroup();
    commit(movable().map((id) => ({ id, group })), "group");
  }, fewer(2));
  define("ungroup", "Ungroup", ["Mod+Shift+G", "Mod+Alt+Shift+G"], () => {
    const groups = new Set(chosen().map(({ group }) => group).filter(Boolean));
    commit(objects().filter(({ group }) => groups.has(group)).map(({ id }) => ({ id, group: null })), "ungroup");
  }, () => !chosen().some(({ group }) => group));

  const locked = () => chosen().length > 0 && chosen().every((one) => one.locked);
  commands.define("lock", {
    label: "Lock",
    checked: locked,
    disabled: () => !chosen().length,
    run() {
      const to = !locked();
      commit(chosen().filter((one) => Boolean(one.locked) !== to).map(({ id }) => ({ id, locked: to })), to ? "lock" : "unlock");
    },
  });

  define("select-all", "Select all", "Mod+A", () => selection.all(), () => !objects().some((one) => !one.locked));
  if (adding) define("select-more", "Select more", undefined, () => adding.set(!adding.get()), () => !chosen().length, { checked: adding.get });
  define("next-thing", "Next item", "Tab", () => selection.step(1), () => !selection.beside(1), local);
  define("previous-thing", "Previous item", "Shift+Tab", () => selection.step(-1), () => !selection.beside(-1), local);
  define("leave-thing", "Deselect", "Escape", () => selection.leave(), () => !chosen().length, local);
  define("open-thing", "Edit text", "Enter", () => open(chosen()[0].id), () => chosen().length !== 1 || locked(), local);

  for (const [name, [dx, dy]] of Object.entries(DIRECTIONS)) {
    const key = "Arrow" + name[0].toUpperCase() + name.slice(1);
    const nudge = (by) => () => place(units().flat().map((one) => ({ ...one, x: one.x + dx * by, y: one.y + dy * by })), "nudge");
    define("nudge-" + name, "Move " + name, key, nudge(FAR), fewer(1), local);
    define("nudge-" + name + "-finely", "Move " + name + " a little", "Shift+" + key, nudge(1), fewer(1), local);
  }
  return () => defined.forEach((id) => commands.set(id, null));
}
