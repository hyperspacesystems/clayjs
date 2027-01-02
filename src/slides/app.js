import { createCommands } from "../appkit/commands.js";
import { createDock } from "../appkit/dock.js";
import { createAppFrame } from "../appkit/frame.js";
import { isComposing } from "../appkit/keys.js";
import { LAZY_FAIL_MESSAGE, lazyModule, withParts } from "../appkit/lazy.js";
import { buildMenus } from "../appkit/menus.js";
import { buildStatus } from "../appkit/status.js";
import { buildToolbar } from "../appkit/toolbar.js";
import { say } from "../ui/toast-lazy.js";
import { hostMeta } from "../core/host-meta.js";
import { hasChart, isChart } from "./chart-kinds.js";
import { openThreads } from "./comments.js";
import { isMedia } from "./files.js";
import { createFitting } from "./fit.js";
import { createLook } from "./look.js";
import { buildList } from "./parts/list.js";
import { buildNotes } from "./parts/notes.js";
import { createPicked } from "./picked.js";
import { mountPresentButton } from "./present-button.js";
import { createStage } from "./stage.js";
import { CUT } from "./tables.js";
import { createTyping } from "./text.js";
import { GROUND_MENU, MENUS, SHORTCUTS, SLIDE_LABEL, SLIDE_MENU, TOOLBAR, defineTools, thingMenu } from "./tools.js";
import { FOR_GOOD, LEFT_OUT, TOO_LARGE, createTransfer } from "./transfer.js";
import { createView } from "./view.js";
import { isYouTube } from "./youtube.js";

const PARTS = new Map([
  ["menus", (kit) => buildMenus({ ...kit, label: "Slides menus" })],
  ["toolbar", (kit) => buildToolbar({ ...kit, spec: TOOLBAR })],
  ["status", buildStatus],
]);

// What somebody may never use is fetched when they first do.
export const LATER = {
  animate: () => import("./animate.js"),
  "chart-panel": () => import("./chart-panel.js"),
  charts: () => import("./charts.js"),
  "clean-copy": () => import("./clean-copy.js"),
  "color-menus": () => import("./color-menus.js"),
  comments: () => import("./comment-panel.js"),
  find: () => import("./find.js"),
  follow: () => import("./follow.js"),
  handout: () => import("./handout.js"),
  media: () => import("./media.js"),
  "media-dialog": () => import("./media-dialog.js"),
  panels: () => import("./panels.js"),
  pdf: () => import("./pdf.js"),
  people: () => import("../plugins/people.js"),
  pictures: () => import("./pictures.js"),
  presence: () => import("./presence.js"),
  shortcuts: () => import("../appkit/shortcuts.js"),
  show: () => import("./show.js"),
  upload: () => import("../plugins/upload.js"),
  youtube: () => import("./youtube-player.js"),
};
// The show comes by itself once the page has come to rest: whoever opens a talk at their desk may be in a room with no
// network when they start it.
const REST_MS = 3000;

// The Slides screen: the deck in the middle, and around it the menus, the tools, the slides at the side, the
// notes and the panels. Each file does one thing and knows little of the others, and here they meet. After any
// edit, this tab's or a coworker's, the page is drawn from the deck, and everything around it looks again.
//   deck       deck.js. Its owner calls changed after every edit
//   extensions what the host says it can do, or a promise of it
//   alone      a visitor's own draft: nothing goes to the host, and a comment in it needs no name
//   ready      parts that are here from the start, by their name in LATER
export function createSlidesApp({ deck, extensions = [], alone = false, ready = {} }) {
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
  let leads = false; // and it is for a room, so coworkers can follow it
  let button = null;
  let comments = null;
  let presence = null;
  let following = null;
  let finder = null;
  let fitting = null;
  let keyboard = false; // a phone's keyboard lies over the page
  let tally = ""; // how many are chosen, in the line at the top, while a tap adds one

  const SILENT = "This video or audio didn't load. Check your connection.";
  let over = false;
  const later = Object.fromEntries(Object.entries(LATER).map(([name, loader]) => {
    const part = lazyModule(loader, () => !over && frame?.notice.show(LAZY_FAIL_MESSAGE));
    if (ready[name]) part.put(ready[name]);
    return [name, part];
  }));
  // A slideshow over the page. then gets it once it is there.
  const openShow = ({ room, then = () => {}, ...how }) => void use("show", ({ startShow }) => {
    if (show) return void (how.speaker && show.speaker());
    stage.leaveText();
    stage.hush();
    // A key that is held when the show ends finds nothing to move.
    stage.selection.clear();
    show = startShow({
      root, theme: frame.theme, notes: true, ...how,
      onStep: () => presence?.sync(),
      onEnd(id) {
        if (!show) return;
        show = null;
        if (stage.slides().includes(id)) stage.show(id);
        stage.focus();
        presence?.sync();
        following?.ended();
      },
    });
    leads = room;
    presence?.sync();
    if (show) then(show);
  });
  const use = (names, run, how) => withParts([names].flat().map((name) => later[name]), (...parts) => (over ? undefined : run(...parts)), how);
  const ofHost = (name) => (alone ? [] : [name]);

  const GONE = "That slide was deleted by someone else.";
  let gone = null; // the slide this person was on when a coworker deleted it
  // Charts whose numbers changed somewhere else are drawn again.
  let redrawCharts = null;
  function redraw() {
    if (redrawCharts) return redrawCharts();
    if (Object.values(deck.view().slides).some(hasChart)) use("charts", ({ createRedraw }) => (redrawCharts ??= createRedraw(deck))(), "warm");
  }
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
    drawing: (node) => later.charts.peek()?.drawingOf(node) ?? null,
    ground: () => frame?.sunk,
    onSlide() {
      list?.sync();
      notes?.sync();
      finder?.draw();
      comments?.sync();
      fitting?.fit();
      soon();
    },
    onChoose() {
      // Who goes on with what is on the slide means that slide.
      if (stage.selection.ids().length && picked.ids().length > 1) picked.only();
      soon();
    },
    onOpen(id, node) {
      if (node.props["@data-role"] === "picture" && node.props["@data-kind"] !== "image") return transfer.pickPicture(id);
      if (isMedia(node) || isYouTube(node)) return stage.play(id);
      const panel_ = isChart(node) ? "chart-options" : "format";
      if (app.panel() !== panel_) app.panel(panel_);
    },
    // Somebody can have gone to another slide before the player is here.
    onFilm(el) {
      const slide = stage.now;
      use("youtube", ({ playFilm }) => slide === stage.now && playFilm(el, { auto: true }));
    },
    onSilent: () => frame.notice.show(SILENT),
    onRefused: () => refused(),
  });
  fitting = createFitting({ deck, stage });
  const picked = createPicked({
    stage,
    onChange() {
      list?.sync();
      soon();
    },
  });
  const look = createLook({ deck, view, stage, typing, onRefused: () => refused() });
  const withComments = (run, how) => use(["comments", ...ofHost("people")], ({ createComments }, who = null) => {
    if (!comments) {
      comments = createComments({
        deck, stage, who, refused,
        notice: (text) => frame.notice.show(text),
        show: () => app.panel() !== "comments" && app.panel("comments"),
        menu: (anchor, label, items) => frame.openMenu({ anchor, label, items }),
        cleanCopy: () => commands.run("clean-copy"),
      });
      stage.mark(comments.mark);
    }
    return run(comments);
  }, how);
  // The marks at what somebody said are on the slide without anybody asking for them.
  const showComments = () => !comments && Object.values(deck.view().slides).some((slide) => openThreads(slide).length) && withComments(() => {}, "warm");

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
  // The docked panels: each gives show what it made.
  const inPanel = () => ({ theme: frame.theme, stage, picked, look, deck, onRefused: refused, onCut: () => frame.notice.show(CUT) });
  const PANELS = {
    theme: (show) => use("panels", ({ themePanel }) => show(themePanel(inPanel()))),
    format: (show) => use("panels", ({ formatPanel }) => show(formatPanel(inPanel()))),
    animate: (show) => use("animate", ({ animatePanel }) => show(animatePanel(inPanel()))),
    comments: (show) => withComments((all) => show(all.panel(inPanel()))),
    "chart-options": (show) => use("chart-panel", ({ chartPanel }) => show(chartPanel(inPanel()))),
  };
  let wanted = null; // the panel that was asked for last
  let palettes = null;
  const dialogs = () => ({ doc, theme: frame.theme, container: frame.topRoot, getReturnFocus: () => back });
  const app = {
    look: () => (seen ??= look.read()),
    refused,
    notice: (text) => frame.notice.show(text),
    menu: (id, label, items) => frame.openMenu({ anchor: frame.anchorFor(id), label, items }),
    colors(id, label, list) {
      const anchor = frame.anchorFor(id);
      return use("color-menus", ({ createColorMenus }) => {
        palettes ??= createColorMenus({ win, colorOf: tools.colorOf, dialog: dialogs() });
        frame.openMenu({ anchor, label, items: list(palettes) });
      });
    },
    charts: (run) => use("charts", run),
    panel(id) {
      if (id === undefined) return dock?.current ?? null;
      if (dock.current === id) return dock.close(true);
      wanted = id;
      PANELS[id]((made) => {
        // Another one was asked for meanwhile, or this one twice.
        if (wanted !== id || dock.current === id) return;
        dock.open(id, {
          title: commands.label(id), content: made.el,
          onClose() {
            panel = null;
            if (id === "comments") comments.closed();
          },
        });
        panel = made;
      });
    },
    comment: () => withComments((all) => all.start()),
    cleanCopy: () => use("clean-copy", ({ downloadClean }) => downloadClean({ deck, clay: win.clay, say: (text) => say(text, "info") })),
    pdf: () => use("pdf", ({ downloadPdf }) => downloadPdf({ root, clay: win.clay, notice: frame.notice })),
    pickPicture: () => transfer.pickPicture(),
    addMedia: () => use("media-dialog", ({ openMediaDialog }) => openMediaDialog({
      ...dialogs(),
      canStore: async () => !alone && Boolean((await hostMeta().catch(() => null))?.document?.upload),
      onFiles: (files) => withMedia((media) => media.addFiles(files)),
      onAddress: (...found) => withMedia((media) => media.addAddress(...found)),
    })),
    openLink() {
      const ranges = look.linkRanges();
      const link = app.look().link ?? "";
      return use("panels", ({ openLinkDialog }) => openLinkDialog({ ...dialogs(), link, onPick: (href) => look.setLink(href, ranges) }));
    },
    find: (how) => use("find", ({ createFinder }) => {
      finder ??= createFinder({ frame, deck, view, stage, typing, notes, commands, notice: app.notice, onRefused: refused, back });
      finder.open(how);
    }),
    openShortcuts: () => use("shortcuts", ({ openShortcutsDialog }) => {
      const groups = SHORTCUTS.map(([title, ids, more = []]) => ({ title, items: [...commands.rows(ids).filter(({ detail }) => detail).map(({ label, detail }) => ({ label, keys: detail })), ...more.map(([label, keys]) => ({ label, keys }))] }));
      openShortcutsDialog({ ...dialogs(), name: "slides", groups });
    }),
    // start: from the first slide, and not from the one that is open. speaker: with the speaker's window.
    present: ({ start = false, speaker = false } = {}) => openShow({ room: true, speaker, from: start ? null : stage.now }),
    printNotes: () => use("handout", ({ printWithNotes }) => printWithNotes(root, { label: (number) => SLIDE_LABEL + " " + number })),
    copy: (clip) => transfer.copy(clip),
    paste: () => transfer.paste(),
  };
  const tools = defineTools({ commands, deck, stage, picked, look, typing, app });

  // ---- the screen ----

  const here = (items) => items.filter((one) => !/^(?:recovered-edits|follow)$/.test(one) || commands.can(one));
  frame = createAppFrame({
    name: "slides",
    workArea: parent,
    commands,
    parts: PARTS,
    rows: { top: ["menus", "toolbar"], strips: ["find"], bottomEnd: ["status"] },
    // What the page's own menu has for the whole file goes first, as in Sheet.
    menus: MENUS.map((menu) => ({ ...menu, items: () => [...(menu.id === "file" ? (win.clay?.menu?.fileItems?.() ?? []) : []), ...here(tools.forPicked(menu.items))] })),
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
    frame.openMenu({ ...where, label: SLIDE_LABEL, items: tools.forPicked(SLIDE_MENU) });
  }
  list = buildList({ ...shared, picked, before: root, moveSlides: tools.moveSlides, onMenu: openSlideMenu });
  notes = buildNotes({ ...shared, before: root.nextSibling, onFold: () => (commands.refresh(["notes"]), finder?.draw()) });
  commands.define("notes", { label: notes.label, run: notes.toggle, checked: () => notes.open });
  function onPanel(id) {
    // Whoever closes the panels waits for none that is still on its way.
    if (id === null) wanted = null;
    commands.refresh(Object.keys(PANELS));
  }
  dock = createDock({ name: "slides", parent, before: null, theme, tone, label: "Panel", getReturnFocus: () => back, onChange: onPanel });
  button = mountPresentButton({ doc, theme, onPress: () => app.present() });
  function setLayout(layout) {
    for (const one of [stage, list, dock]) one?.setLayout(layout);
    makeRoom();
  }
  // With its keyboard up, a phone has room for what somebody types in and for the tools.
  function makeRoom() {
    const tight = keyboard && frame.layout() === "narrow";
    if (list) list.host.hidden = tight;
    if (notes) notes.host.hidden = tight && typing.place?.obj !== notes.place?.obj && !finder?.inNotes;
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
    const pages = picked.ids().length;
    const count = pages > 1 ? pages + " slides selected" : chosen + " selected";
    if (tally) frame.notice.hide(tally);
    tally = picked.adding ? pages + (pages === 1 ? " slide" : " slides") + " selected" : stage.adding ? count : "";
    if (tally) frame.notice.show(tally, { label: "Done", calm: true, run: () => commands.run(picked.adding ? "select-slides" : "select-more") });
    frame.part("status")?.set(
      [busy ? "Adding image" : null, at ? "Slide " + at + " of " + all.length : "No slides", pages > 1 || chosen > 1 ? count : null, Math.round(stage.scale * 100) + "%"].filter(Boolean).join("  ·  "),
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
      // Safari says nothing of an edit when the caret is at the end of its cell.
      if (typing.cells && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        return typing.erase();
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
  const onPeople = () => comments?.renamed();
  doc.addEventListener("clay:people", onPeople);
  // Where coworkers are, on a host that passes that on.
  Promise.resolve(extensions).then((words) => words.includes("deck-awareness-v1") && use("presence", ({ createPresence, rings }) => {
    const onChange = () => {
      stage.drawMarks();
      list.sync();
      if (following) following.sync();
      else if (presence?.presenters().length) use("follow", ({ createFollow }) => {
        following ??= createFollow({ presence, commands, notice: frame.notice, show: () => show, open: (from, then) => openShow({ room: false, from, then }), win });
        following.sync();
      }, "warm");
    };
    presence = createPresence({ stage, typing, win, onChange, showing: () => show && { ...show.place, leads } });
    stage.mark(rings({ peers: presence.here }));
    onChange();
  }, "warm"), () => {});

  let media = null;
  const withMedia = (run) => use(["media", ...ofHost("upload")], ({ createMedia }, { upload = null } = {}) => run((media ??= createMedia({ deck, stage, uploads: upload, notice: frame.notice }))));
  const transfer = createTransfer({
    deck, stage, typing, tools, commands, onList,
    hasKeys: () => !typingHere() && (onStage() || onList()),
    charts: app.charts,
    pictures: (run) => use(["pictures", ...ofHost("upload")], ({ takePicture }, { upload = null } = {}) => run((file) => takePicture(file, { upload }))),
    addMedia: (files, where) => withMedia((media) => media.addFiles(files, where)),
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
  win.queueMicrotask(showComments);
  const resting = win.setTimeout(later.show.warm, REST_MS);

  return {
    commands, view, typing, stage, look, frame, list, notes, dock, transfer, back,
    present: app.present,
    get show() {
      return show;
    },

    // After an edit: see deck.js.
    changed({ to = null, before = null, mine = true } = {}) {
      if (rereading) return;
      const now = deck.view();
      const was = stage.now;
      view.draw(now, { to: to ?? (before && typing.after(before)) });
      stage.drawn({ lost: !typing.refresh(), mine });
      if (!mine && was !== null && !stage.slides().includes(was)) {
        gone = was;
        frame.notice.show(GONE, { calm: true, dismiss: true });
      } else if (gone && stage.slides().includes(gone)) {
        gone = null;
        frame.notice.hide(GONE);
      }
      // An undo shows the slide it changed.
      const other = before && stage.slides().filter((id) => before.slides[id] !== now.slides[id]);
      if (other?.length && !other.includes(stage.now)) stage.show(other[0]);
      list?.sync();
      notes?.sync();
      finder?.refresh();
      // What somebody was asked about is no longer what they do.
      if (mine && !deck.unsure) frame.notice.hide(FOR_GOOD);
      if (mine) frame.notice.hide(GONE);
      soon();
      win.queueMicrotask(redraw);
      showComments();
      fitting.changed(mine);
    },
    // Something else wrote the deck into the page: see deck.js.
    reread(how) {
      rereading = true;
      stage.restart(() => {
        deck.reread(how);
        view.start(deck.view());
      });
      rereading = false;
      fitting.changed(false);
      list?.sync();
      notes?.sync();
      finder?.refresh();
      soon();
      win.queueMicrotask(redraw);
      showComments();
    },
    dispose() {
      over = true;
      due = false;
      win.clearTimeout(resting);
      doc.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("contextmenu", onMenu);
      doc.removeEventListener("clay:people", onPeople);
      presence?.dispose();
      following?.dispose();
      finder?.dispose();
      const open = show;
      show = null;
      open?.stop();
      button?.remove();
      media?.dispose();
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
