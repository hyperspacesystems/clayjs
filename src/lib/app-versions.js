// clay.start(name, fn): app code that keeps up with its file. Each call that runs gives fn
// a version of the app. When live sync runs a changed copy of the app's script, its
// clay.start call becomes the next version: ClayJS stops the running one (aborts
// app.signal, runs app.cleanup functions last first, removes what app.editorUI marked,
// and the effects and save hooks it registered stop with the signal) and starts the
// new one, with no reload. Only a version that used app (app.signal, app.cleanup or
// app.editorUI) is ever stopped: an app that never did holds listeners ClayJS cannot
// remove, so it keeps its old code and the change is reported as stale instead.
//
// Calls made while a merge runs its scripts wait for settleMerge, inside the merge's
// mutation pause, so the new version starts after the merge has placed every node and
// before clay:sync-applied. A swap waits while someone is mid-gesture in the old
// version's editor UI, for at most appVersionOptions.waitMs.

// waitMs: how long a swap waits for someone to finish in the old version's editor UI.
export const appVersionOptions = { waitMs: 10000 };
const RAPID_SWAPS = 5;
const RAPID_MS = 10000;

const slots = new Map();
let merge = null;
let moduleRuns = 0;
let gestures = null;

// Shared with lib/effect.js and core/snapshot.js on global keys, not imports (lib/effect.js
// says why): the stack of starting versions' signals, and effect.js's savedWrite.
const STARTING = Symbol.for("clay.startingSignals");
const savedWrite = (records) => globalThis[Symbol.for("clay.savedWrite")]?.(records) ?? null;

const label = (name) => (name ? `clay.start("${name}")` : "clay.start()");
const isModule = (el) => el?.getAttribute?.("type") === "module";
// The notice a person sees when code cannot switch (core/code-notice.js), fetched on first
// need. Every outcome reaches it once it is loaded, so a fixed version can take the bar
// away. A listener that cancels the event draws its own message instead.
const NOTICE_KINDS = new Set(["kept", "failed", "stale"]);
let notices = null;
export function showCodeNotice(handler, detail) {
  if (notices) return notices[handler](detail);
  if (!NOTICE_KINDS.has(detail.kind)) return;
  import("../core/code-notice.js").then(
    (module) => {
      notices = module;
      module[handler](detail);
    },
    (err) => console.error("clayjs: the code notice could not load", err),
  );
}

function emit(detail) {
  const event = new CustomEvent("clay:app-change", { detail, cancelable: true });
  document.dispatchEvent(event);
  if (!event.defaultPrevented) showCodeNotice("onAppChange", detail);
}
const errorDetail = (err) => (err == null ? undefined : { message: String(err?.message ?? err) });

function paused(fn) {
  const Mutation = window.clay?.Mutation;
  Mutation?.pause();
  try {
    return fn();
  } finally {
    Mutation?.resume();
  }
}

function markEditorUI(el) {
  const tokens = (el.getAttribute("clay") || "").split(/\s+/).filter(Boolean);
  if (!tokens.includes("editor-ui")) el.setAttribute("clay", [...tokens, "editor-ui"].join(" "));
}

function runCleanup(fn) {
  try {
    fn();
  } catch (err) {
    console.error("clay.start: a cleanup function threw:", err);
  }
}

function makeVersion(slot, fn, script) {
  const controller = new AbortController();
  const version = { slot, fn, script, number: ++slot.count, controller, cleanups: [], ui: new Set(), adopted: false, stopped: false, moduleRuns };
  const adopt = () => { version.adopted = true; };
  version.app = Object.create(window.clay, {
    name: { value: slot.name, enumerable: true },
    version: { value: version.number, enumerable: true },
    memory: { value: slot.memory, enumerable: true },
    active: { get: () => !controller.signal.aborted, enumerable: true },
    // Not enumerable: copying app ({ ...app }) must not count as using it.
    signal: { get: () => { adopt(); return controller.signal; } },
    cleanup: {
      value(cleanup) {
        adopt();
        if (version.stopped) runCleanup(cleanup);
        else version.cleanups.push(cleanup);
      },
    },
    editorUI: {
      value(el) {
        adopt();
        markEditorUI(el);
        if (version.stopped) queueMicrotask(() => el.remove());
        else version.ui.add(el);
        return el;
      },
    },
  });
  return version;
}

function stop(version) {
  if (!version || version.stopped) return;
  version.stopped = true;
  version.controller.abort();
  for (const cleanup of version.cleanups.splice(0).reverse()) runCleanup(cleanup);
  for (const el of version.ui) el.remove();
  version.ui.clear();
}

function moduleScriptOf() {
  const found = [...document.querySelectorAll('script[type="module"]')].filter((s) => s.textContent.includes(".start("));
  return found.length === 1 ? found[0] : null;
}

// Starts fn as the slot's next version. A throw leaves the half-started version as
// slot.current for the caller to stop.
function begin(slot, fn, script) {
  const version = makeVersion(slot, fn, script);
  slot.current = version;
  slot.script = script ?? slot.script ?? moduleScriptOf();
  slot.next = null;
  const starting = (globalThis[STARTING] ??= []);
  starting.push(version.controller.signal);
  try {
    return { version, result: fn(version.app) };
  } finally {
    starting.pop();
  }
}

// A start that throws leaves nothing running, so the next change to its code starts
// fresh rather than being reported as an app that cannot switch.
function first(slot, fn, script) {
  const reason = slot.count ? "code-changed" : "load";
  let started;
  try {
    started = begin(slot, fn, script);
  } catch (err) {
    stop(slot.current);
    slot.current = null;
    throw err;
  }
  const { version, result } = started;
  emit({ name: slot.name, version: version.number, kind: "started", reason });
  if (result && typeof result.then === "function") {
    result.then(null, () => {
      if (slot.current !== version) return;
      stop(version);
      slot.current = null;
    });
  }
  return result;
}

function noteRapid(slot) {
  const now = Date.now();
  slot.swapTimes = slot.swapTimes.filter((t) => now - t < RAPID_MS);
  slot.swapTimes.push(now);
  if (slot.swapTimes.length > RAPID_SWAPS && !slot.warnedRapid && window.clay?.isEditMode) {
    slot.warnedRapid = true;
    console.warn(`${label(slot.name)} restarted more than ${RAPID_SWAPS} times in ${RAPID_MS / 1000} seconds. Something rewrites the app's own script on every save; keep changing data in <script type="application/json">, not in the app script.`);
  }
}

function savedWriteWatch(slot) {
  if (window.clay?.isEditMode !== true || slot.warnedWrite) return () => {};
  const observer = new MutationObserver(() => {});
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  return () => {
    const records = observer.takeRecords();
    observer.disconnect();
    const target = records.length ? savedWrite(records) : null;
    if (target) {
      slot.warnedWrite = true;
      console.warn(`${label(slot.name)}: the new version changed saved content while starting. Every open tab runs the start code at the same time when the code changes, so start code should only read the file and draw inside clay="editor-ui" or clay="no-dirty".`);
    }
  };
}

function focusedIn(version) {
  if (!version) return null;
  const active = document.activeElement;
  if (!active || active === document.body) return null;
  for (const el of version.ui) if (el.contains(active)) return active;
  return null;
}

function handOver(focused, version) {
  const id = focused.id;
  const name = focused.getAttribute("name");
  if (!id && !name) return;
  const same = (el) => (id ? el.id === id : el.getAttribute("name") === name);
  for (const root of version.ui) {
    const target = same(root) ? root : [...root.querySelectorAll(id ? "[id]" : "[name]")].find(same);
    if (!target) continue;
    if ("value" in focused && "value" in target) target.value = focused.value;
    target.focus();
    try { target.setSelectionRange(focused.selectionStart, focused.selectionEnd); } catch {}
    return;
  }
}

function swap(slot, fn, script, reason) {
  const old = slot.current;
  const focused = focusedIn(old);
  noteRapid(slot);
  stop(old);
  const done = savedWriteWatch(slot);
  let started;
  try {
    started = begin(slot, fn, script);
  } catch (err) {
    done();
    keepOld(slot, old, script, reason, err);
    return;
  }
  done();
  if (focused) handOver(focused, started.version);
  emit({ name: slot.name, version: started.version.number, kind: "swapped", reason });
  const { result, version } = started;
  if (result && typeof result.then === "function") {
    result.then(null, (err) => {
      if (slot.current === version) paused(() => keepOld(slot, old, script, reason, err));
    });
  }
}

// The new code failed to start: stop what it built and run the previous code again on
// the same memory. The slot keeps the new script element, so the next fix is a new version.
function keepOld(slot, old, script, reason, err) {
  stop(slot.current);
  console.error(`${label(slot.name)}: the new code failed to start, so the previous version is running again.`, err);
  const bothFailed = (again) => {
    stop(slot.current);
    slot.current = null;
    console.error(`${label(slot.name)}: the previous code failed to start too. Reload the page.`, again);
    emit({ name: slot.name, version: slot.count, kind: "failed", reason, error: errorDetail(err) });
  };
  let restarted;
  try {
    restarted = begin(slot, old.fn, script);
  } catch (again) {
    bothFailed(again);
    return;
  }
  const { version, result } = restarted;
  emit({ name: slot.name, version: version.number, kind: "kept", reason, error: errorDetail(err) });
  if (result && typeof result.then === "function") {
    result.then(null, (again) => {
      if (slot.current === version) paused(() => bothFailed(again));
    });
  }
}

function stale(slot, script, reason) {
  slot.script = script;
  if (!slot.warnedStale) {
    slot.warnedStale = true;
    console.warn(`${label(slot.name)} changed, but its code never uses app.signal, app.cleanup or app.editorUI, so ClayJS cannot stop the old version. Reload to run the new code. To update in place, start with clay.start((app) => ...) and pass { signal: app.signal } to addEventListener.`);
  }
  emit({ name: slot.name, version: slot.current?.number ?? null, kind: "stale", reason });
}

function removed(slot) {
  const version = slot.current;
  slot.waiting = null;
  slot.next = null;
  if (!version.adopted) {
    stale(slot, null, "script-removed");
    return;
  }
  stop(version);
  slot.current = null;
  slot.script = null;
  emit({ name: slot.name, version: null, kind: "stopped", reason: "script-removed" });
}

function failedToRun(slot, fresh, error, reason = slot.nextReason ?? "code-changed") {
  slot.script = fresh;
  console.error(`${label(slot.name)}: the new code did not run, so the previous version keeps running.`, error);
  emit({ name: slot.name, version: slot.current.number, kind: "kept", reason, error: errorDetail(error) });
}

function trackGestures() {
  if (gestures) return gestures;
  gestures = { pointers: new Set(), composing: false, waiters: new Set() };
  const wake = () => setTimeout(() => { for (const w of [...gestures.waiters]) w(); }, 0);
  document.addEventListener("pointerdown", (e) => gestures.pointers.add(e.pointerId), true);
  for (const type of ["pointerup", "pointercancel"]) {
    document.addEventListener(type, (e) => { gestures.pointers.delete(e.pointerId); wake(); }, true);
  }
  document.addEventListener("compositionstart", () => { gestures.composing = true; }, true);
  document.addEventListener("compositionend", () => { gestures.composing = false; wake(); }, true);
  document.addEventListener("focusout", wake, true);
  // A pointer whose up event never comes (a right-click menu took it, or the window lost
  // focus mid-drag) must not hold every later swap for the longest wait.
  const lost = () => { gestures.pointers.clear(); wake(); };
  document.addEventListener("contextmenu", lost, true);
  window.addEventListener("blur", lost);
  return gestures;
}

function busy(version) {
  const g = trackGestures();
  return g.pointers.size > 0 || g.composing || !!focusedIn(version);
}

// Runs the swap now when nobody is mid-gesture in the old version's editor UI, or else
// when they finish, or after appVersionOptions.waitMs (then focus and value move to the
// control with the same id or name in the new version's editor UI). A newer change while waiting replaces the waiting one.
function whenQuiet(slot, run) {
  if (!busy(slot.current)) return run();
  if (slot.waiting) {
    slot.waiting.run = run;
    return;
  }
  const waiting = (slot.waiting = { run });
  const g = trackGestures();
  // removed() drops a waiting swap: its app is gone, so the wait ends with nothing to run.
  const go = () => {
    clearTimeout(timer);
    g.waiters.delete(check);
    if (slot.waiting !== waiting) return;
    slot.waiting = null;
    if (slot.current) paused(waiting.run);
  };
  const check = () => { if (slot.waiting !== waiting || !busy(slot.current)) go(); };
  const timer = setTimeout(go, appVersionOptions.waitMs);
  g.waiters.add(check);
}

function isDuplicate(slot, script) {
  if (script) return !!slot.script && (slot.script === script || slot.script.isConnected);
  return slot.current.moduleRuns >= moduleRuns;
}

function handle(call) {
  const { slot, fn, script } = call;
  if (!slot.current) return first(slot, fn, script);
  if (!call.reload && isDuplicate(slot, script)) {
    if (window.clay?.isEditMode) console.warn(`${label(slot.name)} was called again by another script, so the second call was ignored. Give each app its own name.`);
    return undefined;
  }
  const reason = call.reason ?? "code-changed";
  if (!slot.current.adopted) return stale(slot, script, reason);
  // A swap may wait for a quiet moment. Point the slot at its new script now, so a merge
  // during the wait sees the app's script on the page and does not stop the app.
  if (script) slot.script = script;
  whenQuiet(slot, () => swap(slot, fn, script, reason));
  return undefined;
}

function slotFor(name) {
  let slot = slots.get(name);
  if (!slot) slots.set(name, (slot = { name, memory: {}, count: 0, current: null, script: null, next: null, nextReason: null, swapTimes: [], waiting: null }));
  return slot;
}

/** clay.start, after boot. The bootstrap stub passes document.currentScript, read at call time. */
export function startCall(name, fn, script) {
  trackGestures();
  const call = { slot: slotFor(String(name)), fn, script: script ?? null, reload: false };
  // The reloaded copy of the app's file is calling: claim it now, while the script runs,
  // so an error the same file throws after this call does not count as a failed start.
  if (script && script === call.slot.next) {
    call.slot.next = null;
    call.reload = true;
    call.reason = call.slot.nextReason;
  }
  if (merge) {
    return new Promise((resolve, reject) => {
      call.settle = { resolve, reject };
      merge.calls.push(call);
    });
  }
  return Promise.resolve().then(() => (call.slot.current ? paused(() => handle(call)) : handle(call)));
}

/**
 * Point the bootstrap's clay.start straight at startCall. The loader's hand-off fetches this
 * module on the first call, but a call made while a merge or a reloaded file runs must be
 * claimed with no fetch in between, so both take the hand-off over first. Before
 * clay.ready there is no hand-off, and calls keep waiting in the bootstrap.
 */
export function takeStart(clay = window.clay) {
  if (clay?.__startCall && clay.__startCall !== startCall) {
    Object.defineProperty(clay, "__startCall", { value: startCall, configurable: true, writable: true });
  }
  return startCall;
}

/** Live sync calls this right before a merge runs, and settleMerge right after it applied. */
export function beginMerge() {
  takeStart();
  if (merge) settleMerge(null);
  const m = { calls: [], errors: [], failedLoads: new Map() };
  // Capture phase: a script that fails to load fires a non-bubbling error on itself. The
  // merge waits for every new external script to load or fail, so both land in here.
  m.onError = (e) => {
    if (e.target instanceof HTMLScriptElement) m.failedLoads.set(e.target, `could not load ${e.target.getAttribute("src")}`);
    else if (e.target === window || !e.target) m.errors.push(e.error ?? e.message);
  };
  m.onViolation = (e) => m.errors.push(`Content Security Policy blocked ${e.blockedURI || "an inline script"}`);
  window.addEventListener("error", m.onError, true);
  document.addEventListener("securitypolicyviolation", m.onViolation);
  merge = m;
}

/**
 * Called inside the merge's mutation pause once the merge applied (report from
 * mergeDocument, or null when the merge failed). New versions start here, then slots whose
 * script the merge replaced without a call, or removed, then apps the merge added.
 */
export function settleMerge(report) {
  const m = merge;
  if (!m) return;
  merge = null;
  window.removeEventListener("error", m.onError, true);
  document.removeEventListener("securitypolicyviolation", m.onViolation);
  const swapped = report?.scripts?.swapped ?? new Map();
  if (report?.scripts?.executed?.some(isModule)) moduleRuns++;
  const run = (call) => {
    try {
      call.settle.resolve(handle(call));
    } catch (err) {
      call.settle.reject(err);
    }
  };
  const answered = new Set();
  const firsts = [];
  for (const call of m.calls) {
    if (call.slot.current) {
      answered.add(call.slot);
      run(call);
    } else firsts.push(call);
  }
  // A merge that failed (no report) left the page half applied: a script it took out
  // says nothing about the app, which keeps running until a merge that completes.
  if (report) for (const slot of slots.values()) {
    if (answered.has(slot) || !slot.current || !slot.script || slot.script.isConnected || slot.next?.isConnected) continue;
    const fresh = swapped.get(slot.script);
    if (fresh && isModule(fresh)) slot.script = fresh;
    else if (fresh && m.failedLoads.has(fresh)) failedToRun(slot, fresh, m.failedLoads.get(fresh));
    else if (fresh && m.errors.length) failedToRun(slot, fresh, m.errors[0]);
    else removed(slot);
  }
  for (const call of firsts) run(call);
}

/** Whether el is the script of a running app that used app, so reloading it swaps the app. */
export function ownsAdoptedScript(el) {
  for (const slot of slots.values()) if (slot.script === el && slot.current?.adopted) return true;
  return false;
}

/**
 * A new copy of an app's external script is loading because its file changed
 * (sync/file-change.js). Its clay.start call is the app's next version. (A merge that
 * changes the tag needs none of this: the merge waits for the new script to load.) If it fails to load, or throws before calling clay.start, the running version
 * stays; if it runs without calling clay.start, the app's code is gone and the app stops.
 */
export function expectScript(old, fresh, reason) {
  takeStart();
  const owners = [...slots.values()].filter((slot) => slot.script === old && slot.current);
  for (const slot of owners) {
    slot.next = fresh;
    slot.nextReason = reason;
  }
  if (!owners.length) return;
  const src = fresh.src;
  const settle = (outcome) => {
    window.removeEventListener("error", onRunError);
    fresh.removeEventListener("load", onLoad);
    fresh.removeEventListener("error", onLoadError);
    for (const slot of owners) {
      if (slot.next !== fresh || !slot.current) continue;
      slot.next = null;
      paused(() => outcome(slot));
    }
  };
  const onRunError = (event) => {
    if (event.filename === src) settle((slot) => failedToRun(slot, fresh, event.error ?? event.message));
  };
  const onLoad = () => settle((slot) => {
    slot.script = fresh;
    removed(slot);
  });
  const onLoadError = () => settle((slot) => failedToRun(slot, fresh, `could not load ${fresh.getAttribute("clay-authored-url") ?? fresh.getAttribute("src")}`));
  window.addEventListener("error", onRunError);
  fresh.addEventListener("load", onLoad, { once: true });
  fresh.addEventListener("error", onLoadError, { once: true });
}

/** For tests: forget every slot. */
export function resetAppVersions() {
  for (const slot of slots.values()) stop(slot.current);
  slots.clear();
  merge = null;
  moduleRuns = 0;
}
