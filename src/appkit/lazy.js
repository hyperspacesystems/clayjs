// A part of an app that is fetched when somebody first uses it. One at a time, in the order they were asked for.
//   load()   the part, or null when it could not be fetched, which onFail says. The next call tries again
//   warm()   the same before anybody asks for it, so nothing is said when it fails
//   peek()   the part, or null when it is not here. put(part) gives it one
export const LAZY_FAIL_MESSAGE = "That tool could not load. Check your connection and try again.";

let last = Promise.resolve();
function queueImport(loader) {
  const next = last.then(loader);
  last = next.catch(() => {});
  return next;
}

export function lazyModule(loader, onFail) {
  let promise = null;
  let value = null;
  let asked = false;
  const warm = () => (promise ??= value ? Promise.resolve(value) : queueImport(loader).then(
    (part) => (value = part),
    () => {
      const tell = asked;
      promise = null;
      asked = false;
      if (tell) onFail?.();
      return null;
    },
  ));
  const load = () => {
    asked = true;
    return warm();
  };
  return {
    peek: () => value,
    put: (part) => (value = part),
    warm,
    load,
  };
}

// run gets these parts once all of them are here. When they are already, that is at once, so that what a press does is
// done inside of that press. how is "load" or "warm".
export function withParts(modules, run, how = "load") {
  const here = modules.map((one) => one.peek());
  if (here.every(Boolean)) return run(...here);
  return Promise.all(modules.map((one) => one[how]())).then((parts) => (parts.every(Boolean) ? run(...parts) : undefined));
}
