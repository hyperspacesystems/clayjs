import { readThings, slidesOut, thingsIn } from "./clipboard.js";
import { LAST, own } from "./deck-doc.js";
import { isEmpty, newId, newSlide, picture, textBox } from "./make.js";
import { isFiles, mediaIn } from "./media.js";
import { leavesOut, readCells, readParagraphs } from "./paste.js";
import { isPicture, picturesIn, takePicture } from "./pictures.js";
import { SLIDE } from "./place.js";
import { canType } from "./stage.js";
import { CUT_NEW, pastedTable } from "./tables.js";

// What comes in and goes out other than by typing: whole things and slides through the clipboard, cells from a
// spreadsheet, and pictures, films and sounds that somebody pastes, drops or picks.
//   hasKeys()     the stage or the list of slides has the keys, and nobody types
//   onList()      it is the list: a copy takes the slide
//   upload(file)  clay.upload, or null where the page has none
//   addMedia(files, at)   films and sounds: see media.js
//   tell(text)    something to know, and warn(text) something that did not work
//   busy(on)      a picture is on its way
//   holder()      where the field for choosing a file is while it is open
export const DROPS = "Only images, videos, and audio files can be dropped here.";
export const TOO_LARGE = "Items over 3 MB are too large to send to others, so nothing changed. Try a smaller image.";
export const FOR_GOOD = "Undo cannot bring this back because it is over 3 MB.";
export const LEFT_OUT = "Some of what you copied was left out because this presentation can't use it.";
const LEFT = {
  notes: "Speaker notes weren't pasted with the slide. Copy them from the original slide.",
  cut: "Speaker notes or comments weren't pasted. Use Undo in the original presentation to get them back.",
};
export function createTransfer({ deck, stage, typing, tools, commands, hasKeys, onList, upload, addMedia, tell, warn, busy = () => {}, holder = () => deck.root.ownerDocument.body }) {
  const doc = deck.root.ownerDocument;
  const win = doc.defaultView;
  let mine = null; // what this tab put in the clipboard last, whether it was cut, and the slides it became (moved)
  let given = null; // what a command wants copied, instead of what is chosen
  let picker = null;

  // ---- out ----

  const holds = () => Boolean(given) || (hasKeys() && stage.now !== null && (onList() || stage.selection.ids().length > 0));
  // Safari asks these before it offers Copy, Cut and Paste where there are no words to edit.
  const onAsk = (event) => (holds() || typing.cells) && event.preventDefault();
  const onAskPaste = (event) => hasKeys() && event.preventDefault();
  function onTake(event) {
    if (event.defaultPrevented || !holds() || !event.clipboardData) return;
    const whole = !given && onList();
    const cut = event.type === "cut";
    const clip = given ?? (whole ? slidesOut([[stage.now, stage.slide()]], { cut }) : tools.clipped({ cut }));
    event.preventDefault();
    if (!clip) return;
    // Neither a paste nor an undo could bring it back.
    if (cut && !deck.takes(clip.slides)) return warn(TOO_LARGE);
    event.clipboardData.setData("text/plain", clip.text);
    event.clipboardData.setData("text/html", clip.html);
    mine = { ...clip, cut };
    if (cut) commands.run(whole ? "delete-slide" : "delete-thing");
  }

  // ---- in ----

  // Is there one at this place already? Then the copy goes beside it.
  const taken = ({ x, y }) => x !== undefined && Object.values(stage.slide()?.objs ?? {}).some(({ props }) => props.pos !== LAST && props.x === x && props.y === y);

  function pasteCells(rows) {
    const { value, cut } = pastedTable(rows);
    stage.add([[newId(), value]]);
    if (cut) warn(CUT_NEW);
  }
  function pasteWords(paragraphs) {
    const chosen = stage.chosen();
    const [id, node] = chosen[0] ?? [];
    if (chosen.length === 1 && canType(node) && isEmpty(node) && node.props["@data-lock"] !== "yes") {
      stage.openText(id, "end");
      return typing.insert(paragraphs);
    }
    stage.add([[newId(), textBox(paragraphs)]]);
  }

  // Answers whether there was something to take.
  function take(data) {
    const found = readThings({ text: data.getData("text/plain"), html: data.getData("text/html") }, { mine });
    if (found?.lost) warn(LEFT_OUT);
    else if (Object.hasOwn(LEFT, found?.left ?? "")) warn(LEFT[found.left]);
    if (found?.kind === "slides") {
      // A slide that was cut is the same slide at another place, so its comments go with it, as long as no other one
      // has them: the slide itself after an undo, or the place it was pasted at before.
      const there = (id) => own(deck.view().slides, id) !== undefined;
      const moved = Boolean(found.own && mine.cut) && ![...found.slides.map(([id]) => id), ...(mine.moved ?? [])].some(there);
      const made = tools.pasteSlides(found.slides, { moved });
      if (moved) mine.moved = [...(mine.moved ?? []), ...made];
      return true;
    }
    const cells = found || isFiles(data) ? null : readCells(data);
    const words = found || cells || isFiles(data) ? null : readParagraphs(data);
    const files = found || cells || words ? [] : picturesIn(data);
    const films = found || cells || words || files.length ? [] : mediaIn(data);
    if (!found && !cells && !words && !files.length && !films.length) return false;
    if (stage.now === null) tools.addSlide(newSlide("blank"));
    if (found) {
      const entries = thingsIn(found.slides, taken);
      if (entries.length) stage.add(entries);
    }
    else if (cells) pasteCells(cells);
    else if (words) {
      pasteWords(words);
      if (leavesOut(data)) warn(LEFT_OUT);
    }
    else if (films.length) addMedia(films);
    else addPictures(files);
    return true;
  }
  function onPaste(event) {
    const { clipboardData: data } = event;
    if (event.defaultPrevented || !data) return;
    if (hasKeys()) return void (take(data) && event.preventDefault());
    // A picture, while somebody types: it goes on the slide. The words would have been taken by now.
    const here = typing.place && stage.elementOf(typing.place.obj)?.contains(doc.activeElement);
    const [files, films] = here ? [picturesIn(data), mediaIn(data)] : [[], []];
    if (!files.length && !films.length) return;
    event.preventDefault();
    if (files.length) addPictures(files);
    else addMedia(films);
  }

  async function pasteFromMenu() {
    const texts = {};
    const files = [];
    try {
      for (const item of await win.navigator.clipboard.read()) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (isPicture(blob)) files.push(new win.File([blob], "picture." + type.slice(6).replace(/\W.*/, ""), { type }));
          else texts[type] ??= await blob.text();
        }
      }
    } catch {
      return warn("This browser blocked pasting from the menu. Press " + (commands.mac ? "⌘V" : "Ctrl+V") + " to paste.");
    }
    const data = { files, getData: (type) => texts[type] ?? "" };
    if (typing.place && isFiles(data)) addPictures(files);
    else if (!typing.place || !typing.paste(data)) take(data);
  }

  // ---- pictures ----

  const waits = (id) => {
    const { props } = stage.slide()?.objs?.[id] ?? {};
    return props?.["@data-role"] === "picture" && props["@data-kind"] !== "image";
  };
  // The one empty picture box that is chosen, for a picture to go in.
  function waiting() {
    const [id, ...others] = stage.selection.ids();
    return id !== undefined && !others.length && waits(id) ? id : null;
  }

  // into is a box that waits for a picture, and at is a point of the slide for the middle of the first one.
  async function addPictures(files, { into = waiting(), at = null } = {}) {
    const slide = stage.now;
    const box = into && stage.box(into);
    const room = box && { x: (box.x / SLIDE.w) * 100, y: (box.y / SLIDE.h) * 100, w: (box.w / SLIDE.w) * 100, h: (box.h / SLIDE.h) * 100, fill: true };
    const entries = [];
    let [failed, smaller] = [0, false];
    busy(true);
    try {
      for (const file of files) {
        const one = await takePicture(file, { upload }).catch(() => null);
        if (!one) {
          failed += 1;
          continue;
        }
        smaller ||= one.smaller;
        const first = !entries.length;
        const { props } = picture(one, first && room ? room : undefined);
        const by = entries.length * 2;
        const place = first && at ? { x: (at.x / SLIDE.w) * 100 - props.w / 2, y: (at.y / SLIDE.h) * 100 - props.h / 2 } : { x: props.x + by, y: props.y + by };
        entries.push([newId(), { props: { ...props, ...(first && room ? { "@data-role": "picture" } : place) } }]);
      }
    } finally {
      busy(false);
    }
    // The slide or the box can be gone by now.
    const objs = deck.view().slides[slide]?.objs;
    if (entries.length && objs) stage.add(entries, { slide, gone: into && objs[into] ? [into] : [] });
    if (failed) warn("This browser can't show that image. Try a JPEG or PNG.");
    else if (smaller) tell("The image is saved inside this file, so its file size was reduced.");
  }

  function pickPicture(into = waiting()) {
    if (stage.now === null) return;
    // Safari on a phone tells only a field that is in the page.
    picker?.remove();
    picker = doc.createElement("input");
    picker.type = "file";
    picker.accept = "image/*";
    picker.multiple = into === null;
    picker.hidden = true;
    picker.addEventListener("change", ({ target }) => {
      target.remove();
      if (target.files.length) addPictures([...target.files], { into });
    });
    holder().append(picker);
    picker.click();
  }

  // A file that is dropped beside the slide would open in the place of the whole app.
  const brings = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");
  function onOver(event) {
    if (!brings(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = stage.now === null ? "none" : "copy";
  }
  function onDrop(event) {
    if (!brings(event)) return;
    event.preventDefault();
    if (stage.now === null) return;
    const files = picturesIn(event.dataTransfer);
    const films = mediaIn(event.dataTransfer);
    if (!files.length && !films.length) return warn(DROPS);
    const id = event.target.closest?.("[slides-now] > *")?.getAttribute("data-id");
    const inside = deck.root.contains(event.target);
    const at = inside ? stage.toStage(event.clientX, event.clientY) : null;
    if (files.length) addPictures(files, waits(id) ? { into: id } : { into: null, at });
    if (films.length) addMedia(films, at);
  }

  const listeners = { beforecopy: onAsk, beforecut: onAsk, beforepaste: onAskPaste, copy: onTake, cut: onTake, paste: onPaste, dragover: onOver, drop: onDrop };
  for (const [name, fn] of Object.entries(listeners)) doc.addEventListener(name, fn);

  return {
    copy(clip) {
      given = clip;
      doc.execCommand("copy");
      given = null;
    },
    paste: pasteFromMenu,
    pickPicture,
    addPictures,
    dispose() {
      for (const [name, fn] of Object.entries(listeners)) doc.removeEventListener(name, fn);
    },
  };
}
