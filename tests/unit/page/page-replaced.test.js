/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/notes.html"}
 */
import { jest } from "@jest/globals";
import { until } from "../../helpers/until.js";
import { $ } from "../helpers/editor-ui.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { buildPageValue, seedClientId } from "../../../src/page/ybind/migrate.js";
import { blocksFromYValue } from "../../../src/page/ybind/decode.js";
import { renderFromTags } from "../../../src/page/save-projection.js";
import { catchUpPage, outsideClient } from "../../../src/page/ybind/catch-up.js";
import { HyperMorph } from "../../../src/vendor/hyper-morph.vendor.js";
import { webcrypto } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { IDBFactory } from "fake-indexeddb";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true, writable: true });
globalThis.structuredClone ??= (value) => deserialize(serialize(value));

/**
 * A page tab whose page was replaced. A host keeps the page editor's merge state
 * beside the file and composes it back only while it still belongs to the article,
 * so a document with no page tag and a new article rev is a page this tab no
 * longer edits. It stops sending page edits and stops saving, with no notice: its
 * unsaved page goes to version history and the tab reloads onto the file. A tagless
 * document whose article rev is unchanged is an outside edit to something else and
 * is ignored, as today; a tag-bearing document is handled as today. A room that
 * answers the page store's frames with unknown-store is the same news. A host that
 * keeps one history across outside edits states the new page itself.
 */

const BLOCKS = [
  { id: "h", t: "heading", text: "Notes" },
  { id: "p", t: "paragraph", text: "Hello" },
];
const TAG_SEL = 'script[type="application/json"][merge="blockeditor"][clay~="live"]';
const TOOLS_SEL = 'script[type="application/json"][merge="blockeditor.tools"][clay~="live"]';
const clone = (v) => JSON.parse(JSON.stringify(v));
const flushAsync = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const poll = async (done, timeout = 500) => {
  const deadline = Date.now() + timeout;
  while (!done() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
};

const pageHtml = (value = seedValue(BLOCKS)) => {
  const { html, rev } = renderFromTags([JSON.stringify(value)]);
  return `<article data-blockeditor="1" data-rev="${rev}">${html}</article>`;
};
const tagHtml = (value, { name = "blockeditor" } = {}) =>
  `<script type="application/json" merge="${name}" clay="live">${JSON.stringify(value)}</script>`;
const revOf = (html) => new DOMParser().parseFromString(html, "text/html").querySelector("article[data-blockeditor]").getAttribute("data-rev");
const docOf = (head, body) => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const outsideEdit = (rev, text) =>
  docOf("", `<article data-blockeditor="1" data-rev="${rev}"><h1 data-id="h">Notes</h1><p data-id="p">${text}</p></article>`);
const blockStart = (view, id) => {
  let pos = null;
  view.state.doc.forEach((node, offset) => {
    if (node.attrs.id === id) pos = offset + 1;
  });
  return pos;
};
const textEnd = (view, id) => blockStart(view, id) + view.state.doc.nodeAt(blockStart(view, id) - 1).content.size;
const replaceText = (view, id, from, to, text) => {
  const start = blockStart(view, id);
  view.dispatch(view.state.tr.insertText(text, start + from, start + to));
};

const toastText = () => $("[data-clay-toast]", "toasts")?.textContent ?? "";
const toastActions = () => [...($("[data-clay-toast]", "toasts")?.querySelectorAll("button") ?? [])]
  .filter((b) => b.textContent).map((b) => b.textContent);
// The toast stack arrives on the first toast, so a notice is waited for rather than
// assumed to be in the same tick.
const waitForToast = (fragment = "") => until(() => toastText().includes(fragment), { what: `toast "${fragment}"` });

const syncFromDisk = async (html) => {
  let adopted = 0;
  const onAdopted = () => { adopted += 1; };
  document.addEventListener("clay:blockeditor-adopted", onAdopted);
  try {
    document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk", html } }));
    await poll(() => adopted > 0);
    await flushAsync();
    return adopted;
  } finally {
    document.removeEventListener("clay:blockeditor-adopted", onAdopted);
  }
};

const roomState = (room) => ({
  epoch: room.epoch, seq: room.seq, writer: room.writer, conn: 0,
  stores: clone(room.stores),
});

let current = null;
const unloadListeners = [];
const realAddWindowListener = window.addEventListener.bind(window);
window.addEventListener = (type, listener, options) => {
  if (type === "beforeunload") unloadListeners.push([listener, options]);
  return realAddWindowListener(type, listener, options);
};

async function load({ html = pageHtml(), head = "", liveData = false, meta = { etag: "stamp-1" }, recovery = null, answer = () => ({ status: 200, body: { msg: "Saved", etag: "stamp-2" } }) } = {}) {
  jest.resetModules();
  window.clayEditMode = true;
  document.documentElement.removeAttribute("documentetag");
  document.head.innerHTML = head;
  document.body.innerHTML = html;

  const saves = [];
  const sent = [];
  const handlersRef = { h: null };
  const room = { epoch: "e1", seq: 0, writer: null, stores: {} };

  const extensions = liveData ? ["blockeditor", "live-data"] : ["blockeditor"];

  await jest.unstable_mockModule("../../../src/core/host-meta.js", () => ({
    hostMeta: async () => ({ spec: 1, extensions, document: meta }),
    hostSupports: async (name) => extensions.includes(name),
    hostMetaOutcome: () => "ok",
    hostMetaMoved: () => false,
    querySaveOutcome: () => null,
    resetHostMeta: () => ({}),
  }));

  await jest.unstable_mockModule("../../../src/live/local-lane.js", () => ({
    localLaneSupported: () => false,
    localTransport: () => ({}),
  }));

  await jest.unstable_mockModule("../../../src/live/server-lane.js", () => ({
    serverTransport: () => ({
      start(handlers) {
        handlersRef.h = handlers;
        handlers.open({ clientId: "tab-1", lane: "live" });
        handlers.state(roomState(room));
        return () => {};
      },
      async send(clientId, frame) {
        sent.push(clone(frame));
        room.seq += 1;
        if (room.writer === null) room.writer = clientId;
        handlersRef.h?.writer({ epoch: room.epoch, writer: room.writer, landed: null });
        return { status: 200, body: { seq: room.seq, epoch: room.epoch } };
      },
      async fetchState() {
        return roomState(room);
      },
    }),
  }));

  global.fetch = jest.fn(async (url, options) => {
    const reply = answer(saves.length, String(url));
    saves.push({ url: String(url), headers: options?.headers ?? {}, body: String(options?.body ?? "") });
    const status = reply.status ?? 200;
    return {
      ok: status < 400,
      status,
      statusText: "",
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body ?? {}),
    };
  });

  const { live, storeOf } = await import("../../../src/plugins/live.js");
  window.clay = { live };
  if (recovery) {
    const { createRecovery } = await import("../../../src/core/recovery.js");
    window.clay.recovery = createRecovery({ indexedDB: recovery.factory, ...recovery.options });
  }
  const { page, PAGE_FULL_MESSAGE } = await import("../../../src/plugins/page.js");
  const { hasUnkeptState } = await import("../../../src/lib/unsaved-state.js");
  current = page;
  return { page, PAGE_FULL_MESSAGE, hasUnkeptState, storeOf, saves, sent, room };
}

afterEach(() => {
  for (const [listener, options] of unloadListeners.splice(0)) {
    window.removeEventListener("beforeunload", listener, options);
  }
  sessionStorage.clear();
  try { current?.dispose(); } catch {}
  current = null;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

test("with rooms (live-data), a tagless incoming document with a new article rev stops the tab with no notice", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page, storeOf, saves, sent } = await load({ html, head: tagHtml(value), liveData: true });

  await page.ready;
  expect(page.view).toBeTruthy();
  const store = storeOf("blockeditor");
  const before = JSON.stringify(store.value);

  document.dispatchEvent(new CustomEvent("clay:sync-applied", {
    detail: { source: "peer", html: docOf("", pageHtml(seedValue([{ id: "p", t: "paragraph", text: "Replaced" }]))) },
  }));

  await until(() => page.view.editable === false, { what: "the editor stopped" });
  expect(toastText()).toBe("");

  // The editor is read-only and detached: a local edit makes no page frame and
  // changes nothing the next save could carry.
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  await flushAsync();
  expect(JSON.stringify(store.value)).toBe(before);
  expect(sent.filter((frame) => frame.name === "blockeditor")).toHaveLength(0);

  // And no save leaves the tab, even one asked for explicitly.
  const save = await import("../../../src/core/save.js");
  await expect(save.savePageForce()).resolves.toMatchObject({ ok: false, msgType: "skipped" });
  expect(saves).toHaveLength(0);
  expect(global.fetch).not.toHaveBeenCalled();
});

test("a tagless incoming file whose article rev is a page state this tab already holds is not a replacement", async () => {
  // A page write through the room (Hyperclay Desktop's page API) reaches the tab as room updates,
  // and the file it writes comes back as a disk sync with that page's new rev.
  const value = seedValue(BLOCKS);
  const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true });

  await page.ready;
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  await flushAsync();
  const held = storeOf("blockeditor").value;
  expect(blocksFromYValue(held).h.c).toBe("Notes!");

  document.dispatchEvent(new CustomEvent("clay:sync-applied", {
    detail: { source: "disk", html: docOf("", pageHtml(held)) },
  }));
  await flushAsync();

  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(true);
});

test("a tagless incoming document with the same article rev is an outside edit elsewhere: editing continues", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const rev = revOf(html);
  const { page, storeOf, saves } = await load({ html, head: tagHtml(value) });

  await page.ready;
  document.dispatchEvent(new CustomEvent("clay:sync-applied", {
    detail: { source: "peer", html: docOf("", `<main><article data-blockeditor="1" data-rev="${rev}"><h1 data-id="h">Notes</h1><p data-id="p">Hello</p></article><footer>Footer</footer></main>`) },
  }));

  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(true);

  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  await flushAsync();
  expect(blocksFromYValue(storeOf("blockeditor").value).h.c).toBe("Notes!");
  expect(saves).toHaveLength(0);
});

// Its seed is another page's history, so the tab stops editing rather than merge two
// unrelated pages; the same page's tag arriving again changes nothing.
test("an incoming document that carries another page's tag is a replacement", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  // Seeded the way a page built from its article is: its Yjs client comes from its content.
  const otherBlocks = { p: { t: "paragraph", pos: "00000001", c: "Elsewhere" } };
  const other = buildPageValue([{ blocks: otherBlocks }], seedClientId(otherBlocks));
  const { page } = await load({ html, head: tagHtml(value) });

  await page.ready;
  document.dispatchEvent(new CustomEvent("clay:sync-applied", {
    detail: { source: "peer", html: docOf(tagHtml(value), pageHtml(value)) },
  }));
  await flushAsync();
  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(true);

  document.dispatchEvent(new CustomEvent("clay:sync-applied", {
    detail: { source: "peer", html: docOf(tagHtml(other), pageHtml(other)) },
  }));
  await until(() => page.view.editable === false, { what: "the editor stopped" });
  expect(toastText()).toBe("");
});

test("an unknown-store refusal of the page store's frames stops the tab with no notice", async () => {
  const value = seedValue(BLOCKS);
  const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value) });

  await page.ready;
  storeOf("blockeditor").deliver({ phase: "left", code: "no-store", n: 1 });

  await until(() => page.view.editable === false, { what: "the editor stopped" });
  expect(toastText()).toBe("");
});

test("a downloaded copy carries no page merge state, and keeps the article and the tool store", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page } = await load({ html, head: tagHtml(value) + tagHtml({}, { name: "blockeditor.tools" }) });

  await page.ready;
  expect(document.querySelector(TAG_SEL)).toBeTruthy();

  const blobs = [];
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  URL.createObjectURL = jest.fn((blob) => { blobs.push(blob); return "blob:blockeditor-copy"; });
  URL.revokeObjectURL = jest.fn();
  try {
    const { downloadPageCopy } = await import("../../../src/page/save-states.js");
    expect(await downloadPageCopy()).toBe(true);
    expect(blobs).toHaveLength(1);

    const text = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blobs[0]);
    });
    const copy = new DOMParser().parseFromString(text, "text/html");
    expect(copy.querySelector(TAG_SEL)).toBe(null);
    expect(text).not.toContain('merge="blockeditor"');
    expect(copy.querySelector(TOOLS_SEL)).toBeTruthy();
    expect(copy.querySelector("article[data-blockeditor]").innerHTML).toContain("Hello");
  } finally {
    click.mockRestore();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }
});

test("on a host with no rooms, an outside edit to one block merges into the tab", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page, storeOf } = await load({ html, head: tagHtml(value) });

  await page.ready;
  await syncFromDisk(outsideEdit(revOf(html), "Hello from outside"));
  await until(() => blocksFromYValue(storeOf("blockeditor").value).p.c === "Hello from outside", { what: "outside edit merged into p" });

  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello from outside");
  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(true);
});

test("an outside edit and the tab's own typing in another block are both kept", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page, storeOf } = await load({ html, head: tagHtml(value) });

  await page.ready;
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  await flushAsync();
  expect(blocksFromYValue(storeOf("blockeditor").value).h.c).toBe("Notes!");

  await syncFromDisk(outsideEdit(revOf(html), "Hello from outside"));
  await until(() => blocksFromYValue(storeOf("blockeditor").value).p.c === "Hello from outside", { what: "outside edit merged into p" });

  expect(blocksFromYValue(storeOf("blockeditor").value).h.c).toBe("Notes!");
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello from outside");
  expect(toastText()).toBe("");
});

test("the tab's own save coming back changes nothing and shows no notice", async () => {
  const value = seedValue(BLOCKS);
  const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value) });

  await page.ready;
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  await flushAsync();
  expect(blocksFromYValue(storeOf("blockeditor").value).h.c).toBe("Notes!");

  await syncFromDisk(pageHtml(storeOf("blockeditor").value));

  expect(blocksFromYValue(storeOf("blockeditor").value).h.c).toBe("Notes!");
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello");
  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(true);
});

test("an untouched older copy leaves the page as it is", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page, storeOf } = await load({ html, head: tagHtml(value) });

  await page.ready;
  await syncFromDisk(outsideEdit(revOf(html), "Hello from outside"));
  await until(() => blocksFromYValue(storeOf("blockeditor").value).p.c === "Hello from outside", { what: "outside edit merged into p" });
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello from outside");

  await syncFromDisk(pageHtml(value));

  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello from outside");
  expect(toastText()).toBe("");
});

test("a second outside save that kept the rev merges against the first, not the boot file", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const rev = revOf(html);
  const { page, storeOf } = await load({ html, head: tagHtml(value) });

  await page.ready;
  await syncFromDisk(outsideEdit(rev, "Hello outside"));
  await until(() => blocksFromYValue(storeOf("blockeditor").value).p.c === "Hello outside", { what: "first outside edit merged into p" });
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello outside");

  // The tab types over the adopted text.
  replaceText(page.view, "p", 0, "Hello outside".length, "Hello there");
  await flushAsync();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello there");

  // A second outside save, the first edit plus a new block, with the rev kept.
  const second = docOf("", `<article data-blockeditor="1" data-rev="${rev}"><h1 data-id="h">Notes</h1><p data-id="p">Hello outside</p><p data-id="q">New from outside</p></article>`);
  await syncFromDisk(second);
  await until(() => blocksFromYValue(storeOf("blockeditor").value).q?.c === "New from outside", { what: "second outside edit merged block q" });

  const blocks = Object.values(blocksFromYValue(storeOf("blockeditor").value));
  expect(blocks.map((b) => b.c)).toEqual(["Notes", "Hello there", "New from outside"]);
  expect(toastText()).toBe("");
});

test("an outside edit made on the tab's own saved file merges without duplicating what it typed", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page, storeOf, saves } = await load({ html, head: tagHtml(value) });

  await page.ready;
  page.view.dispatch(page.view.state.tr.insertText(" world", textEnd(page.view, "p")));
  await flushAsync();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello world");

  const save = await import("../../../src/core/save.js");
  const result = await save.savePageForce();
  expect(result.ok).toBe(true);
  expect(saves).toHaveLength(1);

  // The tab keeps typing after its own save.
  replaceText(page.view, "p", 6, 11, "there");
  await flushAsync();
  expect(blocksFromYValue(storeOf("blockeditor").value).p.c).toBe("Hello there");

  // An outside edit made on the saved file: another block, its rev kept.
  const savedDoc = new DOMParser().parseFromString(saves[0].body, "text/html");
  const article = savedDoc.querySelector("article[data-blockeditor]");
  const savedRev = article.getAttribute("data-rev");
  expect(article.querySelector('[data-id="p"]').textContent).toBe("Hello world");
  article.querySelector('[data-id="h"]').textContent = "Notes from outside";
  await syncFromDisk(docOf("", article.outerHTML));

  await until(() => blocksFromYValue(storeOf("blockeditor").value).h.c === "Notes from outside", { what: "outside edit merged into heading h" });
  const blocks = Object.values(blocksFromYValue(storeOf("blockeditor").value));
  expect(blocks.map((b) => b.c)).toEqual(["Notes from outside", "Hello there"]);
  expect(toastText()).toBe("");
  expect(savedRev).toBeTruthy();
});

test("a file with no page article on a host with no rooms stops the tab with no notice", async () => {
  const value = seedValue(BLOCKS);
  const { page } = await load({ html: pageHtml(value), head: tagHtml(value) });

  await page.ready;
  await syncFromDisk(docOf("", "<main><p>Not a page</p></main>"));

  await until(() => page.view.editable === false, { what: "the editor stopped" });
  expect(toastText()).toBe("");
});

// Two articles are a file still being written: the next write settles it.
test("a file with two page articles leaves the tab editing", async () => {
  const value = seedValue(BLOCKS);
  const { page } = await load({ html: pageHtml(value), head: tagHtml(value) });

  await page.ready;
  await syncFromDisk(docOf("", pageHtml(value) + pageHtml(value)));

  expect(page.view.editable).toBe(true);
  expect(toastText()).toBe("");
});

const GENERATION = "0123456789abcdef0123456789abcdef";
const STATE_HREF = "/_/blockeditor-state/t1";
const KEEP_HREF = "/_/versions/keep";

test("with a host generation, an outside edit arrives as the host's own update and keeps the tab's typing", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const edited = new DOMParser().parseFromString(html, "text/html").querySelector("article");
  edited.querySelector('[data-id="p"]').textContent = "Hello from outside";
  const host = catchUpPage(value, edited, { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("history", "file:1") });
  const stated = { version: 1, documentId: null, generation: GENERATION, etag: "stamp-9", stateHash: "a".repeat(64), tag: JSON.stringify(host.value) };
  const { page, storeOf, saves } = await load({
    html,
    head: tagHtml(value),
    meta: { etag: "stamp-1", blockeditorState: { href: STATE_HREF, generation: GENERATION, principal: "device" } },
    answer: (n, url) => (url.includes(STATE_HREF) ? { status: 200, body: stated } : { status: 200, body: { msg: "Saved", etag: "stamp-2" } }),
  });

  await page.ready;
  page.view.dispatch(page.view.state.tr.insertText("!", 6));
  await flushAsync();
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk", etag: "stamp-9", html: outsideEdit(revOf(html), "Hello from outside") } }));

  await until(() => blocksFromYValue(storeOf("blockeditor").value).p.c === "Hello from outside", { what: "the host's update in p" });
  const store = storeOf("blockeditor");
  expect(blocksFromYValue(store.value).h.c).toBe("Notes!");
  expect(Object.keys(store.value.y).filter((key) => key.startsWith("o"))).toEqual(Object.keys(host.value.y).filter((key) => key.startsWith("o")));
  expect(saves.filter((s) => s.url.includes(STATE_HREF)).map((s) => s.headers["If-Match"])).toEqual(["stamp-9"]);
  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(true);
});

test("with a host generation, a file the host already moved past changes nothing", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const { page, storeOf, saves } = await load({
    html,
    head: tagHtml(value),
    meta: { etag: "stamp-1", blockeditorState: { href: STATE_HREF, generation: GENERATION, principal: "device" } },
    answer: (n, url) => (url.includes(STATE_HREF) ? { status: 412, body: { code: "etag-mismatch" } } : { status: 200, body: { msg: "Saved", etag: "stamp-2" } }),
  });

  await page.ready;
  const before = JSON.stringify(storeOf("blockeditor").value);
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk", etag: "stamp-9", html: outsideEdit(revOf(html), "Hello from outside") } }));
  await until(() => saves.some((s) => s.url.includes(STATE_HREF)), { what: "the state read" });
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(JSON.stringify(storeOf("blockeditor").value)).toBe(before);
  expect(page.view.editable).toBe(true);
});

const readDownload = async (click) => {
  const blobs = [];
  URL.createObjectURL = (blob) => { blobs.push(blob); return "blob:copy"; };
  URL.revokeObjectURL = () => {};
  const anchor = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  click();
  await until(() => blobs.length > 0, { what: "download blob" });
  anchor.mockRestore();
  const text = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsText(blobs[0]); });
  return new DOMParser().parseFromString(text, "text/html").querySelector("article[data-blockeditor]").textContent;
};
const toastButton = (label) => [...($("[data-clay-toast]", "toasts")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
const appendToPage = (view, text) => {
  let end = null;
  view.state.doc.forEach((node, offset) => { if (node.attrs.id === "p") end = offset + 1 + node.content.size; });
  view.dispatch(view.state.tr.insertText(text, end));
};

// A replaced tab's store holds the replacement, so its copy is rendered from the tab's own document.
test("a tab stopped by another page's history downloads its own edits", async () => {
  const value = seedValue(BLOCKS);
  const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value) });
  await page.ready;
  appendToPage(page.view, " UNIQUE UNSAVED");
  await flushAsync();
  const otherBlocks = { p: { t: "paragraph", pos: "00000001", c: "Replacement article" } };
  storeOf("blockeditor").setMode("fast");
  storeOf("blockeditor").rebase(buildPageValue([{ blocks: otherBlocks }], seedClientId(otherBlocks)), { source: "state" });
  await flushAsync();
  expect(page.view.editable).toBe(false);
  await waitForToast("Download your copy");
  const text = await readDownload(() => toastButton("Download your copy").click());
  expect(text).toContain("UNIQUE UNSAVED");
  expect(text).not.toContain("Replacement article");
});

// The room refused a page update for its size: the tab stops editing without a toast, the
// save chip says so with both buttons even with no indicator plugin loaded, leaving warns
// until Reload is pressed, and its copy keeps the edit.
test("a page update refused as too large stops the tab in the save chip and keeps the edit in its copy", async () => {
  const value = seedValue([
    { id: "h", t: "heading", attrs: { level: 1 }, text: "Notes" },
    { id: "p", t: "paragraph", text: "Hello" },
  ]);
  const location = reloads();
  try {
    const { page, hasUnkeptState, storeOf } = await load({ html: pageHtml(value), head: `<title>Notes</title>${tagHtml(value)}` });
    await page.ready;
    const { setLastSavedBaselines } = await import("../../../src/core/save.js");
    const { captureForComparisonAndDirty } = await import("../../../src/core/snapshot.js");
    const baseline = captureForComparisonAndDirty();
    setLastSavedBaselines(baseline.forComparison, baseline.forDirty);
    replaceText(page.view, "h", 5, 5, " Big");
    appendToPage(page.view, " BIG EDIT");
    await flushAsync();
    storeOf("blockeditor").deliver({ phase: "refused", code: "too-large" });
    await until(() => chip()?.dataset.state === "too-large", { what: "too-large in the chip" });
    expect(page.view.editable).toBe(false);
    expect(toastText()).toBe("");
    expect(chip().firstChild.textContent).toBe("Change too large to save");
    expect([...chip().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Reload", "Download copy"]);
    expect(hasUnkeptState()).toBe(true);
    const closeBeforeReload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closeBeforeReload);
    expect(closeBeforeReload.defaultPrevented).toBe(true);
    const text = await readDownload(() => chip().querySelectorAll("button")[1].click());
    expect(text).toContain("BIG EDIT");
    jest.useFakeTimers();
    chip().querySelectorAll("button")[0].click();
    chip().querySelectorAll("button")[0].click();
    expect(location.calls).toHaveLength(1);
    expect(location.blocked).toEqual([]);
    expect(hasUnkeptState()).toBe(false);
    jest.advanceTimersByTime(1000);
    expect(hasUnkeptState()).toBe(true);
    chip().querySelectorAll("button")[0].click();
    expect(location.calls).toHaveLength(2);
    expect(location.blocked).toEqual([]);
    page.dispose();
    jest.useRealTimers();
    await flushAsync();
    expect(chip().dataset.state).toBeUndefined();
  } finally {
    jest.useRealTimers();
    location.restore();
  }
});

// A room that compacts holds the page in host order, so a refusal of a page it cannot
// grow is not news a reload can change: the tab can download its copy and nothing else.
const enterHostMode = (store) => {
  store.setMode("fast");
  store.rebase(clone(store.value), { source: "state", room: { compaction: { v: 1 } } });
};

test("a host-mode page store that refuses a full page offers only Download copy in the save chip", async () => {
  const value = seedValue(BLOCKS);
  const { page, PAGE_FULL_MESSAGE, hasUnkeptState, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value) });
  await page.ready;
  enterHostMode(storeOf("blockeditor"));
  await flushAsync();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await flushAsync();
  storeOf("blockeditor").deliver({ phase: "refused", code: "blockeditor-full" });
  await until(() => chip()?.dataset.state === "full", { what: "full in the chip" });
  expect(PAGE_FULL_MESSAGE).toBe("Page is full, can't save changes");
  expect(chip().firstChild.textContent).toBe(PAGE_FULL_MESSAGE);
  expect([...chip().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Download copy"]);
  expect(toastText()).toBe("");
  expect(page.view.editable).toBe(false);
  expect(hasUnkeptState()).toBe(false);
  page.dispose();
  await flushAsync();
  expect(chip().dataset.state).toBeUndefined();
});

test("a host-mode full page's download keeps the edit the room refused", async () => {
  const value = seedValue(BLOCKS);
  const { page, hasUnkeptState, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value) });
  await page.ready;
  enterHostMode(storeOf("blockeditor"));
  await flushAsync();
  appendToPage(page.view, " FULL PAGE EDIT");
  await flushAsync();
  storeOf("blockeditor").deliver({ phase: "refused", code: "blockeditor-full" });
  await until(() => chip()?.dataset.state === "full", { what: "full in the chip" });
  expect(toastText()).toBe("");
  expect(hasUnkeptState()).toBe(true);
  const text = await readDownload(() => chip().querySelector("button").click());
  expect(text).toContain("FULL PAGE EDIT");
  page.dispose();
  await flushAsync();
  expect(hasUnkeptState()).toBe(false);
});


// `window.location.reload()` counted instead of run.
function reloads() {
  const real = window.location;
  const calls = [];
  const blocked = [];
  Object.defineProperty(window, "location", {
    value: {
      href: real.href, pathname: real.pathname, origin: real.origin, search: real.search, hash: real.hash,
      reload: () => {
        calls.push(Date.now());
        const ev = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(ev);
        if (ev.defaultPrevented) blocked.push(calls.length);
      },
    },
    configurable: true,
  });
  return { calls, blocked, restore: () => Object.defineProperty(window, "location", { value: real, configurable: true }) };
}
const chip = () => document.querySelector("[data-clay-indicator]");
const replaceFile = () => document.dispatchEvent(new CustomEvent("clay:sync-applied", {
  detail: { source: "peer", html: docOf("", pageHtml(seedValue([{ id: "p", t: "paragraph", text: "Replaced" }]))) },
}));
const LEFT_KEY = "clay:blockeditor-left";
const ONLY_DATE = ["hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout"];

// A history that ends again within half a minute does not reload the tab a second time: the
// save chip says what happened and offers the reload, which runs once however often it is
// pressed, and stays until the session goes, whatever save state arrives after it.
test("a second history end within half a minute puts Reload in the save chip", async () => {
  const T = Date.now();
  jest.useFakeTimers({ now: T, doNotFake: ONLY_DATE });
  sessionStorage.setItem(LEFT_KEY, String(T - 29_999));
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true });
    await page.ready;
    replaceFile();
    await until(() => chip()?.dataset.state === "reload", { what: "Reload in the chip" });
    expect(page.view.editable).toBe(false);
    expect(toastText()).toBe("");
    document.dispatchEvent(new CustomEvent("clay:save-saved", { detail: { msg: "Saved" } }));
    await flushAsync();
    expect(chip().dataset.state).toBe("reload");
    const button = chip().querySelector("button");
    button.click();
    button.click();
    expect(location.calls).toHaveLength(1);
    expect(sessionStorage.getItem(LEFT_KEY)).toBe(String(T - 29_999));
    page.dispose();
    await flushAsync();
    expect(chip().dataset.state).toBeUndefined();
  } finally {
    location.restore();
    jest.useRealTimers();
  }
});

test("half a minute after the last reload, the tab reloads onto the new file by itself", async () => {
  const T = Date.now();
  jest.useFakeTimers({ now: T, doNotFake: ONLY_DATE });
  sessionStorage.setItem(LEFT_KEY, String(T - 30_000));
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true });
    await page.ready;
    replaceFile();
    await until(() => location.calls.length === 1, { what: "the reload" });
    expect(sessionStorage.getItem(LEFT_KEY)).toBe(String(T));
    expect(chip()?.dataset.state).toBeUndefined();
  } finally {
    location.restore();
    jest.useRealTimers();
  }
});

// The room is also gone for somebody who lost the page: they were removed from a team, or a share
// ended. Loading it again would put the host's "not found" over words they can still copy.
test.each([[404, 0], [200, 1]])("a tab whose room is gone and whose page answers %i loads again %i times", async (status, times) => {
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, answer: () => ({ status }) });
    await page.ready;
    storeOf("blockeditor").deliver({ phase: "left", code: "no-store", n: 1 });
    await until(() => location.calls.length === 1 || chip()?.dataset.state === "blocked", { what: "a reload or the save chip" });
    expect(location.calls).toHaveLength(times);
    expect(page.view.editable).toBe(false);
    if (times === 0) expect(chip().textContent).toBe("You can no longer edit this page. Download a copy to keep your changes.Download");
  } finally {
    location.restore();
  }
});

// The same person while they are not typing: the live connection closes and is refused before the
// room can answer an edit.
test("a tab whose live connection is refused for good offers its words as a download", async () => {
  const value = seedValue(BLOCKS);
  const { page } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, answer: () => ({ status: 404 }) });
  await page.ready;
  const { onStreamRefused } = await import("../../../src/sync/stream-refused.js");
  await onStreamRefused({ url: "https://example.com/_/sync" }, { lane: "live", stands: () => true });
  await until(() => chip()?.dataset.state === "blocked", { what: "the save chip" });
  await flushAsync();
  expect(chip().textContent).toBe("You can no longer edit this page. Download a copy to keep your changes.Download");
});

// Bug: the copy was drawn from what the room had confirmed, so the words typed after the refusal were not in it.
test("the copy of a tab that lost its page holds the words typed after the refusal", async () => {
  const value = seedValue(BLOCKS);
  const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, answer: () => ({ status: 404 }) });
  await page.ready;
  enterHostMode(storeOf("blockeditor"));
  await flushAsync();
  const { onStreamRefused } = await import("../../../src/sync/stream-refused.js");
  await onStreamRefused({ url: "https://example.com/_/sync" }, { lane: "live", stands: () => true });
  await until(() => chip()?.dataset.state === "blocked", { what: "the save chip" });
  appendToPage(page.view, " TYPED AFTER");
  await flushAsync();
  expect(await readDownload(() => chip().querySelector("button").click())).toContain("TYPED AFTER");
});

// A browser with no session storage cannot remember the last reload, so it never reloads by itself.
test("with no session storage the tab offers Reload instead of reloading over and over", async () => {
  const storage = jest.spyOn(window, "sessionStorage", "get").mockReturnValue(undefined);
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true });
    await page.ready;
    replaceFile();
    await until(() => chip()?.dataset.state === "reload", { what: "Reload in the chip" });
    expect(location.calls).toHaveLength(0);
  } finally {
    storage.mockRestore();
    location.restore();
  }
});

// On a host that keeps no versions, the typing no save wrote is kept in this browser: the tab
// reloads onto the new file with no notice, and the next load lists the words in Recover,
// where Restore puts them back as one step of the person's own Undo.
test("on a host that keeps no versions, a history end keeps the typing in this browser and the next load restores it", async () => {
  const factory = new IDBFactory();
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, recovery: { factory, options: { writerId: "tab-a" } } });
    await page.ready;
    appendToPage(page.view, " ROOM ONLY");
    await flushAsync();
    const store = storeOf("blockeditor");
    store.confirm(store.mark);
    await new Promise((resolve) => setTimeout(resolve, 50));
    replaceFile();
    await until(() => location.calls.length === 1, { what: "the reload" });
    expect(toastText()).toBe("");
    page.dispose();

    const replaced = seedValue([{ id: "p", t: "paragraph", text: "Replaced" }]);
    const next = await load({ html: pageHtml(replaced), head: tagHtml(replaced), liveData: true, recovery: { factory, options: { writerId: "tab-b" } } });
    await next.page.ready;
    const root = () => document.querySelector('clay-editor-ui[data-clay-ui="blockeditor-recover"]')?.shadowRoot;
    await until(() => root()?.querySelector(".blockeditor-recover")?.hidden === false, { what: "the Recover button" });
    root().querySelector(".blockeditor-recover").click();
    const row = root().querySelector("[data-copy]");
    expect(row.querySelector(".blockeditor-recover-text").textContent).toBe("Hello ROOM ONLY");
    [...row.querySelectorAll("button")].find((b) => b.textContent === "Restore").click();
    const texts = () => { const out = []; next.page.view.state.doc.forEach((node) => out.push(node.textContent)); return out; };
    expect(texts()).toEqual(["Replaced", "Hello ROOM ONLY"]);
    await until(() => root().querySelector(".blockeditor-recover").hidden === true, { what: "the row dismissed" });
    next.page.history.undo();
    expect(texts()).toEqual(["Replaced"]);
  } finally {
    location.restore();
  }
});

// Typing the room confirmed while an earlier save was in flight is not in the file that save
// wrote: the history end after it still keeps that typing rather than reloading it away.
test("a history end after a save that left later typing out keeps that typing in this browser", async () => {
  const factory = new IDBFactory();
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page, storeOf, saves } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, recovery: { factory, options: { writerId: "tab-a" } } });
    await page.ready;
    appendToPage(page.view, " ROOM ONLY");
    await flushAsync();
    const store = storeOf("blockeditor");
    store.confirm(store.mark);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const save = await import("../../../src/core/save.js");
    const result = await save.savePageForce();
    expect(result.ok).toBe(true);
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toContain("ROOM ONLY");
    expect(saves[0].body).not.toContain("LATER TYPING");

    // Typing the room confirm while the file still holds the earlier save.
    appendToPage(page.view, " LATER TYPING");
    await flushAsync();
    store.confirm(store.mark);
    await new Promise((resolve) => setTimeout(resolve, 50));
    document.dispatchEvent(new CustomEvent("clay:save-saved", { detail: { msg: "Saved" } }));
    await flushAsync();

    replaceFile();
    await until(() => location.calls.length === 1, { what: "the reload" });
    expect(toastText()).toBe("");
    page.dispose();

    const replaced = seedValue([{ id: "p", t: "paragraph", text: "Replaced" }]);
    const next = await load({ html: pageHtml(replaced), head: tagHtml(replaced), liveData: true, recovery: { factory, options: { writerId: "tab-b" } } });
    await next.page.ready;
    const root = () => document.querySelector('clay-editor-ui[data-clay-ui="blockeditor-recover"]')?.shadowRoot;
    await until(() => root()?.querySelector(".blockeditor-recover")?.hidden === false, { what: "the Recover button" });
    root().querySelector(".blockeditor-recover").click();
    const row = root().querySelector("[data-copy]");
    expect(row.querySelector(".blockeditor-recover-text").textContent).toContain("LATER TYPING");
  } finally {
    location.restore();
  }
});

// A new file with no editor in it could never show Recover after a reload, so a tab whose
// typing this browser kept stays open, read-only, with Recover and Reload in the save chip.
test("when the new file has no editor, a tab whose typing this browser kept stays with Recover instead of reloading", async () => {
  const factory = new IDBFactory();
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, recovery: { factory, options: { writerId: "tab-a" } } });
    await page.ready;
    appendToPage(page.view, " ROOM ONLY");
    await flushAsync();
    const store = storeOf("blockeditor");
    store.confirm(store.mark);
    await new Promise((resolve) => setTimeout(resolve, 50));
    document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "peer", html: docOf("", "<p>A plain page now</p>") } }));
    await until(() => chip()?.dataset.state === "reload", { what: "Reload in the chip" });
    expect(location.calls).toHaveLength(0);
    expect(page.view.editable).toBe(false);
    const root = () => document.querySelector('clay-editor-ui[data-clay-ui="blockeditor-recover"]')?.shadowRoot;
    await until(() => root()?.querySelector(".blockeditor-recover")?.hidden === false, { what: "the Recover button" });
    root().querySelector(".blockeditor-recover").click();
    const row = root().querySelector("[data-copy]");
    expect(row.querySelector(".blockeditor-recover-text").textContent).toBe("Hello ROOM ONLY");
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Restore");
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Download your copy");
    page.dispose();
  } finally {
    location.restore();
  }
});

// A browser that cannot keep the copy either (its storage budget is full) leaves the tab open,
// read-only, with its copy to download, and leaving the page warns.
test("when the browser cannot keep the copy, the tab stays with its copy to download and leaving warns", async () => {
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true, recovery: { factory: new IDBFactory(), options: { maxScopeBytes: 64 } } });
    await page.ready;
    appendToPage(page.view, " ROOM ONLY");
    await flushAsync();
    const store = storeOf("blockeditor");
    store.confirm(store.mark);
    await new Promise((resolve) => setTimeout(resolve, 50));
    replaceFile();
    await waitForToast("changed outside the editor");
    expect(toastActions()).toEqual(["Reload", "Download your copy"]);
    expect(location.calls).toHaveLength(0);
    const { pendingIds } = await import("../../../src/lib/unsaved-state.js");
    expect(pendingIds()).toContain("page:replaced");
    expect(await readDownload(() => toastButton("Download your copy").click())).toContain("ROOM ONLY");
  } finally {
    location.restore();
  }
});

// A version the person cannot open is no copy of theirs, and a browser that could not keep one
// either leaves the tab holding its copy to download, instead of reloading it away.
test("when the host keeps a version the person cannot open, the tab stays with its copy to download and leaving warns", async () => {
  const location = reloads();
  try {
    const value = seedValue(BLOCKS);
    const { page, storeOf, saves } = await load({
      html: pageHtml(value),
      head: tagHtml(value),
      liveData: true,
      meta: { etag: "stamp-1", keepVersion: { href: KEEP_HREF } },
      recovery: { factory: new IDBFactory(), options: { maxScopeBytes: 64 } },
      answer: (n, url) => (url.includes(KEEP_HREF) ? { status: 200, body: { ok: true, version: "v-1" } } : { status: 200, body: { msg: "Saved", etag: "stamp-2" } }),
    });
    await page.ready;
    appendToPage(page.view, " ROOM ONLY");
    await flushAsync();
    const store = storeOf("blockeditor");
    store.confirm(store.mark);
    await new Promise((resolve) => setTimeout(resolve, 50));
    replaceFile();
    await waitForToast("changed outside the editor");
    expect(saves.some((s) => s.url.includes(KEEP_HREF))).toBe(true);
    expect(toastActions()).toEqual(["Reload", "Download your copy"]);
    expect(location.calls).toHaveLength(0);
    expect(await readDownload(() => toastButton("Download your copy").click())).toContain("ROOM ONLY");
  } finally {
    location.restore();
  }
});

// On a host that keeps no versions, typing the room took but no save wrote is the tab's only
// copy: the tab stays, read-only, and offers it, rather than reloading it away.
test("on a host that keeps no versions, a history end offers the typing no save wrote", async () => {
  const value = seedValue(BLOCKS);
  const { page, storeOf } = await load({ html: pageHtml(value), head: tagHtml(value), liveData: true });
  await page.ready;
  appendToPage(page.view, " ROOM ONLY");
  await flushAsync();
  // The room took the typing; no save has written it to the file.
  const store = storeOf("blockeditor");
  store.confirm(store.mark);
  expect(store.pending).toHaveLength(0);
  await new Promise((resolve) => setTimeout(resolve, 50));
  document.dispatchEvent(new CustomEvent("clay:sync-applied", {
    detail: { source: "peer", html: docOf("", pageHtml(seedValue([{ id: "p", t: "paragraph", text: "Replaced" }]))) },
  }));
  await waitForToast("changed outside the editor");
  expect(toastActions()).toEqual(["Reload", "Download your copy"]);
  expect(await readDownload(() => toastButton("Download your copy").click())).toContain("ROOM ONLY");
});

// A file the host moved past is not the base of the next: a later write that kept the article
// (a title change) still brings the edit the first frame missed.
test("with a host generation, a write after a moved-past file brings the edit it missed", async () => {
  const value = seedValue(BLOCKS);
  const html = pageHtml(value);
  const edited = new DOMParser().parseFromString(html, "text/html").querySelector("article");
  edited.querySelector('[data-id="p"]').textContent = "Hello from outside";
  const host = catchUpPage(value, edited, { doc: document, merge3: HyperMorph.merge3, mergeJson: HyperMorph.mergeJson, clientID: outsideClient("history", "file:1") });
  const stated = { version: 1, documentId: null, generation: GENERATION, etag: "stamp-10", stateHash: "a".repeat(64), tag: JSON.stringify(host.value) };
  let reads = 0;
  const { page, storeOf } = await load({
    html,
    head: tagHtml(value),
    meta: { etag: "stamp-1", blockeditorState: { href: STATE_HREF, generation: GENERATION, principal: "device" } },
    answer: (n, url) => {
      if (!url.includes(STATE_HREF)) return { status: 200, body: { msg: "Saved", etag: "stamp-2" } };
      reads += 1;
      return reads === 1 ? { status: 412, body: { code: "etag-mismatch" } } : { status: 200, body: stated };
    },
  });
  await page.ready;
  const frame = outsideEdit(revOf(html), "Hello from outside");
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk", etag: "stamp-9", html: frame } }));
  await until(() => reads === 1, { what: "the first state read" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { source: "disk", etag: "stamp-10", html: frame.replace("<head></head>", "<head><title>New title</title></head>") } }));
  await until(() => blocksFromYValue(storeOf("blockeditor").value).p.c === "Hello from outside", { what: "the missed edit in p" });
  expect(reads).toBe(2);
});
