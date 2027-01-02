import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";

/**
 * The single-file build is a deploy artifact both test suites could be green
 * without: nothing else runs esbuild. This builds it and reads the result.
 */

const ROOT = new URL("../../", import.meta.url).pathname;
const DIST = mkdtempSync(join(os.tmpdir(), "clay-standalone-"));
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

let bundle;
beforeAll(() => {
  execFileSync("node", ["build.js", "--standalone", `--dist=${DIST}`], { cwd: ROOT, stdio: "pipe" });
  bundle = readFileSync(join(DIST, "clay.standalone.js"), "utf8");
}, 60000);

afterAll(() => {
  rmSync(DIST, { recursive: true, force: true });
});

test("names its version on the first line", () => {
  expect(bundle.split("\n")[0]).toContain(`clayjs ${pkg.version} standalone`);
});

test("is one classic script with nothing left to fetch", () => {
  // Every bundled import becomes a lazy initializer; a real import() left behind
  // is a network request at runtime. Two survive on purpose: autosave-debug's
  // diff library (opt-in debugging, documented as the exception on /offline),
  // and hypercms's `new Function("url", "return import(url)")`, a string no
  // bundler can see, which is the CMS's own optional loader.
  const imports = [...bundle.matchAll(/\bimport\s*\(([^)]*)\)/g)].map((m) => m[1].trim());
  expect(new Set(imports)).toEqual(new Set(['"https://esm.sh/diff@5.2.0"', "url"]));
  expect(bundle).not.toMatch(/import\.meta/);
  expect(bundle).not.toMatch(/__require\(\s*["']/);   // a static external import, see build.js
  expect(bundle).not.toMatch(/^\s*(import|export)\s/m);
});

test("carries the core, every plugin and every satellite", () => {
  // esbuild hoists a lazily initialised module's `var x =` into a bare `x = (`
  // inside its initialiser, and renames a binding that collides (`clay2`), so
  // the markers accept both spellings.
  for (const marker of [
    /clayjs: plugin "/,                    // src/loader.js
    /Sortable 1\.15\.6/,                   // the vendored Sortable's legal comment
    /\brichclay\s*=\s*\(/,
    /(?:\bhypercms\s*=\s*\(|hypercms_vendor_exports|init_hypercms_vendor)/,
    /quickcrop v1/,                        // quickcrop's legal comment
    /@layer clay-skin\{/,                  // src/ui/skins, through the plugin wrappers
    /\bHyperMorph\s*=\s*\(/,               // sync's morph engine
    /\bhyperundo\s*=\s*\(/,
    /\bhyperHtmlApiData\s*=\s*\(/,         // clay-data
    /\bSap\s*=\s*\(/,                      // sap.js
    /\bclay\d*\.utils\s*=\s*\{/,
    /\bclay\d*\.internals\s*=\s*\{/,
    /satellite\("ui"/,
  ]) {
    expect(bundle).toMatch(marker);
  }
  // One skin per wrapper, each installed by name: a wrapper that dropped out of the
  // bundle takes its skin with it.
  expect((bundle.match(/@layer clay-skin\{/g) || []).length).toBeGreaterThanOrEqual(3);
  for (const name of ["richclay", "cms", "quickcrop"]) expect(bundle).toMatch(new RegExp(`installSkin\\d*\\(\\s*"${name}"`));
  expect(bundle.length).toBeGreaterThan(500_000);
  // 5.5 MB. It was 5 MB until the page formats work: the tolerant format codec, the
  // format floor, the recovery proof and remote carets are code a single file must carry
  // because it cannot fetch them later. Before that the ceiling was 4.75 MB; what went past it is code the single-file build has
  // to carry because a page cannot fetch it later: the view-first mode lifecycle, the
  // leases and the staged boot pack. The rest is the reader's own work: the vendored
  // markdown and highlighting tools loaded on demand (OverType 192 KB, marked 70 KB,
  // highlight.js 35 KB plus 30 KB of grammars and its sheet), the menu and SEO plugin
  // 49 KB, and the reader's page features and saved stream. The guard is there to catch
  // something the size of Shiki's grammars (6.3 MB), which 5.8 MB still does. Raised from
  // 5.5 MB for the page binding's incremental walk and the sliced save, then to 5.7 MB for
  // the checklist popovers, document settings, the chart inspector and the menu's host
  // actions (2026-10-29, 5.65 MB measured), then to 5.8 MB for the visitor menu's shell, DOM
  // items and looks (2026-11-05, 5.71 MB measured), then to 5.9 MB for the visitor settings gear,
  // the SEO sheet's page skin and the phone menu rules among the Nov 11 changes (5.80 MB measured),
  // then to 6.0 MB for sapjs 0.9.0's plugin host and the visitor menu's Earlier drafts
  // (2026-11-13, 5.92 MB measured), then to 6.1 MB for owned regions (2026-11-15, 6.01 MB measured), then to 6.3 MB for the sheet's grid engine
  // (2026-11-18, 6.21 MB measured), then to 6.5 MB for the sheet interface (2026-11-18, 6.39 MB measured), then to 6.6 MB for the sheet's formatting
  // commands and sapjs's locales (2026-11-19, 6.55 MB measured), then to 6.7 MB for the sheet's fill, find and CSV
  // modules (2026-11-19, 6.63 MB measured), then to 7.0 MB for sapjs's function pack and number
  // formats (numfmt) and the sheet's function help (2026-11-19, 6.92 MB measured), then to 8.5 MB for
  // ExcelJS, the sheet's .xlsx import and export (2026-11-19, 8.38 MB measured: its 864 KB minified
  // bundle prints at about 1.4 MB here, since the single-file build does not minify).
  // New blank document (2026-11-20, 8.53 MB measured on the box after the sheet's filters also landed).
  // Then to 8.9 MB for the live room's browser client, clay.liveRoom (2026-11-20, 8.81 MB
  // measured; 8.72 MB without it, the sheet lane's later changes), then to 9.05 MB for C9b's
  // save chip and recovery panel plus C10 and sapjs Lane R (2026-11-20, 8.96 MB measured), then to
  // 9.15 MB for the visitor menu's New, Duplicate and Previous, the intro's storage rescue card and
  // the re-vendored hypercms and sapjs (2026-11-25, 9.06 MB measured on the box).
  // 9.3 MB for the SEO sheet's Share image section, with its seven starter designs and the card
  // renderer (2026-12-05, 9.22 MB measured on the box), then to 9.33 MB for sapjs 0.12.0's
  // larger core (2026-12-07, 9,330,590 measured), then to 9.34 MB for M0's copy-content
  // analytics stripping (2026-12-08, 9,333,827 measured on the box), then to 9.38 MB for M1b's
  // comments plugin combined with page-agent (2026-12-08, 9,370,834 measured), then to 9.40 MB
  // for M3's Mode 2 live-session picker/turn bar in ai-edit plus M2's newsletter plugin, then to
  // 9.43 MB for M3b's analytics plugin and the standalone analytics.js (2026-12-08, 9,429,916
  // measured on the box), then to 9.46 MB for M3's critical-review fixes combined with Lane B's
  // headless-services host action (2026-12-09, 9,446,163 measured), then to 9.47 MB for asking a
  // host that owns the Edit switch (framed hosts, 2026-12-12, 9,460,688 measured),
  // then to 9.56 MB for Remote Send's agent action passkey step and status polling on top of
  // framed hosts (2026-12-13, 9,552,127 measured), then to 9.58 MB for pages opened from disk
  // and the Hyperclay Desktop card (2026-12-15, 9,570,780 measured on the box), then to 9.60 MB for the
  // Sheet review fixes (2026-12-15, 9,590,706 measured on the box), then to 9.62 MB for frozen
  // panes, text spill, the link look, autocomplete and the growing editor (2026-12-15, 9,609,924
  // measured on the box), then to 9.65 MB for Sheet's undo, cut and paste and the codec version
  // in rooms (2026-12-16, 9,639,035 measured locally), then to 9.67 MB for several ranges, find
  // options, the link form and print (2026-12-16, 9,656,674 measured on the box), then to 9.69 MB
  // for Sheet's new file markup: tab looks, the region, chart options and filled cells
  // (2026-12-16, 9,671,277 measured locally), then to 9.70 MB for coworkers' cursors in Sheet
  // (2026-12-16, 9,692,781 measured locally), then to 9.72 MB for font size, fonts, rotation,
  // tab colors, hidden tabs and chart options (2026-12-16, 9,712,996 measured locally), then to
  // 9.74 MB for hiding rows and columns and formula rules (2026-12-16, 9,733,533 measured locally).
  // 9.75 MB for Sheet's formulas: arrays, the array and everyday functions, the error card and
  // formulas pasted from Google Sheets (2026-12-16, 9,748,680 measured locally), then to 9.78 MB
  // with the region setting on top (2026-12-16, 9,774,291 measured locally), then to 9.79 MB for the
  // formula review fixes (2026-12-16, 9,780,379 measured locally), then to 9.80 MB for the final
  // browser pass fixes: the name box jump, Custom formula is, region date codes and time functions
  // (2026-12-16, 9,790,298 measured locally with lane B's work), then to 10.05 MB for the RE2
  // matcher behind REGEXMATCH, REGEXEXTRACT and REGEXREPLACE, about 240 KB as this build prints
  // its minified code (2026-12-16, 10,041,254 measured locally against 9,791,974 before), then
  // to 10.20 MB for editable="blocks": the blocks plugin's rules, edits, overlay, image popover
  // and phone bar, with the re-vendored richclay and hyper-undo (2026-12-16, 10,165,306 measured
  // locally on top of the RE2 matcher), then to 10.24 MB for Sheet's new toolbar and menu bar
  // (about 13 KB) and other sessions' uncommitted work in the same tree (about 10 KB)
  // (2026-12-17, 10,218,365 measured locally), then to 10.26 MB for Quiet sync's outside edits
  // and the Block editor code swap's build check and second-copy guard (2026-12-18,
  // 10,243,572 measured on the box), then to 10.262 MB for the Block editor code swap's
  // slot (2026-12-18, 10,256,276 measured locally), then to 10.270 MB for the swap's hand-over
  // of the room, undo history and caret (2026-12-18, 10,266,896 measured locally), then to
  // 10.274 MB for Quiet sync's "Edit a copy" and save chip states (2026-12-18, 10,271,033
  // measured locally), then to 10.290 MB for the Block editor swap's gaps fix and its hand-back
  // after a failed swap (about 3.5 KB, 10,274,529 measured on the box) and other sessions'
  // uncommitted work in the same tree (about 11 KB) (2026-12-18, 10,285,298 measured locally),
  // then to 10.320 MB for the Block editor's browser recovery and browser copies, its keys beside
  // images and the lazy upload lane (10,309,258 measured locally at afc2aca5) and Sheet's marks
  // pinned with its frozen cells (about 4.2 KB) (2026-12-18, 10,313,431 measured locally), then to
  // 10.335 MB for Quiet sync M12/M13 move carry (empty moved blocks, seen-word Undo, format mark
  // Undo, and deleted-origin recovery suppression) and save chip size notices (2026-12-20,
  // 10,331,192 measured locally), then to 10.375 MB for Sheet's safer formula engine (about 13 KB)
  // and commands that skip filtered rows (about 7 KB), with room for the rest of the Sheet review
  // fixes (2026-12-22, 10,352,002 measured locally), then to 10.42 MB for keeping replaced words
  // as a version, both whole texts in the list of replaced edits, and a save that says why it
  // failed without a network (about 45 KB, 10,396,568 measured on the box, 2026-12-24), then to
  // 10.45 MB for the Sheet interface split into plugins, opening a CSV, and clay.newDocument.replace
  // (2026-12-25, 10,421,519 measured locally), then to 10.49 MB for the Block editor's native form
  // block, presets and field controls (2026-12-26, 10,455,088 measured on the box).
  // Then to 10.6 MB for the files a download packs, about 60 KB of it the module lexer, and to 10.62 MB
  // for ClayJS inside a downloaded page (2026-12-30, 10,602,483 measured locally), then to 10.65 MB for
  // live-cursors, 24 KB of it (2026-12-31, 10,640,806 measured on the box).
  // Then to 11.3 MB for the app kit, the codec of a deck, and the Slides editor, which is not released
  // (2027-01-01, 11,262,343 measured on the box), then to 11.4 MB for its PDF, find and replace, YouTube
  // and following a show (2027-01-02, 11,358,985 measured on the box).
  expect(bundle.length).toBeLessThan(11_400_000);
});

// The chunk build adds a generated bootstrap per entry that has a target, plus the
// chunks they select. Each bootstrap is a serveable URL too, so the unversioned-URL
// guard pins it the same way.
const BOOTSTRAPS = ["all.js", "clay-dom.js", "clay-events.js", "clay-internals.js", "clay-options.js", "clay-router.js", "clay-ui.js", "clay-utils.js", "clay.js"];

// The compiled theme the release serves offline travels with the modules, at
// blockeditor/themes/light-1.css under each prefix (build.js emitThemeAsset), so dist/blockeditor is
// part of the output and the unversioned-URL guard derives from this same listing.
// offline-manifest.json is the release inventory local hosts package from (Document 09).
test("writes exactly the files the unversioned-URL guard pins", () => {
  expect(readdirSync(DIST).sort()).toEqual([...BOOTSTRAPS, "clay.standalone.js", "analytics.js", "artifact.js", "m", "offline-manifest.json", "blockeditor", "server"].sort());
  for (const name of BOOTSTRAPS) {
    expect(readFileSync(join(DIST, name), "utf8")).toContain('"dir":"m/"');
  }
  expect(readdirSync(join(DIST, "m"))).toContain("manifest.json");
  expect(readdirSync(join(DIST, "server")).sort()).toEqual(["artifact.cjs", "artifact.mjs", "checkpoint.cjs", "checkpoint.mjs", "core.cjs", "markdown.cjs", "markdown.mjs", "offline-runtime.cjs", "offline-runtime.mjs", "pack.cjs", "pack.mjs", "page-compaction-worker.cjs", "rooms.cjs", "rooms.mjs"]);
});
