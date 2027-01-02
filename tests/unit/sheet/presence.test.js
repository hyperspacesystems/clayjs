/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/sheet.html"}
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

// Sheet presence: this tab publishes where its cursor is as a grid target (ids, never
// what is typed), and draws every coworker's cursor on the shown tab in their colour
// with their name, inside the overlays' shadow root so no name reaches the file.

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const frame = () =>
  new Promise((resolve) => {
    if (typeof window.requestAnimationFrame !== "function") {
      setTimeout(resolve, 0);
      return;
    }
    window.requestAnimationFrame(() => setTimeout(resolve, 0));
  });

const BOOK = () => `<main sap plugins="grid"><div id="scroller" style="position:relative;overflow:auto"><div items="sheets" sheet-workbook>
<section item data-id="s1" data-pos="V"><h2 bind="name">Budget</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"><col data-id="c3" data-pos="t"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="3">3</td><td n v="30">30</td><td></td></tr>
<tr data-id="r2" data-pos="l"><td n v="4">4</td><td n v="8">8</td><td n v="9">9</td></tr>
<tr data-id="r3" data-pos="t"><td>Note</td><td></td><td></td></tr>
</tbody></table></section>
<section item data-id="s2" data-pos="l"><h2 bind="name">Totals</h2><table grid><colgroup><col data-id="c1" data-pos="V"><col data-id="c2" data-pos="l"></colgroup>
<tbody>
<tr data-id="r1" data-pos="V"><td n v="6">6</td><td></td></tr>
</tbody></table></section>
<script type="application/json" sheet-commit>{"rev":1}</script>
</div></div></main>`;

const GRID_HOST = { spec: 1, extensions: ["grid-awareness-v1"] };

function installAdoptedStyleSheets() {
  let adopted = [];
  window.CSSStyleSheet = class {
    replaceSync(text) {
      this.text = text;
    }
  };
  Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, get: () => adopted, set: (next) => { adopted = next; } });
}

async function start({ meta = GRID_HOST, clock } = {}) {
  jest.resetModules();
  window.sessionStorage.clear();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  window.clay = { ready: new Promise(() => {}) };
  document.head.innerHTML = "";
  document.body.innerHTML = BOOK();
  installAdoptedStyleSheets();

  const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
  window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
  const { startShell } = await import("../../../src/sheet/shell.js");
  const { ownWorkbooks } = await import("../../../src/sheet/workbook.js");
  await import("../../helpers/sheet-parts.js");
  const { startInterface } = await import("../../../src/sheet/interface.js");
  const { startGridPresence } = await import("../../../src/sheet/presence.js");
  const { PresenceStore } = await import("../../../src/sync/presence-store.js");
  const { personColor } = await import("../../../src/lib/person-face.js");

  let ui = null;
  const shell = startShell({ windowOptions: { schedule: (fn) => fn() } });
  const books = ownWorkbooks({ onRebuild: () => { shell.restart(); ui?.restart(); } });
  await books.ready;
  Sap.mount();
  await turn();

  const root = document.querySelector("[sheet-workbook]");
  ui = startInterface({ shell, platform: "MacIntel" });
  const inst = ui.of(root);
  const store = new PresenceStore();
  const published = [];
  const setTarget = store.setTarget.bind(store);
  store.setTarget = (target) => {
    const ok = setTarget(target);
    published.push({ target, ok });
    return ok;
  };
  const presence = await startGridPresence({ ui, first: () => root, store, meta, clock });
  await frame();
  return { root, ui, inst, store, published, presence, personColor };
}

const marks = (inst) => [...inst.overlays.root.querySelectorAll(".sheet-presence-box")];
const lastTarget = (published) => published.at(-1)?.target;
const cursor = (id, tab, anchor, head = anchor, edit = false) => ({
  id: `sess-${id}`, you: false, n: 1, editing: { kind: "grid", v: 1, tab, anchor, head, ...(edit ? { edit: true } : {}) },
});

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  window.Sap?.unmount?.();
  delete window.CSSStyleSheet;
  delete document.adoptedStyleSheets;
  delete window.Sap;
  delete window.clay;
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  jest.restoreAllMocks();
});

// Bug: the sheet never told the store where its cursor is, or told it once and never again, so a
// coworker saw the cursor stuck on A1 while the person moved around.
test("the cursor is published as a grid target by ids, follows the selection and marks an open editor", async () => {
  const { inst, published } = await start();

  expect(lastTarget(published)).toEqual({ kind: "grid", v: 1, tab: "s1", anchor: ["r1", "c1"], head: ["r1", "c1"] });
  expect(published.every((entry) => entry.ok)).toBe(true);

  const textarea = inst.editor.textarea;
  textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, composed: true, cancelable: true }));
  textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, composed: true, cancelable: true }));
  await frame();
  expect(lastTarget(published)).toEqual({ kind: "grid", v: 1, tab: "s1", anchor: ["r1", "c2"], head: ["r2", "c2"] });

  textarea.focus();
  textarea.value = "secret draft";
  textarea.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  await frame();
  expect(inst.editor.editing).toBe(true);
  expect(lastTarget(published)).toMatchObject({ kind: "grid", tab: "s1", edit: true });
  expect(JSON.stringify(published)).not.toContain("secret draft");
});

// Bug: a coworker's cursor was not drawn, was drawn on every tab, drew this tab's own session, or
// put a name into the light DOM where a save or a snapshot could carry it.
test("a coworker's cursor on the shown tab is drawn in their colour with their name, and nothing else is", async () => {
  const { inst, store, root, personColor } = await start();

  store.receive({
    people: [
      { id: "p-ann", name: "Ann", you: false, canEdit: true, sessions: [cursor("ann", "s1", ["r2", "c2"], ["r3", "c3"])] },
      { id: "p-bo", name: "Bo", you: false, canEdit: true, sessions: [cursor("bo", "s2", ["r1", "c1"])] },
      { id: "p-me", name: "Me", you: true, canEdit: true, sessions: [{ ...cursor("me", "s1", ["r1", "c1"]), you: true }] },
    ],
    anonymous: 0,
  });

  const drawn = marks(inst);
  expect(drawn).toHaveLength(1);
  expect(drawn[0].textContent).toBe("Ann");
  expect(drawn[0].style.getPropertyValue("--sheet-presence-color")).toBe(personColor("p-ann"));
  expect(drawn[0].getAttribute("data-editing")).toBe("false");
  expect(root.outerHTML).not.toContain("Ann");
  expect(document.body.innerHTML).not.toContain("Ann");
});

// Bug: a coworker on a hidden row was drawn as a 4 px line with a name flag between two visible rows.
test("a coworker's cursor on a hidden row or column is not drawn", async () => {
  const { inst, store, root } = await start();
  root.querySelector('tr[data-id="r2"]').hidden = true;
  root.querySelector('col[data-id="c3"]').hidden = true;

  store.receive({
    people: [
      { id: "p-ann", name: "Ann", you: false, canEdit: true, sessions: [cursor("ann", "s1", ["r2", "c1"])] },
      { id: "p-bo", name: "Bo", you: false, canEdit: true, sessions: [cursor("bo", "s1", ["r1", "c3"])] },
      { id: "p-cy", name: "Cy", you: false, canEdit: true, sessions: [cursor("cy", "s1", ["r3", "c1"])] },
    ],
    anonymous: 0,
  });

  expect(marks(inst).map((el) => el.textContent)).toEqual(["Cy"]);
});

// Bug: a cursor on a row this tab has not received yet was drawn on row 1, and a crowded sheet drew
// a box per session without bound.
test("a cursor on an unknown row is skipped, an editing cursor is marked, and at most eight are drawn", async () => {
  const { inst, store } = await start();
  const sessions = [cursor("ghost", "s1", ["r99", "c1"])];
  for (let i = 0; i < 10; i++) sessions.push(cursor(`p${i}`, "s1", ["r2", "c2"], ["r2", "c2"], i === 0));

  store.receive({ people: [{ id: "p-team", name: "Team", you: false, canEdit: true, sessions }], anonymous: 0 });

  const drawn = marks(inst);
  expect(drawn).toHaveLength(8);
  expect(drawn[0].getAttribute("data-editing")).toBe("true");
});

// Bug: a host that does not carry grid targets got a cursor anyway, which the relay refuses on
// every move.
test("a host without grid awareness gets no presence at all", async () => {
  const { published, presence } = await start({ meta: { spec: 1, extensions: ["presence", "presence-editing"] } });

  expect(presence).toBeNull();
  expect(published).toEqual([]);
});

// Bug: the sheet plugin mounted the interface but never started presence, so no cursor left the tab.
test("the sheet plugin starts presence on a host that announces grid awareness", async () => {
  jest.resetModules();
  if (window.__clayMutation?._observer) window.__clayMutation._observer.disconnect();
  delete window.__clayMutation;
  delete window.Sap;
  delete window.sapPlugins;
  window.clay = { ready: Promise.resolve() };
  document.head.innerHTML = "";
  document.body.innerHTML = BOOK();
  installAdoptedStyleSheets();
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(GRID_HOST) }));
  try {
    const Sap = (await import("../../../src/vendor/sap-core.vendor.js")).default;
    window.clay.region = (await import("../../../src/lib/region-policy.js")).regionShape;
    const { presence } = await import("../../../src/sync/presence-store.js");
    const published = [];
    const setTarget = presence.setTarget.bind(presence);
    presence.setTarget = (target) => {
      published.push(target);
      return setTarget(target);
    };

    await import("../../helpers/sheet-parts.js");

    const { ready } = await import("../../../src/sheet/sheet.js");
    await ready;
    Sap.mount();
    for (let i = 0; i < 6 && !published.length; i++) await frame();

    expect(published[0]).toEqual({ kind: "grid", v: 1, tab: "s1", anchor: ["r1", "c1"], head: ["r1", "c1"] });
  } finally {
    delete global.fetch;
  }
});

// Bug: every coworker's name flag stayed up and covered the cells under it, or a flag never came
// back when the person pointed at the cursor.
test("a name flag shows for 2 seconds after a coworker moves and again while the pointer is over their cursor", async () => {
  let now = 1000;
  const { inst, store, presence } = await start({ clock: () => now });
  const ann = (anchor) => ({ people: [{ id: "p-ann", name: "Ann", you: false, canEdit: true, sessions: [cursor("ann", "s1", anchor)] }], anonymous: 0 });
  store.receive(ann(["r2", "c2"]));
  expect(marks(inst)[0].getAttribute("data-named")).toBe("true");

  now += 2500;
  presence.sync();
  expect(marks(inst)[0].getAttribute("data-named")).toBe("false");

  const box = inst.cellsBox("s1", ["r2", "c2"], ["r2", "c2"]);
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
  expect(marks(inst)[0].getAttribute("data-named")).toBe("true");
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: box.left + box.width * 3, clientY: box.top + box.height / 2 }));
  expect(marks(inst)[0].getAttribute("data-named")).toBe("false");

  store.receive(ann(["r3", "c2"]));
  expect(marks(inst)[0].getAttribute("data-named")).toBe("true");
  presence.dispose();
});

// Bug: in a crowded tab the eight marks drawn were the first eight to arrive, so the coworkers
// moving now had no cursor on screen.
test("with more than eight coworkers on a tab, the eight that moved last are drawn", async () => {
  let now = 1000;
  const { inst, store, presence } = await start({ clock: () => now });
  const crowd = (moved) => ({
    people: Array.from({ length: 10 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      you: false,
      canEdit: true,
      sessions: [cursor(`s${i}`, "s1", moved.includes(i) ? ["r3", "c3"] : ["r1", "c1"])],
    })),
    anonymous: 0,
  });
  store.receive(crowd([]));
  now += 100;
  store.receive(crowd([8, 9]));

  const names = marks(inst).map((el) => el.textContent);
  expect(names).toHaveLength(8);
  expect(names).toEqual(expect.arrayContaining(["P8", "P9"]));
  presence.dispose();
});

// Bug: a coworker on another tab left no trace, so nobody knew where they were working.
test("a tab where coworkers are shows a dot in each one's colour, up to three, and loses it when they leave", async () => {
  const { inst, store, presence, personColor } = await start();
  const tabButton = (id) => inst.chrome.tabStrip.querySelector(`[data-tab-id="${id}"]`);
  const dots = (id) => [...(tabButton(id).querySelector("[data-presence-dots]")?.children ?? [])];
  store.receive({
    people: [
      { id: "p-bo", name: "Bo", you: false, canEdit: true, sessions: [cursor("bo", "s2", ["r1", "c1"])] },
      ...["p-1", "p-2", "p-3"].map((id) => ({ id, name: id, you: false, canEdit: true, sessions: [cursor(id, "s2", ["r1", "c2"])] })),
    ],
    anonymous: 0,
  });

  expect(dots("s2")).toHaveLength(3);
  expect(dots("s2").every((dot) => dot.style.background !== "")).toBe(true);
  expect(dots("s1")).toHaveLength(0);

  store.receive({ people: [{ id: "p-bo", name: "Bo", you: false, canEdit: true, sessions: [cursor("bo", "s2", ["r1", "c1"])] }], anonymous: 0 });
  expect(dots("s2")).toHaveLength(1);
  const probe = document.createElement("i");
  probe.style.background = personColor("p-bo");
  expect(dots("s2")[0].style.background).toBe(probe.style.background);

  store.receive({ people: [], anonymous: 0 });
  expect(tabButton("s2").querySelector("[data-presence-dots]")).toBeNull();
  presence.dispose();
});

// Bug: on a phone, name flags and the cursor's tint covered the few cells that fit on screen.
test("at phone width a cursor is an outline only, and a tap on it shows the name", async () => {
  let now = 1000;
  const { inst, store, presence } = await start({ clock: () => now });
  // jsdom draws nothing and keeps no rules for this style, so the tint is the background that the
  // presence style's last rule matching the cursor gives it.
  const tint = (mark) => {
    let background = null;
    const css = inst.overlays.shadow.querySelector("style[data-sheet-presence]").textContent;
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const value = body.match(/(?:^|;)\s*background\s*:\s*([^;]+)/)?.[1].trim();
      if (value && mark.matches(selector.trim())) background = value;
    }
    return background;
  };
  inst.chrome.setLayout("narrow");
  store.receive({ people: [{ id: "p-ann", name: "Ann", you: false, canEdit: true, sessions: [cursor("ann", "s1", ["r2", "c2"])] }], anonymous: 0 });
  expect(marks(inst)[0].getAttribute("data-named")).toBe("false");
  expect(tint(marks(inst)[0])).toBe("none");
  inst.chrome.setLayout("wide");
  presence.sync();
  expect(tint(marks(inst)[0])).toContain("--sheet-presence-color");
  inst.chrome.setLayout("narrow");
  presence.sync();

  const box = inst.cellsBox("s1", ["r2", "c2"], ["r2", "c2"]);
  window.dispatchEvent(new MouseEvent("pointerdown", { clientX: box.left + 2, clientY: box.top + 2 }));
  expect(marks(inst)[0].getAttribute("data-named")).toBe("true");
  now += 2500;
  presence.sync();
  expect(marks(inst)[0].getAttribute("data-named")).toBe("false");
  presence.dispose();
});

// Bug: closing the sheet left its last cursor on every coworker's screen until the TTL ran out.
test("dispose clears the cursor, gives the target up and removes the marks", async () => {
  const { inst, store, published, presence } = await start();
  store.receive({ people: [{ id: "p-ann", name: "Ann", you: false, canEdit: true, sessions: [cursor("ann", "s1", ["r2", "c2"])] }], anonymous: 0 });
  expect(marks(inst)).toHaveLength(1);
  const release = jest.spyOn(store, "releaseTarget");

  presence.dispose();

  expect(lastTarget(published)).toBeNull();
  expect(release).toHaveBeenCalled();
  expect(marks(inst)).toHaveLength(0);
});
