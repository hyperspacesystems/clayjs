import { jest } from "@jest/globals";

// Scenario: `await clay.use("open")` gives a page reveal(path), folder(path) and
// document(path). Each posts {action, path} to the same-origin URL the host named
// and resolves to undefined; a refusal rejects with the host's own sentence. A
// host that names no `open` action leaves the page with nothing to call.

const POST_URL = "/_/open/tok";

function metaWith(actions) {
  return {
    spec: 1,
    extensions: [],
    document: actions === undefined ? null : { actions },
  };
}

function offeredMeta(post = location.origin + POST_URL) {
  return metaWith({ open: { post } });
}

// A fresh clay.use per test, with fetch answering discovery from `meta` and
// recording every other request. `reply` is what the host answers to a request.
async function freshOpen(meta, reply = { ok: true }) {
  jest.resetModules();
  const posts = [];
  global.fetch = jest.fn(async (url, init = {}) => {
    if (String(url).includes("/_/meta")) {
      return { ok: true, text: async () => JSON.stringify(meta) };
    }
    posts.push({ url: String(url), init });
    return { ok: true, json: async () => reply };
  });
  const { use } = await import("../../src/core/use.js");
  return { use, posts };
}

beforeEach(() => {
  window.clay = {};
});

// Guards: a page that shows its buttons only when clay.use("open") is non-null
// gets them exactly when the host named the action. Bug that fails it: use()
// answering without reading the host's offer.
test("open is offered when the host names a same-origin post", async () => {
  const { use } = await freshOpen(offeredMeta());
  const open = await use("open");

  expect(Object.isFrozen(open)).toBe(true);
  expect(typeof open.reveal).toBe("function");
  expect(typeof open.folder).toBe("function");
  expect(typeof open.document).toBe("function");
});

// Guards: the host receives the path the page named, through the body and the
// Document-URL header, and the page gets nothing back. Bug that fails it: a call
// that posts the wrong action, or resolves with the host's reply.
test("each call posts its action and path and resolves on ok", async () => {
  const { use, posts } = await freshOpen(offeredMeta());
  const open = await use("open");

  for (const [call, action, path] of [
    ["reveal", "reveal", "~/notes.txt"],
    ["folder", "folder", "~/projects"],
    ["document", "document", "~/a.pdf"],
  ]) {
    posts.length = 0;
    await expect(open[call](path)).resolves.toBeUndefined();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(location.origin + POST_URL);
    expect(posts[0].init.method).toBe("POST");
    expect(JSON.parse(posts[0].init.body)).toEqual({ action, path });
    expect(posts[0].init.headers["Document-URL"]).toBe(location.href);
  }
});

// Guards: a person who sees a refusal sees the host's own words, not a generic
// failure. Bug that fails it: treating a refused request as done.
test("a refusal rejects with the host's sentence", async () => {
  const { use } = await freshOpen(offeredMeta(), {
    ok: false,
    message: "Paths in hidden folders cannot be opened.",
  });
  const open = await use("open");
  const { OpenError } = await import("../../src/core/page-open.js");

  await expect(open.document("~/.secret/a.pdf")).rejects.toBeInstanceOf(OpenError);
  await expect(open.document("~/.secret/a.pdf")).rejects.toThrow(
    "Paths in hidden folders cannot be opened.",
  );
});

test("open is null without the action or with another origin", async () => {
  const none = await freshOpen(metaWith(undefined));
  expect(await none.use("open")).toBeNull();

  const noBlock = await freshOpen({ spec: 1, extensions: [] });
  expect(await noBlock.use("open")).toBeNull();

  const elsewhere = await freshOpen(offeredMeta("http://elsewhere.localhost:1/_/open/tok"));
  expect(await elsewhere.use("open")).toBeNull();
});

// Guards: a page that passes a path it never filled in learns so instead of
// silently asking the host to open an empty path. Bug that fails it: posting
// before checking the path.
test("an empty path is a TypeError and posts nothing", async () => {
  const { use, posts } = await freshOpen(offeredMeta());
  const open = await use("open");

  await expect(open.reveal("")).rejects.toBeInstanceOf(TypeError);
  expect(posts).toHaveLength(0);
});
