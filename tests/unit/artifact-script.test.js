/**
 * @jest-environment node
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildArtifact } from "../../scripts/build-artifact.mjs";
import { createHost, dataTag, pageOf } from "../helpers/artifact-page.js";
import { until } from "../helpers/until.js";

// dist/artifact.js as it ships, in the pages of a fake browser, over the room code that hosts run.
const folder = mkdtempSync(join(tmpdir(), "clayjs-artifact-"));
let script;
let opened = [];

beforeAll(async () => {
  await buildArtifact(join(folder, "artifact.js"));
  script = readFileSync(join(folder, "artifact.js"), "utf8");
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => {
  for (const tab of opened) tab.close();
  opened = [];
});

const hostOf = (page = {}, options = {}) => Object.assign(createHost(pageOf(page), options), { script });
const openOn = async (host, options) => {
  const tab = await host.open(options);
  opened.push(tab);
  return tab;
};
const joined = async (tab) => {
  await until(async () => !(await tab.db.doc("any/one").get()).metadata.fromCache);
  return tab;
};
const twoTabs = async (host) => [await joined(await openOn(host)), await joined(await openOn(host))];
const failsWith = (promise) => promise.then(() => "kept", (error) => error.code);
const FILE = "file:///Users/ana/poll.html";

describe("the calls of the page", () => {
  // Bug: a page waits forever, or throws, because a call that this host cannot make is missing.
  test("a call that is not there is null, and the calls that are there come before the page's first script", async () => {
    const host = hostOf({ body: "<script>window.early = [typeof window.claude.use, typeof window.claude.complete, typeof window.claude.hot]</script>" });
    const { window, claude } = await openOn(host);
    expect([...window.early]).toEqual(["function", "undefined", "undefined"]);
    expect(await Promise.all(["sample", "room", "comments", "toString"].map((name) => claude.use(name)))).toEqual([null, null, null, null]);
    expect(await (await claude.use("user")).id()).toBeNull();
  });

  // Bug: the page keeps to window.storage, looks every 15 seconds and never hears the other people.
  test("window.storage is there only for a page that has no better way, or that already keeps something in it", async () => {
    const body = `<script>window.offered = Boolean(window.storage)</script><script>window.claude.use("db")</script>`;
    const offered = async (page) => (await openOn(hostOf({ body, ...page }))).window.offered;
    expect(await offered({ calls: "db storage" })).toBe(false);
    expect(await offered({ calls: "storage" })).toBe(true);
    expect(await offered({ calls: "db storage", value: { docs: {}, kv: { board: "{}" } } })).toBe(true);
  });

  test("window.storage keeps text for everybody or for this browser, and a key that is missing throws", async () => {
    const host = hostOf({ calls: "storage" });
    const [a, b] = [await openOn(host), await openOn(host)];
    await a.window.storage.set("board", "one", true);
    await a.window.storage.set("draft", "mine");
    await until(async () => (await b.window.storage.list("", true)).keys.length);
    expect(await b.window.storage.get("board", true)).toEqual({ key: "board", value: "one", shared: true });
    expect((await a.window.storage.list()).keys).toEqual(["draft"]);
    expect(await failsWith(b.window.storage.get("draft"))).toBe("not_found");
    expect(await failsWith(a.window.storage.set("board", { a: 1 }, true))).toBe("invalid_argument");
    expect(host.data).toEqual({ docs: {}, kv: { board: "one" } });
  });

  test("a collection answers where, orderBy and limit", async () => {
    const { db } = await openOn(hostOf({ value: { docs: { "votes/a": { n: 3, by: "ana" }, "votes/b": { n: 1 }, "votes/c": { n: 2 }, "votes/c/notes/x": { n: 9 } } } }));
    const ids = async (query) => (await query.get()).docs.map((one) => one.id).join(" ");
    const votes = db.collection("votes");
    expect(await ids(votes)).toBe("a b c");
    expect(await ids(votes.where("n", ">", 1).orderBy("n", "desc").limit(1))).toBe("a");
    expect(await ids(votes.orderBy("n"))).toBe("b c a");
    expect(() => db.doc("votes")).toThrow(expect.objectContaining({ code: "invalid_argument" }));
  });
});

describe("what goes to the host", () => {
  // Bug: the page is saved with everything it drew, and shows it twice the next time.
  test("the page is never sent, only its data", async () => {
    const host = hostOf({ body: "<main id=list></main><script>document.getElementById('list').textContent = 'drawn'</script>" });
    const tab = await joined(await openOn(host));
    await tab.db.doc("votes/ann").set({ n: 1 });
    tab.window.document.getElementById("list").append("more");
    tab.window.dispatchEvent(new tab.window.Event("pagehide"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([...new Set(host.requests.map(({ method, path }) => `${method} ${path}`))].sort()).toEqual(["GET /_/meta", "GET /_/sync/data", "POST /_/sync/data", "STREAM /_/sync"]);
    expect(host.requests.filter(({ text }) => /drawn|<main/.test(text))).toEqual([]);
    expect(tab.window.clay).toBeUndefined();
  });

  // Bug: somebody's first card is gone, because each of two people sent the whole new board.
  test("two people who make the same board at the same moment both keep their card", async () => {
    const host = hostOf();
    const [a, b] = await twoTabs(host);
    const made = (tab, cards) => tab.db.doc("board/main").set({ title: "Trip", cards });
    await Promise.all([made(a, { ann: { text: "Rome" } }), made(b, { tom: { text: "Oslo" } })]);
    expect(host.data.docs["board/main"]).toEqual({ title: "Trip", cards: { ann: { text: "Rome" }, tom: { text: "Oslo" } } });
    const c = await joined(await openOn(hostOf()));
    await c.db.doc("board/main").set({ cards: {}, order: [] });
    expect((await c.db.doc("board/main").get()).data()).toEqual({ cards: {}, order: [] });
  });

  // Bug: the second person's page looked before there was a board, makes an empty one, and the first card is gone.
  test("an empty board takes nobody's card away, whichever comes first", async () => {
    for (const cards of [[{ ann: 1 }, {}], [{}, { ann: 1 }]]) {
      const host = hostOf();
      const tabs = await twoTabs(host);
      for (const { db } of tabs) expect((await db.doc("board/main").get()).exists).toBe(false);
      for (const [i, { db }] of tabs.entries()) await db.doc("board/main").set({ cards: cards[i] });
      expect(host.data.docs["board/main"]).toEqual({ cards: { ann: 1 } });
    }
  });

  // Bug: one vote takes back everybody's votes since the page last looked.
  test("a page that sends back what it read some time ago changes only what it changed", async () => {
    const host = hostOf({ value: { docs: { "board/main": { title: "Trip", votes: { ann: 1 } } } } });
    const [a, b] = await twoTabs(host);
    const board = (await a.db.doc("board/main").get()).data();
    await b.db.doc("board/main").update({ title: "Trip to Rome" });
    await until(() => host.requests.filter(({ method }) => method === "POST").length === 1);
    board.votes.ben = 1;
    await a.db.doc("board/main").set(board);
    expect(host.data.docs["board/main"]).toEqual({ title: "Trip to Rome", votes: { ann: 1, ben: 1 } });
    expect(host.requests.at(-1).body.ops).toEqual([{ op: "set", path: ["docs", "board/main", "votes", "ben"], value: 1 }]);
  });

  // Bug: a tab that closes right after a click takes the change with it, or leaves a record with half of its values.
  test("a new record is one request, and a small one outlives the tab", async () => {
    const host = hostOf();
    const { db } = await joined(await openOn(host));
    await db.doc("votes/ann").set({ n: 1, at: { day: 3 } });
    expect(host.requests.filter(({ method }) => method === "POST").map(({ keepalive }) => keepalive)).toEqual([true]);
    host.requests.length = 0;
    const large = { rows: Object.fromEntries(Array.from({ length: 300 }, (_, i) => ["r" + i, { a: i, b: "x".repeat(300) }])) };
    await db.doc("sheet/main").set(large);
    expect(host.requests.filter(({ method }) => method === "POST")).toHaveLength(1);
    expect(host.data.docs["sheet/main"]).toEqual(large);
  });
});

describe("a write is kept, or the page hears that it is not", () => {
  // Bug: a page that skips its own unfinished writes hears nothing more, and one that waits says "saved" too early.
  test("a write is done when the host has put it in order, and the page is told then", async () => {
    let release = null;
    const host = hostOf();
    host.answer = (request, own) => (request.method === "POST" ? new Promise((resolve) => { release = () => resolve(own(request)); }) : undefined);
    const { db, window } = await joined(await openOn(host));
    const heard = [];
    db.doc("votes/ann").onSnapshot((one) => heard.push([one.data()?.n, one.metadata.hasPendingWrites]));
    await until(() => heard.length);
    let done = false;
    const write = db.doc("votes/ann").set({ n: 1 }).then(() => { done = true; });
    await until(() => release);
    const leaving = () => !window.dispatchEvent(new window.Event("beforeunload", { cancelable: true }));
    expect([done, leaving(), heard.at(-1)]).toEqual([false, true, [1, true]]);
    release();
    await write;
    await until(() => heard.length === 3);
    expect([leaving(), heard]).toEqual([false, [[undefined, false], [1, true], [1, false]]]);
  });

  // Bug: a tab shows an entry that can never be saved, and other tabs show it too.
  test("past 4 MB the page hears it, and no other tab sees the entry", async () => {
    const host = hostOf();
    const [a, b] = await twoTabs(host);
    const half = (letter) => ({ text: letter.repeat(2.2 * 1024 * 1024) });
    const both = await Promise.all([failsWith(a.db.doc("files/a").set(half("a"))), failsWith(b.db.doc("files/b").set(half("b")))]);
    expect(both.sort()).toEqual(["kept", "quota_exceeded"]);
    const left = Object.keys(host.data.docs);
    expect(left).toHaveLength(1);
    const ids = async (tab) => (await tab.db.collection("files").get()).docs.map((one) => one.path);
    await until(async () => (await ids(a)).join() === left.join() && (await ids(b)).join() === left.join());
    const sent = host.requests.length;
    expect(await failsWith(a.db.doc("files/c").set(half("c")))).toBe("quota_exceeded");
    expect(host.requests).toHaveLength(sent);
  });

  // Bug: the last of two changes to one entry of a list lands on nothing, and the page says "saved".
  test("a change that no longer fits is refused", async () => {
    const host = hostOf({ value: { docs: { "list/main": { items: ["a", "b", "c"] } } } });
    const [a, b] = await twoTabs(host);
    const list = (await a.db.doc("list/main").get()).data();
    await b.db.doc("list/main").set({ items: ["a"] });
    await b.db.doc("list/after").set({ n: 1 });
    await until(async () => (await a.db.doc("list/after").get()).exists);
    list.items[2] = "C";
    expect(await failsWith(a.db.doc("list/main").set(list))).toBe("conflict");
    expect((await a.db.doc("list/main").get()).data()).toEqual({ items: ["a"] });
  });

  // Bug: while the host restarts, the page takes over, and everything typed in that minute stays in one browser.
  test("a host that does not answer yet gets the write later, and until then the page is not told that it is kept", async () => {
    const host = hostOf({ value: { docs: { "votes/tom": { n: 1 } } } });
    let down = true;
    host.answer = ({ path }) => (down && path === "/_/meta" ? { status: 503, body: null } : undefined);
    const { db, kept } = await openOn(host);
    const read = await db.doc("votes/tom").get();
    expect([read.data(), read.metadata.fromCache]).toEqual([{ n: 1 }, true]);
    let done = false;
    const write = db.doc("votes/ann").set({ n: 1 }).then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect([done, kept()]).toEqual([false, {}]);
    down = false;
    await write;
    expect(Object.keys(host.data.docs)).toEqual(["votes/tom", "votes/ann"]);
  });

  // Bug: the host refuses a change, the page sends its board once more, and the card that somebody else added meanwhile is gone.
  test("a page that was refused sends its board again, and nobody loses a card", async () => {
    const host = hostOf({ value: { docs: { "board/main": { cards: { ann: 1 } } } } });
    const [a, b] = await twoTabs(host);
    const board = (await a.db.doc("board/main").get()).data();
    board.cards.tom = 1;
    host.answer = ({ method }) => (method === "POST" ? { status: 409, body: { code: "refused" } } : undefined);
    expect(await failsWith(a.db.doc("board/main").set(board))).toBe("conflict");
    host.answer = () => undefined;
    await b.db.doc("board/main").update({ cards: { ann: 1, eva: 1 } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    board.cards.leo = 1;
    await a.db.doc("board/main").set(board);
    expect(host.data.docs["board/main"].cards).toEqual({ ann: 1, eva: 1, tom: 1, leo: 1 });
  });

  // Bug: the request that carries a vote is lost while the connection breaks, and the vote with it.
  test("a write whose request was lost goes out again when the connection is back", async () => {
    const host = hostOf();
    const tab = await joined(await openOn(host));
    let lost = 0;
    host.answer = ({ method }) => {
      if (method !== "POST" || lost) return undefined;
      lost += 1;
      for (const source of [...host.streams.values()]) source.fail();
      return { status: 0 };
    };
    await tab.db.doc("votes/ann").set({ n: 1 });
    expect([lost, host.data.docs["votes/ann"]]).toEqual([1, { n: 1 }]);
  });

  // Bug: a reader sees his own vote on his screen and thinks that it counts.
  test("a person who may only read hears it, also when the right to write ends while the page is open", async () => {
    const reader = await openOn(hostOf({}, { writable: false }));
    const user = await reader.claude.use("user");
    expect([await user.can("data.write"), await user.canEdit(), await failsWith(reader.db.doc("votes/ann").set({ n: 1 }))]).toEqual([false, false, "permission_denied"]);
    const host = hostOf();
    const tab = await joined(await openOn(host));
    host.writable = false;
    expect(await failsWith(tab.db.doc("votes/ann").set({ n: 1 }))).toBe("permission_denied");
    expect((await tab.db.doc("votes/ann").get()).exists).toBe(false);
  });
});

describe("somebody who may only read", () => {
  // Bug: the count on a reader's screen stands still until the page is opened again, or 4 MB come down every five seconds.
  test("sees what others add, and asks a host that does not tell only once", async () => {
    const host = hostOf();
    const writer = await joined(await openOn(host));
    host.writable = false;
    host.tellsReaders = true;
    const reader = await openOn(host);
    const seen = [];
    reader.db.collection("votes").onSnapshot((all) => seen.push(all.size));
    await until(() => seen.length);
    host.writable = true;
    await writer.db.doc("votes/ann").set({ n: 1 });
    const looks = () => host.requests.filter(({ query }) => query?.get("store")).map(({ status }) => status);
    reader.window.document.dispatchEvent(new reader.window.Event("visibilitychange"));
    await until(() => seen.at(-1) === 1);
    await until(() => looks().length === 3, { timeout: 7000 });
    expect([looks(), seen]).toEqual([[200, 200, 304], [0, 1]]);
    const other = hostOf({}, { writable: false });
    const alone = await openOn(other);
    await until(() => other.requests.length === 2);
    alone.window.document.dispatchEvent(new alone.window.Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(other.requests).toHaveLength(2);
  }, 10_000);
});

describe("a page with no host that keeps its data", () => {
  // Bug: a newer copy of the file is hidden behind what this browser kept, or the other way round.
  test("a file from disk keeps what this browser adds, on top of a newer copy of the file", async () => {
    const host = hostOf();
    const first = await openOn(host, { at: FILE });
    await first.db.doc("board/main").set({ title: "Trip", cards: {} });
    await first.db.doc("votes/ann").set({ n: 1 });
    await first.db.doc("votes/ann").set({ n: 2 });
    await first.db.doc("votes/gone").set({ n: 1 });
    await first.db.doc("votes/gone").delete();
    expect(host.requests).toEqual([]);
    expect(first.warnings.filter((text) => text.includes("[COPY:"))).toHaveLength(1);
    const newer = pageOf({ value: { docs: { "board/main": { title: "Old", cards: { tom: 1 } }, "votes/tom": { n: 1 } } } });
    const second = await openOn(host, { at: FILE, page: newer, kept: first.kept() });
    const all = async (path) => (await second.db.collection(path).get()).docs.map((one) => [one.id, one.data()]);
    expect(await all("votes")).toEqual([["tom", { n: 1 }], ["ann", { n: 2 }]]);
    expect(await all("board")).toEqual([["main", { title: "Trip", cards: { tom: 1 } }]]);
  });

  // Bug: Claude moved the data tag to the end of the page, and a file opened from disk looks empty.
  test("a data tag further down the page is found", async () => {
    const tab = await openOn(hostOf({ tag: "", body: dataTag({ docs: { "votes/tom": { n: 1 } } }) }), { at: FILE });
    expect((await tab.db.doc("votes/tom").get()).data()).toEqual({ n: 1 });
  });

  // Bug: the browser refuses to keep anything, and the page says "saved".
  test("a browser that keeps nothing says so", async () => {
    const { db, window } = await openOn(hostOf(), { at: FILE });
    window.localStorage.setItem = () => { throw new window.DOMException("full", "QuotaExceededError"); };
    expect(await failsWith(db.doc("votes/ann").set({ n: 1 }))).toBe("quota_exceeded");
    expect((await db.doc("votes/ann").get()).exists).toBe(false);
  });

  // Bug: the host has no tag to write into, takes every vote, and the file never gets one.
  test("a host without live data, or without a tag for this page, leaves the data to the browser", async () => {
    const old = hostOf();
    old.answer = ({ path }) => (path === "/_/meta" ? { status: 404, body: null } : undefined);
    const bare = hostOf({ tag: "" });
    for (const host of [old, bare]) {
      const tab = await joined(await openOn(host));
      await tab.db.doc("votes/ann").set({ n: 1 });
      expect(Object.values(tab.kept()).join()).toContain("votes/ann");
      expect(tab.warnings.join()).toContain("[COPY:");
      expect(host.requests.filter(({ method }) => method === "POST")).toEqual([]);
    }
  });
});
