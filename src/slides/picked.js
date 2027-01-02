// The slides that a command is for: the open one, and the others that somebody chose with it in the list. Whoever goes to
// another slide in any other way has that one alone.
//   onChange()   others are chosen, and the open one stayed
export function createPicked({ stage, onChange }) {
  let others = new Set();
  let beside = null; // the open slide they were chosen with
  let from = null; // where a press with Shift counts from
  let adding = false; // a tap adds a slide or takes it away

  const isOn = () => beside !== null && beside === stage.now;
  const ids = () => stage.slides().filter((id) => id === stage.now || (isOn() && others.has(id)));
  function choose(list, now = stage.now, start = now) {
    adding = adding && isOn();
    [others, beside, from] = [new Set(list), now, start];
    if (stage.now === now) onChange();
    else stage.show(now);
  }

  return {
    ids,
    choose,
    only: (id = stage.now) => choose([id], id),
    // Adds one or takes it away. The open one is always chosen, so without it the next one opens.
    toggle(id) {
      const list = ids();
      if (!list.includes(id)) return choose([...list, id], id);
      const rest = list.filter((one) => one !== id);
      if (rest.length) choose(rest, id === stage.now ? rest[Math.min(list.indexOf(id), rest.length - 1)] : stage.now);
    },
    // All from the first one chosen to this one.
    reach(id) {
      const all = stage.slides();
      const start = isOn() && all.includes(from) ? from : stage.now;
      const [first, last] = [all.indexOf(start), all.indexOf(id)].sort((a, b) => a - b);
      choose(all.slice(first, last + 1), id, start);
    },
    get adding() {
      return adding && isOn();
    },
    setAdding(on) {
      choose(ids());
      adding = on;
      onChange();
    },
  };
}
