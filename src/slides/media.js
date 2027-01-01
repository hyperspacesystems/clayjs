import { newId, picture, thing } from "./make.js";
import { isPictureFile } from "./pictures.js";
import { SLIDE } from "./place.js";

// Videos and sounds. A file goes to the host and never into the deck, and what stays in the deck is its address
// and one still picture of a film. Before anything is sent or added, this browser tries to open it.
export const TEXT = {
  video: "file",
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
const ENDINGS = { video: /\.(?:mp4|m4v|mov|webm|ogv)$/i, audio: /\.(?:mp3|m4a|wav|ogg|oga|aac|flac|opus)$/i };
const WAIT = 20000; // for an address that does not answer
const START = 4000; // for the first picture, which a phone may keep back until somebody presses Play
const STILL = 960; // the longer side of the picture that is kept, in pixels

export const isMedia = (node) => node?.props.tag === "video" || node?.props.tag === "audio";
export const isMediaFile = (file) => Boolean(file) && (/^(?:video|audio)\//.test(file.type) || (!file.type && Object.values(ENDINGS).some((ending) => ending.test(file.name ?? ""))));
export const mediaIn = (data) => [...(data?.files ?? [])].filter(isMediaFile);
// Whether a file is meant to have a picture. Firefox calls every .ogg a video.
export const isFilm = ({ name = "", type }) => ENDINGS.video.test(name) || (type.startsWith("video/") && !ENDINGS.audio.test(name));
// A clipboard with files and nothing else. Their names stand in it as text.
export const isFiles = (data) => isPictureFile(data) || (mediaIn(data).length > 0 && !data.getData("text/html"));

// ---- opening one ----

const heard = (el, name, ms) => new Promise((resolve) => {
  const end = (ok) => {
    clearTimeout(timer);
    for (const [event, fn] of listeners) el.removeEventListener(event, fn);
    resolve(ok);
  };
  const listeners = [[name, () => end(true)], ["error", () => end(false)]];
  const timer = setTimeout(() => end(false), ms);
  for (const [event, fn] of listeners) el.addEventListener(event, fn);
});

// One picture from near the beginning, as a JPEG. Null when the film comes from a site that does not allow it.
async function stillOf(el) {
  const to = Math.min(1, (Number.isFinite(el.duration) ? el.duration : 0) / 3);
  const there = heard(el, "seeked", 5000);
  el.currentTime = to;
  if (!(await there)) return null;
  const scale = Math.min(1, STILL / Math.max(el.videoWidth, el.videoHeight));
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.round(el.videoWidth * scale), Math.round(el.videoHeight * scale)];
  try {
    canvas.getContext("2d").drawImage(el, 0, 0, canvas.width, canvas.height);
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

// ---- a new one ----

const LONG = { x: 25, y: 46, w: 50, h: 8 };
export function mediaThing(src, { kind, width, height, still }, at = null) {
  const own = { "@src": src, "@controls": "", "@preload": still ? "none" : "metadata" };
  const box = kind === "audio" ? LONG : (({ x, y, w, h }) => ({ x, y, w, h }))(picture({ src, width, height }).props);
  const place = at ? { x: (at.x / SLIDE.w) * 100 - box.w / 2, y: (at.y / SLIDE.h) * 100 - box.h / 2 } : {};
  return { props: { ...thing(kind, { ...box, ...place, ...own, ...(kind === "video" ? { "@playsinline": "" } : {}), ...(still ? { "@poster": still } : {}) }), tag: kind }, html: "" };
}

//   uploads   clay.upload, or null where the page has none
//   notice    frame.notice
export function createMedia({ deck, stage, uploads, notice }) {
  let over = false;
  const running = new Set();

  // The slide can be gone by now.
  function add(src, found, { slide, at }) {
    if (!over && deck.view().slides[slide]?.objs) stage.add([[newId(), mediaThing(src, found, at)]], { slide });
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
    const found = await openMedia(local);
    URL.revokeObjectURL(local);
    if (over) return null;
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
    // at is a point of the slide for the middle of the first one.
    addFiles(files, at = null) {
      const slide = stage.now;
      return addAll([...files].map((file, turn) => ({ file, where: { slide, at: at && { x: at.x + turn * 24, y: at.y + turn * 24 } } })));
    },
    addAddress: (src, found) => add(src, found, { slide: stage.now, at: null }),
    dispose() {
      over = true;
      for (const task of running) task.cancel();
    },
  };
}
