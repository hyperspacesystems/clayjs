import { jest } from "@jest/globals";

/**
 * A blocks page booted through the real loader in Edit, for the image and phone bar
 * tests. `fetch` is a stub that never leaves the process; the loader, the plugins and
 * the undo history are real. A test file calls `cleanup()` after each test.
 */

const SLOT = "/page.html";

export const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};
export const rest = async () => {
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 20));
};

function response({ ok = true, status = 200, body = "" } = {}) {
  return { ok, status, statusText: ok ? "OK" : "Not Found", headers: { get: () => null }, text: async () => body, json: async () => JSON.parse(body || "{}") };
}

// Each boot loads fresh module copies, so the last boot's sessions are ended after each
// test: a blocks session left listening on the document would act on the next page.
const booted = [];
export async function cleanup() {
  if (booted.length === 0) return;
  for (const path of ["../../../src/plugins/blocks.js", "../../../src/plugins/richclay.js", "../../../src/plugins/sortable.js"]) (await (await import(path)).ready)?.dispose();
  for (const clay of booted.splice(0)) clay?.undo?.stop?.();
}

export async function boot(body) {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  for (const name of Array.from(document.documentElement.attributes, (a) => a.name)) document.documentElement.removeAttribute(name);
  window.history.replaceState({}, "", `${SLOT}?editmode=true`);
  document.head.innerHTML = "";
  document.body.innerHTML = body;
  window.fetch = async (input, options = {}) => {
    const method = options?.method || "GET";
    if (method === "HEAD") return response();
    if (method === "POST") return response({ body: JSON.stringify({ msg: "Saved" }) });
    if (String(input).includes("/_/meta")) return response({ body: JSON.stringify({ spec: 1, extensions: [], document: {} }) });
    return response({ ok: false, status: 404 });
  };
  window.scrollTo = () => {};
  window.clay = {};
  const { boot: run } = await import("../../../src/loader.js");
  await new Promise((resolve) => run(null, new URLSearchParams(""), resolve));
  await settle();
  booted.push(window.clay);
  return window.clay;
}

// A phone: `(pointer: coarse)` matches until the returned function puts the old
// matchMedia back. Set before boot, because the overlay sizes its controls once.
export function coarsePointer() {
  const had = Object.prototype.hasOwnProperty.call(window, "matchMedia");
  const real = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === "(pointer: coarse)", media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  return () => {
    if (had) window.matchMedia = real;
    else delete window.matchMedia;
  };
}

export const main = () => document.querySelector("main");
export const labels = (clay) => clay.undo.history.map((entry) => entry.label);
export const active = () => [...main().querySelectorAll('[data-richclay-active="true"]')];
export const ui = () => document.querySelector('clay-editor-ui[data-clay-ui="blocks"]').shadowRoot;

export async function press(el, pointerType = "mouse") {
  const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  el.dispatchEvent(event);
  await rest();
}

export function caret(node, offset) {
  const selection = document.getSelection();
  selection.removeAllRanges();
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  selection.addRange(range);
}

export async function key(el, name, init = {}) {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(event);
  await rest();
  return event;
}
