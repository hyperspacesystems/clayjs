// An app's own rules for the page it works in: how the page is laid out while somebody edits. They are in no
// element, so a save never sees them.
//   set(text)   the rules from now on
export function pageCss(doc) {
  const { CSSStyleSheet } = doc.defaultView;
  if ("adoptedStyleSheets" in doc && typeof CSSStyleSheet?.prototype?.replaceSync === "function") {
    const sheet = new CSSStyleSheet();
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    return { set: (text) => sheet.replaceSync(text), remove: () => void (doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((one) => one !== sheet)) };
  }
  const style = doc.createElement("style");
  style.setAttribute("clay", "editor-ui");
  doc.head.append(style);
  return { set: (text) => void (style.textContent = text), remove: () => style.remove() };
}
