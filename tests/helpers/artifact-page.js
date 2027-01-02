import { JSDOM, VirtualConsole } from "jsdom";
import { createRooms, ROOM_ERROR_STATUS } from "../../src/server/rooms/index.js";

const SCRIPT = "https://clayjs.com/v1/artifact.js";
export const dataTag = (value = { docs: {} }) => `<script type="application/json" merge="claude" clay="live kept">${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;
export const visitorsTag = (value = { docs: {}, own: { docs: {} } }) => dataTag(value).replace('merge="claude"', 'merge="claude-visitors"');
export const scriptLine = (calls = "db user") => `<script src="${SCRIPT}"${calls === null ? "" : ` data-calls="${calls}"`}></script>`;
export const pageOf = ({ value, calls, tag = dataTag(value), body = "<p>poll</p>" } = {}) => `<!doctype html><html><head><title>Poll</title>${tag}${scriptLine(calls)}</head><body>${body}</body></html>`;

/**
 * A host with a real room for one page. `answer(request)` may return { status, body } or a promise of it in place of the
 * host's own answer, and undefined leaves it to the host.
 */
export function createHost(html, { url = "https://poll.example/page.html", writable = true, answer = () => undefined, rooms = createRooms() } = {}) {
  const host = {
    rooms,
    html,
    writable,
    document: {},
    tellsReaders: false,
    replaced: 0,
    answer,
    room: rooms.open("/page.html", html, { nodeId: "n" }),
    requests: [],
    streams: new Map(),
    get data() { return host.room.stores.get("claude")?.value; },
    get visitors() { return host.room.stores.get("claude-visitors")?.value; },
  };
  const tell = (event) => { for (const source of [...host.streams.values()]) source.say("data", event); };
  host.receive = (client, frame) => {
    const result = rooms.apply(host.room, client, frame, { connected: [...host.streams.keys()] });
    if (result.error) return { status: ROOM_ERROR_STATUS[result.error] ?? 409, body: { code: result.error } };
    if (result.ops) tell({ name: frame.name, seq: result.seq, epoch: result.epoch, from: client, n: frame.n, ops: result.ops, checkpoint: result.checkpoint });
    return { status: 200, body: { seq: result.seq, epoch: result.epoch, ...(result.stale && { stale: true }) } };
  };
  const stateFor = (client) => ({ ...rooms.state(host.room, client, null), ...(host.replaced && { replaced: host.replaced }) });
  /** Somebody puts back an older version with its own entries. */
  host.replace = (value) => {
    host.replaced += 1;
    host.html = pageOf({ value });
    host.room = rooms.reset("/page.html", host.html, { nodeId: "n" });
    for (const [client, source] of [...host.streams]) source.say("data-state", stateFor(client));
  };
  const own = ({ path, method, client, body, query, headers }) => {
    if (path === "/_/meta") return { status: 200, body: { spec: 1, extensions: ["sync", "live-data"], document: { writable: host.writable, ...host.document } } };
    if (path !== "/_/sync/data") return { status: 404, body: null };
    if (query.get("store") && host.tellsReaders) {
      const text = JSON.stringify(host.data);
      return headers["If-None-Match"] === text ? { status: 304 } : { status: 200, body: JSON.parse(text), etag: text };
    }
    if (!host.writable) return { status: 403, body: { code: "forbidden" } };
    return method === "GET" ? { status: 200, body: { ...stateFor(client), conn: 1 } } : host.receive(client, body);
  };

  /**
   * Opens the page in a browser of its own. `kept` is what that browser has in localStorage. With `app` it is an app
   * window of Hyperclay Desktop: `app(message, hear)` answers what the page sends over the bridge, and `hear` sends it an event.
   */
  host.open = async ({ at = url, page = host.html, kept = {}, app } = {}) => {
    const warnings = [];
    const saved = new Map(Object.entries(kept));
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("warn", (text) => warnings.push(String(text)));
    virtualConsole.on("jsdomError", (error) => warnings.push("error: " + (error.detail?.message ?? error.message)));
    // Written into the page, because jsdom runs only such a script while the rest of the page is not there yet.
    const inPlace = page.replace(new RegExp(`<script src="${SCRIPT}"([^>]*)></script>`), (_, names) => `<script${names}>${host.script.replaceAll("</script", "<\\/script")}</script>`);
    const { window } = new JSDOM(inPlace, {
      url: at,
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole,
      beforeParse(win) {
        win.TextEncoder = TextEncoder;
        const hear = (detail) => win.dispatchEvent(new win.CustomEvent("clayapp", { detail }));
        if (app) win.webkit = { messageHandlers: { clay: { postMessage: async (message) => app(message, hear) } } };
        // jsdom gives a file from disk no localStorage, and browsers do.
        Object.defineProperty(win, "localStorage", { value: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value)) } });
        win.fetch = async (address, { method = "GET", body, ...rest } = {}) => {
          const { pathname: path, searchParams } = new URL(address, at);
          const request = { path, method, client: searchParams.get("client-id"), query: searchParams, body: body && JSON.parse(body), headers: rest.headers, keepalive: rest.keepalive ?? false, text: body ?? "" };
          host.requests.push(request);
          const { status, body: said, etag = null, retry = null } = await (host.answer(request, own) ?? own(request));
          request.status = status;
          if (status === 0) throw new TypeError("Failed to fetch");
          const text = JSON.stringify(said);
          return { status, ok: status >= 200 && status < 300, headers: { get: (name) => ({ ETag: etag, "Retry-After": retry })[name] ?? null }, json: async () => win.JSON.parse(text) };
        };
        win.EventSource = class {
          static OPEN = 1;
          static CLOSED = 2;
          readyState = 0;
          heard = {};
          constructor(address) {
            this.client = new URL(address, at).searchParams.get("client-id");
            host.requests.push({ path: new URL(address, at).pathname, method: "STREAM", client: this.client, text: "" });
            setTimeout(() => {
              if (!host.writable) return this.fail();
              this.readyState = 1;
              host.streams.set(this.client, this);
              this.onopen?.();
            });
          }
          addEventListener(type, fn) { this.heard[type] = fn; }
          say(type, data) { const text = JSON.stringify(data); setTimeout(() => this.readyState === 1 && this.heard[type]?.({ data: text })); }
          fail() { this.close(); this.onerror?.(); }
          close() { this.readyState = 2; host.streams.delete(this.client); }
        };
      },
    });
    await new Promise((resolve) => { window.document.readyState === "complete" ? resolve() : window.addEventListener("load", resolve); });
    if (!window.claude) throw new Error("artifact.js did not run: " + warnings.join("; "));
    const db = await window.claude.use("db");
    return { window, warnings, db, claude: window.claude, kept: () => Object.fromEntries(saved), close: () => window.close() };
  };
  return host;
}
