import { withoutEnding } from "../lib/page-name.js";
import { forOthers } from "./copies.js";
import { LAST } from "./deck-doc.js";
import { showsNotes } from "./make.js";

// The presentation for somebody else: no comments, no speaker notes unless readers see them, and no names of
// people who wrote comments. Everything else is as it was.
export function cleaned(doc) {
  const stays = ({ props }) => props.pos !== LAST || (showsNotes(doc) && props["@data-kind"] === "notes");
  const slides = Object.fromEntries(Object.entries(doc.slides).map(([id, slide]) => [id, slide.objs ? { ...slide, objs: Object.fromEntries(Object.entries(slide.objs).filter(([, node]) => stays(node))) } : slide]));
  return { ...doc, slides, people: {} };
}

// What the editor does not know is in the file as somebody wrote it, and can hold them too.
export function cleanHtml(deck) {
  const doc = deck.view();
  return forOthers(deck.codec.write(cleaned(doc), null), { notes: showsNotes(doc), also: "[clay-people]" });
}

export async function downloadClean({ deck, clay, say }) {
  const html = deck.instead(cleanHtml(deck), () => clay.getHTML({ purpose: "export" }));
  const { appFileName, documentName, downloadHtml } = await import("../core/download.js");
  const named = (name) => name.replace(/(\.[^.]+)?$/, (ending) => "-clean" + (ending ?? ""));
  // A visitor's copy is the same file that the page's own download gives them.
  if (clay.isDraftMode) return downloadHtml({ html, name: named(appFileName()) });
  const { downloadCopy } = await import("../pack/index.js");
  return downloadCopy({ html, name: withoutEnding(documentName()) + "-clean.html", say });
}
