import { createDeck } from "../../src/slides/deck.js";
import { LATER, createSlidesApp } from "../../src/slides/app.js";

// The parts that the editor fetches on first use. Here they are ready, so a press does its work at once. Jest links
// one module at a time.
export const PARTS = {};
for (const [name, load] of Object.entries(LATER)) PARTS[name] = await load();

// The Slides editor on a page with these slides, and what a person does to it.
export const slide = (id, pos, things, more = "") => '<section class="slide" data-id="' + id + '" data-pos="' + pos + '"' + more + ">" + things + "</section>";
export const box = (id, pos, style, words = "Words", more = "") => '<div class="obj" data-id="' + id + '" data-pos="' + pos + '" data-kind="box"' + more + ' style="' + style + '"><p data-id="' + id + 'p" data-pos="a">' + words + "</p></div>";

// The parts of a browser that jsdom leaves out.
export function fillBrowser() {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return (parseFloat(this.style.height || this.style.minHeight) || 0) * 7.2; } });
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", { configurable: true, get() { return Boolean(this.closest('[contenteditable=""], [contenteditable="true"]')); } });
  Element.prototype.scrollIntoView = () => {};
  document.execCommand = () => true;
  document.elementFromPoint = () => null;
}

export function startEditor(slides, attributes = "", { after = "", ready = {}, ...more } = {}) {
  document.body.innerHTML = '<div id="work"><div deck><main class="deck"' + attributes + ">" + slides + "</main>" + after + "</div></div>";
  let app = null;
  const deck = createDeck(document.querySelector("[deck]"), { changed: (how) => app?.changed(how) });
  app = createSlidesApp({ deck, ready: { ...PARTS, ...ready }, ...more });
  return { app, deck };
}

export const settle = async (turns = 1) => {
  for (let turn = 0; turn < turns; turn++) await new Promise((resolve) => setTimeout(resolve));
};
export function press(key, more = {}, at = document.activeElement) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...more });
  (at.shadowRoot?.activeElement ?? at).dispatchEvent(event);
  return event;
}
// Letters as a browser puts them in, at the caret or over what is selected.
export function type(text) {
  const selection = getSelection();
  if (!selection.isCollapsed) selection.getRangeAt(0).deleteContents();
  const { focusNode, focusOffset } = selection;
  const isText = focusNode.nodeType === 3;
  if (!isText) focusNode.querySelector("br")?.remove();
  const node = isText ? focusNode : focusNode.insertBefore(document.createTextNode(""), focusNode.firstChild);
  const at = isText ? focusOffset : 0;
  node.data = node.data.slice(0, at) + text + node.data.slice(at);
  selection.collapse(node, at + text.length);
  document.activeElement.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: text, bubbles: true }));
  document.dispatchEvent(new Event("selectionchange"));
}
export function clipboard(kind, data = {}, files = []) {
  const event = new Event(kind, { bubbles: true, cancelable: true });
  event.clipboardData = { files, getData: (name) => data[name] ?? "", setData: (name, text) => (data[name] = text) };
  document.activeElement.dispatchEvent(event);
  return { data, event };
}
