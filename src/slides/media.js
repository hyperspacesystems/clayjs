import { hasRoom, newId, picture, thing } from "./make.js";
import { isFilm } from "./files.js";
import { SLIDE } from "./place.js";
import { filmHtml } from "./youtube-html.js";

// Videos and sounds. A file goes to the host and never into the deck, and what stays in the deck is its address
// and one still picture of a film. Before anything is sent or added, this browser tries to open it.
export const TEXT = {
  video: "file",
  opening: (name) => `Checking if ${name} can play`,
  adding: (name, percent) => "Uploading " + name + (percent === null ? "" : " (" + percent + "%)"),
  cancel: "Cancel",
  again: "Try again",
  cantPlay: "This browser can't play that file. Try an MP4 video or an MP3 audio file.",
  unsupported: "This presentation can't store video or audio files. Put the file on the web, then add its address.",
  forbidden: "You can't upload files to this presentation. Add a web address instead.",
  "payment-required": "This account's plan doesn't include file uploads. Add a web address instead.",
  "too-large": "That file is too large for this presentation. Make it smaller, or add a web address instead.",
  "unsupported-type": "This presentation can't store that kind of file. Try an MP4 video or an MP3 audio file.",
  failed: "The upload didn't finish. Check your connection, then try again.",
};
const SAID = { unsupported: "unsupported", forbidden: "forbidden", unauthorized: "forbidden", "not-found": "forbidden", "payment-required": "payment-required", "too-large": "too-large", "unsupported-type": "unsupported-type" };
const WAIT = 20000; // for an address that does not answer
const START = 4000; // for the first picture, which a phone may keep back until somebody presses Play
const STILL = 960; // the longer side of the picture that is kept, in pixels

// ---- opening one ----

// Whether it says name within ms. A browser opens no film in a tab that nobody looks at, so the time starts again when
// somebody does.
const heard = (el, name, ms) => new Promise((resolve) => {
  let timer = null;
  const count = () => {
    clearTimeout(timer);
    timer = document.hidden ? null : setTimeout(() => end(false), ms);
  };
  const end = (ok) => {
    clearTimeout(timer);
    for (const [target, event, fn] of listeners) target.removeEventListener(event, fn);
    resolve(ok);
  };
  const listeners = [[el, name, () => end(true)], [el, "error", () => end(false)], [document, "visibilitychange", count]];
  for (const [target, event, fn] of listeners) target.addEventListener(event, fn);
  count();
});

// One picture from near the beginning, as a JPEG. Null when the film comes from a site that does not allow it.
async function stillOf(el) {
  const to = Math.min(1, (Number.isFinite(el.duration) ? el.duration : 0) / 3);
  const there = heard(el, "seeked", 5000);
  el.currentTime = to;
  if (!(await there)) return null;
  return jpegOf(el, [el.videoWidth, el.videoHeight]);
}
// Its middle, as wide and as high as the film is.
function jpegOf(source, [width, height], ratio = width / height) {
  const [w, h] = [Math.min(width, height * ratio), Math.min(height, width / ratio)];
  const scale = Math.min(1, STILL / Math.max(w, h));
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.round(w * scale), Math.round(h * scale)];
  try {
    canvas.getContext("2d").drawImage(source, (width - w) / 2, (height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } catch {
    return null;
  }
}

// { kind, width, height, still } for what this browser can play, or null.
export async function openMedia(src) {
  // A film from another site gives its picture only to a page that asks for it in this way, and some sites
  // answer only when it does not.
  const ways = /^(?:blob|data):/.test(src) || new URL(src, document.baseURI).origin === location.origin ? [null] : ["anonymous", null];
  for (const way of ways) {
    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    if (way) el.crossOrigin = way;
    const known = heard(el, "loadedmetadata", WAIT);
    el.src = src;
    const opens = await known;
    const starts = opens && (el.readyState > 1 || (await heard(el, "loadeddata", START)));
    const plays = opens && !el.error;
    const { videoWidth: width, videoHeight: height } = el;
    const still = starts && width && (way || ways.length === 1) ? await stillOf(el) : null;
    el.removeAttribute("src");
    el.load();
    if (plays) return width ? { kind: "video", width, height, still } : { kind: "audio" };
  }
  return null;
}

// What YouTube says of a video there, in the same form and with film, or { why } it can't be on a slide. This page's
// address is none of YouTube's business.
const ASK = { credentials: "omit", referrerPolicy: "no-referrer" };
export async function openFilm(film) {
  const page = "https://www.youtube.com/" + (film.tall ? "shorts/" : "watch?v=") + film.id;
  let said = null;
  try {
    const answer = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(page), { ...ASK, signal: AbortSignal.timeout?.(WAIT) });
    // 400 and 404: there is none. 401 and 403: it is private, or its owner lets no other page show it.
    if (answer.status >= 400 && answer.status < 500) return { why: "kept" };
    said = await answer.json();
  } catch {
    return { why: "away" };
  }
  const size = said.width / said.height || 16 / 9;
  const ratio = Math.abs(size - 16 / 9) < 0.05 ? 16 / 9 : size;
  const [width, height] = ratio < 1 ? [720, Math.round(720 / ratio)] : [1280, Math.round(1280 / ratio)];
  return { kind: "video", width, height, still: await stillFrom(film, ratio), film: { ...film, title: said.title || "YouTube" } };
}
async function stillFrom({ id }, ratio) {
  // The large picture is missing for some, and YouTube sends a small gray one then.
  for (const name of ["maxresdefault", "hqdefault"]) {
    const picture = new Image();
    picture.crossOrigin = "anonymous";
    picture.referrerPolicy = ASK.referrerPolicy;
    picture.src = "https://i.ytimg.com/vi/" + id + "/" + name + ".jpg";
    const loads = await picture.decode().then(() => true, () => false);
    if (loads && picture.naturalWidth > 120) return jpegOf(picture, [picture.naturalWidth, picture.naturalHeight], ratio);
  }
  return null;
}

// ---- a new one ----

const LONG = { x: 25, y: 46, w: 50, h: 8 };
export function mediaThing(src, { kind, width, height, still, film = null }, at = null, room = undefined) {
  const own = { "@src": src, "@controls": "", "@preload": still ? "none" : "metadata" };
  const box = kind === "audio" ? LONG : (({ x, y, w, h }) => ({ x, y, w, h }))(picture({ src, width, height }, room).props);
  const place = at ? { x: (at.x / SLIDE.w) * 100 - box.w / 2, y: (at.y / SLIDE.h) * 100 - box.h / 2 } : {};
  if (film) return { props: { ...thing(kind, { ...box, ...place }), tag: "figure" }, html: filmHtml({ ...film, still }) };
  return { props: { ...thing(kind, { ...box, ...place, ...own, ...(kind === "video" ? { "@playsinline": "" } : {}), ...(still ? { "@poster": still } : {}) }), tag: kind }, html: "" };
}

//   uploads   clay.upload, or null where the page has none
//   notice    frame.notice
export function createMedia({ deck, stage, uploads, notice }) {
  let over = false;
  const running = new Set();

  // By now the slide can be gone, and the box too, or there are words in it. A sound is no more than a bar.
  function add(src, found, { slide, at = null, room = null }) {
    const objs = deck.view().slides[slide]?.objs;
    if (over || !objs) return;
    const isIn = room && found.kind === "video" && hasRoom(objs[room.id]);
    stage.add([[newId(), mediaThing(src, found, at, isIn ? { ...room, fill: true } : undefined)]], { slide, room: isIn ? room : null });
  }

  // { url } for a file that is on the host now, { why } with words for the person, or {} when they stopped it.
  async function send(file) {
    const task = uploads.start(file);
    running.add(task);
    let shown;
    const stop = task.subscribe(({ state, percent }) => {
      if (state !== "uploading" || shown === percent) return;
      shown = percent;
      notice.show(TEXT.adding(file.name, percent), { calm: true, label: TEXT.cancel, run: () => task.cancel() });
    });
    const { ok, code, uploads: sent } = await task.result;
    stop();
    running.delete(task);
    task.dispose();
    if (over) return {};
    notice.hide();
    if (ok) return { url: sent[0].url };
    return code === "aborted" ? {} : { why: TEXT[SAID[code] ?? "failed"] };
  }

  // Answers why a file is not on the slide, or null.
  async function addFile({ file, where }) {
    const local = URL.createObjectURL(file);
    // A long film on a slow computer takes some seconds.
    notice.show(TEXT.opening(file.name), { calm: true });
    const found = await openMedia(local);
    URL.revokeObjectURL(local);
    if (over) return null;
    notice.hide();
    // Some browsers play the sound of a film and can't show its picture.
    if (!found || (isFilm(file) && found.kind !== "video")) return TEXT.cantPlay;
    const { url, why = null } = await send(file);
    if (url) add(url, found, where);
    return why;
  }
  // One after another. What went wrong is said at the end, where the next file can't take its place.
  async function addAll(list) {
    if (!uploads?.start) return notice.show(TEXT.unsupported);
    const failed = [];
    for (const one of list) {
      const why = await addFile(one);
      if (over) return;
      if (why) failed.push({ ...one, why });
    }
    if (!failed.length) return;
    const names = (why) => failed.filter((one) => one.why === why).map(({ file }) => file.name).join(", ");
    const words = list.length === 1 ? failed[0].why : [...new Set(failed.map(({ why }) => why))].map((why) => names(why) + ": " + why).join(" ");
    const again = failed.filter(({ why }) => why === TEXT.failed);
    notice.show(words, again.length ? { label: TEXT.again, run: () => addAll(again) } : undefined);
  }

  return {
    // into is the box that they are for, and at a point of the slide for the middle of the first one. Without either, the
    // first one goes where there is room.
    addFiles(files, { into = null, at = null } = {}) {
      const slide = stage.now;
      const room = at ? null : stage.room(into);
      return addAll([...files].map((file, turn) => ({ file, where: { slide, room: turn ? null : room, at: at && { x: at.x + turn * 24, y: at.y + turn * 24 } } })));
    },
    addAddress: (src, found) => add(src, found, { slide: stage.now, room: stage.room() }),
    dispose() {
      over = true;
      for (const task of running) task.cancel();
    },
  };
}
