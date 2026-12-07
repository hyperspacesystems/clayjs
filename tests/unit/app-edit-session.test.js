/**
 * @jest-environment jsdom
 */

// app.editSession inside clay.start, through the loader's real clay.start hand-off and the
// real mode controller. A code change is simulated the way the registry sees a merge: the old
// script element leaves the page and a new one calls clay.start.

import { readFileSync } from "node:fs";
import { jest } from "@jest/globals";

const API_TAG = '<script data-rules-name="api" data-rules-version="1" type="application/json">{"title":"h1"}</script>';

async function bootPage({ frozen = true } = {}) {
  jest.resetModules();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  window.history.replaceState({}, "", "/notes.html");
  sessionStorage.clear();
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (a) => a.name)) root.removeAttribute(name);
  root.setAttribute("clay-mode-switch", "live");
  document.head.innerHTML = "";
  // The editor's mount is clay="freeze": what the editor builds there never saves.
  document.body.innerHTML = `${API_TAG}<div id="mount"${frozen ? ' clay="freeze"' : ""}></div>`;
  window.clay = {};
  window.fetch = jest.fn(async () => new Response("", { status: 404 }));
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) => boot(null, new URLSearchParams("exclude=richclay,source"), resolve));
  return window.clay;
}

async function bootWithStarts(starts, log, { edit = false } = {}) {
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
  document.body.innerHTML = `${API_TAG}<div id="mount" clay="freeze"></div>`;
  window.clay = { __starts: starts };
  window.fetch = jest.fn(async () => new Response("", { status: 404 }));
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) =>
    boot(null, new URLSearchParams("exclude=richclay,source"), () => {
      log.push("ready");
      resolve();
    }),
  );
  return window.clay;
}

let lastLog = [];
async function until(check, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting; log so far: ${JSON.stringify(lastLog)}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const fields = () => document.querySelectorAll("#mount textarea").length;
const click = () => document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));

// An app whose editor is one field in one fixed mount.
const appVersion = (v, log, { failPrepare = false, refuse = () => false, gate = null, throwAfter = false, label = null, text = "hello world", slowQuiesce = false } = {}) => (app) => {
  log.push(`start v${v}`);
  app.signal.addEventListener("abort", () => log.push(`v${v} aborted`));
  document.addEventListener("click", () => log.push(`v${v} click`), { signal: app.signal });
  app.editSession(async (context) => {
    log.push(`v${v}:prepare(${context.reason})`);
    if (gate) await gate;
    if (failPrepare) throw new Error(`v${v} prepare failed`);
    const mount = document.getElementById("mount");
    mount.innerHTML = label ? `<textarea aria-label="${label}"></textarea>` : "<textarea></textarea>";
    mount.querySelector("textarea").value = text;
    return {
      enable: () => log.push(`v${v}:enable`),
      quiesce: (detail) => {
        log.push(`v${v}:quiesce(${detail?.reason ?? "none"})`);
        if (slowQuiesce) return new Promise((r) => setTimeout(() => r(undefined), 30));
        return refuse() ? { ok: false, code: "pending-input" } : undefined;
      },
      resume: () => log.push(`v${v}:resume`),
      dispose: (detail) => {
        mount.replaceChildren();
        log.push(`v${v}:dispose(${detail?.reason ?? "none"})`);
      },
    };
  }, { id: "journal-editor" });
  if (throwAfter) throw new Error(`v${v} start failed`);
};

async function editPageWithV1(log, options, page) {
  lastLog = log;
  const clay = await bootPage(page);
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const save = await import("../../src/core/save.js");
  if (!save.baselineSettled()) save.adoptEntryBaseline();
  // Stand-ins for the app's script element. A real merge brings the new one from the file,
  // so neither may count as an edit here: editor-ui keeps them out of the saved page.
  const s1 = document.createElement("script");
  s1.setAttribute("clay", "editor-ui");
  document.body.append(s1);
  await clay.__startCall("journal", appVersion(1, log, options), s1);
  await until(() => log.includes("v1:enable"));
  return { clay, s1 };
}

function changeCode(clay, s1, fn) {
  s1.remove();
  const s2 = document.createElement("script");
  s2.setAttribute("clay", "editor-ui");
  document.body.append(s2);
  return clay.__startCall("journal", fn, s2);
}

test("a code change while editing closes the old editor before the old code stops, then opens the new one in the same session", async () => {
  const log = [];
  const events = [];
  const onChange = (e) => events.push(e.detail.kind);
  document.addEventListener("clay:app-change", onChange);
  const { clay, s1 } = await editPageWithV1(log);

  await changeCode(clay, s1, appVersion(2, log));
  await until(() => log.includes("v2:enable"));
  click();
  const exit = await clay.setMode("view");
  expect(exit).toMatchObject({ ok: true, mode: "view" });
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(code-changed)", "v1:dispose(code-changed)", "v1 aborted",
    "start v2", "v2:prepare(code-changed)", "v2:enable",
    "v2 click",
    "v2:quiesce(exit)", "v2:dispose(exit)",
  ]);
  expect(events).toEqual(["started", "swapped"]);
  expect(fields()).toBe(0);
  document.removeEventListener("clay:app-change", onChange);
});

test("a new version whose editor fails to open runs the previous code again with its editor open", async () => {
  const log = [];
  const events = [];
  const onChange = (e) => events.push(e.detail.kind);
  document.addEventListener("clay:app-change", onChange);
  const { clay, s1 } = await editPageWithV1(log);

  await changeCode(clay, s1, appVersion(2, log, { failPrepare: true }));
  await until(() => log.filter((l) => l === "v1:enable").length === 2);
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(code-changed)", "v1:dispose(code-changed)", "v1 aborted",
    "start v2", "v2:prepare(code-changed)", "v2 aborted",
    "start v1", "v1:prepare(code-changed)", "v1:enable",
  ]);
  expect(events).toEqual(["started", "kept"]);
  expect(fields()).toBe(1);
  expect(clay.modeLifecycle.state).toMatchObject({ mode: "edit", phase: "idle" });
  document.removeEventListener("clay:app-change", onChange);
});

test("a swap the old editor refuses waits, and runs at the next pause once the editor lets go", async () => {
  const log = [];
  let busy = true;
  const { clay, s1 } = await editPageWithV1(log, { refuse: () => busy });

  await changeCode(clay, s1, appVersion(2, log));
  await until(() => log.includes("v1:resume"));
  await new Promise((r) => setTimeout(r, 30));
  expect(log).not.toContain("start v2");
  click();

  busy = false;
  document.dispatchEvent(new FocusEvent("focusout"));
  await until(() => log.includes("v2:enable"));
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(code-changed)", "v1:resume",
    "v1 click",
    "v1:quiesce(code-changed)", "v1:dispose(code-changed)", "v1 aborted",
    "start v2", "v2:prepare(code-changed)", "v2:enable",
  ]);
  expect(fields()).toBe(1);
});

test("an editor opened by a code change is not taken into the save baseline", async () => {
  const log = [];
  const { clay } = await editPageWithV1(log, {}, { frozen: false });
  const exit = await clay.setMode("view");
  // The test host answers every save with 404, so an exit that has something to save refuses.
  expect(exit).toMatchObject({ ok: false, code: "save-failed" });
  // The refused save loads its failure notice lazily; let it land before the test ends.
  await new Promise((r) => setTimeout(r, 300));
});

test("a new version that throws while starting never opens its editor, and the previous version comes back", async () => {
  const log = [];
  const events = [];
  const onChange = (e) => events.push(e.detail.kind);
  document.addEventListener("clay:app-change", onChange);
  const { clay, s1 } = await editPageWithV1(log);

  changeCode(clay, s1, appVersion(2, log, { throwAfter: true })).catch(() => {});
  await until(() => log.filter((l) => l === "v1:enable").length === 2);
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(code-changed)", "v1:dispose(code-changed)", "v1 aborted",
    "start v2", "v2 aborted",
    "start v1", "v1:prepare(code-changed)", "v1:enable",
  ]);
  expect(events).toEqual(["started", "kept"]);
  expect(fields()).toBe(1);
  expect(clay.modeLifecycle.state).toMatchObject({ mode: "edit", phase: "idle" });
  document.removeEventListener("clay:app-change", onChange);
});

test("a script removed while editing closes its editor first, then stops the app", async () => {
  const log = [];
  const events = [];
  const onChange = (e) => events.push(e.detail.kind);
  document.addEventListener("clay:app-change", onChange);
  const { clay, s1 } = await editPageWithV1(log);

  const versions = await import("../../src/lib/app-versions.js");
  versions.beginMerge();
  s1.remove();
  versions.settleMerge({ scripts: { swapped: new Map(), executed: [] } });
  await until(() => log.includes("v1 aborted"));
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(script-removed)", "v1:dispose(script-removed)", "v1 aborted",
  ]);
  expect(events).toEqual(["started", "stopped"]);
  expect(fields()).toBe(0);
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(script-removed)", "v1:dispose(script-removed)", "v1 aborted",
  ]);
  document.removeEventListener("clay:app-change", onChange);
});

test("a script removed while its editor holds typing waits, and stops the app once the editor lets go", async () => {
  const log = [];
  let busy = true;
  const { clay, s1 } = await editPageWithV1(log, { refuse: () => busy });

  const versions = await import("../../src/lib/app-versions.js");
  versions.beginMerge();
  s1.remove();
  versions.settleMerge({ scripts: { swapped: new Map(), executed: [] } });
  await until(() => log.includes("v1:resume"));
  await new Promise((r) => setTimeout(r, 30));
  expect(log).not.toContain("v1 aborted");

  busy = false;
  document.dispatchEvent(new FocusEvent("focusout"));
  await until(() => log.includes("v1 aborted"));
  expect(log).toEqual([
    "start v1", "v1:prepare(load)", "v1:enable",
    "v1:quiesce(script-removed)", "v1:resume",
    "v1:quiesce(script-removed)", "v1:dispose(script-removed)", "v1 aborted",
  ]);
});

test("a code change during an edit entry waits for the entry to finish, then swaps inside the new session", async () => {
  const log = [];
  lastLog = log;
  const clay = await bootPage();
  let open;
  const gate = new Promise((r) => (open = r));
  const s1 = document.createElement("script");
  s1.setAttribute("clay", "editor-ui");
  document.body.append(s1);
  await clay.__startCall("journal", appVersion(1, log, { gate }), s1);

  const entering = clay.setMode("edit");
  await until(() => log.includes("v1:prepare(enter)"));
  changeCode(clay, s1, appVersion(2, log));
  await new Promise((r) => setTimeout(r, 30));
  expect(log).not.toContain("start v2");

  open();
  await expect(entering).resolves.toMatchObject({ ok: true, mode: "edit" });
  await until(() => log.includes("v2:enable"));
  expect(log).toEqual([
    "start v1", "v1:prepare(enter)", "v1:enable",
    "v1:quiesce(code-changed)", "v1:dispose(code-changed)", "v1 aborted",
    "start v2", "v2:prepare(code-changed)", "v2:enable",
  ]);
});

test("focus and caret move to the new version's field, without copying its text", async () => {
  const log = [];
  const { clay, s1 } = await editPageWithV1(log, { label: "Entry", text: "hello world" });
  const field = document.querySelector("#mount textarea");
  field.focus();
  field.setSelectionRange(3, 5);

  await changeCode(clay, s1, appVersion(2, log, { label: "Entry", text: "from the record" }));
  await until(() => log.includes("v2:enable"));
  await new Promise((r) => setTimeout(r, 10));
  const next = document.querySelector("#mount textarea");
  expect(document.activeElement).toBe(next);
  expect(document.activeElement).not.toBe(field);
  expect(next.value).toBe("from the record");
  expect(next.selectionStart).toBe(3);
  expect(next.selectionEnd).toBe(5);
});

test("an editor that never finishes opening gives up after the transition deadline and leaves the page usable", async () => {
  lastLog = [];
  const clay = await bootPage();
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const save = await import("../../src/core/save.js");
  if (!save.baselineSettled()) save.adoptEntryBaseline();
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  clay.__startCall("slow", (app) => {
    app.editSession(() => new Promise(() => {}));
  }, null);
  await jest.advanceTimersByTimeAsync(15000);
  jest.useRealTimers();
  expect(errors.mock.calls.some(([first]) => String(first).includes("could not open (timeout)"))).toBe(true);
  expect(clay.modeLifecycle.state).toMatchObject({ mode: "edit", phase: "idle" });
  await expect(clay.setMode("view")).resolves.toMatchObject({ ok: true, mode: "view" });
  errors.mockRestore();
});

test("leaving edit while a code change is closing the old editor waits for the swap instead of answering busy", async () => {
  const log = [];
  const { clay, s1 } = await editPageWithV1(log, { slowQuiesce: true });

  changeCode(clay, s1, appVersion(2, log));
  await until(() => log.includes("v1:quiesce(code-changed)"));
  const exit = await clay.setMode("view");
  expect(exit).toMatchObject({ ok: true, mode: "view" });
  expect(log.slice(-5)).toEqual(["start v2", "v2:prepare(code-changed)", "v2:enable", "v2:quiesce(exit)", "v2:dispose(exit)"]);
});

test("edit session ids are checked", async () => {
  const clay = await bootPage();
  const attempt = (name, fn) => clay.__startCall(name, fn, null).then(() => null, (err) => err);

  const notFn = await attempt("id-a", (app) => {
    app.editSession("nope");
  });
  expect(notFn).toBeInstanceOf(TypeError);
  expect(notFn.message).toMatch(/needs the function/);

  const reserved = await attempt("id-b", (app) => {
    app.editSession(() => null, { id: "clay:mine" });
  });
  expect(reserved).toBeInstanceOf(TypeError);
  expect(reserved.message).toMatch(/clay:/);

  await clay.__startCall("id-c", (app) => {
    app.editSession(() => null, { id: "shared" });
  }, null);
  const duplicate = await attempt("id-d", (app) => {
    app.editSession(() => null, { id: "shared" });
  });
  expect(duplicate).toBeInstanceOf(TypeError);
  expect(duplicate.message).toMatch(/already uses the id "shared"/);

  const twice = await attempt("id-e", (app) => {
    app.editSession(() => null);
    app.editSession(() => null);
  });
  expect(twice).toBeInstanceOf(TypeError);
  expect(twice.message).toMatch(/already uses the id/);
});

test("in view, a code change replaces the registered editor, so the next entry opens only the new one", async () => {
  const log = [];
  lastLog = log;
  const clay = await bootPage();
  const s1 = document.createElement("script");
  s1.setAttribute("clay", "editor-ui");
  document.body.append(s1);
  await clay.__startCall("journal", appVersion(1, log), s1);
  await changeCode(clay, s1, appVersion(2, log));
  await until(() => log.includes("start v2"));
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  expect(log).toEqual(["start v1", "v1 aborted", "start v2", "v2:prepare(enter)", "v2:enable"]);
  expect(fields()).toBe(1);
});

test("a page's first clay.start runs before clay.ready resolves, and on a boot into edit its editor is open by then", async () => {
  const log = [];
  const starts = [{ name: "journal", fn: appVersion(1, log), script: null }];
  // runEarlyStarts drains the queue, so hold on to the call object itself.
  const call = starts[0];
  await bootWithStarts(starts, log, { edit: true });
  expect(log).toEqual(["start v1", "v1:prepare(load)", "v1:enable", "ready"]);
  expect(call.ran).toBe(true);

  // A first start that throws is answered on the call, not by breaking the boot.
  const failedLog = [];
  const failing = [{ name: "boom", fn: () => { throw new Error("boom"); }, script: null }];
  const failed = failing[0];
  await bootWithStarts(failing, failedLog, { edit: false });
  expect(failedLog).toContain("ready");
  expect(failed.threw).toBe(true);
  expect(failed.value.message).toBe("boom");
});


// The bootstrap's clay.start from entries/clay.js, which queues the calls a page makes while
// it parses, each with its script, for the loader to run.
const BOOTSTRAP = (() => {
  const src = readFileSync(new URL("../../entries/clay.js", import.meta.url), "utf8");
  const from = src.indexOf("if (!clay.start) {");
  const end = "      return wait();\n    };\n  }";
  return src.slice(from, src.indexOf(end, from) + end.length);
})();

const fromScript = (script, call) => {
  Object.defineProperty(document, "currentScript", { value: script, configurable: true });
  try {
    return call();
  } finally {
    delete document.currentScript;
  }
};

// A page that parses its app scripts (parse) with the real bootstrap, then boots into edit.
async function parseThenBoot(log, parse) {
  jest.resetModules();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  window.clayEditMode = true;
  window.history.replaceState({}, "", "/notes.html");
  sessionStorage.clear();
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (a) => a.name)) root.removeAttribute(name);
  root.setAttribute("clay-mode-switch", "live");
  document.head.innerHTML = "";
  document.body.innerHTML = `${API_TAG}<div id="mount" clay="freeze"></div>`;
  window.clay = {};
  let resolveReady;
  window.clay.ready = new Promise((r) => (resolveReady = r));
  new Function("clay", BOOTSTRAP)(window.clay);
  window.fetch = jest.fn(async () => new Response("", { status: 404 }));
  parse();
  const { boot } = await import("../../src/loader.js");
  const booted = new Promise((resolve) =>
    boot(null, new URLSearchParams("exclude=richclay,source"), (clay) => {
      log.push("ready");
      resolveReady(clay);
      resolve();
    }),
  );
  return { clay: window.clay, booted };
}

const appScript = () => {
  const script = document.createElement("script");
  script.setAttribute("clay", "editor-ui");
  document.body.append(script);
  return script;
};

// An app whose editor is a field in a box of its own editor UI, like a card dialog.
const dialogVersion = (v, log, text) => (app) => {
  log.push(`start v${v}`);
  const box = app.editorUI(document.createElement("div"));
  document.body.append(box);
  app.editSession(() => {
    box.innerHTML = '<textarea name="title"></textarea>';
    box.querySelector("textarea").value = text;
    return {
      enable: () => log.push(`v${v}:enable`),
      quiesce: (detail) => { log.push(`v${v}:quiesce(${detail?.reason ?? "none"})`); },
      resume: () => log.push(`v${v}:resume`),
      dispose: (detail) => {
        box.replaceChildren();
        log.push(`v${v}:dispose(${detail?.reason ?? "none"})`);
      },
    };
  }, { id: "card-editor" });
};

test("an editor in the app's editor UI swaps without waiting for focus to leave, and its field opens on the record, not the old text", async () => {
  const log = [];
  lastLog = log;
  const clay = await bootPage();
  await expect(clay.setMode("edit")).resolves.toMatchObject({ ok: true, mode: "edit" });
  const save = await import("../../src/core/save.js");
  if (!save.baselineSettled()) save.adoptEntryBaseline();
  const s1 = appScript();
  await clay.__startCall("journal", dialogVersion(1, log, "Old title"), s1);
  await until(() => log.includes("v1:enable"));
  const field = document.querySelector('textarea[name="title"]');
  field.focus();
  field.setSelectionRange(2, 2);

  // The person sits in the field, typing nothing; the change brings a new title with the code.
  await changeCode(clay, s1, dialogVersion(2, log, "Title from the record"));
  await until(() => log.includes("v2:enable"), 1000);
  await new Promise((r) => setTimeout(r, 10));
  const next = document.querySelector('textarea[name="title"]');
  expect(next).not.toBe(field);
  expect(document.activeElement).toBe(next);
  expect(next.value).toBe("Title from the record");
  expect(next.selectionStart).toBe(2);
});

test("while the editor is open, a composition holds a code change past the gesture limit, and so does a removed script", async () => {
  const log = [];
  const { clay, s1 } = await editPageWithV1(log);
  const versions = await import("../../src/lib/app-versions.js");
  versions.appVersionOptions.waitMs = 20;
  try {
    document.dispatchEvent(new CompositionEvent("compositionstart"));
    await changeCode(clay, s1, appVersion(2, log));
    await new Promise((r) => setTimeout(r, 120));
    expect(log).not.toContain("v1:quiesce(code-changed)");
    document.dispatchEvent(new CompositionEvent("compositionend"));
    await until(() => log.includes("v2:enable"));

    const s2 = [...document.querySelectorAll('script[clay="editor-ui"]')].at(-1);
    document.dispatchEvent(new CompositionEvent("compositionstart"));
    versions.beginMerge();
    s2.remove();
    versions.settleMerge({ scripts: { swapped: new Map(), executed: [] } });
    await new Promise((r) => setTimeout(r, 120));
    expect(log).not.toContain("v2:quiesce(script-removed)");
    document.dispatchEvent(new CompositionEvent("compositionend"));
    await until(() => log.includes("v2 aborted"));
    expect(log.slice(-3)).toEqual(["v2:quiesce(script-removed)", "v2:dispose(script-removed)", "v2 aborted"]);
  } finally {
    versions.appVersionOptions.waitMs = 10000;
  }
});

test("a code change merged in while the page's first editor is still opening swaps to the new code once it opens", async () => {
  const log = [];
  lastLog = log;
  let release;
  const gate = new Promise((r) => (release = r));
  let s1;
  const { clay, booted } = await parseThenBoot(log, () => {
    s1 = appScript();
    fromScript(s1, () => window.clay.start("journal", appVersion(1, log, { gate })));
  });
  await until(() => log.includes("v1:prepare(load)"));

  const versions = await import("../../src/lib/app-versions.js");
  versions.beginMerge();
  s1.remove();
  const s2 = appScript();
  fromScript(s2, () => clay.start("journal", appVersion(2, log)));
  versions.settleMerge({ scripts: { swapped: new Map([[s1, s2]]), executed: [s2] } });

  release();
  await booted;
  await until(() => log.includes("v2:enable"));
  expect(log.indexOf("v1:enable")).toBeLessThan(log.indexOf("v1:dispose(code-changed)"));
  expect(log.indexOf("v1:dispose(code-changed)")).toBeLessThan(log.indexOf("start v2"));
});

test("a second script calling clay.start with the same name while the page parses is ignored, with a warning in edit mode", async () => {
  const log = [];
  lastLog = log;
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { booted } = await parseThenBoot(log, () => {
      fromScript(appScript(), () => window.clay.start("journal", appVersion(1, log)));
      fromScript(appScript(), () => window.clay.start("journal", appVersion(2, log)));
    });
    await booted;
    expect(log).toEqual(["start v1", "v1:prepare(load)", "v1:enable", "ready"]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("called again"))).toHaveLength(1);
  } finally {
    warn.mockRestore();
  }
});
