import { afterAll, beforeAll, expect, test } from "@jest/globals";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { bootBuilt, builds, nextAppChange, serveManifest } from "../../helpers/two-builds.js";

/**
 * A page that loads `undo` has one history, the page's, and every Block editor step is an
 * entry on it (page/history-intent.js). A watch build changes the Block editor's code under
 * that page (lib/runtime-swap.js): the entries made before the swap are replayed by the new
 * copy, in the order the person made them, and an Undo pressed while the editor changes
 * copies waits. A copy that fails to open hands the page back with its entries, a copy that
 * keeps its entries in another shape leaves the old ones alone, and a copy that never lets
 * the page's history go cannot leave it held. Seven real builds of a copy of this tree into one
 * folder, the first booted in edit in a real (jsdom) document. Every copy fails to open when
 * the test says so (`__openFails`): partway through building its editor's document over the
 * page's, once it has built it, once its editor is mounted, or once its editor took input.
 */

// A code block makes the new copy load a feature before it takes input, so the still picture
// stays on screen while the new editor waits, hidden. A tool block is code a blank article
// does not state, so a page handed back without its article would open blank.
const box = { title: "Box", html: "<b>box</b>", css: "", javascript: "", fallbackHtml: "<p>Box</p>", summary: "Box" };
const rendered = renderFromTags([JSON.stringify(seedValue([{ id: "c1", t: "code_block", text: "x = 1" }, { id: "t1", t: "tool", attrs: { artifact: box, rev: "r1", state: {} } }, { id: "p1", t: "paragraph", text: "Keep me" }]))]);
const BODY = `<article data-blockeditor="1" data-rev="${rendered.rev}">${rendered.html}</article><p id="side">side</p>`;
// The fixture comes from this tree's Yjs, and the built copy the tab boots brings its own.
delete globalThis["__ $YJS$ __"];
const CHECK = "could not compare ClayJS's files with the ones this page runs";
let built;

beforeAll(async () => {
  const opening = "export function projectInto(clone) {\n";
  const taken = "    if (ydoc) inst.kept.ydoc = null;\n";
  const mounted = "    loaded.refreshView?.(view);\n";
  const bridged = "  const bridge = createBridge({ pd, onNotice, ownedTokens, authorToken, stats, captureTimeout });\n";
  const enabled = "      activateInput(inst);\n      returnToPlace(inst);\n";
  built = await builds("clay-code-swap-undo-", 7, async (rewrite, step) => {
    if (step === 0) {
      const fails = (place) => `    if (inst.context?.reason === "code-changed" && globalThis.__openFails?.("${place}")) throw new Error("this copy cannot open its editor");\n`;
      await rewrite("src/plugins/page.js", taken, `${taken}${fails("bound")}`);
      // Partway through building that document: its listeners are already on it.
      await rewrite("src/page/ybind/binding.js", bridged, `${bridged}  if (globalThis.__openFails?.("binding")) throw new Error("this copy cannot open its editor");\n`);
      // Its editor mounted and hidden behind the still picture until its features load.
      await rewrite("src/plugins/page.js", mounted, `${mounted}${fails("mounted")}`);
      // Its editor already took input and the person's place.
      await rewrite("src/plugins/page.js", enabled, `${enabled}  ${fails("enabled")}`);
      return rewrite("src/page/save-projection.js", opening, `${opening}  clone.setAttribute?.("data-copy", "a");\n`);
    }
    if (step === 1) return rewrite("src/page/save-projection.js", `"data-copy", "a"`, `"data-copy", "b"`);
    if (step === 2) return rewrite("src/page/save-projection.js", `"data-copy", "b"`, `"data-copy", "c"`);
    if (step === 3) return rewrite("src/page/save-projection.js", `"data-copy", "c"`, `"data-copy", "d"`);
    if (step === 4) return rewrite("src/page/history-intent.js", "const LINK_SHAPE = 1", "const LINK_SHAPE = 2");
    // A copy that never learned to let the page's history go once its editor is up.
    if (step === 5) return rewrite("src/plugins/page.js", "    inst.kept?.history?.();\n    if (inst.kept) inst.kept.history = null;\n", "");
    return rewrite("src/page/save-projection.js", `"data-copy", "d"`, `"data-copy", "e"`);
  });
}, 120000);

afterAll(async () => {
  await built?.cleanup();
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs a swap whose copies fail to open as `fails` says, and gives every change the slot
// announced and every error logged.
async function failingSwap(from, to, fails, done) {
  const kinds = [];
  const errors = [];
  const seen = (event) => kinds.push(event.detail.kind);
  const error = console.error;
  console.error = (...args) => errors.push(args.map(String).join(" "));
  document.addEventListener("clay:app-change", seen);
  globalThis.__openFails = fails;
  try {
    const swap = await built.chunkWith(from, CHECK);
    serveManifest(to);
    swap.noticed("m/changed.js", () => {});
    for (let i = 0; i < 400 && !done(kinds); i++) await wait(25);
  } finally {
    globalThis.__openFails = null;
    document.removeEventListener("clay:app-change", seen);
    console.error = error;
  }
  return { kinds, errors: errors.join("\n") };
}

test("on a page that loads undo, the page's history takes the editor's steps back in order after a code swap", async () => {
  const [first, second, third, fourth, fifth, sixth] = built.manifests;
  await bootBuilt(built, first, { edit: true, body: BODY, params: "plugins=blockeditor,undo" });
  const facade = window.clay.blockeditor;
  await facade.ready;
  const engine = window.clay.undo;
  expect(engine.pageHistory).toBe(true);
  const side = document.getElementById("side");
  const text = () => facade.view.state.doc.lastChild.textContent;
  const labels = () => engine.history.map((entry) => entry.label);
  const type = (chars) => facade.view.dispatch(facade.view.state.tr.insertText(chars, facade.view.state.doc.content.size - 1));
  const swapTo = async (manifest, from) => {
    const swap = await built.chunkWith(from, CHECK);
    serveManifest(manifest);
    const swapped = nextAppChange("clay:blockeditor");
    swap.noticed("m/changed.js", () => {});
    expect(await swapped).toMatchObject({ kind: "swapped", reason: "code-changed" });
  };

  type("1");
  engine.commit("Rename side", () => { side.textContent = "changed"; });
  type("2");
  expect(labels()).toEqual(["Edit", "Rename side", "Edit"]);

  // An Undo pressed while the still picture stands in for the editor.
  const pressed = [];
  const article = document.querySelector("article[data-blockeditor]");
  const answered = [];
  const watch = new MutationObserver(() => {
    if (!article.querySelector("[data-still]")) return;
    answered.push(engine.canUndo);
    if (!pressed.length) pressed.push(engine.undo());
  });
  watch.observe(article, { childList: true });
  await swapTo(second, first);
  watch.disconnect();
  expect(pressed).toMatchObject([{ ok: false, code: "held" }]);
  // Held for as long as the still picture stands in for the editor, not only at its start.
  expect(answered.length).toBeGreaterThan(1);
  expect(answered.every((can) => can === false)).toBe(true);
  expect(labels()).toEqual(["Edit", "Rename side", "Edit"]);
  expect(engine.canUndo).toBe(true);

  type("3");
  expect(text()).toBe("Keep me123");
  const seen = [];
  for (let press = 0; press < 4; press++) {
    expect(engine.undo()).toMatchObject({ ok: true });
    seen.push([text(), side.textContent]);
  }
  expect(seen).toEqual([["Keep me12", "changed"], ["Keep me1", "changed"], ["Keep me1", "side"], ["Keep me", "side"]]);
  expect(engine.canUndo).toBe(false);
  for (let press = 0; press < 4; press++) expect(engine.redo()).toMatchObject({ ok: true });
  expect([text(), side.textContent]).toEqual(["Keep me123", "changed"]);

  // The third copy fails to open once its editor is mounted, still hidden behind the picture
  // of the second's. It hands the page back: the second copy opens again on the same page,
  // the page's history gains no entry and keeps its redo, and the steps from before still
  // undo in order.
  expect(engine.undo()).toMatchObject({ ok: true });
  const entries = labels();
  let opens = 0;
  const added = [];
  const shows = new MutationObserver((records) => { for (const record of records) added.push(...record.addedNodes); });
  shows.observe(article, { childList: true });
  const failed = await failingSwap(second, third, (place) => place === "mounted" && opens++ === 0, () => facade.view?.editable === true && opens === 2);
  for (const record of shows.takeRecords()) added.push(...record.addedNodes);
  shows.disconnect();
  // The article never showed the saved page in between: a still picture of the second
  // copy's editor, the third's editor hidden behind it, and then the second's again.
  const kind = (node) => (node.matches(".blockeditor-shell[data-still]") ? "still" : node.matches(".blockeditor-shell") ? "editor" : node.tagName);
  expect(added.filter((node) => node.nodeType === 1).map(kind)).toEqual(["still", "editor", "editor"]);
  expect(failed.kinds).toEqual(["kept"]);
  expect(failed.errors).toContain("this copy cannot open its editor");
  expect(facade.view.editable).toBe(true);
  expect(labels()).toEqual(entries);
  expect(engine.canRedo).toBe(true);
  expect(engine.redo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me123");
  const back = [];
  for (let press = 0; press < 3; press++) {
    expect(engine.undo()).toMatchObject({ ok: true });
    back.push([text(), side.textContent]);
  }
  expect(back).toEqual([["Keep me12", "changed"], ["Keep me1", "changed"], ["Keep me1", "side"]]);
  for (let press = 0; press < 3; press++) expect(engine.redo()).toMatchObject({ ok: true });
  expect([text(), side.textContent]).toEqual(["Keep me123", "changed"]);

  // The fourth copy fails after its editor took input and the person's place: it hands the
  // page back too, and the second copy's steps still undo.
  let enables = 0;
  const kept = labels();
  const late = await failingSwap(second, fourth, (place) => place === "enabled" && enables++ === 0, () => facade.view?.editable === true && enables === 2);
  expect(late.kinds).toEqual(["kept"]);
  expect(labels()).toEqual(kept);
  expect(engine.undo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me12");
  expect(engine.redo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me123");

  // The fourth copy fails again once it has built its editor's document, before it mounted
  // an editor: the page it hands back is the second copy's, tool block and all.
  const page = facade.view.state.doc.toJSON();
  let binds = 0;
  const early = await failingSwap(second, fourth, (place) => place === "bound" && binds++ === 0, () => facade.view?.editable === true && binds === 2);
  expect(early.kinds).toEqual(["kept"]);
  expect(facade.view.state.doc.toJSON()).toEqual(page);
  expect(engine.undo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me12");
  expect(engine.redo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me123");

  // The fourth copy fails partway through building that document: it cannot go back with the
  // failed copy's listeners on it, so the second copy opens on the page the store holds.
  let bindings = 0;
  const partial = await failingSwap(second, fourth, (place) => place === "binding" && bindings++ === 0, () => facade.view?.editable === true && bindings === 2);
  expect(partial.kinds).toEqual(["kept"]);
  expect(facade.view.state.doc.toJSON()).toEqual(page);
  type("x");
  expect(text()).toBe("Keep me123x");
  expect(engine.undo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me123");

  // The fifth copy keeps its entries in another shape: the steps made before it are not its
  // to replay, so the page's history skips them, and the copy's own steps still undo.
  await swapTo(fifth, second);
  type("4");
  expect(engine.undo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me123");
  const older = engine.undo();
  expect(older).toMatchObject({ ok: true, label: "Rename side" });
  expect(older.skipped.map((entry) => entry.label)).toEqual(["Edit", "Edit"]);
  expect([text(), side.textContent]).toEqual(["Keep me123", "side"]);

  // The sixth copy never lets the page's history go (older code): the copy before it lets
  // it go when the swap ends, so Undo answers again.
  await swapTo(sixth, fifth);
  type("5");
  expect(engine.undo()).toMatchObject({ ok: true });
  expect(text()).toBe("Keep me123");
}, 60000);

// Runs last: the tab is left with no editor.
test("when the copy before cannot open again either, the swap ends with the saved page on screen and Undo free", async () => {
  const [, , , , , sixth, seventh] = built.manifests;
  const engine = window.clay.undo;
  const article = document.querySelector("article[data-blockeditor]");
  const failed = await failingSwap(sixth, seventh, () => true, (kinds) => kinds.includes("failed"));
  expect(failed.kinds).toEqual(["kept", "failed"]);
  expect(failed.errors).toContain("this copy cannot open its editor");
  // No copy took the page back, so the swap's end let it go: the page the host accepted
  // shows, with no editor and no still picture left standing in for one.
  expect(article.querySelector("[data-still]")).toBe(null);
  expect(article.querySelector(".blockeditor-shell")).toBe(null);
  expect(article.textContent).toContain("Keep me123");
  expect(engine.undo().code).not.toBe("held");
}, 60000);
