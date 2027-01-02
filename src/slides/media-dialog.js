import { mountDialog } from "../appkit/surfaces.js";
import { bevelButton, bevelText, setShown } from "../ui/bevel-controls.js";
import { bevelDialog } from "../ui/bevel-dialog.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { isFilm } from "./files.js";
import { openFilm, openMedia } from "./media.js";
import { column, field, quiet } from "./panels.js";
import { sourceHere } from "./trust.js";
import { filmAt, pageOf } from "./youtube.js";

// Adding a video or a sound: a file, where the page can store one, or the address of one on the web.
export const TEXT = {
  title: "Add video or audio",
  file: "Choose a file",
  address: "Web address",
  or: "Or enter the address of a YouTube video or a file on the web:",
  only: "This presentation can't store video or audio files. Enter the address of a YouTube video or a file on the web.",
  add: "Add",
  trying: "Checking the address",
  none: "Enter the full address of a video or audio file, like https://example.com/video.mp4.",
  kept: "YouTube doesn't let other pages show that video. It may be private, or the address may be wrong.",
  away: "YouTube didn't answer. Check your connection, then try again.",
  page: "That's a page with a video on it, not a video file. Enter an address that ends in .mp4 or .webm.",
  cantPlay: "This browser can't play video or audio from that address.",
};
// Pages where a video is watched. Their addresses are no files.
const PAGES = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|loom\.com|tiktok\.com|dailymotion\.com)$/i;

// The address of a file, or { why } when it is none.
export function fileAddress(text) {
  const raw = text.trim();
  const full = /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("/") ? raw : /^[^\s/]+\.[^\s/]+\//.test(raw) ? "https://" + raw : raw;
  let at = null;
  try {
    at = new URL(full, document.baseURI);
  } catch {}
  if (!raw || !at || !/^https?:$/.test(at.protocol) || (!/^(?:https?:|\/)/i.test(full))) return { why: TEXT.none };
  if (PAGES.test(at.hostname) && !/\.(?:mp4|webm|m3u8)$/i.test(at.pathname)) return { why: TEXT.page };
  const src = sourceHere(full, document.baseURI);
  return src === null ? { why: TEXT.none } : { src };
}

//   canStore()        whether the page takes files, as a promise
//   onFiles(files), onAddress(src, found)
export function openMediaDialog({ doc, theme, container, getReturnFocus, canStore, onFiles, onAddress }) {
  const shell = bevelDialog({ zIndex: "2147483001", width: "420px", closable: true, titled: true, theme });
  const picker = doc.createElement("input");
  picker.type = "file";
  picker.accept = "video/*,audio/*";
  picker.hidden = true;
  const choose = bevelButton(TEXT.file, { theme, variant: "primary", onClick: () => picker.click(), extra: ["align-self:flex-start"] });
  choose.setAttribute("data-media-file", "");
  const words = quiet(theme, TEXT.or);
  const { wrap, input } = field(theme, TEXT.address, "data-media-address");
  input.inputMode = "url";
  input.placeholder = "https://example.com/video.mp4";
  const message = bevelText("p", ["margin:0", "min-height:34px", `font:400 12px/1.4 ${FONT_SANS}`, `color:${TOKENS.ox}`], "", { theme });
  message.setAttribute("aria-live", "polite");
  const stack = column(theme);
  stack.append(choose, picker, words, wrap, message);
  shell.body.append(stack);

  let open = true;
  let asked = 0;
  let found = null;
  picker.addEventListener("change", () => {
    if (!picker.files.length) return;
    const files = [...picker.files];
    handle.close();
    onFiles(files);
  });
  input.addEventListener("input", () => {
    asked += 1;
    message.textContent = "";
  });
  // The dialog stays until the address is known to play.
  shell.panel.addEventListener("submit", async (event) => {
    if (found) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const film = filmAt(input.value.trim());
    const { src, why } = film ? { src: pageOf(film) } : fileAddress(input.value);
    if (!src) return void (message.textContent = why);
    const mine = ++asked;
    message.textContent = TEXT.trying;
    const answer = await (film ? openFilm(film) : openMedia(src));
    if (!open || mine !== asked) return;
    if (answer?.why) return void (message.textContent = TEXT[answer.why]);
    const name = new URL(src, document.baseURI).pathname;
    if (!answer || (isFilm({ name, type: "" }) && answer.kind !== "video")) return void (message.textContent = TEXT.cantPlay);
    found = { src, answer };
    handle.confirmBtn.click();
  }, true);
  const close = () => (open = false);
  const handle = mountDialog(doc, shell, {
    name: "slides-dialog", title: TEXT.title, confirmLabel: TEXT.add, getReturnFocus, container,
    onCancel: close,
    onConfirm() {
      close();
      if (found) onAddress(found.src, found.answer);
    },
  });
  canStore().then((can) => {
    setShown(choose, can, "inline-flex");
    words.textContent = can ? TEXT.or : TEXT.only;
  });
  input.focus();
  return handle;
}
