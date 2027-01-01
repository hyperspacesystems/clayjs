// What is selected on a stage, by id. The app's list of things is read each time, so a thing a coworker
// takes away, locks or groups is never selected as it was before.
//   objects() -> [{ id, locked, group }], from the back to the front
// A group is only a wider selection: one click takes all of it, and a second click goes to the one
// thing. A locked thing can be selected, or nobody could unlock it, but only by itself being clicked.
export function createSelection({ objects, onChange = () => {} }) {
  let chosen = new Set();
  let entered = null;

  const find = (id) => objects().find((one) => one.id === id);
  const together = (one) => (one.group && one.group !== entered ? objects().filter(({ group }) => group === one.group) : [one]);

  function choose(ids, group = entered) {
    const same = ids.length === chosen.size && ids.every((id) => chosen.has(id));
    chosen = new Set(ids);
    entered = group;
    if (!same) onChange();
  }

  const api = {
    // What puts the selection back as it is now, for a gesture that is given up.
    keep() {
      const was = [[...chosen], entered];
      return () => choose(...was);
    },
    // In the order of the layers, whatever the order they were chosen in.
    ids: () => objects().filter(({ id }) => chosen.has(id)).map(({ id }) => id),
    has: (id) => chosen.has(id) && Boolean(find(id)),
    clear: () => choose([], null),
    set: (ids) => choose(objects().filter(({ id }) => ids.includes(id)).map(({ id }) => id), null),
    // A click, or the start of a drag. Pressing something that is selected keeps the whole selection,
    // so a drag moves all of it.
    press(id, { add = false } = {}) {
      const one = find(id);
      if (!one) return add ? undefined : api.clear();
      if (one.group !== entered && !add) entered = null;
      const ids = together(one).map((each) => each.id);
      const has = ids.every((each) => chosen.has(each));
      if (add) return choose(has ? api.ids().filter((each) => !ids.includes(each)) : [...api.ids(), ...ids]);
      return has ? undefined : choose(ids);
    },
    // The same thing clicked again, with no drag: out of several to this one, and into its group.
    again(id) {
      const one = find(id);
      if (!one || !chosen.has(id)) return;
      const ids = together(one).map((each) => each.id);
      if (ids.length < chosen.size) choose(ids);
      else if (one.group) choose([id], one.group);
    },
    // Everything a dragged box touches, and what was chosen before it with Shift. `touches` says it for one id.
    around(touches, { keep = [] } = {}) {
      const hit = objects().filter((one) => !one.locked && touches(one.id)).flatMap((one) => (one.group ? objects().filter(({ group, locked }) => group === one.group && !locked) : [one])).map(({ id }) => id);
      choose([...new Set([...keep, ...hit])], null);
    },
    all: () => choose(objects().filter(({ locked }) => !locked).map(({ id }) => id), null),
    // Tab and Shift Tab: from thing to thing, a group as one. Null at either end, where Tab leaves the stage.
    beside(by) {
      const list = objects();
      const units = list.map(together).filter((unit, at) => unit[0].id === list[at].id);
      const now = units.findIndex((unit) => unit.some(({ id }) => chosen.has(id)));
      const next = units[now === -1 ? (by > 0 ? 0 : units.length - 1) : now + by];
      return next?.map(({ id }) => id) ?? null;
    },
    step: (by) => choose(api.beside(by) ?? api.ids()),
    // Escape: from one thing in a group to the whole group, then to nothing.
    leave: () => choose(entered ? objects().filter(({ group }) => group === entered).map(({ id }) => id) : [], null),
    // Everything as the layer order sees it: a group whose things lie next to each other is one.
    layers() {
      const layers = [];
      let last = null;
      for (const one of objects()) {
        if (one.group && one.group !== entered && last?.group === one.group) layers.at(-1).push(one.id);
        else layers.push([one.id]);
        last = one;
      }
      return layers;
    },
    // The selection as the things that move as one: a group, or one thing. Locked things stay where they are.
    units() {
      const units = new Map();
      for (const one of objects()) {
        if (!chosen.has(one.id) || one.locked) continue;
        const key = one.group && one.group !== entered ? "group " + one.group : "one " + one.id;
        units.set(key, [...(units.get(key) ?? []), one.id]);
      }
      return [...units.values()];
    },
    // After the app's things changed: what is gone is not selected any more.
    refresh() {
      const left = api.ids();
      if (left.length !== chosen.size) choose(left);
    },
  };
  return api;
}
