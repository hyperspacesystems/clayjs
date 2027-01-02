import { inOrder } from "./deck-doc.js";

// What a download is called where the address has no name for it: the page of a visitor is called after the app, and a
// site's own page has none. Else "".
export const titleAsName = (clay) => (clay?.isDraftMode || location.pathname.endsWith("/") ? document.title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim() : "");

// What a thing on a slide is called in a list: its words, or its kind.
const KINDS = { image: "Image", video: "Video", audio: "Audio", table: "Table", chart: "Chart", line: "Line", shape: "Shape", box: "Text box" };

const wordsOf = (node) => (node.paras ? Object.values(Object.fromEntries(inOrder(node.paras))).map(({ text = "" }) => text).join(" ") : (node.text ?? "")).replace(/\s+/g, " ").trim();
export function nameOf(node) {
  const words = wordsOf(node);
  const kind = node.props["@data-kind"];
  return words.slice(0, 60) || KINDS[node.props["@data-shape"] ? "shape" : kind] || KINDS.box;
}
