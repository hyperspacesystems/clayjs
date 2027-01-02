import { decode, encodeAttribute, encodeText, nodes } from "./deck-html.js";
import { filmAt, isYouTube, pageOf } from "./youtube.js";

// What the slide keeps of a video on YouTube: see youtube.js.
export const filmHtml = ({ title, still = null, ...film }) => '<a href="' + encodeAttribute(pageOf(film)) + '">' + (still ? '<img src="' + encodeAttribute(still) + '" alt="' + encodeAttribute(title) + '">' : encodeText(title)) + "</a>";

// { id, start, title, still }, or null for anything else.
export function filmOf(node) {
  const link = isYouTube(node) && nodes(node.html ?? "").find(({ tag }) => tag === "a");
  const film = link && filmAt(link.attrs.get("href") ?? "");
  if (!film) return null;
  const inside = nodes(link.inner);
  const picture = inside.find(({ tag }) => tag === "img");
  const words = inside.filter(({ type }) => type === "text").map(({ raw }) => decode(raw)).join("").replace(/\s+/g, " ").trim();
  return { ...film, title: picture?.attrs.get("alt") || words, still: picture?.attrs.get("src") ?? null };
}
