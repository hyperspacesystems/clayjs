import { jest } from "@jest/globals";
import * as realVendor from "../../src/vendor/hyper-morph.vendor.js";

/**
 * Mode 2: the ⌘J composer aimed at a live Claude Code or Antigravity session.
 *
 * A host that advertises `sessions` on its ai-edit helper lets the composer ask for the
 * page's sessions, and a turn sent to one leaves the page editable and live-sync
 * morphable while the session works. Every request the plugin makes goes through the
 * wire, so the stub here answers `list-sessions` from a fixture and hands back a turn
 * handle whose `done` these tests settle by hand.
 */

const fakeWire = { helpers: jest.fn(), send: jest.fn() };
jest.unstable_mockModule("../../src/plugins/wire.js", () => ({ default: fakeWire, wire: fakeWire }));

const morphCalls = [];
const vendorMock = { ...realVendor };
vendorMock.HyperMorph = { ...realVendor.HyperMorph };
vendorMock.HyperMorph.morph = (...args) => {
  morphCalls.push(args);
  return realVendor.HyperMorph.morph(...args);
};
vendorMock.morph = vendorMock.HyperMorph.morph;
vendorMock.default = vendorMock.HyperMorph;
jest.unstable_mockModule("../../src/vendor/hyper-morph.vendor.js", () => vendorMock);

window.clayEditMode = true;

const save = jest.fn();
const order = [];
const sent = [];

let listResult = { enabled: true, bound: null, sessions: [] };

function makeHandle() {
  let settle;
  const done = new Promise((resolve) => { settle = resolve; });
  return { done, cancel: jest.fn(), settle };
}

const PAGE = '<section data-edit-id="hero"><h1>Old heading</h1><p>Old paragraph</p></section>';

const panel = () => document.querySelector('[data-clay-ai-edit="panel"]');
const part = (name) => panel()?.querySelector(`[data-clay-ai-edit-part="${name}"]`);
const pill = () => part("target");
const menu = () => part("target-menu");
const bar = () => document.querySelector('[data-clay-ai-edit="status-bar"]');
const barShown = () => !!bar() && !bar().hidden;
const barStatus = () => bar().querySelector('[data-clay-ai-edit-part="bar-status"]');
const barButton = (name) => bar().querySelector(`[data-clay-ai-edit-part="bar-${name}"]`);
const option = (text) => [...menu().querySelectorAll('[data-clay-ai-edit-part="target-option-pick"]')]
  .find((b) => b.textContent.trim() === text);

const flush = async () => { for (let i = 0; i < 64; i++) await Promise.resolve(); };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

let aiEdit = null;
let Mutation = null;
let savesHeld = null;
let pauseSpy = null;

function mountPage(html = PAGE) {
  document.querySelectorAll("[data-edit-id]").forEach((el) => el.remove());
  document.body.insertAdjacentHTML("afterbegin", html);
  return document.querySelector("[data-edit-id]");
}

function openOnSection(html) {
  const section = mountPage(html);
  section.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  return section;
}

async function openPanel() {
  openOnSection();
  await flush();
}

// A target chosen by hand stays chosen for the tab, so a test that cares which session
// a turn goes to says so.
async function chooseTarget(text) {
  pill().click();
  option(text).click();
  await flush();
}

async function sendTurn(comment) {
  panel().querySelector("textarea").value = comment;
  part("send").click();
  await tick();
  await flush();
}

// The last turn the composer sent, with the handle it is waiting on.
const lastTurn = () => sent.filter((entry) => entry.payload.op === "session-turn").pop();

beforeAll(async () => {
  window.clay = window.clay || {};
  window.clay.save = save;
  // Both modules read the edit-mode ladder at their own evaluation, so they load after
  // the global above turns edit mode on.
  ({ default: Mutation } = await import("../../src/lib/mutation.js"));
  ({ savesHeld } = await import("../../src/core/save.js"));
  fakeWire.helpers.mockResolvedValue([{ name: "ai-edit", state: "ready" }]);
  ({ aiEdit } = await import("../../src/plugins/ai-edit.js"));
  await (await import("../../src/sync/merge-engine.js")).mergeEngine();
  await aiEdit.init();
  await flush();
});

beforeEach(() => {
  jest.restoreAllMocks();
  vendorMock.HyperMorph.morph = (...args) => {
    morphCalls.push(args);
    return realVendor.HyperMorph.morph(...args);
  };
  vendorMock.morph = vendorMock.HyperMorph.morph;
  morphCalls.length = 0;
  order.length = 0;
  sent.length = 0;
  pauseSpy = jest.spyOn(Mutation, "pause");
  save.mockReset();
  save.mockImplementation(async () => {
    order.push("save");
    return { ok: true, msg: "saved", msgType: "success" };
  });
  fakeWire.helpers.mockResolvedValue([{ name: "ai-edit", state: "ready" }]);
  listResult = { enabled: true, bound: null, sessions: [] };
  fakeWire.send.mockReset();
  fakeWire.send.mockImplementation((payload, opts) => {
    const handle = makeHandle();
    sent.push({ payload, opts, handle });
    if (payload.op === "list-sessions") {
      handle.settle({ state: "done", result: listResult });
    } else {
      order.push("send");
    }
    return handle;
  });
  window.getSelection().removeAllRanges();
});

afterEach(async () => {
  if (barShown()) {
    if (!barButton("stop").hidden) barButton("stop").click();
    else if (!barButton("keep").hidden) barButton("keep").click();
    else if (!barButton("revert").hidden) barButton("revert").click();
    else if (!barButton("close").hidden) barButton("close").click();
  }
  // A bar with no control of its own (Restoring previous version) ends the way the page
  // ends it: the target it was describing goes away.
  document.querySelectorAll("[data-edit-id]").forEach((el) => el.remove());
  await flush();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  await flush();
});

describe("a host that does not advertise live sessions", () => {
  test("opens the composer with no target pill and no session list on the wire", async () => {
    await openPanel();

    expect(panel().hidden).toBe(false);
    expect(pill().hidden).toBe(true);
    expect(sent).toEqual([]);
    expect(fakeWire.send).not.toHaveBeenCalled();
  });

  test("an empty list leaves the composer exactly as it was", async () => {
    fakeWire.helpers.mockResolvedValue([{ name: "ai-edit", state: "ready", sessions: true }]);
    listResult = { enabled: true, bound: null, sessions: [] };
    await openPanel();

    expect(sent.map((entry) => entry.payload.op)).toEqual(["list-sessions"]);
    expect(pill().hidden).toBe(true);
  });
});

describe("with live sessions advertised", () => {
  beforeEach(() => {
    fakeWire.helpers.mockResolvedValue([{ name: "ai-edit", state: "ready", sessions: true }]);
  });

  test("a bound file starts on its own session and can be switched to Quick edit", async () => {
    const bound = { handle: "s_a1", kind: "claude", label: "clayjs", folder: "clayjs", live: true, busy: false };
    listResult = { enabled: true, bound, sessions: [bound] };
    await openPanel();

    expect(pill().hidden).toBe(false);
    expect(pill().textContent).toBe("Session: clayjs");

    pill().click();
    expect(menu().hidden).toBe(false);
    expect(menu().textContent).toContain("Quick edit");
    expect(menu().textContent).toContain("Edit once without a live session");
    expect(menu().textContent).toContain("Live sessions");
    expect(menu().textContent).toContain("Claude Code");

    option("Quick edit").click();
    expect(menu().hidden).toBe(true);
    expect(pill().textContent).toBe("Quick edit");

    // The choice was the person's, so re-opening does not snap back to the bound session.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    await openPanel();
    expect(pill().textContent).toBe("Quick edit");
  });

  test("an unbound file starts on Quick edit and picks a live session from the dropdown", async () => {
    listResult = {
      enabled: true,
      bound: null,
      sessions: [{ handle: "s_b2", kind: "agy", label: "design notes", folder: "notes", busy: true }],
    };
    await openPanel();

    expect(pill().hidden).toBe(false);
    expect(pill().textContent).toBe("Quick edit");
    expect(menu().hidden).toBe(true);

    pill().click();
    expect(menu().hidden).toBe(false);
    expect(menu().textContent).toContain("Antigravity");
    expect(menu().textContent).toContain("notes");
    expect(menu().textContent).toContain("Busy");

    option("design notes").click();
    expect(pill().textContent).toBe("Session: design notes");
  });

  test("a turn saves first, keeps the page editable, survives a live-sync replacement and lands Keep and Undo", async () => {
    const bound = { handle: "s_c3", kind: "claude", label: "clayjs", folder: "clayjs", live: true, busy: false };
    listResult = { enabled: true, bound, sessions: [] };
    await openPanel();
    await chooseTarget("clayjs");
    expect(pill().textContent).toBe("Session: clayjs");
    expect(savesHeld()).toBe(false);

    await sendTurn("tighten this");

    expect(order).toEqual(["save", "send"]);
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(savesHeld()).toBe(false);

    const turn = lastTurn();
    expect(turn.payload.op).toBe("session-turn");
    expect(turn.payload.sessionHandle).toBe("s_c3");
    expect(turn.payload.comment).toBe("tighten this");
    expect(turn.payload.editId).toBe("hero");
    expect(turn.payload.tag).toBe("section");
    expect(turn.payload.elementHTML).toBe(PAGE);
    expect(turn.payload.contextRefs).toEqual([]);
    expect(turn.opts.helper).toBe("ai-edit");

    expect(barShown()).toBe(true);
    expect(barStatus().textContent).toBe("Sending to clayjs");
    expect(barButton("stop").hidden).toBe(false);
    expect(barButton("stop").textContent).toBe("Dismiss");
    expect(barButton("keep").hidden).toBe(true);

    // Live-sync replaces the element the turn was opened on while the session works.
    document.querySelector("[data-edit-id]").outerHTML = PAGE.replace("Old heading", "Changed elsewhere");
    await tick();
    await flush();

    expect(barShown()).toBe(true);
    expect(barStatus().textContent).toBe("Sending to clayjs");
    expect(turn.handle.cancel).not.toHaveBeenCalled();
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(savesHeld()).toBe(false);

    turn.handle.settle({ state: "done", result: { mode: "session", turnId: "t-1", target: "Claude Code", undoAvailable: true } });
    await flush();

    expect(barStatus().textContent).toBe("Updated by Claude Code");
    expect(barButton("keep").hidden).toBe(false);
    expect(barButton("revert").hidden).toBe(false);
    expect(barButton("revert").textContent).toBe("Undo");
    expect(barButton("stop").hidden).toBe(true);
    // Mode 2 never previews: nothing was morphed, so there is nothing to rewind.
    expect(morphCalls.length).toBe(0);
  });

  test("a finished turn reports its note, and a host with no copy of the file hides Undo", async () => {
    listResult = { enabled: true, bound: { handle: "s_d4", kind: "claude", label: "clayjs" }, sessions: [] };
    await openPanel();
    await chooseTarget("clayjs");
    await sendTurn("tighten this");

    lastTurn().handle.settle({ state: "done", result: { mode: "session", target: "clayjs", note: "2 files", undoAvailable: false } });
    await flush();

    expect(barStatus().textContent).toBe("Updated by clayjs · 2 files");
    expect(barButton("revert").hidden).toBe(true);
    expect(barButton("keep").hidden).toBe(false);
  });

  test("Undo asks the host for the previous version and says what happened", async () => {
    listResult = { enabled: true, bound: { handle: "s_e5", kind: "claude", label: "clayjs" }, sessions: [] };
    await openPanel();
    await chooseTarget("clayjs");
    await sendTurn("tighten this");
    lastTurn().handle.settle({ state: "done", result: { mode: "session", turnId: "t-9", undoAvailable: true } });
    await flush();

    barButton("revert").click();
    await flush();

    const undo = sent.filter((entry) => entry.payload.op === "undo-turn").pop();
    expect(undo.payload).toEqual({ op: "undo-turn", turnId: "t-9" });
    expect(undo.opts.helper).toBe("ai-edit");
    expect(barStatus().textContent).toBe("Restoring previous version");

    undo.handle.settle({ state: "done", result: { ok: true } });
    await flush();

    expect(barStatus().textContent).toBe("Restored previous version");
    expect(morphCalls.length).toBe(0);

    // The bar has nothing left to ask once the file is back.
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(barShown()).toBe(false);
  });

  test("Dismiss cancels the turn on the wire and never touches the page", async () => {
    listResult = { enabled: true, bound: { handle: "s_f6", kind: "claude", label: "clayjs" }, sessions: [] };
    await openPanel();
    await chooseTarget("clayjs");
    await sendTurn("tighten this");
    const turn = lastTurn();
    const before = document.querySelector("[data-edit-id]").outerHTML;

    barButton("stop").click();
    await flush();

    expect(turn.handle.cancel).toHaveBeenCalled();
    expect(barShown()).toBe(false);
    expect(document.querySelector("[data-edit-id]").outerHTML).toBe(before);
    expect(morphCalls.length).toBe(0);
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(savesHeld()).toBe(false);
  });

  // Guards: Mode 2 turns work on a clean page where clay.save() skips with
  // "No changes to save", while a real save error still blocks sending stale bytes.
  // Bug that fails it: rejecting any { ok: false } including msgType: "skipped".
  test("a clean page whose save is skipped still sends the turn, and a save error blocks it", async () => {
    const bound = { handle: "s_g7", kind: "claude", label: "clayjs", folder: "clayjs", live: true, busy: false };
    listResult = { enabled: true, bound, sessions: [bound] };
    save.mockImplementation(async () => {
      order.push("save");
      return { ok: false, msg: "No changes to save", msgType: "skipped" };
    });
    await openPanel();
    await chooseTarget("clayjs");
    await sendTurn("add footer");

    expect(order).toEqual(["save", "send"]);
    expect(lastTurn()?.payload.op).toBe("session-turn");
    expect(barStatus().textContent).toBe("Sending to clayjs");
    barButton("stop").click();
    await flush();

    // Real save error stops the turn before wire.send runs.
    order.length = 0;
    sent.length = 0;
    save.mockImplementation(async () => {
      order.push("save");
      return { ok: false, msg: "Disk full", msgType: "error" };
    });
    await openPanel();
    await chooseTarget("clayjs");
    await sendTurn("add footer");

    expect(order).toEqual(["save"]);
    expect(lastTurn()).toBeUndefined();
    expect(barStatus().textContent).toContain("Disk full");
  });

  // Guards: turning sessions off (or a previously picked session vanishing) resets
  // the selected target so pressing Send never targets a hidden or dead handle.
  // Bug that fails it: returning early from refreshSessions without clearing selectedTarget.
  test("disabling sessions or losing a picked session clears selectedTarget back to Quick edit", async () => {
    const s1 = { handle: "s_h8", kind: "claude", label: "clayjs", folder: "clayjs", live: true, busy: false };
    listResult = { enabled: true, bound: null, sessions: [s1] };
    await openPanel();
    await chooseTarget("clayjs");
    expect(pill().textContent).toBe("Session: clayjs");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();

    // Host turns agent sessions off (no longer advertises sessions: true).
    fakeWire.helpers.mockResolvedValue([{ name: "ai-edit", state: "ready" }]);
    await openPanel();
    expect(pill().hidden).toBe(true);

    await sendTurn("quick one-shot");
    expect(lastTurn()).toBeUndefined();
    const lastSent = sent[sent.length - 1];
    expect(lastSent?.payload.op).toBeUndefined();
    expect(lastSent?.payload.comment).toBe("quick one-shot");
  });

  // Guards: Escape on the session-updated bar keeps the landed edit and closes the bar.
  // Bug that fails it: Escape ignoring barMode === "session-updated".
  test("Escape on the updated bar keeps and closes cleanly", async () => {
    const bound = { handle: "s_i9", kind: "claude", label: "clayjs", folder: "clayjs", live: true, busy: false };
    listResult = { enabled: true, bound, sessions: [bound] };
    await openPanel();
    await chooseTarget("clayjs");
    await sendTurn("polish heading");
    lastTurn().handle.settle({ state: "done", result: { mode: "session", turnId: "t-esc", undoAvailable: true } });
    await flush();
    expect(barShown()).toBe(true);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    expect(barShown()).toBe(false);
  });

  // Guards: Carbon B3 — turning one-shot AI editing off (helper state "unavailable")
  // still lets a linked HTML file send Mode 2 turns when agent sessions are on.
  test("one-shot AI editing off still enables live-session turns when sessions are available", async () => {
    const bound = { handle: "s_off1", kind: "claude", label: "clayjs", folder: "clayjs", live: true, busy: false };
    fakeWire.helpers.mockResolvedValue([{ name: "ai-edit", state: "unavailable", sessions: true }]);
    listResult = { enabled: true, bound, sessions: [bound] };
    await openPanel();

    expect(panel().querySelector("textarea").disabled).toBe(false);
    expect(part("send").hidden).toBe(false);
    expect(pill().hidden).toBe(false);
    expect(pill().textContent).toBe("Session: clayjs");
    expect(pill().getAttribute("aria-haspopup")).toBe("true");
    expect(pill().getAttribute("aria-expanded")).toBe("false");

    pill().click();
    expect(pill().getAttribute("aria-expanded")).toBe("true");
    expect(option("Quick edit")).toBeUndefined();
    // Clicking the metadata line picks the row too.
    menu().querySelector('[data-clay-ai-edit-part="target-option-meta"]').click();
    expect(pill().getAttribute("aria-expanded")).toBe("false");

    await sendTurn("update footer");
    expect(lastTurn()?.payload.op).toBe("session-turn");
    expect(lastTurn()?.payload.sessionHandle).toBe("s_off1");
  });

  // Guards: Carbon B1.3 — hitting Send before openPanel's list-sessions settles
  // awaits the refresh and sends to the bound session instead of racing to Quick edit.
  test("a fast submit awaits the in-flight session refresh on a bound file", async () => {
    const bound = { handle: "s_fast1", kind: "claude", label: "fast", folder: "fast", live: true, busy: false };
    let resolveList;
    fakeWire.send.mockImplementation((payload, opts) => {
      const handle = makeHandle();
      sent.push({ payload, opts, handle });
      if (payload.op === "list-sessions") {
        resolveList = () => handle.settle({ state: "done", result: { enabled: true, bound, sessions: [bound] } });
      } else {
        order.push("send");
      }
      return handle;
    });

    openOnSection();
    await flush();
    // list-sessions is still pending when the user types and clicks Send.
    panel().querySelector("textarea").value = "quick fix";
    part("send").click();
    await flush();
    expect(lastTurn()).toBeUndefined();

    resolveList();
    await tick();
    await flush();
    expect(lastTurn()?.payload.op).toBe("session-turn");
    expect(lastTurn()?.payload.sessionHandle).toBe("s_fast1");
  });
});
