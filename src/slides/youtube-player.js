import { RUNTIME_ONLY } from "../ui/bevel-controls.js";
import { filmAt, pageOf } from "./youtube.js";

// YouTube's player, over the picture of a video on a slide.
export const TEXT = {
  silent: "This video is on YouTube, and this page can't reach it.",
  link: "Watch on YouTube",
};
const PLAYER = "https://www.youtube-nocookie.com/";
const WAIT = 8000;

// YouTube plays nothing in a page that does not say where it is, as one that was opened from a disk.
async function isThere(win) {
  if (win.origin === "null") return false;
  const given = new AbortController();
  const timer = win.setTimeout(() => given.abort(), WAIT);
  const answers = await win.fetch(PLAYER + "generate_204", { mode: "no-cors", credentials: "omit", cache: "no-store", signal: given.signal }).then(() => true, () => false);
  win.clearTimeout(timer);
  return answers;
}

export const stopFilms = (within) => within?.querySelectorAll("[slides-player]").forEach((el) => el.remove());

// auto: it starts by itself. Otherwise the player waits for a press.
export async function playFilm(figure, { auto = false } = {}) {
  const link = figure.querySelector("a[href]");
  const film = link && filmAt(link.href);
  if (!film) return;
  stopFilms(figure);
  const doc = figure.ownerDocument;
  const over = doc.createElement("div");
  over.setAttribute("slides-player", "");
  over.setAttribute("clay", RUNTIME_ONLY);
  over.style.cssText = "position:absolute;inset:0";
  // In the editor a press on the slide chooses what is there.
  over.addEventListener("pointerdown", (event) => event.stopPropagation());
  figure.append(over);
  const there = await isThere(doc.defaultView);
  if (!over.isConnected) return;
  if (there) {
    const frame = doc.createElement("iframe");
    frame.title = link.querySelector("img")?.alt || link.textContent.trim();
    frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.style.cssText = "display:block;width:100%;height:100%;border:0;background:#0B0C13";
    frame.src = PLAYER + "embed/" + film.id + "?rel=0&playsinline=1" + (film.start ? "&start=" + film.start : "") + (auto ? "&autoplay=1" : "");
    return over.append(frame);
  }
  const line = doc.createElement("p");
  line.setAttribute("role", "alert");
  line.style.cssText = "box-sizing:border-box;display:grid;place-content:center;gap:.5em;height:100%;margin:0;padding:4%;background:rgb(11 12 19 / .88);color:#F6F7F9;font-size:2cqw;text-align:center;text-wrap:balance";
  const away = doc.createElement("a");
  Object.assign(away, { href: pageOf(film), target: "_blank", rel: "noopener", textContent: TEXT.link });
  away.style.color = "inherit";
  line.append(TEXT.silent, away);
  over.append(line);
}
