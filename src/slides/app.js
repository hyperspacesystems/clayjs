import { openCustomColorDialog } from "../appkit/colors.js";
import { createCommands } from "../appkit/commands.js";
import { createDock } from "../appkit/dock.js";
import { createAppFrame } from "../appkit/frame.js";
import { isComposing } from "../appkit/keys.js";
import { buildMenus } from "../appkit/menus.js";
import { buildStatus } from "../appkit/status.js";
import { buildToolbar } from "../appkit/toolbar.js";
import { say } from "../ui/toast-lazy.js";
import { hostMeta } from "../core/host-meta.js";
import { animatePanel } from "./animate.js";
import { chartPanel } from "./chart-panel.js";
import { createComments } from "./comment-panel.js";
import { openThreads } from "./comments.js";
import { createRedraw, isChart } from "./charts.js";
import { createLook } from "./look.js";
import { createMedia, isMedia } from "./media.js";
import { formatPanel, openLinkDialog, themePanel } from "./panels.js";
import { buildList } from "./parts/list.js";
import { buildNotes } from "./parts/notes.js";
import { pins } from "./pins.js";
import { createPresence, rings } from "./presence.js";
import { mountPresentButton } from "./present-button.js";
import { startShow } from "./show.js";
import { createStage } from "./stage.js";
import { CUT } from "./tables.js";
import { createTyping } from "./text.js";
import { GROUND_MENU, MENUS, SHORTCUTS, SLIDE_LABEL, SLIDE_MENU, TOOLBAR, defineTools, thingMenu } from "./tools.js";
import { FOR_GOOD, LEFT_OUT, TOO_LARGE, createTransfer } from "./transfer.js";
import { createView } from "./view.js";

const PARTS = new Map([
  ["menus", (kit) => buildMenus({ ...kit, label: "Slides menus" })],
  ["toolbar", (kit) => buildToolbar({ ...kit, spec: TOOLBAR })],
  ["status", buildStatus],
]);

// Who writes a comment, as the people plugin knows it. A page without that plugin has comments with no name.
const whoIsHere = async () => (globalThis.clay?.people ? (await import("../plugins/people.js")).identify() : undefined);

// The Slides screen: the deck in the middle, and around it the menus, the tools, the slides at the side, the
// notes and the panels. Each file does one thing and knows little of the others, and here they meet. After any
// edit, this tab's or a coworker's, the page is drawn from the deck, and everything around it looks again.
//   deck       deck.js. Its owner calls changed after every edit
//   identify   asks who somebody is who writes a comment: { id, name }, or null when they gave no name
//   extensions what the host says it can do, or a promise of it
export function createSlidesApp({ deck, identify = whoIsHere, extensions = [] }) {
  const { root } = deck;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const parent = root.parentElement;
  const commands = createCommands();
  const FORMATS = { strike: "strikethrough" };
  let [frame, list, notes, dock, panel, seen] = [null, null, null, null, null, null];
  let due = false;
  let busy = false; // a picture is on its way
  let rereading = false;
  let fromList = false; // the open menu is a slide's
  let show = null; // the slideshow, while there is one
  let button = null;
  let comments = null;
  let presence = null;
  let keyboard = false; // a phone's keyboard lies over the page
  let tally = ""; // how many are chosen, in the line at the top, while a tap adds one

  const SILENT = "This video or audio didn't load. Check your connection.";
  const redraw = createRedraw(deck);
  // What is cut is meant to come back with a paste, and what is that large may not.
  function refused({ isCut = false } = {}) {
    const { tooLarge, unsure } = deck;
    if (!unsure || isCut) return frame.notice.show(tooLarge || isCut ? TOO_LARGE : "That change didn't save because the slide changed at the same time. Try again.");
    const run = () => {
      frame.notice.hide();
      if (!unsure()) refused();
    };
    frame.notice.show(FOR_GOOD, { label: "Continue anyway", run });
  }
  const view = createView(root, { composing: () => typing.composing() });
  view.start(deck.view());
  const typing = createTyping({
    deck,
    view,
    run: (name) => commands.run(FORMATS[name] ?? name),
    onSelect: () => soon(),
    onCut: () => frame.notice.show(CUT),
    onLeft: () => frame.notice.show(LEFT_OUT),
    onRefused: refused,
    missing: (...words) => notes?.missing(...words) ?? null,
  });
  const stage = createStage({
    deck, view, typing, commands,
    marks: [rings({ peers: () => presence?.here() ?? [] }), pins({ pins: () => comments?.pins() ?? [], onPress: (id) => comments.pick(id) })],
    ground: () => frame?.sunk,
    onSlide() {
      list?.sync();
      notes?.sync();
      comments.sync();
      soon();
    },
    onChoose: () => soon(),
    onOpen(id, node) {
      if (node.props["@data-role"] === "picture" && node.props["@data-kind"] !== "image") return transfer.pickPicture(id);
      if (isMedia(node)) return stage.play(id);
      const panel_ = isChart(node) ? "chart-options" : "format";
      if (app.panel() !== panel_) app.panel(panel_);
    },
    onSilent: () => frame.notice.show(SILENT),
    onRefused: () => refused(),
  });
  const look = createLook({ deck, view, stage, typing, onRefused: () => refused() });
  comments = createComments({
    deck, stage, win, identify, refused,
    notice: (text) => frame.notice.show(text),
    show: () => app.panel() !== "comments" && app.panel("comments"),
    menu: (anchor, label, items) => frame.openMenu({ anchor, label, items }),
    cleanCopy: () => commands.run("clean-copy"),
  });

  // Where the keys go when a menu, a dialog or a panel closes: back to the words, or to the slide.
  const back = {
    focus() {
      const list_ = fromList && list;
      fromList = false;
      if (typing.place) typing.focus();
      else if (list_) list_.focus();
      else stage.focus();
    },
  };
  const PANELS = {
    theme: () => themePanel({ theme: frame.theme, deck, onRefused: refused }),
    format: () => formatPanel({ theme: frame.theme, stage, look, deck, onRefused: refused }),
    animate: () => animatePanel({ theme: frame.theme, stage, deck, onRefused: refused }),
    comments: () => comments.panel({ theme: frame.theme }),
    "chart-options": () => chartPanel({ theme: frame.theme, stage, deck, onRefused: refused, onCut: () => frame.notice.show(CUT) }),
  };
  const app = {
    look: () => (seen ??= look.read()),
    refused,
    notice: (text) => frame.notice.show(text),
    menu: (id, label, items) => frame.openMenu({ anchor: frame.anchorFor(id), label, items }),
    panel(id) {
      if (id === undefined) return dock?.current ?? null;
      if (dock.current === id) return dock.close(true);
      const made = PANELS[id]();
      dock.open(id, {
        title: commands.label(id), content: made.el,
        onClose() {
          panel = null;
          if (id === "comments") comments.closed();
        },
      });
      panel = made;
    },
    comment: () => comments.start(),
    async cleanCopy() {
      const { downloadClean } = await import("./clean-copy.js");
      await downloadClean({ deck, clay: win.clay, say: (text) => say(text, "info") });
    },
    pickPicture: () => transfer.pickPicture(),
    async addMedia() {
      const { openMediaDialog } = await import("./media-dialog.js");
      openMediaDialog({
        doc, theme: frame.theme, container: frame.topRoot, getReturnFocus: () => back,
        canStore: async () => Boolean(win.clay?.upload?.start) && Boolean((await hostMeta().catch(() => null))?.document?.upload),
        onFiles: (files) => media.addFiles(files),
        onAddress: media.addAddress,
      });
    },
    pickColor: (done, initial) => openCustomColorDialog({ doc, theme: frame.theme, container: frame.topRoot, initial, getReturnFocus: () => back, onConfirm: done }),
    openLink() {
      const ranges = look.linkRanges();
      openLinkDialog({ doc, theme: frame.theme, container: frame.topRoot, getReturnFocus: () => back, link: app.look().link ?? "", onPick: (href) => look.setLink(href, ranges) });
    },
    async openShortcuts() {
      const { openShortcutsDialog } = await import("../appkit/shortcuts.js");
      const groups = SHORTCUTS.map(([title, ids, more = []]) => ({ title, items: [...commands.rows(ids).filter(({ detail }) => detail).map(({ label, detail }) => ({ label, keys: detail })), ...more.map(([label, keys]) => ({ label, keys }))] }));
      openShortcutsDialog({ name: "slides", groups, doc, theme: frame.theme, container: frame.topRoot, getReturnFocus: () => back });
    },
    // start: from the first slide, and not from the one that is open. speaker: with the speaker's window.
    present({ start = false, speaker = false } = {}) {
      if (show) return void (speaker && show.speaker());
      stage.leaveText();
      stage.hush();
      // A key that is held when the show ends finds nothing to move.
      stage.selection.clear();
      show = startShow({
        root, theme: frame.theme, notes: true, speaker, skipped: true, from: start ? null : stage.now,
        onEnd(id) {
          if (!show) return;
          show = null;
          if (stage.slides().includes(id)) stage.show(id);
          stage.focus();
        },
      });
    },
    async printNotes() {
      const { printWithNotes } = await import("./handout.js");
      await printWithNotes(root, { label: (number) => SLIDE_LABEL + " " + number });
    },
    copy: (clip) => transfer.copy(clip),
    paste: () => transfer.paste(),
  };
  const tools = defineTools({ commands, deck, stage, look, typing, app });

  // ---- the screen ----

  const here = (items) => items.filter((one) => one !== "recovered-edits" || commands.can(one));
  frame = createAppFrame({
    name: "slides",
    workArea: parent,
    commands,
    parts: PARTS,
    rows: { top: ["menus", "toolbar"], bottomEnd: ["status"] },
    menus: MENUS.map((menu) => ({ ...menu, items: () => here(menu.items) })),
    fallbackAnchor: () => root,
    getReturnFocus: () => back,
    onLayoutChange: setLayout,
    onKeyboard(up) {
      keyboard = up;
      makeRoom();
    },
  });
  const { theme, tone, sunk } = frame;
  // What the picture of a slide at the side says besides what is on it.
  const badge = (id) => ({ comments: openThreads(deck.view().slides[id]).length, people: presence?.dots(id) ?? [] });
  const shared = { doc, win, theme, tone, sunk, parent, stage, deck, view, typing, commands, badge };
  function openSlideMenu(where) {
    fromList = true;
    frame.openMenu({ ...where, label: SLIDE_LABEL, items: SLIDE_MENU });
  }
  list = buildList({ ...shared, before: root, moveSlide: tools.moveSlide, onMenu: openSlideMenu });
  notes = buildNotes({ ...shared, before: root.nextSibling, onFold: () => commands.refresh(["notes"]) });
  commands.define("notes", { label: notes.label, run: notes.toggle, checked: () => notes.open });
  dock = createDock({ name: "slides", parent, before: null, theme, tone, label: "Panel", getReturnFocus: () => back, onChange: () => commands.refresh(Object.keys(PANELS)) });
  button = mountPresentButton({ doc, theme, onPress: () => app.present() });
  function setLayout(layout) {
    for (const one of [stage, list, dock]) one?.setLayout(layout);
    makeRoom();
  }
  // With its keyboard up, a phone has room for what somebody types in and for the tools.
  function makeRoom() {
    const tight = keyboard && frame.layout() === "phone";
    if (list) list.host.hidden = tight;
    if (notes) notes.host.hidden = tight && typing.place?.obj !== notes.place?.obj;
  }

  const onTools = TOOLBAR.groups.flatMap(({ tools: ids }) => ids.map((one) => one.command ?? one));
  function paint() {
    due = false;
    seen = null;
    commands.refresh(onTools);
    const bar = frame.part("toolbar");
    const now = bar && app.look();
    if (bar) {
      bar.setValue("font-family", now.font ?? commands.spec("font-family").value);
      bar.setValue("font-size", now.size ? String(now.size) : "");
      bar.setValue("zoom", stage.zoom === "fit" ? commands.spec("zoom").value : Math.round(stage.zoom * 100) + "%");
      bar.setColor("text-color", tools.colorOf(now.color));
      bar.setColor("fill-color", tools.colorOf(now.fill));
      bar.setColor("borders", tools.colorOf(/^\S+\s+\S+\s+(.+)$/.exec(now.border ?? "")?.[1]));
      bar.setIcon("align", tools.alignIcon(now.align));
    }
    const all = stage.slides();
    const at = all.indexOf(stage.now) + 1;
    const chosen = stage.selection.ids().length;
    const count = chosen + " selected";
    if (tally) frame.notice.hide(tally);
    tally = stage.adding ? count : "";
    if (tally) frame.notice.show(tally, { label: "Done", calm: true, run: () => commands.run("select-more") });
    frame.part("status")?.set(
      [busy ? "Adding image" : null, at ? "Slide " + at + " of " + all.length : "No slides", chosen > 1 ? count : null, Math.round(stage.scale * 100) + "%"].filter(Boolean).join("  ·  "),
      at + " / " + all.length,
    );
    panel?.sync();
    presence?.sync();
    makeRoom();
    button?.setDisabled(!commands.can("present"));
  }
  // Many things say at once that something changed.
  function soon() {
    if (due || !frame) return;
    due = true;
    win.queueMicrotask(() => due && paint());
  }

  // ---- the keys ----

  const active = () => doc.activeElement;
  const typingHere = () => Boolean(typing.place) && active() === (typing.place.obj === notes?.place?.obj ? notes.field : view.elementOf(typing.place));
  // Right after the page opens, nothing has the keys.
  const onStage = () => stage.hasFocus || (!typing.place && (active() === doc.body || active() === null));
  const onList = () => Boolean(list?.hasFocus);
  const FIELD = "input, textarea, select, [contenteditable]";
  // Words have keys of their own for these.
  const NOT_IN_WORDS = /^(?:select-all|order-|group$|ungroup$)/;

  function onKeyDown(event) {
    if (event.defaultPrevented || isComposing(event)) return;
    const path = event.composedPath();
    if (typingHere()) {
      if (event.key === "Escape") {
        event.preventDefault();
        stage.leaveText();
        return stage.focus();
      }
      const by = event.shiftKey ? -1 : 1;
      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey && (stage.nextCell(by) || look.indent(by))) return event.preventDefault();
      return commands.handleKey(event, { local: false, skip: commands.ids().filter((id) => NOT_IN_WORDS.test(id)) });
    }
    if (path[0].matches?.(FIELD) || path.some((el) => /^(?:dialog|menu)$/.test(el.getAttribute?.("role") ?? ""))) return;
    commands.handleKey(event, { local: onStage() });
  }
  doc.addEventListener("keydown", onKeyDown);

  // The layer chose what was pressed. Words that somebody types in keep the browser's menu, with its spelling.
  function onMenu(event) {
    if (event.target.isContentEditable && !typing.cells) return;
    event.preventDefault();
    if (stage.now === null) return;
    stage.menuCell(event.target);
    const { clientX: x, clientY: y } = event;
    const [one, ...others] = stage.chosen();
    frame.openMenu({ x, y, label: SLIDE_LABEL, items: one ? here(thingMenu(others.length ? null : one[1])) : GROUND_MENU });
  }
  root.addEventListener("contextmenu", onMenu);
  // A name came from the host, or somebody changed theirs.
  const onPeople = () => comments.renamed();
  doc.addEventListener("clay:people", onPeople);
  presence = createPresence({
    stage, typing, extensions, win,
    onChange() {
      stage.drawMarks();
      list?.sync();
    },
  });

  const media = createMedia({ deck, stage, uploads: win.clay?.upload ?? null, notice: frame.notice });
  const transfer = createTransfer({
    deck, stage, typing, tools, commands, onList,
    hasKeys: () => !typingHere() && (onStage() || onList()),
    upload: win.clay?.upload ?? null,
    addMedia: media.addFiles,
    tell: (text) => say(text, "info"),
    warn: (text) => frame.notice.show(text),
    holder: () => frame.topRoot,
    busy(on) {
      busy = on;
      soon();
    },
  });

  setLayout(frame.layout());
  notes?.sync();
  paint();
  win.queueMicrotask(redraw);

  return {
    commands, view, typing, stage, look, frame, list, notes, dock, transfer, back, comments,
    present: app.present,
    get show() {
      return show;
    },

    // After an edit: see deck.js.
    changed({ to = null, before = null, mine = true } = {}) {
      if (rereading) return;
      const now = deck.view();
      view.draw(now, { to: to ?? (before && typing.after(before)) });
      stage.drawn({ lost: !typing.refresh(), mine });
      // An undo shows the slide it changed.
      const other = before && stage.slides().filter((id) => before.slides[id] !== now.slides[id]);
      if (other?.length && !other.includes(stage.now)) stage.show(other[0]);
      list?.sync();
      notes?.sync();
      // What somebody was asked about is no longer what they do.
      if (mine && !deck.unsure) frame.notice.hide(FOR_GOOD);
      soon();
      win.queueMicrotask(redraw);
    },
    // Something else wrote the deck into the page.
    reread() {
      rereading = true;
      stage.restart(() => {
        deck.reread();
        view.start(deck.view());
      });
      rereading = false;
      list?.sync();
      notes?.sync();
      soon();
      win.queueMicrotask(redraw);
    },
    dispose() {
      due = false;
      doc.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("contextmenu", onMenu);
      doc.removeEventListener("clay:people", onPeople);
      presence.dispose();
      const open = show;
      show = null;
      open?.stop();
      button?.remove();
      media.dispose();
      transfer.dispose();
      dock.dispose();
      notes?.dispose();
      list?.dispose();
      frame.dispose();
      typing.dispose();
      stage.dispose();
      due = false;
      frame = null;
    },
  };
}
