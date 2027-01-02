// What was last set on each element, as the code said it: jsdom leaves out a value it does not know, such as
// inherit for a color, light-dark() and clamp().
export function watchStyles() {
  const proto = CSSStyleDeclaration.prototype;
  const original = proto.setProperty;
  const said = new WeakMap();
  proto.setProperty = function (prop, value, priority) {
    if (prop === "all") said.set(this, new Map());
    else if (said.has(this)) said.get(this).set(prop, String(value).trim());
    return original.call(this, prop, value, priority);
  };
  return { of: (el, prop) => said.get(el.style)?.get(prop) ?? "initial", stop: () => (proto.setProperty = original) };
}
