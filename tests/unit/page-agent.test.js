import { jest } from "@jest/globals";

// Scenario: `await clay.use("agent")` gives a page a way to tell the live Claude
// Code or Antigravity session bound to this file that it has answers to read.
// The notice names no session: the host resolves the target from the page token.
// A refusal rejects with the host's own code and sentence.

const POST_URL = "/_/agent-send/tok";

function metaWith(actions) {
  return {
    spec: 1,
    extensions: [],
    document: actions === undefined ? null : { actions },
  };
}

function offeredMeta() {
  return metaWith({ agent: { post: location.origin + POST_URL, label: "Claude Code" } });
}

// A fresh clay.use per test, with fetch answering discovery from `meta` and
// recording every other request. `reply` is what the host answers to a notice.
async function freshAgent(meta = offeredMeta(), reply = { ok: true }, fail = null) {
  jest.resetModules();
  const posts = [];
  global.fetch = jest.fn(async (url, init = {}) => {
    if (String(url).includes("/_/meta")) {
      return { ok: true, text: async () => JSON.stringify(meta) };
    }
    posts.push({ url: String(url), init });
    if (fail) throw fail;
    return { ok: true, json: async () => reply };
  });
  const pageAgent = await import("../../src/core/page-agent.js");
  const { use } = await import("../../src/core/use.js");
  return { use, posts, pageAgent };
}

beforeEach(() => {
  delete window.clayEditMode;
  window.clay = {};
});

// Guards: the host learns which file asked and what it wants, and the page learns
// how the notice travelled and to whom. Bug that fails it: dropping the
// Document-URL header, or posting keys the host does not read.
test("notify posts the mode, the action and this page's URL", async () => {
  const { use, posts } = await freshAgent(offeredMeta(), {
    ok: true,
    via: "message",
    target: "Claude Code",
    busy: true,
  });
  const agent = await use("agent");

  const result = await agent.notify({ action: "answers" });

  expect(posts).toHaveLength(1);
  expect(posts[0].url).toBe(location.origin + POST_URL);
  expect(posts[0].init.method).toBe("POST");
  expect(posts[0].init.credentials).toBe("same-origin");
  expect(posts[0].init.headers["Document-URL"]).toBe(location.href);
  expect(JSON.parse(posts[0].init.body)).toEqual({ mode: "notify", action: "answers" });
  expect(result).toEqual({ ok: true, via: "message", target: "Claude Code", busy: true });
});

// Guards: a page cannot turn this handle into a way to make the host do something
// else. Bug that fails it: removing the closed set of allowed actions.
test("an action outside the enum is a TypeError and posts nothing", async () => {
  const { use, posts } = await freshAgent();
  const agent = await use("agent");

  await expect(agent.notify({ action: "shell" })).rejects.toBeInstanceOf(TypeError);
  expect(posts).toHaveLength(0);
});

// Guards: a page whose file is no longer bound to a session, or whose host has
// gone away, sees a failure it can report instead of a false success. Bug that
// fails it: swallowing a refusal, or resolving { ok: false } instead of throwing.
test("a refusal and an unreachable host both reject with an AgentError", async () => {
  const refused = await freshAgent(offeredMeta(), {
    ok: false,
    code: "not_bound",
    message: "This file is no longer linked to a session.",
  });
  const agent = await refused.use("agent");
  const { AgentError } = refused.pageAgent;

  await expect(agent.notify({ action: "answers" })).rejects.toBeInstanceOf(AgentError);
  const error = await agent.notify({ action: "answers" }).catch((err) => err);
  expect(error.code).toBe("not_bound");
  expect(error.message).toBe("This file is no longer linked to a session.");

  const gone = await freshAgent(offeredMeta(), { ok: true }, new Error("offline"));
  const orphan = await gone.use("agent");
  const down = await orphan.notify({ action: "answers" }).catch((err) => err);
  expect(down).toBeInstanceOf(gone.pageAgent.AgentError);
  expect(down.code).toBe("host_gone");
});

// Guards: in edit mode, notify() flushes pending edits to disk before waking
// the live session, and fails with AgentError("not_saved") without posting if
// saving fails or saves are held. Bug that fails it: dropping flushSave() so
// the agent collects stale answers from disk.
test("notify flushes clay.save before posting in edit mode and refuses when save fails", async () => {
  window.clayEditMode = true;
  const order = [];
  window.clay = {
    save: jest.fn(async () => {
      order.push("save");
      return { ok: true };
    }),
  };
  const { use, posts } = await freshAgent(offeredMeta(), { ok: true, via: "message", target: "Claude Code" });
  const origFetch = global.fetch;
  global.fetch = jest.fn(async (url, init) => {
    if (String(url).includes("/_/agent-send/")) order.push("post");
    return origFetch(url, init);
  });
  const agent = await use("agent");
  await agent.notify({ action: "review" });

  expect(window.clay.save).toHaveBeenCalledTimes(1);
  expect(order).toEqual(["save", "post"]);
  expect(posts).toHaveLength(1);

  window.clay = {
    save: jest.fn(async () => ({ ok: false, msgType: "error", msg: "disk full" })),
  };
  const err = await agent.notify({ action: "review" }).catch((e) => e);
  expect(err.name).toBe("AgentError");
  expect(err.code).toBe("not_saved");
  expect(posts).toHaveLength(1);
});
