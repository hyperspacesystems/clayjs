export function deepActiveElement(scope = document) {
  let active = scope.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

// A field that is taken away or hidden while somebody writes in it never says `change`.
export function letGo(box) {
  if (box.contains(box.getRootNode().activeElement)) deepActiveElement(box.ownerDocument).blur();
}
