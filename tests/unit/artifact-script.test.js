/**
 * @jest-environment node
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildArtifact } from "../../scripts/build-artifact.mjs";
import { createRooms } from "../../src/server/rooms/index.js";
import { createHost, dataTag, pageOf, visitorsTag } from "../helpers/artifact-page.js";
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
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The writes of the tab that opened first take a while. */
const slowFirst = (host, ms) => {
  const slow = host.requests.find(({ client }) => client).client;
  host.answer = (request, own) => (request.method === "POST" && request.client === slow ? pause(ms).then(() => own(request)) : undefined);
};

describe("the calls of the page", () => {
  // Bug: a page waits forever, or throws, because a call that this host cannot make is missing.
  test("a call that is not there is null, and the calls that are there come before the page's first script", async () => {
    const host = hostOf({ body: "<script>window.early = [typeof window.claude.use, typeof window.claude.complete, typeof window.claude.hot]</script>" });
    const { window, claude } = await openOn(host);
    expect([...window.early]).toEqual(["function", "undefined", "undefined"]);
    expect(await Promise.all(["sample", "room", "comments", "toString"].map((name) => claude.use(name)))).toEqual([null, null, null, null]);
  });

  // Bug: a poll keeps each vote under the id of who cast it. Without an id it tells even its owner that they may not vote.
  test("whoever may add something has an id: the person the host names, or else this browser, on every visit", async () => {
    const idOn = async (host, options) => (await (await openOn(host, options)).claude.use("user")).id();
    const host = hostOf();
    const first = await openOn(host);
    const id = await (await first.claude.use("user")).id();
    expect(id).toMatch(/^[a-z0-9]{20}$/);
    expect([await idOn(host, { kept: first.kept() }), await idOn(host) === id, await idOn(host, { at: FILE })]).toEqual([id, false, expect.stringMatching(/^[a-z0-9]{20}$/)]);
    host.writable = false;
    expect(await idOn(host)).toBeNull();
    host.document = { people: { me: { id: "u_ana", name: "Ana" } } };
    expect(await idOn(host)).toBe("u_ana");
  });

  // Bug: a slow host answers after the page asked, so the owner of an RSVP page sees what guests see, and no list.
  test("the page hears who it is from the host, however long that takes", async () => {
    const host = hostOf();
    host.document = { owner: true, people: { me: { id: "u_ana", name: "Ana" } } };
    host.answer = (request, own) => (request.path === "/_/meta" ? pause(1500).then(() => own(request)) : undefined);
    const user = await (await openOn(host)).claude.use("user");
    expect(await Promise.all([user.id(), user.isOwner()])).toEqual(["u_ana", true]);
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
    // Bug: the page writes the text it wrote before, somebody else's stays, and the page hears "kept".
    await b.window.storage.set("board", "two", true);
    await until(async () => (await a.window.storage.get("board", true)).value === "two");
    await a.window.storage.set("board", "one", true);
    expect(host.data.kv).toEqual({ board: "one" });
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

  // Bug: a list of what is not done yet leaves out every task that nobody ticked before, and one without a date breaks the order.
  test("a record without the field counts as different, and comes last in either order", async () => {
    const { db } = await openOn(hostOf({ value: { docs: { "tasks/a": { due: "2027-01-02" }, "tasks/b": { due: null, done: false }, "tasks/c": { done: true }, "tasks/d": { due: "2027-01-01" }, "tasks/e": { due: 5 } } } }));
    const ids = async (query) => (await query.get()).docs.map((one) => one.id).join(" ");
    const tasks = db.collection("tasks");
    expect(await ids(tasks.where("done", "!=", true))).toBe("a b d e");
    expect(await ids(tasks.where("due", ">", "2027-01-01"))).toBe("a");
    expect([await ids(tasks.orderBy("due")), await ids(tasks.orderBy("due", "desc"))]).toEqual(["b e d a c", "a d e b c"]);
  });

  // Bug: a board shows who had which idea, stops at a call that is missing, and names nobody.
  test("the page gets the names of the people the host names, and an empty one for anybody else", async () => {
    const host = hostOf();
    host.document = { owner: true, people: { me: { id: "u_ana", name: "Ana" }, members: [{ id: "u_ana", name: "Ana" }, { id: "u_tom", name: "Tom <b>" }] } };
    const user = await (await openOn(host)).claude.use("user");
    const { u_ana, u_tom, u_eva } = await user.profiles(["u_ana", "u_tom", "u_eva"]);
    expect([u_ana, u_tom, u_eva].map(({ id, name, isMe, email }) => [id, name, isMe, email])).toEqual([["u_ana", "Ana", true, null], ["u_tom", "Tom <b>", false, null], ["u_eva", "", false, null]]);
    expect(decodeURIComponent(u_tom.avatarUrl)).toMatch(/^data:image\/svg\+xml;charset=utf-8,<svg .*fill="#[0-9a-f]{6}".*>T<\/text><\/svg>$/);
    expect(await user.me()).toMatchObject({ id: "u_ana", name: "Ana", isOwner: true, canEdit: true });
    expect([await user.name(), (await user.search("to")).map(({ id }) => id)]).toEqual(["Ana", ["u_tom"]]);
  });
});

describe("a page that asks Claude", () => {
  /** An app window of Hyperclay Desktop: one question of an app at a time, the answer in pieces, and an answer the test picks. */
  const appOf = ({ ready = true, answer = (prompt) => ({ value: { text: "about " + prompt, value: { about: prompt } } }) } = {}) => {
    const app = { asked: [], cancelled: [], running: 0 };
    app.post = async ({ id, power, method, args, cancel }, hear) => {
      if (cancel) return app.cancelled.push(cancel);
      if (power !== "ai") return { ok: false, code: "not_declared" };
      if (method === "available") return { ok: true, value: { ready, engine: "claude" } };
      if (app.running) return { ok: false, code: "busy", message: "Another question is running" };
      app.running += 1;
      app.asked.push(args);
      for (const data of ["about ", args.prompt]) hear({ kind: "event", id, name: "text", data });
      await pause(20);
      app.running -= 1;
      if (app.cancelled.includes(id)) return { ok: false, code: "stopped" };
      const { value, code } = answer(args.prompt);
      return code ? { ok: false, code, message: "said by Hyperclay Desktop" } : { ok: true, value };
    };
    return app;
  };
  const inApp = async (app, calls) => (await openOn(hostOf({ calls }), { app: app.post })).window.claude;

  // Bug: a page sends two questions at once, Hyperclay Desktop answers one at a time, and the second one fails.
  test("two questions at once are both answered, and an answer shows while it comes", async () => {
    const app = appOf();
    const sample = await (await inApp(app, "sample")).use("sample");
    const seen = [];
    const answers = await Promise.all([sample("cats", { onText: ({ text }) => seen.push(text), cache: false }), sample.json("dogs", { system: "Be short" })]);
    expect(answers).toEqual([{ text: "about cats" }, { about: "dogs" }]);
    expect(seen).toEqual(["about ", "about cats"]);
    expect(app.asked).toEqual([{ prompt: "cats", json: false }, { prompt: "dogs", json: true, system: "Be short" }]);
  });

  // Bug: a page that knows both ways takes the older one, which can neither stop nor show an answer while it comes.
  test("window.claude.complete is there only for a page that does not know the newer way", async () => {
    expect((await inApp(appOf(), "complete sample")).complete).toBeUndefined();
    expect(await (await inApp(appOf(), "complete")).complete("cats")).toBe("about cats");
  });

  // Bug: a page offers to ask Claude on a computer where nobody can answer.
  test("sample is null when nothing can answer", async () => {
    expect(await (await inApp(appOf({ ready: false }), "sample")).use("sample")).toBeNull();
  });

  // Bug: the page says "try again" where the person said no, or is not signed in.
  test.each([["dismissed", "not_granted"], ["no_engine", "session_expired"], ["rate_limited", "rate_limited"], ["too_large", "prompt_too_large"], ["bad_json", "invalid_json"], ["io_error", "unavailable"]])("%s of Hyperclay Desktop is %s for the page", async (code, said) => {
    const sample = await (await inApp(appOf({ answer: () => ({ code }) }), "sample")).use("sample");
    await expect(sample("cats")).rejects.toMatchObject({ code: said, message: "said by Hyperclay Desktop" });
  });

  // Bug: a page that names no options gets a TypeError of the script in place of an answer.
  test("null in place of options is no options", async () => {
    const sample = await (await inApp(appOf(), "sample")).use("sample");
    expect(await sample("cats", null)).toEqual({ text: "about cats" });
    expect(await sample.json("dogs", null)).toEqual({ about: "dogs" });
  });

  // Bug: Stop in the page leaves Claude working, and the next question waits for it.
  test("a question that is stopped is cancelled, and the next one is answered", async () => {
    const app = appOf();
    const claude = await inApp(app, "sample");
    const sample = await claude.use("sample");
    const stop = new AbortController();
    const first = failsWith(sample("cats", { signal: stop.signal }));
    const next = sample("dogs");
    await until(() => app.asked.length);
    stop.abort();
    expect(await first).toBe("cancelled");
    expect(await next).toEqual({ text: "about dogs" });
    expect(app.cancelled).toHaveLength(1);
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

  // Bug: a person votes for a second idea, and the vote for the first one is gone.
  test("a page that sends only what changes keeps the rest of the record, at every depth", async () => {
    const host = hostOf();
    const { db } = await joined(await openOn(host));
    const votes = db.doc("votes/ann");
    expect(await failsWith(votes.update({ on: { one: true } }))).toBe("invalid_argument");
    await votes.set({ on: { one: true }, days: [1, 2] }, { merge: true });
    await votes.update({ on: { two: true } });
    await votes.set({ on: { three: { yes: 1 } } }, { merge: true });
    await votes.update({ on: { one: null, three: { no: 1 } }, days: [3] });
    expect(host.data.docs["votes/ann"]).toEqual({ on: { one: null, two: true, three: { yes: 1, no: 1 } }, days: [3] });
    await votes.set({ days: [] });
    expect(host.data.docs["votes/ann"]).toEqual({ days: [] });
  });

  // Bug: two people take the last place on a shift at the same moment, both are told that it is theirs, and one of them is not on the list.
  test("only one of two people who claim a record at the same moment gets it, until the claim is over", async () => {
    const host = hostOf();
    const tabs = await twoTabs(host);
    const claims = () => Promise.all(tabs.map(({ db }, i) => db.doc("slots/s1").acquire({ holder: "tab" + i, ttlMs: 1000 })));
    const first = await claims();
    expect(first.map(({ acquired }) => acquired).sort()).toEqual([false, true]);
    const winner = first.findIndex(({ acquired }) => acquired);
    expect(first[winner]).toMatchObject({ holder: "tab" + winner, expiresAt: expect.stringMatching(/^\d{4}-.*Z$/) });
    expect(await claims()).toEqual(first.map(({ acquired }) => expect.objectContaining({ acquired })));
    // Whoever has no claim may still write, as in Claude.
    await tabs[1 - winner].db.doc("slots/s1").set({ name: "Ann" });
    await until(() => !Object.keys(host.data.locks).length);
    expect((await tabs[1 - winner].db.doc("slots/s1").acquire({ holder: "late" })).acquired).toBe(true);
    expect(await failsWith(tabs[0].db.doc("slots/s1").acquire({}))).toBe("invalid_argument");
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
    // A browser refuses such a request when it is larger than 64 KB.
    expect(host.requests.filter(({ method }) => method === "POST").map(({ keepalive }) => keepalive)).toEqual([false]);
    expect(host.data.docs["sheet/main"]).toEqual(large);
  });

  // Bug: a page skips what it hears while its own write is under way, that counts as read, and its next write deletes a card.
  test.each([["skips", false], ["takes", true]])("a page that %s the news during its own writes deletes nobody's card", async (_name, takes) => {
    const host = hostOf({ value: { docs: { "board/main": { note: "", cards: { one: 1 } } } } });
    const [a, b] = await twoTabs(host);
    slowFirst(host, 60);
    let board = null;
    a.db.doc("board/main").onSnapshot((one) => { if (takes || !one.metadata.hasPendingWrites) board = one.data(); });
    await until(() => board);
    let last = null;
    for (const note of ["h", "he", "hel", "hell", "hello", "hello t", "hello th"]) {
      board = { ...board, note };
      last = a.db.doc("board/main").set(board);
      if (note === "hel") await b.db.doc("board/main").update({ cards: { one: 1, ben: 1 } });
      await pause(30);
    }
    await last;
    expect(host.data.docs["board/main"]).toEqual({ note: "hello th", cards: { one: 1, ben: 1 } });
    // Bug: it sends his card back as it saw it, and undoes what he changes next.
    expect(host.requests.flatMap(({ body }) => body?.ops ?? []).filter(({ path }) => path.at(-1) === "ben")).toHaveLength(1);
  });

  // Bug: the same, for a page that listens to a whole list and skips it while one entry of it is under way.
  test("a list that was skipped does not count as read, and an entry the page was not given does not either", async () => {
    const host = hostOf({ value: { docs: { "notes/a": { n: 1 }, "notes/b": { n: 2 } } } });
    const [a, b] = await twoTabs(host);
    slowFirst(host, 150);
    let notes = null;
    a.db.collection("notes").onSnapshot((all) => { if (!all.metadata.hasPendingWrites) notes ??= Object.fromEntries(all.docs.map((one) => [one.id, one.data()])); });
    a.db.collection("notes").orderBy("n").limit(1).onSnapshot(() => {});
    await until(() => notes);
    const own = a.db.doc("notes/a").set({ n: 1, ann: 1 });
    await b.db.doc("notes/b").update({ ben: 1 });
    await pause(40);
    await a.db.doc("notes/b").set({ ...notes.b, ann: 1 });
    await own;
    expect(host.data.docs).toEqual({ "notes/a": { n: 1, ann: 1 }, "notes/b": { n: 2, ben: 1, ann: 1 } });
  });

  // Bug: a page that renames its board counts as having read all of it, and its next write deletes what others added.
  test("a page that updates one field and later sends its board deletes nobody's card", async () => {
    const host = hostOf({ value: { docs: { "board/main": { title: "Trip", cards: { one: 1 } } } } });
    const [a, b] = await twoTabs(host);
    const board = (await a.db.doc("board/main").get()).data();
    await b.db.doc("board/main").update({ cards: { one: 1, ben: 1 } });
    await pause(20);
    board.title = "Trip to Rome";
    await a.db.doc("board/main").update({ title: board.title });
    board.cards.two = 1;
    await a.db.doc("board/main").set(board);
    expect(host.data.docs["board/main"]).toEqual({ title: "Trip to Rome", cards: { one: 1, ben: 1, two: 1 } });
  });

  // Bug: a visitor's connection needs longer than a second, the page starts a new poll, and 57 votes are 0 again.
  test("what a page writes before the host has answered adds, and takes nothing back", async () => {
    const host = hostOf();
    const first = await joined(await openOn(host));
    await first.db.doc("counter/main").set({ n: 57, by: { ann: 1 } });
    host.answer = (request, own) => (request.path === "/_/sync/data" && request.method === "GET" ? pause(1400).then(() => own(request)) : undefined);
    const slow = await openOn(host);
    const poll = slow.db.doc("counter/main");
    expect((await poll.get()).exists).toBe(false);
    const writes = [poll.set({ n: 0, by: {}, title: "Lunch" }), slow.db.doc("votes/tom").set({ n: 1 })];
    await pause(20);
    expect([(await poll.get()).data().n, slow.window.dispatchEvent(new slow.window.Event("beforeunload", { cancelable: true }))]).toEqual([0, false]);
    await Promise.all(writes);
    expect(host.data.docs).toEqual({ "counter/main": { n: 57, by: { ann: 1 }, title: "Lunch" }, "votes/tom": { n: 1 } });
    expect((await poll.get()).data()).toEqual({ n: 57, by: { ann: 1 }, title: "Lunch" });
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
  test.each([503, 408, 425])("a host that answers %d gets the write later, and until then the page is not told that it is kept", async (status) => {
    const host = hostOf({ value: { docs: { "votes/tom": { n: 1 } } } });
    let down = true;
    host.answer = ({ path }) => (down && path === "/_/meta" ? { status, body: null } : undefined);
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

  // Bug: the first of two writes is lost, goes out again after the second, and the older text stays.
  test.each([
    ["a text", (doc) => doc.set({ text: "At 5", by: "ann" }), (doc) => doc.set({ text: "At 5, bring the keys", by: "ann" }), { text: "At 5, bring the keys", by: "ann" }],
    ["a record that was taken out and made again", (doc) => doc.delete(), (doc) => doc.set({ text: "New" }), { text: "New" }],
  ])("a write that was lost does not undo a later one: %s", async (_case, first, second, left) => {
    const host = hostOf({ value: { docs: { "note/main": { text: "", by: "ann" } } } });
    const tab = await joined(await openOn(host));
    let sent = 0;
    host.answer = ({ method }) => (method !== "POST" || (sent += 1) > 1 ? undefined : pause(60).then(() => {
      for (const source of [...host.streams.values()]) source.fail();
      return { status: 0 };
    }));
    const doc = tab.db.doc("note/main");
    await doc.get();
    const writes = [first(doc)];
    await pause(20);
    writes.push(second(doc));
    await Promise.all(writes);
    expect([host.data.docs["note/main"], (await doc.get()).data()]).toEqual([left, left]);
  });

  // Bug: a new version of the page came without the data tag, and the votes of an open tab wait for ever or go nowhere.
  test.each([["after a restart", true], ["while the tab is open", false]])("a room that has no place for the data any more: %s", async (_when, restarts) => {
    const host = hostOf({ value: { docs: { "votes/ann": { n: 1 } } } });
    const tab = await joined(await openOn(host));
    const rooms = createRooms();
    const room = rooms.open("/page.html", pageOf({ tag: "" }), { nodeId: "n" });
    host.answer = ({ path, method, client }) => {
      if (path !== "/_/sync/data") return undefined;
      return method === "GET" ? { status: 200, body: { ...rooms.state(room, client, null), conn: 1 } } : { status: 404, body: { code: "no-store" } };
    };
    if (restarts) for (const source of [...host.streams.values()]) source.fail();
    await tab.db.doc("votes/ben").set({ n: 1 });
    expect(Object.values(tab.kept()).join()).toContain("votes/ben");
    await until(() => tab.warnings.some((text) => text.includes("stays only in this browser")));
    expect((await tab.db.collection("votes").get()).size).toBe(2);
  });

  // Bug: the server answers with its error page for a minute, and what people add in that minute stays in one browser.
  test("a host that is gone after the page has joined is waited for", async () => {
    const host = hostOf();
    const tab = await joined(await openOn(host));
    let gone = true;
    host.answer = ({ path }) => (!gone ? undefined : path === "/_/meta" ? { status: 404, body: null } : { status: 0 });
    for (const source of [...host.streams.values()]) source.fail();
    await until(() => host.requests.filter(({ path }) => path === "/_/meta").length === 2);
    const write = tab.db.doc("votes/ann").set({ n: 1 });
    await pause(50);
    expect(tab.kept()).toEqual({});
    gone = false;
    await write;
    expect(host.data.docs["votes/ann"]).toEqual({ n: 1 });
  }, 10_000);

  // Bug: the laptop slept, the connection is dead and nobody says so, and the page shows an old count until it is opened again.
  test.each([["online"], ["pagehide", "pageshow"]])("a connection that died without a word is made again: %s", async (...types) => {
    const host = hostOf();
    const [a, b] = await twoTabs(host);
    [...host.streams.values()][0].say = () => {};
    const write = a.db.doc("votes/ann").set({ n: 1 });
    await b.db.doc("votes/ben").set({ n: 1 });
    await pause(50);
    expect((await a.db.doc("votes/ben").get()).exists).toBe(false);
    for (const type of types) a.window.dispatchEvent(new a.window.Event(type));
    await write;
    expect((await a.db.collection("votes").get()).docs.map((one) => one.id).sort()).toEqual(["ann", "ben"]);
  });

  // Bug: seven tabs of one folder are open, each holds one of the six connections a browser has for an address, and
  // nothing is saved in any of them.
  test("a tab nobody looks at gives its connection back, writes all the same, and catches up", async () => {
    const host = hostOf();
    const [a, b] = await twoTabs(host);
    const show = (hidden) => {
      Object.defineProperty(a.window.document, "hidden", { value: hidden, configurable: true });
      a.window.document.dispatchEvent(new a.window.Event("visibilitychange"));
    };
    slowFirst(host, 5500);
    const early = a.db.doc("votes/early").set({ n: 1 });
    show(true);
    await early;
    expect(host.streams.size).toBe(2);
    host.answer = () => undefined;
    await until(() => host.streams.size === 1, { timeout: 10_000 });
    await b.db.doc("votes/ben").set({ n: 1 });
    expect((await a.db.doc("votes/ben").get()).exists).toBe(false);
    await a.db.doc("votes/ann").set({ n: 1 });
    expect(host.data.docs["votes/ann"]).toEqual({ n: 1 });
    await until(() => host.streams.size === 1, { timeout: 10_000 });
    await b.db.doc("votes/cem").set({ n: 1 });
    show(false);
    await until(async () => (await a.db.collection("votes").get()).size === 4);
  }, 40_000);

  // Bug: somebody brings back last week's entries, and a tab that is open since before writes today's over them. Many
  // pages put back what they miss.
  test.each([["in front", false], ["behind another tab", true]])("a tab %s is loaded again when older entries were put in the place of what it holds", async (_, hidden) => {
    const host = hostOf();
    host.replaced = 2;
    const [a, b] = await twoTabs(host);
    await a.db.doc("votes/ann").set({ n: 1 });
    await a.db.doc("votes/ben").set({ n: 1 });
    const reloads = () => a.warnings.filter((text) => text.includes("navigation")).length;
    const show = (value) => {
      Object.defineProperty(a.window.document, "hidden", { value, configurable: true });
      a.window.document.dispatchEvent(new a.window.Event("visibilitychange"));
    };
    a.db.collection("votes").onSnapshot((all) => { if (all.size < 2) a.db.doc("votes/ben").set({ n: 1 }).catch(() => {}); });
    if (hidden) {
      show(true);
      await until(() => host.streams.size === 1, { timeout: 10_000 });
    }
    expect(reloads()).toBe(0);
    host.replace({ docs: { "votes/ann": { n: 1 } } });
    if (hidden) show(false);
    await until(() => reloads() === 1);
    await pause(1500);
    expect([host.data.docs, reloads()]).toEqual([{ "votes/ann": { n: 1 } }, 1]);
    b.close();
    const later = await joined(await openOn(host));
    await later.db.doc("votes/cem").set({ n: 1 });
    expect([Object.keys(host.data.docs), later.warnings]).toEqual([["votes/ann", "votes/cem"], []]);
  }, 30_000);

  // Bug: the owner opens the page to visitors and it moves to an address of its own. In the tab that is still open at the
  // old one, everything they type from then on is never kept.
  test("a tab whose page got another address is loaded again, once", async () => {
    const host = hostOf();
    const tab = await joined(await openOn(host));
    host.answer = ({ path }) => (path === "/_/meta" ? { status: 409, body: { code: "moved" } } : undefined);
    for (const source of [...host.streams.values()]) source.fail();
    const reloads = () => tab.warnings.filter((text) => text.includes("navigation")).length;
    await until(() => reloads() === 1, { timeout: 5000 });
    await pause(1500);
    expect(reloads()).toBe(1);
  }, 10_000);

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

describe("a page that visitors may add to", () => {
  /** A host that takes entries from somebody without an account, and lists them as it did up to `late` ms ago. */
  const openTo = ({ places = ["votes"], docs = {}, late = 0, say = () => undefined } = {}) => {
    const host = hostOf({ value: { docs } }, { writable: false });
    host.document = { entries: { places }, people: { me: { id: "v_1", name: "" } } };
    host.tellsReaders = true;
    host.taken = [];
    let listed = JSON.stringify({ docs });
    let token = 0;
    host.answer = ({ path, method, body, query, headers }) => {
      if (path === "/_/form-token") return { status: 200, body: { token: "t" + (token += 1) } };
      if (path === "/_/sync/data" && query.get("store")) return headers["If-None-Match"] === listed ? { status: 304 } : { status: 200, body: JSON.parse(listed), etag: listed };
      if (path !== "/_/entries" || method !== "POST") return undefined;
      const other = say(body, host.taken.length);
      if (other) return other;
      host.taken.push([body.path, body.value]);
      if (body.value === null) delete docs[body.path];
      else docs[body.path] = body.value;
      const now = JSON.stringify({ docs });
      setTimeout(() => { listed = now; }, late);
      return { status: 200, body: { ok: true } };
    };
    return host;
  };
  const look = (tab) => tab.window.document.dispatchEvent(new tab.window.Event("visibilitychange"));
  const names = async (tab, path) => (await tab.db.collection(path).get()).docs.map((one) => one.id);

  // Bug: a visitor's own vote is gone from the screen for two seconds, and they vote again.
  test("a visitor sees what they added, also while the host still lists what was there before", async () => {
    const host = openTo({ docs: { "votes/ann": { n: 1 } }, late: 400 });
    const tab = await openOn(host);
    const seen = [];
    tab.db.collection("votes").onSnapshot((all) => seen.push(all.docs.map((one) => one.id).join()));
    await tab.db.doc("votes/v_1").set({ n: 2 });
    look(tab);
    await pause(100);
    await tab.db.doc("votes/ann").get();
    expect(await names(tab, "votes")).toEqual(["ann", "v_1"]);
    expect(seen.slice(seen.indexOf("ann,v_1")).every((each) => each === "ann,v_1")).toBe(true);
    await tab.db.doc("votes/v_1").update({ why: "sun" });
    await tab.db.doc("votes/v_1").delete();
    look(tab);
    await pause(100);
    expect([await names(tab, "votes"), host.taken]).toEqual([["ann"], [["votes/v_1", { n: 2 }], ["votes/v_1", { n: 2, why: "sun" }], ["votes/v_1", null]]]);
    expect(host.requests.filter(({ method, path }) => method === "STREAM" || (method === "POST" && path !== "/_/entries"))).toEqual([]);
  });

  // Bug: somebody votes on their phone, sees their vote, closes the tab at once, and the vote was never sent.
  test("the first entry is on its way as soon as the visitor sees it", async () => {
    const host = openTo();
    const answer = host.answer;
    host.answer = (request, own) => (request.path === "/_/form-token" ? pause(200).then(() => answer(request, own)) : answer(request, own));
    const { db } = await openOn(host);
    await db.doc("votes/v_1").get();
    await pause(400);
    db.doc("votes/v_1").set({ n: 1 });
    await pause(20);
    expect(host.requests.filter(({ path }) => path === "/_/entries").map(({ body, keepalive }) => [body.path, keepalive])).toEqual([["votes/v_1", true]]);
  });

  // Bug: the owner takes a vote out, and it stays on the screen of whoever cast it, for as long as the page is open.
  test("a record that its owner took out leaves the screen of the visitor who added it", async () => {
    const host = openTo();
    const tab = await openOn(host);
    await tab.db.doc("votes/v_1").set({ n: 2 });
    const answer = host.answer;
    host.answer = (request, own) => (request.query?.get("store") ? { status: 200, body: { docs: {} }, etag: "later" } : answer(request, own));
    await pause(2600);
    look(tab);
    await until(async () => (await names(tab, "votes")).length === 0);
  });

  // Bug: two fast clicks on a quiz send two answers, the first one arrives last, and the older answer is kept.
  test("the changes of one record go out one after the other, and the last one stays", async () => {
    const host = openTo();
    let slow = true;
    const answer = host.answer;
    host.answer = (request, own) => {
      if (request.path !== "/_/entries" || !slow) return answer(request, own);
      slow = false;
      return pause(300).then(() => answer(request, own));
    };
    const { db } = await openOn(host);
    const first = db.doc("votes/v_1").set({ n: 1 });
    await until(() => !slow);
    await Promise.all([first, ...[2, 3].map((n) => db.doc("votes/v_1").set({ n }))]);
    expect([host.taken, (await db.doc("votes/v_1").get()).data()]).toEqual([[["votes/v_1", { n: 1 }], ["votes/v_1", { n: 3 }]], { n: 3 }]);
  });

  // Bug: the page shows a sign-up that nobody kept, and its author does not come back to look.
  test.each([
    ["closed", 403, "permission_denied"], ["not-yours", 403, "permission_denied"], ["no-cookie", 403, "permission_denied"],
    ["full", 409, "quota_exceeded"], ["too-large", 413, "quota_exceeded"],
  ])("an entry the host does not take is off the screen, and the page and the person hear it: %s", async (code, status, said) => {
    const host = openTo({ docs: { "votes/ann": { n: 1 } }, say: () => ({ status, body: { code, msg: "Said by the host" } }) });
    const tab = await openOn(host);
    expect([await failsWith(tab.db.doc("votes/ann").set({ n: 9 })), await failsWith(tab.db.doc("votes/v_1").set({ n: 1 }))]).toEqual([said, said]);
    expect([await names(tab, "votes"), (await tab.db.doc("votes/ann").get()).data()]).toEqual([["ann"], { n: 1 }]);
    await until(() => tab.warnings.length);
    expect(tab.warnings).toEqual(["Said by the host"]);
  });

  // Bug: the page writes its own settings when it opens, that place is closed, and every visitor is greeted by a refusal.
  test("a person who did nothing yet reads no refusal", async () => {
    const tab = await openOn(openTo({ say: () => ({ status: 403, body: { code: "closed", msg: "Said by the host" } }) }));
    tab.window.navigator.userActivation = { hasBeenActive: false };
    expect([await failsWith(tab.db.doc("event/info").set({ n: 1 })), tab.warnings]).toEqual(["permission_denied", []]);
    tab.window.navigator.userActivation = { hasBeenActive: true };
    await failsWith(tab.db.doc("votes/v_1").set({ n: 1 }));
    await until(() => tab.warnings.length === 1);
  });

  // Bug: fifty people vote in the same minute, the host asks some of them to wait, and their votes are lost.
  test("an entry is sent again when the host is busy, not reached, or no longer takes the token", async () => {
    const no = [{ status: 429, body: { code: "limited" }, retry: "1" }, { status: 0 }, { status: 400, body: { code: "form-token" } }];
    const host = openTo({ say: () => no.shift() });
    const { db } = await openOn(host);
    await db.doc("votes/v_1").set({ n: 1 });
    const tokens = host.requests.filter(({ path }) => path === "/_/entries").map(({ body }) => body.formToken);
    expect([host.taken, tokens]).toEqual([[["votes/v_1", { n: 1 }]], ["t1", "t1", "t1", "t2"]]);
  }, 10_000);

  // Bug: the page hides its form from visitors, or shows them the controls of its owner.
  test("a visitor may add and is no editor, from the first click on, and a page that takes nothing says so", async () => {
    const mayDo = async (tab) => {
      const user = await tab.claude.use("user");
      return [await user.can("data.write"), await user.canEdit(), await user.isOwner(), await user.id()];
    };
    const host = openTo();
    const answer = host.answer;
    host.answer = (request, own) => (request.path === "/_/meta" ? pause(300).then(() => own(request)) : answer(request, own));
    const tab = await openOn(host);
    const early = tab.db.doc("votes/v_1").set({ n: 1 });
    expect(await mayDo(tab)).toEqual([true, false, false, "v_1"]);
    await early;
    expect(host.taken).toEqual([["votes/v_1", { n: 1 }]]);
    const claim = async (path) => (await tab.db.doc(path).acquire({ holder: "v_1" })).acquired;
    expect([await claim("votes/v_1"), await claim("votes/free")]).toEqual([false, true]);
    const shut = await openOn(openTo({ places: [] }));
    expect([(await mayDo(shut))[0], await failsWith(shut.db.doc("votes/v_1").set({ n: 1 }))]).toEqual([false, "permission_denied"]);
  });

  // Bug: the owner corrects a name, the entry moves into the owner's data, and its author can never change it again.
  test("an entry that the owner changes, takes out and puts back stays the entry of its author", async () => {
    const host = hostOf({ tag: dataTag({ docs: { "votes/ann": { n: 1 } } }) + visitorsTag({ docs: { "votes/v_1": { n: 2 } }, own: { docs: { "votes/v_1": "lock" } } }) });
    const [tab, other] = await twoTabs(host);
    expect(await names(tab, "votes")).toEqual(["ann", "v_1"]);
    await tab.db.doc("votes/v_1").update({ why: "sun" });
    expect([host.data.docs, host.visitors]).toEqual([{ "votes/ann": { n: 1 } }, { docs: { "votes/v_1": { n: 2, why: "sun" } }, own: { docs: { "votes/v_1": "lock" } } }]);
    await tab.db.doc("votes/v_1").delete();
    expect(host.visitors).toEqual({ docs: {}, own: { docs: {} } });
    await until(async () => (await names(other, "votes")).join() === "ann");
    await tab.db.doc("votes/v_1").set({ n: 2 });
    await tab.db.doc("votes/tom").set({ n: 3 });
    expect([host.data.docs, host.visitors]).toEqual([{ "votes/ann": { n: 1 }, "votes/tom": { n: 3 } }, { docs: { "votes/v_1": { n: 2 } }, own: { docs: { "votes/v_1": "lock" } } }]);
    await until(async () => (await names(other, "votes")).length === 3);
  });

  // Bug: the owner keeps a copy of the page, opens it from disk, and the sign-ups are not there.
  test("a copy that is opened from disk shows what visitors added", async () => {
    const host = hostOf({ tag: dataTag({ docs: { "votes/ann": { n: 1 } } }) + visitorsTag({ docs: { "votes/v_1": { n: 2 } }, own: { docs: { "votes/v_1": "lock" } } }) });
    const tab = await openOn(host, { at: FILE });
    await tab.db.doc("votes/v_1").update({ n: 5 });
    const again = await openOn(host, { at: FILE, kept: tab.kept() });
    expect([await names(again, "votes"), (await again.db.doc("votes/v_1").get()).data()]).toEqual([["ann", "v_1"], { n: 5 }]);
  });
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
    expect(first.warnings.filter((text) => text.includes("stays only in this browser"))).toHaveLength(1);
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
      expect(tab.warnings.join()).toContain("stays only in this browser");
      expect(host.requests.filter(({ method }) => method === "POST")).toEqual([]);
    }
  });
});
