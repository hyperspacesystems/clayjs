/**
 * @jest-environment jsdom
 */

// One participant joins or leaves a running edit session without a transition
// (src/core/mode-lifecycle.js, used by app.editSession in src/lib/app-versions.js).

import { jest } from "@jest/globals";

const API_TAG = '<script data-rules-name="api" data-rules-version="1" type="application/json">{"title":"h1"}</script>';

async function bootPage({ edit = false, queue = null } = {}) {
  jest.resetModules();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  if (edit) window.clayEditMode = true;
  window.history.replaceState({}, "", "/notes.html");
  sessionStorage.clear();
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (a) => a.name)) root.removeAttribute(name);
  root.setAttribute("clay-mode-switch", "live");
  document.head.innerHTML = "";
  document.body.innerHTML = `${API_TAG}<div id="content">start</div>`;
  window.clay = queue ? { modeParticipants: queue } : {};
  window.fetch = jest.fn(async () => new Response("", { status: 404 }));
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) => boot(null, new URLSearchParams("exclude=richclay,source"), resolve));
  return window.clay;
}

async function bootEditPage(queue) {
  jest.resetModules();
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  window.clayEditMode = true;
  window.history.replaceState({}, "", "/notes.html");
  sessionStorage.clear();
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (a) => a.name)) root.removeAttribute(name);
  root.setAttribute("clay-mode-switch", "live");
  document.head.innerHTML = "";
  document.body.innerHTML = `${API_TAG}<div id="content">start</div>`;
  window.clay = { modeParticipants: queue };
  window.fetch = jest.fn(async () => new Response("", { status: 404 }));
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) => boot(null, new URLSearchParams("exclude=richclay,source"), resolve));
  return window.clay;
}

function participant(id, tag, log, { refuse = () => false, prepareDelay = 0, failPrepare = false } = {}) {
  return {
    id,
    prepare: async (context) => {
      log.push(`${tag}:prepare(${context.reason ?? "enter"})`);
      if (prepareDelay) await new Promise((r) => setTimeout(r, prepareDelay));
      if (failPrepare) throw new Error(`${tag} prepare failed`);
      return {
        enable: () => log.push(`${tag}:enable`),
        quiesce: async () => {
          log.push(`${tag}:quiesce`);
          return refuse() ? { ok: false, code: "pending-input" } : undefined;
        },
        resume: () => log.push(`${tag}:resume`),
        dispose: (detail) => log.push(`${tag}:dispose(${detail?.reason ?? "exit"})`),
      };
    },
  };
}

function initialParticipant(id, log) {
  return {
    id,
    prepare: async (context) => {
      log.push(`${id}:prepare(${context.reason ?? "enter"})`);
      return {
        enable: () => log.push(`${id}:enable`),
        quiesce: async () => log.push(`${id}:quiesce`),
        resume: () => log.push(`${id}:resume`),
        dispose: (detail) => log.push(`${id}:dispose(${detail?.reason ?? "exit"})`),
      };
    },
  };
}

const lifecycle = () => import("../../src/core/mode-lifecycle.js");
async function settle() {
  const save = await import("../../src/core/save.js");
  if (!save.baselineSettled()) save.adoptEntryBaseline();
}

test("a participant joined into a live session is quiesced and disposed once by the exit, and prepared by the next entry", async () => {
  const log = [];
  const clay = await bootPage();
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const lc = await lifecycle();
  const p1 = participant("journal-editor", "v1", log);

  await expect(lc.holdTransitions(() => lc.joinParticipant(p1, "load"))).resolves.toEqual({ ok: true });
  expect(clay.modeLifecycle.state).toMatchObject({ mode: "edit", phase: "idle" });

  await settle();
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  expect(log).toEqual(["v1:prepare(load)", "v1:enable", "v1:quiesce", "v1:dispose(exit)", "v1:prepare(enter)", "v1:enable"]);
});

test("a swap in edit mode: quiesce v1, dispose v1, join v2 under the same id; exit and re-entry see only v2", async () => {
  const log = [];
  const p1 = participant("journal-editor", "v1", log);
  // v1 arrives the old way, in the queue before the entry, so the entry prepares it.
  const clay = await bootPage();
  clay.modeLifecycle.register(p1);
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const lc = await lifecycle();
  const p2 = participant("journal-editor", "v2", log);

  const swapped = await lc.holdTransitions(async () => {
    const quiet = await lc.quiesceParticipants([p1], { reason: "code-changed" });
    if (quiet.ok === false) return quiet;
    lc.disposeParticipants([p1], { reason: "code-changed" });
    return lc.joinParticipant(p2, "code-changed");
  });
  expect(swapped).toEqual({ ok: true });

  await settle();
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  expect(log).toEqual([
    "v1:prepare(enter)", "v1:enable",
    "v1:quiesce", "v1:dispose(code-changed)",
    "v2:prepare(code-changed)", "v2:enable",
    "v2:quiesce", "v2:dispose(exit)",
    "v2:prepare(enter)", "v2:enable",
  ]);
});

test("a refused quiesce leaves the old lease live and resumed, and the later exit still disposes it once", async () => {
  const log = [];
  let busy = true;
  const p1 = participant("journal-editor", "v1", log, { refuse: () => busy });
  const clay = await bootPage();
  clay.modeLifecycle.register(p1);
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const lc = await lifecycle();

  const answer = await lc.holdTransitions(() => lc.quiesceParticipants([p1], { reason: "code-changed" }));
  expect(answer).toEqual({ ok: false, code: "pending-input" });

  busy = false;
  await settle();
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  expect(log).toEqual(["v1:prepare(enter)", "v1:enable", "v1:quiesce", "v1:resume", "v1:quiesce", "v1:dispose(exit)"]);
});

test("an exit asked for while a swap holds the slot waits for the swap, then disposes the new lease", async () => {
  const log = [];
  const p1 = participant("journal-editor", "v1", log);
  const clay = await bootPage();
  clay.modeLifecycle.register(p1);
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  await settle();
  const lc = await lifecycle();
  const p2 = participant("journal-editor", "v2", log, { prepareDelay: 30 });

  const swap = lc.holdTransitions(async () => {
    await lc.quiesceParticipants([p1], { reason: "code-changed" });
    lc.disposeParticipants([p1], { reason: "code-changed" });
    return lc.joinParticipant(p2, "code-changed");
  });
  await new Promise((r) => setTimeout(r, 5));
  log.push("exit asked");
  const exit = clay.setMode("view");
  await expect(swap).resolves.toEqual({ ok: true });
  await expect(exit).resolves.toMatchObject({ ok: true, mode: "view" });
  expect(log).toEqual([
    "v1:prepare(enter)", "v1:enable",
    "v1:quiesce", "v1:dispose(code-changed)", "v2:prepare(code-changed)",
    "exit asked",
    "v2:enable", "v2:quiesce", "v2:dispose(exit)",
  ]);
});

test("a join whose session ends while it prepares disposes its lease and keeps none", async () => {
  const log = [];
  const clay = await bootPage();
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  await settle();
  const lc = await lifecycle();
  const p2 = participant("journal-editor", "v2", log, { prepareDelay: 30 });

  const join = lc.joinParticipant(p2, "code-changed");
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  const answer = await join;
  expect(answer).toMatchObject({ ok: false, code: "stale-document" });
  expect(log).toEqual(["v2:prepare(code-changed)", "v2:dispose(code-changed)"]);
});

test("a joined prepare that fails disposes nothing it did not build and leaves the session in edit", async () => {
  const log = [];
  const clay = await bootPage();
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const lc = await lifecycle();
  const bad = participant("journal-editor", "v2", log, { failPrepare: true });

  const answer = await lc.holdTransitions(() => lc.joinParticipant(bad, "code-changed"));
  expect(answer).toMatchObject({ ok: false, code: "load-failed" });
  expect(clay.modeLifecycle.state).toMatchObject({ mode: "edit", phase: "idle" });
  expect(log).toEqual(["v2:prepare(code-changed)"]);
});

test("boot in edit: clay.start runs after the drain, registering a participant is refused there, a join works, and the first exit disposes it once", async () => {
  const log = [];
  const clay = await bootEditPage([initialParticipant("preboot-old-way", log)]);
  expect(clay.mode).toBe("edit");
  // The preboot participant was prepared by the boot's own entry, before clay.ready.
  expect(log).toEqual(["preboot-old-way:prepare(enter)", "preboot-old-way:enable"]);

  const lc = await import("../../src/core/mode-lifecycle.js");
  let refused = null;
  // The real hand-off the bootstrap uses after boot: the loader's startLater, then
  // app-versions' startCall, then fn(app).
  await clay.__startCall("journal", (app) => {
    log.push(`start v${app.version} in ${clay.mode}, phase ${clay.modeLifecycle.state.phase}`);
    try {
      clay.modeLifecycle.register(initialParticipant("journal-editor", log));
    } catch (err) {
      refused = err.message;
    }
    app.signal;
  }, null);
  expect(refused).toMatch(/not idle in view/);

  await lc.holdTransitions(() => lc.joinParticipant(initialParticipant("journal-editor", log), "load"));
  const save = await import("../../src/core/save.js");
  if (!save.baselineSettled()) save.adoptEntryBaseline();
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  expect(log).toEqual([
    "preboot-old-way:prepare(enter)", "preboot-old-way:enable",
    "start v1 in edit, phase idle",
    "journal-editor:prepare(load)", "journal-editor:enable",
    "journal-editor:quiesce", "preboot-old-way:quiesce",
    "journal-editor:dispose(exit)", "preboot-old-way:dispose(exit)",
  ]);
});
