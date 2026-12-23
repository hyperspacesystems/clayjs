import { createFastLane } from "../live/fast-lane.js";
import { serverTransport } from "../live/server-lane.js";
import { LIVE_EVENTS, streamClosed, streamEvent, streamOpened } from "../live/stream-bridge.js";
import { STORE } from "./shared.js";
import { newId } from "./id.js";

const META_MS = 6000;
const RETRY_MS = 1000;
const RETRY_MAX_MS = 30_000;
const LOOK_MS = 5000;
const LOOK_QUIET_MS = 30_000;

// What the host says about this page. null: there is no host here that knows live data. undefined: it did not answer, and
// it may have the data of this page, so nobody may take over.
async function askHost() {
  if (!/^https?:$/.test(location.protocol)) return null;
  try {
    const response = await fetch("/_/meta", { headers: { "Document-URL": location.href }, credentials: "same-origin", redirect: "manual", signal: AbortSignal.timeout?.(META_MS) });
    if (response.status >= 500 || response.status === 429) return undefined;
    if (!response.ok) return null;
    const meta = await response.json().catch(() => null);
    return typeof meta?.spec === "number" && meta.extensions?.includes("live-data") ? meta : null;
  } catch {
    return undefined;
  }
}

// Somebody who may only read is in no room and hears nothing, so the page asks: often for a minute after a change, seldom
// after that, and never while nobody looks at it. A host that does not answer this keeps the page as it was opened.
function lookAgain({ store }) {
  let etag = null;
  let changed = Date.now();
  let timer = null;
  async function look() {
    clearTimeout(timer);
    timer = null;
    if (document.hidden) return;
    let wait = LOOK_QUIET_MS;
    try {
      const response = await fetch("/_/sync/data?store=" + STORE, { headers: { "Document-URL": location.href, ...(etag && { "If-None-Match": etag }) }, credentials: "same-origin", redirect: "manual" });
      if (response.status >= 400 && response.status < 500 && response.status !== 429) return document.removeEventListener("visibilitychange", look);
      if (response.status === 200) {
        const value = await response.json();
        etag = response.headers.get("ETag");
        changed = Date.now();
        store.rebase(value, { through: store.mark });
      }
      if (response.status < 400 && Date.now() - changed < 60_000) wait = LOOK_MS;
    } catch {}
    timer ??= setTimeout(look, wait);
  }
  document.addEventListener("visibilitychange", look);
  look();
}

/** Finds out who keeps the data of this page, and joins the room that puts its changes in order. */
export function joinHost(shared) {
  const { store, become } = shared;
  const clientId = newId();
  let lane = null;
  let source = null;

  function onlyRead() {
    become("viewer");
    lookAgain(shared);
  }

  function join() {
    lane = createFastLane({
      transport: serverTransport({ keepalive: true }),
      entries: new Map([[STORE, { store }]]),
      taken: () => become("room"),
      // The host has a room for this page and no such tag in it, so it cannot keep this data.
      onLeave(name, { epoch }) {
        if (!epoch || shared.where !== "starting") return;
        become("browser");
        lane.stop();
        source.close();
      },
      onStop: () => { if (shared.where !== "browser") onlyRead(); },
    });
    store.onLocal((ops) => lane.local(STORE, ops, store.mark));
    lane.start();
  }

  async function open(delay) {
    const later = (ms = delay) => setTimeout(() => open(Math.min(ms * 2, RETRY_MAX_MS)), ms);
    const meta = await askHost();
    if (meta === undefined || (meta === null && lane)) return later();
    if (meta === null) return become("browser");
    shared.owned = meta.document?.owner === true;
    if (!meta.document?.writable) return lane ? lane.stop() : onlyRead();
    if (!lane) join();
    let wait = delay;
    const query = new URLSearchParams({ "document-url": location.href, lane: "live", "resume-id": clientId, "client-id": clientId });
    source = new EventSource("/_/sync?" + query);
    source.onopen = () => {
      wait = RETRY_MS;
      streamOpened({ clientId, lane: "live" });
    };
    // A browser opens a stream again by itself, except after an answer such as 403 or 503.
    source.onerror = () => {
      streamClosed();
      if (source.readyState === EventSource.CLOSED) later(wait);
    };
    for (const type of LIVE_EVENTS) source.addEventListener(type, (event) => streamEvent(type, JSON.parse(event.data)));
  }

  open(RETRY_MS);
}
