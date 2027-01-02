import { jest } from "@jest/globals";
import { resolveModules } from "../../src/loader-logic.js";

function params(obj = {}) {
  return new URLSearchParams(obj);
}

describe("resolveModules", () => {
  test("edit mode: default plugins (richclay, source) + full core waves", () => {
    const { core, plugins, late } = resolveModules(params(), true);
    expect(core[0]).toBe("lib/mutation.js");
    expect(core).toContain("core/edit-mode.js");
    expect(core).toContain("core/snapshot.js");
    expect(core).toContain("core/save.js");
    expect(core).toContain("lib/cache-bust.js");
    expect(plugins).toEqual(["plugins/richclay.js"]);
    expect(late).toEqual(["plugins/source.js"]);
  });

  test("view mode: drops editOnly core wave and editOnly plugins, keeps always core", () => {
    const { core, plugins, late } = resolveModules(params(), false);
    expect(core).toEqual([
      "lib/mutation.js",
      "core/preserve-authored.js",
      "core/edit-mode.js",
      "core/mode-key.js",
      "core/stale-host-notice.js",
      "core/page-data.js",
    ]);
    expect(plugins).toEqual([]); // richclay is editOnly, dropped in view mode
    expect(late).toEqual([]);    // so is source
  });

  test("view mode keeps sync + cms (not editOnly) while dropping richclay", () => {
    const { plugins } = resolveModules(params({ plugins: "sync,cms" }), false);
    expect(plugins).toEqual([
      "plugins/quickcrop.js",
      "plugins/cms.js",
      "sync/live-sync.js",
    ]);
  });

  test("upload is opt-in, edit-mode only, and loads before cms", () => {
    const { plugins } = resolveModules(params({ plugins: "upload,cms" }), true);
    expect(plugins.indexOf("plugins/upload.js")).toBeGreaterThan(-1);
    // The loader attaches each plugin's member as it lands, and cms reads what
    // earlier plugins attached during its own evaluation.
    expect(plugins.indexOf("plugins/upload.js"))
      .toBeLessThan(plugins.indexOf("plugins/cms.js"));
  });

  test("upload is dropped in view mode, where no file picker can appear", () => {
    const { plugins } = resolveModules(params({ plugins: "upload" }), false);
    expect(plugins).not.toContain("plugins/upload.js");
  });

  // The cms has no uploader to look up without this, so it embeds every picked
  // image in the document as a data: URL. Edit mode only, and ahead of cms in the
  // order, because cms reads what earlier plugins attached during its own
  // evaluation.
  test("cms implies upload, in edit mode, ahead of cms", () => {
    const { plugins } = resolveModules(params({ plugins: "cms" }), true);
    expect(plugins).toContain("plugins/upload.js");
    expect(plugins.indexOf("plugins/upload.js"))
      .toBeLessThan(plugins.indexOf("plugins/cms.js"));
  });

  // A cms page in VIEW mode still has no picker, so the uploader stays out. The
  // implication does not override editOnly.
  test("cms in view mode does not pull in upload", () => {
    const { plugins } = resolveModules(params({ plugins: "cms" }), false);
    expect(plugins).not.toContain("plugins/upload.js");
  });

  // The escape hatch, unchanged: exclude runs after the implications, so a page
  // that wants the cms without the uploader can still say so.
  test("exclude=upload opts a cms page back out", () => {
    const { plugins } = resolveModules(params({ plugins: "cms", exclude: "upload" }), true);
    expect(plugins).not.toContain("plugins/upload.js");
    expect(plugins).toContain("plugins/cms.js");
  });

  // hypercms looks the cropper up as clay.quickcrop and silently uploads the raw
  // file when it is absent, so cms must pull quickcrop in rather than degrade.
  test("cms implies quickcrop, ahead of cms in load order", () => {
    const { plugins, late } = resolveModules(params({ plugins: "cms" }), true);
    expect(plugins).toEqual([
      "plugins/richclay.js",
      "plugins/quickcrop.js",
      "plugins/upload.js",
      "plugins/cms.js",
    ]);
    expect(late).toEqual(["plugins/menu.js", "plugins/source.js"]);
  });

  test("excluding quickcrop overrides the implication", () => {
    const { plugins, late } = resolveModules(params({ plugins: "cms", exclude: "quickcrop" }), true);
    expect(plugins).toEqual([
      "plugins/richclay.js",
      "plugins/upload.js",
      "plugins/cms.js",
    ]);
    expect(late).toEqual(["plugins/menu.js", "plugins/source.js"]);
  });

  // The menu is how a person opens the CMS, and a person starts in view.
  test("cms brings the menu, in edit and in view", () => {
    expect(resolveModules(params({ plugins: "cms" }), true).late).toContain("plugins/menu.js");
    expect(resolveModules(params({ plugins: "cms" }), false).late).toContain("plugins/menu.js");
  });

  test("exclude=menu lets a cms page keep its own control", () => {
    const { plugins, late } = resolveModules(params({ plugins: "cms", exclude: "menu" }), true);
    expect(late).not.toContain("plugins/menu.js");
    expect(plugins).toContain("plugins/cms.js");
  });

  test("quickcrop loads on its own request, in view mode too", () => {
    expect(resolveModules(params({ plugins: "quickcrop" }), false).plugins)
      .toEqual(["plugins/quickcrop.js"]);
  });

  test("plugins CSV adds listed plugins in canonical order", () => {
    const { plugins, late } = resolveModules(params({ plugins: "indicator,sortable,undo" }), true);
    expect(plugins).toEqual([
      "plugins/richclay.js",
      "plugins/indicator.js",
      "plugins/undo.js",
    ]);
    expect(late).toEqual(["plugins/sortable.js", "plugins/source.js"]);
  });

  // Nothing on first paint or on a keystroke waits for Sortable's vendor fetch, so
  // it loads in the late list in both modes a page can edit in, and not at all in
  // view mode, where no drag can happen.
  test("sortable is late in edit and draft mode, and absent in view mode", () => {
    const edit = resolveModules(params({ plugins: "sortable" }), true);
    expect(edit.late).toEqual(["plugins/sortable.js", "plugins/source.js"]);
    expect(edit.plugins).not.toContain("plugins/sortable.js");

    const draft = resolveModules(params({ plugins: "sortable" }), true, { isDraftMode: true });
    expect(draft.late).toEqual(["plugins/sortable.js"]);
    expect(draft.plugins).not.toContain("plugins/sortable.js");

    const view = resolveModules(params({ plugins: "sortable" }), false);
    expect(view.late).not.toContain("plugins/sortable.js");
    expect(view.plugins).not.toContain("plugins/sortable.js");
  });

  // The menu draws the Edit switch and claygoo, which nothing on first paint reads,
  // so a Document with `plugins=blockeditor,menu` loads it after the reader is ready in
  // both modes: a reader's first paint and first keystroke do not pay for it.
  test("live-cursors is late, brings sync in view and edit, and never reaches a visitor's draft", () => {
    for (const editing of [true, false]) {
      const { plugins, late } = resolveModules(params({ plugins: "live-cursors" }), editing);
      expect(plugins).toContain("sync/live-sync.js");
      expect(late).toContain("plugins/live-cursors.js");
    }
    const draft = resolveModules(params({ plugins: "live-cursors" }), true, { isDraftMode: true });
    expect([...draft.plugins, ...draft.late]).not.toContain("plugins/live-cursors.js");
    expect(resolveModules(params({ plugins: "sync" }), true).late).not.toContain("plugins/live-cursors.js");
  });

  test("menu is late in view and edit, and stays out of the boot list", () => {
    const view = resolveModules(params({ plugins: "blockeditor,menu" }), false);
    expect(view.plugins).not.toContain("plugins/menu.js");
    expect(view.late).toEqual(["plugins/menu.js"]);

    const edit = resolveModules(params({ plugins: "blockeditor,menu" }), true);
    expect(edit.plugins).not.toContain("plugins/menu.js");
    expect(edit.late).toEqual(["plugins/menu.js", "plugins/wire.js", "plugins/ai-edit.js", "plugins/source.js"]);
  });

  test("exclude CSV removes a default-on plugin", () => {
    const { plugins, late } = resolveModules(params({ exclude: "richclay" }), true);
    expect(plugins).toEqual([]);
    expect(late).toEqual(["plugins/source.js"]);
  });

  test("exclude=source opts a page out of the source-preserving save", () => {
    // The whole escape hatch for a default-on plugin, and the one a page uses when it
    // does not want the parser downloaded or the extra boot request made.
    const { plugins, late } = resolveModules(params({ exclude: "source" }), true);
    expect(plugins).toEqual(["plugins/richclay.js"]);
    expect(late).toEqual([]);
  });

  // ai-edit is a consumer of clay.wire: it asks `clay.wire.helpers()` whether the
  // host runs it and sends through `clay.wire.send`. Asking for it has to bring the
  // wire, and the wire has to load first, or the plugin evaluates against nothing.
  // Without `page` they are ordinary plugins, in that order.
  test("plugins=ai-edit implies wire, which loads before it", () => {
    const { plugins, late } = resolveModules(params({ plugins: "ai-edit" }), true);
    expect(plugins).toContain("plugins/wire.js");
    expect(plugins).toContain("plugins/ai-edit.js");
    expect(plugins.indexOf("plugins/wire.js"))
      .toBeLessThan(plugins.indexOf("plugins/ai-edit.js"));
    expect(late).not.toContain("plugins/wire.js");
    expect(late).not.toContain("plugins/ai-edit.js");
  });

  // clay.ai sends through clay.wire, so the wire must be loaded by clay.ready, even on a
  // Block page that otherwise loads the wire late. A visitor in draft mode keeps clay.ai
  // for Copy prompt while the wire, which talks to the host, is dropped.
  test("plugins=ai brings the wire before ai, also with blockeditor, and draft mode keeps ai without the wire", () => {
    const edit = resolveModules(params({ plugins: "ai" }), true);
    expect(edit.plugins.indexOf("plugins/wire.js")).toBeGreaterThan(-1);
    expect(edit.plugins.indexOf("plugins/wire.js")).toBeLessThan(edit.plugins.indexOf("plugins/ai.js"));
    const view = resolveModules(params({ plugins: "ai" }), false);
    expect(view.plugins).toContain("plugins/ai.js");
    expect(view.plugins).toContain("plugins/wire.js");
    const withPage = resolveModules(params({ plugins: "blockeditor,ai" }), true);
    expect(withPage.plugins).toContain("plugins/wire.js");
    expect(withPage.late).not.toContain("plugins/wire.js");
    const draft = resolveModules(params({ plugins: "ai" }), true, { isDraftMode: true });
    expect(draft.plugins).toContain("plugins/ai.js");
    expect(draft.plugins).not.toContain("plugins/wire.js");
  });

  // clay.programs sends through clay.wire too, on the same terms as clay.ai.
  test("plugins=programs brings the wire before programs, also with blockeditor, and draft mode keeps programs without the wire", () => {
    const edit = resolveModules(params({ plugins: "programs" }), true);
    expect(edit.plugins.indexOf("plugins/wire.js")).toBeGreaterThan(-1);
    expect(edit.plugins.indexOf("plugins/wire.js")).toBeLessThan(edit.plugins.indexOf("plugins/programs.js"));
    const view = resolveModules(params({ plugins: "programs" }), false);
    expect(view.plugins).toContain("plugins/programs.js");
    expect(view.plugins).toContain("plugins/wire.js");
    const withPage = resolveModules(params({ plugins: "blockeditor,programs" }), true);
    expect(withPage.plugins).toContain("plugins/wire.js");
    expect(withPage.late).not.toContain("plugins/wire.js");
    const draft = resolveModules(params({ plugins: "programs" }), true, { isDraftMode: true });
    expect(draft.plugins).toContain("plugins/programs.js");
    expect(draft.plugins).not.toContain("plugins/wire.js");
  });

  // Only a page with the editor half can wait for AI editing: every other page has
  // its wire at `clay.ready`, exactly as before the late tail.
  test("plugins=wire without page has the wire before clay.ready", () => {
    const edit = resolveModules(params({ plugins: "wire" }), true);
    expect(edit.plugins).toContain("plugins/wire.js");
    expect(edit.late).not.toContain("plugins/wire.js");

    const view = resolveModules(params({ plugins: "wire" }), false);
    expect(view.plugins).toContain("plugins/wire.js");
    expect(view.late).not.toContain("plugins/wire.js");
  });

  test("plugins=blockeditor implies live and sync, which load before it", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor" }), true);
    expect(plugins).toContain("sync/live-sync.js");
    expect(plugins).toContain("plugins/live.js");
    expect(plugins.indexOf("sync/live-sync.js")).toBeLessThan(plugins.indexOf("plugins/page.js"));
    expect(plugins.indexOf("plugins/live.js")).toBeLessThan(plugins.indexOf("plugins/page.js"));
  });

  test("plugins=blockeditor implies upload, so its image blocks can store files", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor" }), true);
    expect(plugins).toContain("plugins/upload.js");
    expect(plugins.indexOf("plugins/upload.js")).toBeLessThan(plugins.indexOf("plugins/page.js"));
  });

  test("exclude=upload still drops upload from a page", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor", exclude: "upload" }), true);
    expect(plugins).not.toContain("plugins/upload.js");
  });

  // Cmd+J inside a Block document is ai-edit's composer, so the editor half of `page`
  // brings the plugin and the wire it sends through, on every document that already
  // asked for `page` — after the editor is ready, not before it.
  test("plugins=blockeditor implies ai-edit and the wire, which load after the editor is ready", () => {
    const { plugins, late } = resolveModules(params({ plugins: "blockeditor,menu,indicator" }), true);
    expect(plugins).not.toContain("plugins/wire.js");
    expect(plugins).not.toContain("plugins/ai-edit.js");
    expect(late).toContain("plugins/wire.js");
    expect(late).toContain("plugins/ai-edit.js");
    expect(late.indexOf("plugins/wire.js")).toBeLessThan(late.indexOf("plugins/ai-edit.js"));
  });

  // The reader half implies nothing: a reader loads no editor, no wire and no composer.
  test("plugins=blockeditor in view mode brings neither the wire nor ai-edit", () => {
    const { plugins, late } = resolveModules(params({ plugins: "blockeditor,menu,indicator" }), false);
    expect(plugins).not.toContain("plugins/wire.js");
    expect(plugins).not.toContain("plugins/ai-edit.js");
    expect(late).not.toContain("plugins/wire.js");
    expect(late).not.toContain("plugins/ai-edit.js");
  });

  // Excluding the wire has to run after the implications, or `page` re-adds ai-edit
  // with nothing to send through.
  test("exclude=wire drops ai-edit from a page too", () => {
    const { plugins, late } = resolveModules(params({ plugins: "blockeditor,menu,indicator", exclude: "wire" }), true);
    expect(plugins).not.toContain("plugins/wire.js");
    expect(plugins).not.toContain("plugins/ai-edit.js");
    expect(late).not.toContain("plugins/wire.js");
    expect(late).not.toContain("plugins/ai-edit.js");
    expect(plugins).toContain("plugins/page.js");
  });

  test("exclude=ai-edit takes the AI entry points off a page that implies it", () => {
    const { plugins, late } = resolveModules(params({ plugins: "blockeditor,menu,indicator", exclude: "ai-edit" }), true);
    expect(plugins).not.toContain("plugins/ai-edit.js");
    expect(late).not.toContain("plugins/ai-edit.js");
    expect(late).toContain("plugins/wire.js");
    expect(plugins).toContain("plugins/page.js");
  });

  // editOnly, like upload: the comment box is an editing gesture, and no host lists
  // a ready helper to a page that cannot edit. A plugin this mode does not load
  // brings nothing, so the wire it implies stays out too. A page that wants the
  // wire in view mode names it.
  test("plugins=ai-edit in view mode has no wire", () => {
    const { plugins, late } = resolveModules(params({ plugins: "ai-edit" }), false);
    expect(plugins).not.toContain("plugins/wire.js");
    expect(plugins).not.toContain("plugins/ai-edit.js");
    expect(late).not.toContain("plugins/wire.js");
    expect(late).not.toContain("plugins/ai-edit.js");
  });

  test("plugins=ai-edit,wire in view mode has the wire", () => {
    const { plugins, late } = resolveModules(params({ plugins: "ai-edit,wire" }), false);
    expect(plugins).toContain("plugins/wire.js");
    expect(late).not.toContain("plugins/wire.js");
    expect(plugins).not.toContain("plugins/ai-edit.js");
    expect(late).not.toContain("plugins/ai-edit.js");
  });

  test("plugins=ai-edit in edit mode has both the wire and ai-edit", () => {
    const { plugins, late } = resolveModules(params({ plugins: "ai-edit" }), true);
    expect(plugins).toContain("plugins/wire.js");
    expect(plugins).toContain("plugins/ai-edit.js");
    expect(late).not.toContain("plugins/wire.js");
    expect(late).not.toContain("plugins/ai-edit.js");
  });

  // The editor half is editOnly, so in view mode `page` brings nothing with it:
  // neither the generic sync, the live data service nor the uploader. A reader is
  // its reader half alone, on a saved transport of its own.
  test("plugins=blockeditor in view mode brings neither live nor sync", () => {
    const { plugins, late } = resolveModules(params({ plugins: "blockeditor" }), false);
    expect(plugins).toEqual(["plugins/page-view.js"]);
    expect(late).toEqual([]);
  });

  test("plugins=blockeditor,sync in view mode keeps the sync the tag asked for", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor,sync" }), false);
    expect(plugins).toEqual(["plugins/page-view.js", "sync/live-sync.js"]);
  });

  test("plugins=blockeditor,live in view mode keeps live and adds no sync", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor,live" }), false);
    expect(plugins).toEqual(["plugins/page-view.js", "plugins/live.js"]);
  });

  // Excluding either transport leaves the reader its own, since the reader never
  // asked for them.
  test("exclude=sync or exclude=live leaves the view-mode reader in place", () => {
    for (const query of [
      { plugins: "blockeditor,sync", exclude: "sync" },
      { plugins: "blockeditor,live", exclude: "live" },
      { plugins: "blockeditor", exclude: "sync,live,upload" },
    ]) {
      expect(resolveModules(params(query), false).plugins).toEqual(["plugins/page-view.js"]);
    }
  });

  // Excluding the wire takes ai-edit out with it, since the plugin cannot run
  // without it, and nothing ai-edit would have implied comes in.
  test("exclude=wire drops ai-edit and what it implied", () => {
    for (const query of [{ plugins: "ai-edit", exclude: "wire" }, { exclude: "wire" }, { exclude: "ai-edit" }]) {
      const { plugins, late } = resolveModules(params(query), true);
      expect(plugins).toEqual(["plugins/richclay.js"]);
      expect(late).toEqual(["plugins/source.js"]);
    }
  });

  test("unknown plugin name warns and is skipped (plugins param)", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { plugins, late } = resolveModules(params({ plugins: "bogus,indicator" }), true);
    expect(warn).toHaveBeenCalledWith('clayjs: unknown plugin "bogus"');
    expect(plugins).toEqual([
      "plugins/richclay.js",
      "plugins/indicator.js",
    ]);
    expect(late).toEqual(["plugins/source.js"]);
    warn.mockRestore();
  });

  test("unknown plugin name warns and is skipped (exclude param)", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    resolveModules(params({ exclude: "nope" }), true);
    expect(warn).toHaveBeenCalledWith('clayjs: unknown plugin "nope"');
    warn.mockRestore();
  });

  test("ai-edit is off unless asked for, and the wire with it", () => {
    const edit = resolveModules(params(), true);
    expect(edit.plugins).toEqual(["plugins/richclay.js"]);
    expect(edit.late).toEqual(["plugins/source.js"]);
    const view = resolveModules(params(), false);
    expect(view.plugins).toEqual([]);
    expect(view.late).toEqual([]);
  });

  test("ai-edit does not bring undo, which would take Cmd+Z in every text field", () => {
    expect(resolveModules(params(), true).plugins).not.toContain("plugins/undo.js");
    const ai = resolveModules(params({ plugins: "ai-edit" }), true);
    expect([...ai.plugins, ...ai.late]).not.toContain("plugins/undo.js");
  });
});

test("draft mode puts visitor-drafts first and drops every host-facing plugin", () => {
  const { plugins, late } = resolveModules(
    params({ plugins: "sync,upload,sortable,undo,visitor-drafts" }),
    true,
    { isDraftMode: true }
  );
  expect(plugins[0]).toBe("plugins/visitor-drafts.js");
  expect(late).toContain("plugins/sortable.js");
  expect(plugins).toContain("plugins/undo.js");
  expect(plugins).toContain("plugins/richclay.js");
  expect(plugins).not.toContain("sync/live-sync.js");
  expect(plugins).not.toContain("plugins/upload.js");
  expect(plugins).not.toContain("plugins/source.js");
  expect(late).toEqual(["plugins/sortable.js"]);
});

test("draft mode drops the [refetch-on-save] hook, which GETs the host after every save", () => {
  const edit = resolveModules(params({ plugins: "visitor-drafts" }), true);
  expect(edit.core).toContain("attrs/refetch-on-save.js");

  const draft = resolveModules(params({ plugins: "visitor-drafts" }), true, { isDraftMode: true });
  expect(draft.core).not.toContain("attrs/refetch-on-save.js");
  expect(draft.core).toContain("core/save.js");
  expect(draft.core).toContain("attrs/onaftersave.js");
});

test("live is opt-in, loads in view mode, and brings nothing with it", () => {
  const off = resolveModules(new URLSearchParams(""), true);
  expect(off.plugins).not.toContain("plugins/live.js");
  const view = resolveModules(new URLSearchParams("plugins=live"), false);
  expect(view.plugins).toEqual(["plugins/live.js"]);
});

test("a page with a [sap] root loads the sapjs core, in view mode too, before source", () => {
  const { plugins: edit, late } = resolveModules(params(), true, { hasSap: true });
  expect(edit).toEqual(["plugins/richclay.js", "plugins/derive.js"]);
  expect(late).toEqual(["plugins/source.js"]);
  expect(resolveModules(params(), false, { hasSap: true }).plugins).toEqual(["plugins/derive.js"]);
  expect(resolveModules(params(), true).plugins).not.toContain("plugins/derive.js");
});

test("exclude=derive keeps the core off a page with a [sap] root", () => {
  expect(resolveModules(params({ exclude: "derive" }), true, { hasSap: true }).plugins).not.toContain("plugins/derive.js");
});

test("a page with two looks loads the menu, for an editor who can only view it too", () => {
  expect(resolveModules(params(), false, { hasVariants: true, canEdit: true }).late).toContain("plugins/menu.js");
  expect(resolveModules(params(), true, { hasVariants: true }).late).toContain("plugins/menu.js");
  expect(resolveModules(params(), false, { hasVariants: true }).late).not.toContain("plugins/menu.js");
  expect(resolveModules(params(), false, { hasVariants: true, canEdit: true, isDraftMode: true }).late).not.toContain("plugins/menu.js");
});

test("exclude=menu keeps the dock off a page with two looks", () => {
  expect(resolveModules(params({ exclude: "menu" }), true, { hasVariants: true, canEdit: true }).late).not.toContain("plugins/menu.js");
});

test("draft mode keeps the core: a visitor's tab paints the totals of its own draft", () => {
  expect(resolveModules(params(), false, { isDraftMode: true, hasSap: true }).plugins).toContain("plugins/derive.js");
});

describe("blockeditor-view, the reader half of page", () => {

  test("edit mode loads the editor half and no reader", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor" }), true);
    expect(plugins).toContain("plugins/page.js");
    expect(plugins).not.toContain("plugins/page-view.js");
  });

  // The page is kept for a page document, but the editor half is edit-only: a call
  // that says edit mode is off loads neither half.
  test("draft mode without edit mode loads neither half of a page", () => {
    const { plugins } = resolveModules(params({ plugins: "blockeditor" }), false, { isDraftMode: true });
    expect(plugins).not.toContain("plugins/page.js");
    expect(plugins).not.toContain("plugins/page-view.js");
  });

  test("draft mode keeps page and live for a page document", () => {
    const { plugins } = resolveModules(
      params({ plugins: "blockeditor,visitor-drafts,visitor-menu,menu,indicator" }), true, { isDraftMode: true });
    expect(plugins).toContain("plugins/page.js");
    expect(plugins).toContain("plugins/live.js");
    expect(plugins).not.toContain("plugins/sync.js");
    expect(plugins).not.toContain("plugins/upload.js");
    expect(plugins).not.toContain("plugins/menu.js");
    expect(plugins).not.toContain("plugins/page-view.js");
  });

  test("draft mode still drops live for a document without page", () => {
    const { plugins } = resolveModules(params({ plugins: "live,visitor-drafts" }), true, { isDraftMode: true });
    expect(plugins).not.toContain("plugins/live.js");
  });

  test("plugins=blockeditor-view is unknown: a URL cannot ask for the reader half", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { plugins } = resolveModules(params({ plugins: "blockeditor-view" }), false);
    expect(warn).toHaveBeenCalledWith('clayjs: unknown plugin "blockeditor-view"');
    expect(plugins).toEqual([]);
    warn.mockRestore();
  });

  test("plugins=page is an unknown plugin and loads no editor", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { plugins, late } = resolveModules(params({ plugins: "page" }), true);
    expect([...plugins, ...late]).not.toContain("plugins/page.js");
    expect([...plugins, ...late]).not.toContain("plugins/page-view.js");
    expect([...plugins, ...late]).not.toContain("plugins/live.js");
    expect(warn).toHaveBeenCalledWith('clayjs: unknown plugin "page"');
    warn.mockRestore();
  });
});

// A Document's editor owns its article's rich text, so richclay has nothing to do
// there; `plugins=blockeditor,richclay` still loads it for a page that asks by name. And
// nothing a first keystroke waits for includes `source`: its install is asynchronous
// and a save before it lands is the ordinary full serialization.
describe("a Document's plugin plan", () => {
  const everywhere = (plan) => [...plan.core, ...plan.plugins, ...plan.late];

  test("plugins=blockeditor: no richclay anywhere, the menu, the wire, the composer and source in late", () => {
    const plan = resolveModules(params({ plugins: "blockeditor" }), true);
    expect(everywhere(plan)).not.toContain("plugins/richclay.js");
    expect(plan.plugins).not.toContain("plugins/source.js");
    expect(plan.late).toEqual(["plugins/menu.js", "plugins/wire.js", "plugins/ai-edit.js", "plugins/source.js"]);
  });

  test("plugins=blockeditor,richclay: asking for it by name defeats the displacement", () => {
    const plan = resolveModules(params({ plugins: "blockeditor,richclay" }), true);
    expect(plan.plugins).toContain("plugins/richclay.js");
    expect(plan.late).toEqual(["plugins/menu.js", "plugins/wire.js", "plugins/ai-edit.js", "plugins/source.js"]);
  });

  test("plugins=blockeditor,source: source stays late even when named", () => {
    const plan = resolveModules(params({ plugins: "blockeditor,source" }), true);
    expect(plan.plugins).not.toContain("plugins/source.js");
    expect(plan.late).toEqual(["plugins/menu.js", "plugins/wire.js", "plugins/ai-edit.js", "plugins/source.js"]);
  });

  test("view mode plugins=blockeditor: neither richclay nor source", () => {
    const plan = resolveModules(params({ plugins: "blockeditor" }), false);
    expect(everywhere(plan)).not.toContain("plugins/richclay.js");
    expect(everywhere(plan)).not.toContain("plugins/source.js");
  });

  test("plugins=sync in edit mode: richclay as before, source only in late", () => {
    const plan = resolveModules(params({ plugins: "sync" }), true);
    expect(plan.plugins).toContain("plugins/richclay.js");
    expect(plan.plugins).not.toContain("plugins/source.js");
    expect(plan.late).toEqual(["plugins/source.js"]);
  });

  test("plugins=sync in view mode: nothing is late", () => {
    expect(resolveModules(params({ plugins: "sync" }), false).late).toEqual([]);
  });

  // A Document's editor hands its steps to the page's one history, so the two load together.
  test("plugins=blockeditor,undo loads both, and says nothing", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const plan = resolveModules(params({ plugins: "blockeditor,undo" }), true);
    expect(everywhere(plan)).toContain("plugins/undo.js");
    expect(everywhere(plan)).toContain("plugins/page.js");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  test("plugins=undo alone still loads undo", () => {
    const plan = resolveModules(params({ plugins: "undo" }), true);
    expect(plan.plugins).toContain("plugins/undo.js");
  });
});

// Plan 05 Step 3: a copy of a starter template carries its `hyper-source` meta, so
// its owner gets the update check with no authored tag, and copies shipped between
// the metas and this plugin upgrade too. Only the hyperclay template prefix does
// that; any other source asks for the plugin by name.
describe("the upgrade check", () => {
  const copy = "https://hyperclay.com/templates/kanban/owned/latest.html";

  test("an owner's template copy loads it with no authored tag", () => {
    const { plugins, late } = resolveModules(params(), false, { canEdit: true, templateSource: copy });
    expect(late).toContain("plugins/upgrade.js");
    expect(plugins).not.toContain("plugins/upgrade.js");
  });

  test("it loads in edit mode too", () => {
    const { plugins, late } = resolveModules(params(), true, { canEdit: true, templateSource: copy });
    expect(late).toContain("plugins/upgrade.js");
    expect(plugins).not.toContain("plugins/upgrade.js");
  });

  test("a reader of the same copy gets nothing", () => {
    const { plugins, late } = resolveModules(params(), false, { canEdit: false, templateSource: copy });
    expect([...plugins, ...late]).not.toContain("plugins/upgrade.js");
  });

  test("a draft gets nothing: the source would replace the wrong document", () => {
    const { plugins, late } = resolveModules(params(), true, { canEdit: true, isDraftMode: true, templateSource: copy });
    expect([...plugins, ...late]).not.toContain("plugins/upgrade.js");
  });

  test("another host's source is not a template copy", () => {
    const { plugins, late } = resolveModules(params(), false, {
      canEdit: true,
      templateSource: "https://example.com/templates/kanban/owned/latest.html",
    });
    expect([...plugins, ...late]).not.toContain("plugins/upgrade.js");
  });

  test("a copy with no source, made before the metas, gets nothing", () => {
    const { plugins, late } = resolveModules(params(), false, { canEdit: true });
    expect([...plugins, ...late]).not.toContain("plugins/upgrade.js");
  });

  test("exclude=upgrade turns it off", () => {
    const { plugins, late } = resolveModules(params({ exclude: "upgrade" }), false, { canEdit: true, templateSource: copy });
    expect([...plugins, ...late]).not.toContain("plugins/upgrade.js");
  });

  test("plugins=upgrade loads it for any source", () => {
    expect(resolveModules(params({ plugins: "upgrade" }), false).late).toContain("plugins/upgrade.js");
    expect(resolveModules(params({ plugins: "upgrade" }), true).late).toContain("plugins/upgrade.js");
  });
});

describe("late plugins start loading on their own", () => {
  test("with no page plugin, after clay:ready plus one microtask and no timer", async () => {
    jest.resetModules();
    jest.restoreAllMocks();
    document.documentElement.innerHTML =
      '<head><title>Notes</title></head><body><article clay="freeze" data-blockeditor="1"><p>Hi</p></article></body>';
    window.clay = {};
    window.clayEditMode = true;
    globalThis.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      redirected: false,
      type: "basic",
      headers: { get: (name) => (name.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
      text: async () => '<!DOCTYPE html><html><head><title>Notes</title></head><body><p>Hi</p></body></html>',
    }));

    const events = [];
    const { MODULES } = await import("../../src/loader-logic.js");
    const load = MODULES["plugins/source.js"];
    MODULES["plugins/source.js"] = () => {
      events.push("source");
      return load();
    };
    document.addEventListener("clay:ready", () => {
      events.push("ready");
      setTimeout(() => events.push("timer"), 0);
    });

    const { boot } = await import("../../src/loader.js");
    await boot("https://clayjs.com/v1", new URLSearchParams({ exclude: "richclay" }), () => {});

    expect(events).toEqual(["ready", "source"]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events).toEqual(["ready", "source", "timer"]);
    expect(window.clay.source).toBeDefined();

    MODULES["plugins/source.js"] = load;
    delete window.clay;
    delete window.clayEditMode;
  });
});

test("only draft mode loads the draft store; readers and owners editing get the owner module", () => {
  const tag = params({ plugins: "sync,visitor-drafts,menu" });
  expect(resolveModules(tag, false).plugins).toContain("plugins/visitor-drafts-owner.js");
  expect(resolveModules(tag, false).plugins).not.toContain("plugins/visitor-drafts.js");
  expect(resolveModules(tag, true).plugins).toContain("plugins/visitor-drafts-owner.js");
  expect(resolveModules(params({ plugins: "sync" }), true, { isDraftMode: true }).plugins[0]).toBe("plugins/visitor-drafts.js");
});

test("the shared site tracker loads only for an edit of a page that declares shared values", () => {
  const none = new URLSearchParams();
  const editing = resolveModules(none, true, { hasSite: true, canEdit: true });
  expect(editing.core[editing.core.indexOf("core/save.js") + 1]).toBe("core/site-edits.js");
  expect(editing.core.filter((path) => path === "core/site-edits.js")).toHaveLength(1);

  expect(resolveModules(none, true, { canEdit: true }).core).not.toContain("core/site-edits.js");
  expect(resolveModules(none, false, { hasSite: true, canEdit: true }).core).not.toContain("core/site-edits.js");
  expect(resolveModules(none, true, { hasSite: true, isDraftMode: true }).core).not.toContain("core/site-edits.js");
});

// Bug: a page could not leave a piece of the sheet's interface out, or a reader downloaded them.
describe("the pieces of the sheet's interface", () => {
  const PARTS = ["menus", "toolbar", "formula-bar", "tabs", "status"].map((name) => `sheet/parts/${name}.js`);
  const plan = (query, editing = true, options = {}) => resolveModules(new URLSearchParams(query), editing, { hasSap: true, ...options }).plugins;

  test("plugins=sheet brings every piece, each before the sheet that draws it", () => {
    for (const options of [{}, { isDraftMode: true }]) {
      const plugins = plan("plugins=sheet", true, options);
      for (const part of PARTS) {
        expect(plugins).toContain(part);
        expect(plugins.indexOf(part)).toBeLessThan(plugins.indexOf("sheet/sheet.js"));
      }
    }
  });

  test("exclude takes out the named pieces alone, and a reader gets none", () => {
    const kept = plan("plugins=sheet&exclude=sheet-menus,sheet-toolbar,sheet-formula-bar,sheet-tabs").filter((path) => path.startsWith("sheet/"));
    expect(kept).toEqual(["sheet/parts/status.js", "sheet/sheet.js"]);
    expect(plan("plugins=sheet", false).filter((path) => PARTS.includes(path))).toEqual([]);
  });

  test("plugins=menubar loads in view, edit, and visitor draft modes", () => {
    expect(plan("plugins=menubar", false)).toContain("plugins/menubar.js");
    expect(plan("plugins=menubar", true)).toContain("plugins/menubar.js");
    expect(plan("plugins=menubar", true, { isDraftMode: true })).toContain("plugins/menubar.js");
  });
});

describe("the sheet and its reader half", () => {
  const plan = (mode) =>
    resolveModules(new URLSearchParams("plugins=sheet"), mode !== "view", { isDraftMode: mode === "draft", hasSap: true });

  test("view mode loads the reader half after derive, and no editor", () => {
    const { plugins } = plan("view");
    expect(plugins).toContain("sheet/sheet-view.js");
    expect(plugins).not.toContain("sheet/sheet.js");
    expect(plugins.indexOf("plugins/derive.js")).toBeLessThan(plugins.indexOf("sheet/sheet-view.js"));
  });

  test("edit mode loads the editor after derive, and no reader half", () => {
    const { plugins } = plan("edit");
    expect(plugins).toContain("sheet/sheet.js");
    expect(plugins).not.toContain("sheet/sheet-view.js");
    expect(plugins.indexOf("plugins/derive.js")).toBeLessThan(plugins.indexOf("sheet/sheet.js"));
  });

  test("a visitor's draft keeps the editor", () => {
    expect(plan("draft").plugins).toContain("sheet/sheet.js");
  });

  // A sheet in a room follows saved files through live sync, and ClayJS's page save goes through
  // the room: the editor alone would leave both behind.
  test("edit mode brings live sync and the live room before the editor", () => {
    const { plugins } = plan("edit");
    expect(plugins).toContain("sync/live-sync.js");
    expect(plugins).toContain("live-room/client.js");
    expect(plugins.indexOf("sync/live-sync.js")).toBeLessThan(plugins.indexOf("sheet/sheet.js"));
    expect(plugins.indexOf("live-room/client.js")).toBeLessThan(plugins.indexOf("sheet/sheet.js"));
  });

  test("view mode and a visitor's draft load neither", () => {
    for (const mode of ["view", "draft"]) {
      const { plugins } = plan(mode);
      expect(plugins).not.toContain("sync/live-sync.js");
      expect(plugins).not.toContain("live-room/client.js");
    }
  });

  test("the reader half cannot be named in a URL", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { plugins } = resolveModules(new URLSearchParams("plugins=sheet-view"), false, { hasSap: true });
    expect(plugins).not.toContain("sheet/sheet-view.js");
    expect(warn).toHaveBeenCalledWith('clayjs: unknown plugin "sheet-view"');
    warn.mockRestore();
  });
});

// A page opened from disk has no host to save into, so the demo plugin keeps its edits
// in this browser. It is added by itself on such a page and nowhere else.
describe("resolveModules on a page opened from disk", () => {
  test("a file opened from disk gets the demo plugin", () => {
    expect(resolveModules(params(), false, { fromDisk: true }).plugins).toContain("plugins/demo.js");
  });

  test("a page served by a host does not", () => {
    expect(resolveModules(params(), false, { fromDisk: false }).plugins).not.toContain("plugins/demo.js");
    expect(resolveModules(params(), false).plugins).not.toContain("plugins/demo.js");
  });

  test("excluding demo leaves it out on a page opened from disk", () => {
    expect(resolveModules(params({ exclude: "demo" }), false, { fromDisk: true }).plugins)
      .not.toContain("plugins/demo.js");
  });

  test("live sync stays off, even when the tag names it, because there is no host to sync with", () => {
    expect(resolveModules(params({ plugins: "sync" }), true, { fromDisk: true }).plugins)
      .not.toContain("sync/live-sync.js");
    expect(resolveModules(params({ plugins: "sync" }), true, { fromDisk: false }).plugins)
      .toContain("sync/live-sync.js");
  });

  test("a visitor's draft drops it, because a draft saves into its host", () => {
    expect(resolveModules(params(), true, { fromDisk: true, isDraftMode: true }).plugins)
      .not.toContain("plugins/demo.js");
  });
});

describe("the slides editor", () => {
  test("comes with what it needs to save, and not with what it fetches on first use", () => {
    const { plugins } = resolveModules(params({ plugins: "slides" }), true);
    expect(plugins.filter((path) => path.startsWith("slides/"))).toEqual(["slides/slides.js"]);
    expect(plugins).toEqual(expect.arrayContaining(["sync/live-sync.js", "live-room/client.js"]));
    expect(plugins.filter((path) => /(?:upload|people)/.test(path))).toEqual([]);
  });

  test("a reader of the page gets the half that shows the deck, and nothing that edits", () => {
    const { plugins } = resolveModules(params({ plugins: "slides" }), false);
    expect(plugins.filter((path) => path.startsWith("slides/"))).toEqual(["slides/slides-view.js"]);
    expect(plugins).not.toContain("plugins/upload.js");
  });
});
