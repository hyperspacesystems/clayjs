import { line } from "../appkit/icons.js";
import { isComposing } from "../appkit/keys.js";
import { initialsOf, personColor } from "../lib/person-face.js";
import { bevelBox, bevelButton, bevelIconButton, bevelInput, bevelText, setShown } from "../ui/bevel-controls.js";
import { FONT_SANS, TOKENS } from "../ui/bevel.js";
import { set } from "../lib/hostile-css.js";
import { nameFor, openThreads, replyTo, reword, settle, startThread, threadsOf, unsay } from "./comments.js";
import { own } from "./deck-doc.js";
import { nameOf } from "./names.js";
import { pins } from "./pins.js";
import { SLIDE } from "./place.js";

// Comments as a person sees them: the marks on the slide and the panel at the side. What somebody has half
// written stays here when the panel closes, when another slide comes, and when a coworker's comment arrives.
const TEXT = {
  start: "Add comment",
  field: "Comment",
  onSlide: (number) => "On slide " + number,
  onThing: (name) => "On " + name,
  send: "Comment",
  cancel: "Cancel",
  reply: "Reply",
  save: "Save",
  resolve: "Resolve",
  reopen: "Reopen",
  edit: "Edit",
  remove: "Delete",
  more: "More options",
  nothing: "No comments on this slide.",
  resolved: (count) => "Resolved (" + count + ")",
  others: "Other slides",
  slide: (number, count) => "Slide " + number + ", " + count + (count === 1 ? " comment" : " comments"),
  by: (name) => "Comment by " + name,
  someone: "Someone",
  private: "Readers don't see comments, but comments stay in the file. To share the file without them, download a copy without notes and comments.",
  clean: "Download without notes and comments",
  failed: "The comment wasn't added. Try again.",
};
// A comment for the whole slide is at its top right corner.
const ON_SLIDE = { x: 96, y: 3 };
const DOTS = line('<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="2.6" stroke-linecap="round"/>');

// The rows of a list, by id. One that stays is not made again or moved, so a field in it keeps its caret.
function keyed(holder, rows, ids, make) {
  for (const [id, row] of rows) if (!ids.includes(id)) rows.delete(id), row.el.remove();
  ids.forEach((id, at) => {
    if (!rows.has(id)) rows.set(id, make(id));
    const { el } = rows.get(id);
    if (holder.children[at] !== el) holder.insertBefore(el, holder.children[at] ?? null);
  });
}

function timeOf(at, now = new Date()) {
  const time = new Date(at ?? NaN);
  if (Number.isNaN(time.getTime())) return "";
  const clock = { hour: "numeric", minute: "2-digit" };
  const day = { month: "short", day: "numeric" };
  const same = time.toDateString() === now.toDateString();
  return time.toLocaleString(undefined, same ? clock : { ...day, ...(time.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), ...clock });
}

//   who              who is here: plugins/people.js, or null where nobody else is, and then a comment has no name
//   show()           opens the panel, and menu(anchor, label, items) a dropdown
//   notice(text), refused(), cleanCopy()
export function createComments({ deck, stage, who, show, menu, notice, refused, cleanCopy }) {
  let open = null; // the thread in use
  let draft = null; // a new one: { slide, on, x, y }
  let writing = null; // one that somebody changes: { slide, obj, para }
  let old = false; // resolved ones are shown too
  let sending = false;
  let panel = null;
  let myName = who?.currentMe()?.name ?? null;
  const words = new Map(); // what is half written, by the field it is in

  const number = (slide) => stage.slides().indexOf(slide) + 1;
  function personOf(by) {
    const names = who?.people;
    // What names answers for somebody it does not know: the deck may have the name.
    const found = by === null || names?.get(by)?.name === names?.get("")?.name ? undefined : names.get(by).name;
    const name = by === null ? "" : (found ?? own(deck.view().people, by) ?? "");
    return { name: name || TEXT.someone, initials: name ? initialsOf(name) : "", color: by === null ? "#5E6472" : personColor(by) };
  }
  const isMine = (by) => (who ? by !== null && who.currentMe()?.id === by : by === null);

  function changed() {
    stage.drawMarks();
    panel?.sync();
  }
  // The host gave other names, or this person took another one. The deck has the names of those who wrote, and only
  // somebody's own change goes in it: another tab of theirs can know an older name.
  function renamed() {
    const me = who?.currentMe() ?? null;
    const mine = myName !== null && me && me.name !== myName && own(deck.view().people, me.id) !== undefined;
    myName = me?.name ?? myName;
    const name = mine && nameFor(deck.view(), me);
    if (name) deck.edit(name, { quiet: true });
    changed();
  }
  const edit = (actions) => Boolean(actions) && (deck.edit(actions) || (refused(), false));

  // Who writes is asked first, which can take as long as a person needs to give a name. The slide can be
  // another one by then, so the edit is made from the deck as it is after that.
  async function say(key, make) {
    if (sending || !words.get(key)?.trim()) return;
    sending = true;
    try {
      const me = await who?.identify();
      // They gave no name, or took the words away while they were asked.
      if (me === null || !words.get(key)?.trim()) return;
      const action = make(me ?? null, words.get(key));
      if (!action) return;
      const name = me && nameFor(deck.view(), me);
      if (name) deck.edit(name, { quiet: true });
      if (!edit(action)) return;
      words.delete(key);
      return true;
    } catch (error) {
      notice(error?.code === "people-unavailable" ? error.message : TEXT.failed);
    } finally {
      sending = false;
      changed();
    }
  }

  const isWritten = () => Boolean(draft && words.get("new")?.trim());
  function start() {
    const [chosen] = stage.chosen();
    const box = chosen && stage.box(chosen[0]);
    const corner = box && { x: ((box.x + box.w) * 100) / SLIDE.w, y: (box.y * 100) / SLIDE.h };
    // One that is half written for another slide is shown again, and stays for that slide.
    if (!isWritten() || draft.slide === stage.now) draft = { slide: stage.now, on: chosen?.[0] ?? null, ...(corner ?? ON_SLIDE) };
    open = null;
    show();
    changed();
    panel?.focus("new");
  }
  async function sendNew() {
    let id = null;
    const where = draft;
    const made = await say("new", (me, text) => {
      const thread = startThread(where, me, text);
      id = thread?.id;
      return thread?.action;
    });
    if (!made) return;
    draft = null;
    open = id;
    changed();
  }
  function pick(id) {
    const thread = threadsOf(stage.slide()).find((one) => one.id === id);
    if (!thread) return;
    open = id;
    draft = null;
    if (thread.done) old = true;
    if (thread.on && stage.elementOf(thread.on)) stage.selection.set([thread.on]);
    show();
    changed();
    panel?.reveal(id);
  }

  function build({ theme }) {
    const row = (...rules) => bevelBox("div", ["display:flex", ...rules], { theme });
    const quiet = (text, tag = "p") => bevelText(tag, ["margin:0", `font:400 12.5px/1.45 ${FONT_SANS}`, `color:${TOKENS.muted}`], text, { theme, role: "mutedText" });
    const button = (name, text, run, more = {}) => {
      const el = bevelButton(text, { theme, small: true, onClick: run, ...more });
      el.setAttribute("data-comment", name);
      return el;
    };

    // A field for words, with its buttons. They show once there is something to send. begun() is what it
    // started with, and emptied() hears that somebody took the words away again.
    function writer({ key, label, send, run, cancel = null, always = false, begun = () => "", emptied = () => {} }) {
      const el = row("flex-direction:column", "gap:6px");
      const field = bevelInput("textarea", { theme, rules: ["display:block", "width:100%", "box-sizing:border-box", "margin:0", "min-height:34px", "padding:7px 9px", `font:400 13px/1.45 ${FONT_SANS}`, "resize:none", "overflow:hidden", "overflow-wrap:anywhere"] });
      field.rows = 1;
      field.placeholder = label;
      field.setAttribute("aria-label", label);
      field.setAttribute("data-comment-field", key);
      const buttons = row("gap:6px");
      const ok = button("send", send, () => run());
      buttons.append(ok);
      if (cancel) buttons.append(button("cancel", TEXT.cancel, cancel, { variant: "quiet" }));
      el.append(field, buttons);
      const fit = () => {
        set(field, "height", "auto");
        if (field.scrollHeight) set(field, "height", field.scrollHeight + 2 + "px");
      };
      function sync() {
        const now = words.get(key) ?? "";
        if (field.value !== now) field.value = now;
        setShown(buttons, always || Boolean(now.trim()), "flex");
        ok.setDisabled(sending || !now.trim());
        fit();
      }
      field.addEventListener("input", () => {
        words.set(key, field.value);
        sync();
        if (!field.value.trim()) emptied();
      });
      field.addEventListener("keydown", (event) => {
        if (isComposing(event)) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          event.stopPropagation();
          run();
          // With words in it, Escape closes the panel, and they are here when it opens again.
        } else if (event.key === "Escape" && cancel && field.value === begun()) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }
      });
      sync();
      return { el, field, sync };
    }

    const el = row("flex-direction:column", "gap:14px");

    // ---- a new one ----
    const begin = button("start", TEXT.start, start, { small: false, extra: ["align-self:flex-start"] });
    const about = quiet("");
    const fresh = writer({
      key: "new", label: TEXT.field, send: TEXT.send, run: sendNew, always: true, emptied: () => sync(),
      cancel() {
        draft = null;
        words.delete("new");
        changed();
        stage.focus();
      },
    });
    const composer = row("flex-direction:column", "gap:6px");
    composer.append(about, fresh.el);

    // ---- what was said ----
    function saidRow(thread, id) {
      const place = () => ({ slide: thread.slide, obj: thread.id, para: id });
      const line_ = row("gap:8px", "align-items:flex-start");
      const face = bevelText("span", ["flex:none", "display:grid", "place-items:center", "width:24px", "height:24px", "border-radius:50%", "font:600 10px/1 system-ui, sans-serif", "color:#F6F7F9"], "", { theme, role: null });
      face.setAttribute("aria-hidden", "true");
      const body = row("flex-direction:column", "flex:1 1 auto", "min-width:0", "gap:2px");
      const head = row("align-items:baseline", "gap:6px", "min-height:24px");
      const name = bevelText("span", ["min-width:0", "overflow:hidden", "text-overflow:ellipsis", "white-space:nowrap", `font:600 12.5px/1.4 ${FONT_SANS}`], "", { theme });
      const time = bevelText("time", ["flex:none", `font:400 11.5px/1.4 ${FONT_SANS}`, `color:${TOKENS.muted}`], "", { theme, role: "mutedText" });
      const text = bevelText("p", ["margin:0", `font:400 13px/1.45 ${FONT_SANS}`, "white-space:pre-wrap", "overflow-wrap:anywhere"], "", { theme });
      const more = bevelIconButton(DOTS, { label: TEXT.more, theme, square: true, variant: "quiet", onClick: () => menu(more, TEXT.more, items()) });
      more.pin({ "margin-inline-start": "auto" });
      more.setAttribute("data-comment", "more");
      head.append(name, time, more);
      body.append(head, text);
      line_.append(face, body);
      let now = null;
      let field = null;
      const items = () => [
        ...(isMine(now.by) ? [{ id: "edit-comment", label: TEXT.edit, run: rewrite }] : []),
        { id: "delete-comment", label: TEXT.remove, run: remove },
      ];
      const key = "edit " + thread.id + " " + id;
      function leave() {
        words.delete(key);
        writing = null;
        changed();
      }
      function remove() {
        const gone = unsay(deck.view(), place());
        // Who deletes the whole of it has no answer for it either.
        if (gone && !gone.para) words.delete("reply " + thread.id);
        edit(gone);
      }
      function rewrite() {
        words.set(key, now.text);
        writing = key;
        changed();
        field?.field.focus();
      }
      return {
        el: line_,
        sync(said) {
          now = said;
          const { name: who, initials, color } = personOf(said.by);
          if (name.textContent !== who) name.textContent = who;
          if (face.textContent !== initials) face.textContent = initials;
          set(face, "background", color);
          const when = timeOf(said.at);
          if (time.textContent !== when) time.textContent = when;
          if (said.at) time.setAttribute("datetime", said.at);
          if (text.textContent !== said.text) text.textContent = said.text;
          const open_ = writing === key;
          if (open_ && !field) {
            field = writer({
              key, label: TEXT.field, send: TEXT.save, cancel: leave, always: true, begun: () => now.text,
              run() {
                const action = reword(deck.view(), place(), words.get(key) ?? "");
                if (!action || edit(action)) leave();
              },
            });
            body.append(field.el);
          } else if (!open_) {
            field?.el.remove();
            field = null;
          }
          setShown(text, !open_);
          setShown(more, !open_, "inline-grid");
          field?.sync();
        },
      };
    }

    function threadRow(id) {
      const thread = { id, slide: stage.now };
      const el = bevelBox("article", ["display:flex", "flex-direction:column", "gap:10px", "margin:0 -14px", "padding:12px 14px", `border-bottom:1px solid ${TOKENS["line-2"]}`], { theme });
      el.setAttribute("data-thread", id);
      const list = row("flex-direction:column", "gap:10px");
      const rows = new Map();
      const key = "reply " + id;
      const place = { slide: thread.slide, obj: id };
      // An answer to what somebody resolved meanwhile opens it again, or nobody would see it.
      const answer = writer({
        key, label: TEXT.reply, send: TEXT.reply,
        run: () => say(key, (me, text) => {
          const made = replyTo(deck.view(), place, me, text);
          return made && (now.done ? [settle(place, false), ...made] : made);
        }),
      });
      const isAnswered = () => hasKeys(answer.field) || Boolean(words.get(key)?.trim());
      const foot = row("gap:6px");
      const toggle = button("resolve", TEXT.resolve, () => edit(settle(place, !now.done)), { variant: "quiet" });
      foot.append(toggle);
      const under = row("flex-direction:column", "gap:8px", "padding-left:32px");
      under.append(answer.el, foot);
      el.append(list, under);
      el.addEventListener("pointerdown", () => {
        if (open === id) return;
        open = id;
        stage.drawMarks();
        for (const one of threads.values()) one.paint();
      });
      let now = null;
      const paint = () => set(el, "background", open === id ? TOKENS.sunk : "transparent");
      return {
        el,
        paint,
        isAnswered,
        // Somebody took away what an answer was for, so it is a comment of its own.
        part() {
          const text = words.get(key);
          if (!text?.trim() || draft) return;
          words.delete(key);
          words.set("new", text);
          draft = { slide: thread.slide, on: now.on, x: now.x, y: now.y };
        },
        sync(next) {
          now = next;
          keyed(list, rows, next.said.map((one) => one.id), (para) => saidRow(thread, para));
          for (const one of next.said) rows.get(one.id).sync(one);
          toggle.firstChild.textContent = next.done ? TEXT.reopen : TEXT.resolve;
          setShown(answer.el, !next.done || isAnswered(), "flex");
          answer.sync();
          paint();
        },
      };
    }

    const nothing = quiet(TEXT.nothing);
    const list = row("flex-direction:column", "margin-top:-4px");
    const threads = new Map();
    const history = button("resolved", "", () => {
      old = !old;
      changed();
    }, { variant: "quiet", extra: ["align-self:flex-start"] });
    const others = row("flex-direction:column", "gap:4px");
    const others_ = row("flex-direction:column", "gap:2px");
    others.append(bevelText("h3", ["margin:0", `font:600 13px/1.3 ${FONT_SANS}`], TEXT.others, { theme }), others_);
    const far = new Map();
    const note = row("flex-direction:column", "gap:8px", "align-items:flex-start");
    note.append(quiet(TEXT.private), button("clean", TEXT.clean, cleanCopy));
    el.append(begin, composer, nothing, list, history, others, note);

    const hasKeys = (one) => one.contains(el.getRootNode().activeElement);
    let slide = null;
    function sync() {
      const had = hasKeys(el);
      const all = threadsOf(stage.slide());
      // A thread is for the slide it is on, and two slides never share one. An answer that somebody writes stays when its
      // comment goes, or the whole slide.
      const moved = slide !== null && slide !== stage.now && own(deck.view().slides, slide);
      if (!moved) for (const [id, one] of threads) if (slide !== stage.now || !all.some((thread) => thread.id === id)) one.part();
      if (slide !== stage.now) {
        slide = stage.now;
        for (const [id, one] of threads) threads.delete(id), one.el.remove();
      }
      // Nothing is written yet, so it is for the slide that somebody looks at.
      const isFree = draft && draft.slide !== stage.now && !isWritten();
      if (isFree || (draft && !own(deck.view().slides, draft.slide))) draft = { slide: stage.now, on: null, ...ON_SLIDE };
      setShown(begin, !draft);
      begin.setDisabled(stage.now === null);
      setShown(composer, Boolean(draft), "flex");
      if (draft) {
        const thing = draft.on === null ? null : own(own(deck.view().slides, draft.slide)?.objs, draft.on);
        about.textContent = thing ? TEXT.onThing(nameOf(thing)) : TEXT.onSlide(number(draft.slide));
      }
      fresh.sync();
      const shown = all.filter(({ id, done }) => old || !done || threads.get(id)?.isAnswered());
      keyed(list, threads, shown.map(({ id }) => id), threadRow);
      for (const one of shown) threads.get(one.id).sync(one);
      setShown(list, shown.length > 0, "flex");
      setShown(nothing, !all.some(({ done }) => !done) && !draft);
      const done = all.filter((one) => one.done).length;
      setShown(history, done > 0);
      history.firstChild.textContent = TEXT.resolved(done);
      history.setAttribute("aria-pressed", String(old));
      history.setOn(old);
      const counts = stage.slides().filter((id) => id !== stage.now).map((id) => [id, openThreads(deck.view().slides[id]).length]).filter(([, count]) => count);
      keyed(others_, far, counts.map(([id]) => id), (id) => ({ el: button("go", "", () => stage.show(id), { variant: "quiet", extra: ["text-align:start", "box-shadow:none"] }) }));
      for (const [id, count] of counts) far.get(id).el.firstChild.textContent = TEXT.slide(number(id), count);
      setShown(others, counts.length > 0, "flex");
      setShown(note, all.length + counts.length > 0, "flex");
      // What had the keys is gone, and the next one would be for the slide.
      if (!had || hasKeys(el)) return;
      if (!draft) return begin.focus({ preventScroll: true });
      fresh.field.focus({ preventScroll: true });
      fresh.field.setSelectionRange(fresh.field.value.length, fresh.field.value.length);
    }
    return {
      el,
      sync,
      focus: (key) => key === "new" && fresh.field.focus({ preventScroll: true }),
      reveal: (id) => threads.get(id)?.el.scrollIntoView?.({ block: "nearest" }),
    };
  }

  return {
    label: TEXT.start,
    start,
    sync: changed,
    renamed,
    // What stage.mark draws on the slide.
    mark: pins({ pins: () => openThreads(stage.slide()).map((thread) => {
      const { name, initials, color } = personOf(thread.said[0].by);
      return { ...thread, initials, color, label: TEXT.by(name), now: thread.id === open };
    }), onPress: pick }),
    panel(how) {
      panel = build(how);
      panel.sync();
      return panel;
    },
    closed() {
      panel = null;
      open = null;
      stage.drawMarks();
    },
  };
}
