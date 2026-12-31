import { jest } from "@jest/globals";

// Scenario: `await clay.use("agent")` gives a page a way to tell the live Claude
// Code or Antigravity session bound to this file that it has answers to read.
// The notice names no session: the host resolves the target from the page token.
// Hyperclay Desktop delivers at once. hyperclay.com asks for a passkey, holds the Send,
// and answers a status resource the page follows until the agent has it.

const POST_URL = "/_/agent-send/tok";
const STATUS_PATH = "/_/agent-send/0f8e2a54-4b0c-4d3e-9a51-6f0e1c2d3b4a";
const RECEIPT = "0f8e2a54-4b0c-4d3e-9a51-6f0e1c2d3b4a";
const CHALLENGE_ID = "5d1f3c2a-8b7e-4f60-9d21-0a3b4c5d6e7f";
const EXPIRES = "2026-12-20T00:00:00.000Z";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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

function remoteMeta() {
  return metaWith({ agent: { post: location.origin + "/_/agent-send" } });
}

function response({ status = 200, body = null, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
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

// The remote host: every request other than discovery takes the next step in order.
async function remoteAgent(steps, meta = remoteMeta()) {
  jest.resetModules();
  const requests = [];
  const discovery = [];
  global.fetch = jest.fn(async (url, init = {}) => {
    if (String(url).includes("/_/meta")) {
      discovery.push({ url: String(url), init });
      return response({ body: meta });
    }
    requests.push({ url: String(url), init });
    const step = steps.shift();
    if (!step) throw new Error("no answer scripted for " + url);
    if (step.before) step.before();
    if (step.throws) throw step.throws;
    return response(step);
  });
  const pageAgent = await import("../../src/core/page-agent.js");
  const { use } = await import("../../src/core/use.js");
  const agent = await use("agent");
  return { agent, requests, discovery, pageAgent };
}

const verifyStep = (publicKey = { challenge: "AAEC", rpId: "hyperclay.test", userVerification: "required",
  allowCredentials: [{ type: "public-key", id: "AQID" }] }) =>
  ({ status: 401, body: { ok: false, code: "verify", verify: { id: CHALLENGE_ID, publicKey } } });
const waitingStep = (reason, statusHref = location.origin + STATUS_PATH) =>
  ({ status: 202, body: { ok: true, status: "waiting", via: "remote", reason, receipt: RECEIPT, expiresAt: EXPIRES, statusHref } });
const viewStep = (body, status = 200) => ({ status, body });
const delivered = viewStep({ ok: true, status: "delivered", via: "remote", deliveredAt: EXPIRES });

const bodyOf = (request) => JSON.parse(request.init.body);

function passkeys({ helpers = true, get } = {}) {
  global.PublicKeyCredential = function PublicKeyCredential() {};
  if (helpers) global.PublicKeyCredential.parseRequestOptionsFromJSON = (json) => ({ parsed: json });
  const credentials = { get: jest.fn(get ?? (async () => ({ toJSON: () => ({ id: "cred-1", type: "public-key" }) }))) };
  Object.defineProperty(navigator, "credentials", { value: credentials, configurable: true });
  return credentials;
}

beforeEach(() => {
  delete window.clayEditMode;
  window.clay = {};
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  delete document.hidden;
  delete global.PublicKeyCredential;
  delete navigator.credentials;
  delete document.permissionsPolicy;
  delete document.featurePolicy;
  document.documentElement.removeAttribute("documentetag");
});

// Guards: the host learns which file asked and what it wants, and the page learns
// how the notice travelled and to whom. Bug that fails it: dropping the
// Document-URL header, or posting keys the host does not read.
test("notify posts the version, the mode, the action, a request id and this page's URL", async () => {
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
  expect(JSON.parse(posts[0].init.body)).toEqual({ v: 1, mode: "notify", action: "answers", requestId: expect.stringMatching(UUID) });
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

// Guards: a host that can ask for a passkey offers the action only to a page that
// says it can finish that step. Bug that fails it: dropping the header from
// discovery, so hyperclay.com never offers Send to any page.
test("discovery tells the host this page understands agent action version 1", async () => {
  const { agent, discovery } = await remoteAgent([]);

  expect(agent).not.toBeNull();
  expect(discovery).toHaveLength(1);
  expect(discovery[0].init.headers["Agent-Action-Version"]).toBe("1");
});

// Guards: a Send on the Mac keeps today's behavior: one post, an answer at once,
// no status reports and no polling. Bug that fails it: treating every accepted
// answer as waiting, or following a status after delivery.
test("a Hyperclay Desktop answer resolves at once, reports no status and asks for nothing more", async () => {
  const onStatus = jest.fn();
  const { agent, requests } = await remoteAgent([viewStep({ ok: true, via: "resume", target: "Claude Code", busy: false })],
    offeredMeta());

  const result = await agent.notify({ action: "answers", onStatus });

  expect(result).toEqual({ ok: true, via: "resume", target: "Claude Code", busy: false });
  expect(onStatus).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
});

// Guards: the Send names the version this tab saved, so the host refuses it when the
// file moved on. Bug that fails it: dropping If-Match (every Send is refused 412),
// or sending a stamp this tab never received.
test("the post names the version this tab holds as If-Match, and sends none when it holds none", async () => {
  document.documentElement.setAttribute("documentetag", '"etag-from-serve"');
  const stamped = await remoteAgent([viewStep({ ok: true, via: "message" })]);
  await stamped.agent.notify();
  expect(stamped.requests[0].init.headers["If-Match"]).toBe('"etag-from-serve"');

  document.documentElement.removeAttribute("documentetag");
  const bare = await remoteAgent([viewStep({ ok: true, via: "message" })]);
  await bare.agent.notify();
  expect(bare.requests[0].init.headers).not.toHaveProperty("If-Match");
});

// Guards: the whole remote Send. The passkey answer travels under the same request id
// the host bound its challenge to, the page hears verifying once and each new waiting
// reason once, and the call ends only when the agent has the message. Bugs that fail
// it: a new request id on the second post, an onStatus call for every poll, or
// resolving on the 202 instead of on delivered.
test("a verify answer runs the passkey step, posts the answer under the same request id, and follows the status until delivered", async () => {
  const credentials = passkeys();
  const onStatus = jest.fn();
  const { agent, requests } = await remoteAgent([
    verifyStep(),
    waitingStep("computer_offline"),
    viewStep({ ok: true, status: "waiting", reason: "syncing", expiresAt: EXPIRES }),
    viewStep({ ok: true, status: "waiting", reason: "syncing", expiresAt: EXPIRES }),
    delivered,
  ]);
  jest.useFakeTimers();

  const pending = agent.notify({ action: "answers", onStatus });
  await jest.advanceTimersByTimeAsync(3000);
  await jest.advanceTimersByTimeAsync(3000);
  await jest.advanceTimersByTimeAsync(3000);

  await expect(pending).resolves.toEqual({ ok: true, via: "remote", target: "Agent", busy: false });
  expect(credentials.get).toHaveBeenCalledTimes(1);
  expect(credentials.get.mock.calls[0][0].publicKey).toEqual({ parsed: verifyStep().body.verify.publicKey });
  const [first, second, ...polls] = requests;
  expect(bodyOf(second)).toEqual({ ...bodyOf(first), verify: { id: CHALLENGE_ID, credential: { id: "cred-1", type: "public-key" } } });
  expect(polls.map((poll) => poll.url)).toEqual(Array(3).fill(location.origin + STATUS_PATH));
  expect(polls.every((poll) => poll.init.credentials === "same-origin" && poll.init.cache === "no-store")).toBe(true);
  expect(onStatus.mock.calls.map(([update]) => update)).toEqual([
    { status: "verifying" },
    { status: "waiting", reason: "computer_offline", expiresAt: EXPIRES },
    { status: "waiting", reason: "syncing", expiresAt: EXPIRES },
  ]);
});

// Guards: browsers without the JSON helpers still get binary options and send a JSON
// credential. Bugs that fail it: handing base64url strings to credentials.get (the
// browser throws), or JSON.stringify of an ArrayBuffer (an empty object reaches the host).
test("without the JSON helpers, the options are decoded and the credential is encoded by hand", async () => {
  const bytes = (...values) => new Uint8Array(values).buffer;
  const credentials = passkeys({
    helpers: false,
    get: async () => ({
      id: "AQID",
      rawId: bytes(1, 2, 3),
      type: "public-key",
      authenticatorAttachment: "platform",
      response: { clientDataJSON: bytes(123, 125), authenticatorData: bytes(250, 251), signature: bytes(255), userHandle: null },
      getClientExtensionResults: () => ({}),
    }),
  });
  const { agent, requests } = await remoteAgent([verifyStep(), viewStep({ ok: true, status: "delivered", via: "remote", receipt: RECEIPT })]);

  await agent.notify();

  const { publicKey } = credentials.get.mock.calls[0][0];
  expect([...new Uint8Array(publicKey.challenge)]).toEqual([0, 1, 2]);
  expect([...new Uint8Array(publicKey.allowCredentials[0].id)]).toEqual([1, 2, 3]);
  expect(publicKey.userVerification).toBe("required");
  expect(bodyOf(requests[1]).verify.credential).toEqual({
    id: "AQID",
    rawId: "AQID",
    type: "public-key",
    authenticatorAttachment: "platform",
    response: { clientDataJSON: "e30", authenticatorData: "-vs", signature: "_w" },
    clientExtensionResults: {},
  });
});

// Guards: a browser that refuses the prompt because the press was too long ago gets
// one more press, and that press asks again inside the same challenge. Bugs that fail
// it: resume() awaiting anything before credentials.get (the new press is lost again),
// or starting a new Send with a new request id.
test("a refusal with no prompt rejects gesture_needed, and resume() asks again inside the same press", async () => {
  const credentials = passkeys();
  credentials.get.mockImplementationOnce(async () => { throw new DOMException("no activation", "NotAllowedError"); });
  const { agent, requests } = await remoteAgent([verifyStep(), viewStep({ ok: true, status: "delivered", via: "remote", receipt: RECEIPT })]);

  const err = await agent.notify().catch((e) => e);

  expect(err.code).toBe("gesture_needed");
  expect(typeof err.resume).toBe("function");
  expect(requests).toHaveLength(1);
  const resumed = err.resume();
  expect(credentials.get).toHaveBeenCalledTimes(2);
  await expect(resumed).resolves.toEqual({ ok: true, via: "remote", target: "Agent", busy: false });
  expect(credentials.get.mock.calls[1][0].publicKey).toEqual(credentials.get.mock.calls[0][0].publicKey);
  expect(bodyOf(requests[1])).toEqual({ ...bodyOf(requests[0]), verify: { id: CHALLENGE_ID, credential: { id: "cred-1", type: "public-key" } } });
});

const policyAnswering = (allowed) => ({ allowsFeature: (feature) => feature !== "publickey-credentials-get" || allowed });
const refusedAtOnce = async () => { throw new DOMException("not allowed in this frame", "NotAllowedError"); };

// Guards: a frame loaded before the file was offered cannot open the prompt at all, so
// the page asks for a reload instead of showing a Confirm button that always fails, and
// the challenge stays unused. Bugs that fail it: dropping the policy check (the refusal
// reads as gesture_needed), or calling credentials.get anyway.
test.each(["permissionsPolicy", "featurePolicy"])("a frame whose %s refuses passkeys rejects reload_needed without opening a prompt", async (name) => {
  Object.defineProperty(document, name, { value: policyAnswering(false), configurable: true });
  const credentials = passkeys({ get: refusedAtOnce });
  const onStatus = jest.fn();
  const { agent, requests } = await remoteAgent([verifyStep()]);

  const err = await agent.notify({ onStatus }).catch((e) => e);

  expect(err.code).toBe("reload_needed");
  expect(err.resume).toBeUndefined();
  expect(credentials.get).not.toHaveBeenCalled();
  expect(onStatus).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
});

// Guards: Safari and Firefox have no policy API, and a frame whose policy allows passkeys
// keeps today's path, where a refusal with no prompt still offers the extra press. Bug
// that fails it: reading a missing API as a refusal, which would ask every Safari and
// Firefox visitor to reload a page that needs no reload.
test.each([["no policy API", null], ["a policy that allows passkeys", policyAnswering(true)]])("with %s, a refusal with no prompt still rejects gesture_needed", async (_, policy) => {
  if (policy) Object.defineProperty(document, "permissionsPolicy", { value: policy, configurable: true });
  const credentials = passkeys({ get: refusedAtOnce });
  const { agent } = await remoteAgent([verifyStep()]);

  const err = await agent.notify().catch((e) => e);

  expect(err.code).toBe("gesture_needed");
  expect(credentials.get).toHaveBeenCalledTimes(1);
});

// Guards: a person who closes the passkey prompt sends nothing and is not shown a
// Confirm button that would only reopen it. Bugs that fail it: reading every
// NotAllowedError as gesture_needed, or posting without an answer.
test("a prompt the person closed rejects passkey_cancelled and posts nothing more", async () => {
  const credentials = passkeys();
  credentials.get.mockImplementationOnce(() => new Promise((_, reject) => {
    setTimeout(() => reject(new DOMException("closed", "NotAllowedError")), 2000);
  }));
  const { agent, requests } = await remoteAgent([verifyStep()]);
  jest.useFakeTimers();

  const pending = agent.notify().catch((e) => e);
  await jest.advanceTimersByTimeAsync(2000);
  const err = await pending;

  expect(err.code).toBe("passkey_cancelled");
  expect(err.resume).toBeUndefined();
  expect(requests).toHaveLength(1);
});

// Guards: an account with no passkey learns where to add one, and no prompt opens.
// Bug that fails it: dropping setupHref from the error, or asking the browser for a
// passkey the account does not have.
test("passkey_required carries the setup address and opens no prompt", async () => {
  const credentials = passkeys();
  const setupHref = "https://hyperclay.test/_/dashboard/passkeys";
  const { agent } = await remoteAgent([viewStep({ ok: false, code: "passkey_required", setupHref }, 409)]);

  const err = await agent.notify().catch((e) => e);

  expect(err.code).toBe("passkey_required");
  expect(err.setupHref).toBe(setupHref);
  expect(credentials.get).not.toHaveBeenCalled();
});

// Guards: a Send the host refuses after accepting it (a save after Send, a crash in
// the middle of delivery) rejects with that code and the receipt. Bug that fails it:
// ignoring a refused status and polling for seven days.
test.each(["file_changed", "delivery_uncertain"])("a %s status rejects with its code and the receipt", async (code) => {
  passkeys();
  const { agent, pageAgent } = await remoteAgent([
    verifyStep(),
    waitingStep(null),
    viewStep({ ok: false, status: "refused", code }),
  ]);
  jest.useFakeTimers();

  const pending = agent.notify().catch((e) => e);
  await jest.advanceTimersByTimeAsync(3000);
  const err = await pending;

  expect(err).toBeInstanceOf(pageAgent.AgentError);
  expect(err.code).toBe(code);
  expect(err.receipt).toBe(RECEIPT);
  expect(err.message).toBe(pageAgent.COPY[code]);
});

// Guards: aborting stops the page following the Send and never asks the host to
// cancel it. Bugs that fail it: polling on after the abort, or sending a request
// that cancels the accepted Send.
test("aborting stops following the Send and sends nothing to cancel it", async () => {
  passkeys();
  const { agent, requests } = await remoteAgent([verifyStep(), waitingStep("computer_offline")]);
  const controller = new AbortController();
  jest.useFakeTimers();

  const pending = agent.notify({ signal: controller.signal }).catch((e) => e);
  await jest.advanceTimersByTimeAsync(1000);
  controller.abort();
  const err = await pending;
  await jest.advanceTimersByTimeAsync(60000);

  expect(err.code).toBe("aborted");
  expect(err.receipt).toBe(RECEIPT);
  expect(requests).toHaveLength(2);
});

// Guards: the page follows only a status address on its own origin. Bug that fails
// it: fetching whatever address the answer names, with the person's cookies.
test("a status address on another origin is never followed", async () => {
  passkeys();
  const { agent, requests } = await remoteAgent([verifyStep(), waitingStep(null, "https://elsewhere.test/_/agent-send/x")]);

  const err = await agent.notify().catch((e) => e);

  expect(err.code).toBe("status_unavailable");
  expect(err.receipt).toBe(RECEIPT);
  expect(requests).toHaveLength(2);
});

// Guards: a status the page can no longer see ends the wait with a code instead of a
// silent loop. Bug that fails it: treating a 404 like a passing network error.
test("a status resource that answers 404 rejects status_unavailable", async () => {
  passkeys();
  const { agent } = await remoteAgent([verifyStep(), waitingStep(null), viewStep(null, 404)]);
  jest.useFakeTimers();

  const pending = agent.notify().catch((e) => e);
  await jest.advanceTimersByTimeAsync(3000);

  expect((await pending).code).toBe("status_unavailable");
});

// Guards: a page told to slow down learns for how long. Bug that fails it: dropping
// the Retry-After header from the error.
test("a rate-limited Send carries the seconds from Retry-After", async () => {
  const { agent } = await remoteAgent([{ status: 429, body: { ok: false, code: "rate_limited" }, headers: { "Retry-After": "10" } }]);

  const err = await agent.notify().catch((e) => e);

  expect(err.code).toBe("rate_limited");
  expect(err.retryAfter).toBe(10);
});

// Guards: a connection that drops just after the person confirmed does not cost them
// the Send: the post goes again with the same body, which the host answers with the
// same receipt. Bugs that fail it: no retry (the person must press and confirm
// again), or a retry under a new request id.
test("a dropped connection after the passkey retries the post once with the same body", async () => {
  passkeys();
  const { agent, requests } = await remoteAgent([
    verifyStep(),
    { throws: new TypeError("Failed to fetch") },
    viewStep({ ok: true, status: "delivered", via: "remote", receipt: RECEIPT }),
  ]);
  jest.useFakeTimers();

  const pending = agent.notify();
  await jest.advanceTimersByTimeAsync(1000);

  await expect(pending).resolves.toEqual({ ok: true, via: "remote", target: "Agent", busy: false });
  expect(requests).toHaveLength(3);
  expect(requests[2].init.body).toBe(requests[1].init.body);
});

// Guards: each press is its own Send. Bug that fails it: one request id reused, which the
// host reads as a retry of the first press and answers 409 request_reused.
test("two presses carry different request ids", async () => {
  const { use, posts } = await freshAgent();

  const agent = await use("agent");
  await agent.notify({ action: "answers" });
  await agent.notify({ action: "answers" });

  expect(posts).toHaveLength(2);
  expect(bodyOf(posts[0]).requestId).toMatch(UUID);
  expect(bodyOf(posts[1]).requestId).toMatch(UUID);
  expect(bodyOf(posts[1]).requestId).not.toBe(bodyOf(posts[0]).requestId);
});

// Guards: a long wait polls every 3 s only for the first minute, then every 15 s. Bug that
// fails it: one interval for all seven days, or slowing down before the first minute.
test("polling is 3 s for the first minute and 15 s after it", async () => {
  passkeys();
  const waiting = () => viewStep({ ok: true, status: "waiting", reason: null, expiresAt: EXPIRES });
  const { agent, requests } = await remoteAgent([
    verifyStep(),
    waitingStep(null),
    ...Array.from({ length: 30 }, waiting),
    delivered,
  ]);
  jest.useFakeTimers();

  const pending = agent.notify();
  await jest.advanceTimersByTimeAsync(3000);
  expect(requests).toHaveLength(3);
  await jest.advanceTimersByTimeAsync(54000);
  expect(requests).toHaveLength(21);
  await jest.advanceTimersByTimeAsync(3000);
  expect(requests).toHaveLength(22);
  await jest.advanceTimersByTimeAsync(14999);
  expect(requests).toHaveLength(22);
  await jest.advanceTimersByTimeAsync(1);
  expect(requests).toHaveLength(23);

  await jest.advanceTimersByTimeAsync(150000);
  await expect(pending).resolves.toEqual({ ok: true, via: "remote", target: "Agent", busy: false });
});

// Guards: a hidden tab stops asking the host for status until the person comes back. Bug
// that fails it: polling a background tab for seven days.
test("a hidden tab pauses polling until the page is visible", async () => {
  passkeys();
  let hidden = true;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  const { agent, requests } = await remoteAgent([verifyStep(), waitingStep(null), delivered]);
  jest.useFakeTimers();

  const pending = agent.notify();
  await jest.advanceTimersByTimeAsync(3000);
  expect(requests).toHaveLength(2);
  await jest.advanceTimersByTimeAsync(120000);
  expect(requests).toHaveLength(2);

  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await jest.advanceTimersByTimeAsync(0);
  expect(requests).toHaveLength(3);
  await expect(pending).resolves.toEqual({ ok: true, via: "remote", target: "Agent", busy: false });
});

// Guards: a second refusal with no prompt inside the Confirm press ends the Send instead of
// offering the same button again. Bug that fails it: a resume that keeps promising another press.
test("a second fast passkey refusal in resume rejects passkey_unavailable with no resume", async () => {
  const credentials = passkeys();
  credentials.get.mockImplementation(async () => { throw new DOMException("no activation", "NotAllowedError"); });
  const { agent, requests } = await remoteAgent([verifyStep()]);

  const err = await agent.notify().catch((e) => e);
  expect(err.code).toBe("gesture_needed");

  const again = await err.resume().catch((e) => e);
  expect(again.code).toBe("passkey_unavailable");
  expect(again.resume).toBeUndefined();
  expect(credentials.get).toHaveBeenCalledTimes(2);
  expect(requests).toHaveLength(1);
});

// Guards: aborting while the page is still saving stops before the notice goes out. Bug that
// fails it: posting after flushForAgent() without looking at the signal.
test("aborting during the save flush sends no post", async () => {
  window.clayEditMode = true;
  window.clay = { save: jest.fn(() => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 1000))) };
  const { use, posts } = await freshAgent();
  const agent = await use("agent");
  const controller = new AbortController();
  jest.useFakeTimers();

  const pending = agent.notify({ signal: controller.signal }).catch((e) => e);
  await jest.advanceTimersByTimeAsync(500);
  controller.abort();
  await jest.advanceTimersByTimeAsync(1000);
  const err = await pending;

  expect(err.code).toBe("aborted");
  expect(posts).toHaveLength(0);
});

// Guards: aborting while the host holds the Send and the tab is hidden ends the wait at once
// and leaves no listener behind. Bugs that fail it: shown() waiting forever after the abort,
// or a visibilitychange listener left on the document.
test("aborting a hidden tab's wait rejects at once and leaves no visibilitychange listener", async () => {
  passkeys();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  const added = [];
  const removed = [];
  const realAdd = document.addEventListener.bind(document);
  const realRemove = document.removeEventListener.bind(document);
  jest.spyOn(document, "addEventListener").mockImplementation((type, fn, opts) => {
    if (type === "visibilitychange") added.push(fn);
    return realAdd(type, fn, opts);
  });
  jest.spyOn(document, "removeEventListener").mockImplementation((type, fn, opts) => {
    if (type === "visibilitychange") removed.push(fn);
    return realRemove(type, fn, opts);
  });
  const { agent, requests } = await remoteAgent([verifyStep(), waitingStep(null)]);
  const controller = new AbortController();
  jest.useFakeTimers();

  const pending = agent.notify({ signal: controller.signal }).catch((e) => e);
  await jest.advanceTimersByTimeAsync(3000);
  expect(added).toHaveLength(1);
  const before = requests.length;
  controller.abort();
  const err = await pending;

  expect(err.code).toBe("aborted");
  expect(err.receipt).toBe(RECEIPT);
  expect(requests).toHaveLength(before);
  expect(removed).toEqual(added);
});

// Guards: a refusal without words of its own never blames Hyperclay Desktop on hyperclay.com. Bugs
// that fail it: passing undefined so AgentError's old default shows, or using the refusal
// line for a server error that is not a refusal.
test("a hosted refusal with no message uses its copy line and never names Hyperclay Desktop", async () => {
  const unavailable = await freshAgent(offeredMeta(), { ok: false, code: "unavailable" });
  const agent = await unavailable.use("agent");
  const err = await agent.notify().catch((e) => e);
  expect(err.code).toBe("unavailable");
  expect(err.message).toBe(unavailable.pageAgent.COPY.delivery_failed);
  expect(err.message).not.toMatch(/Hyperclay Desktop/);

  const refused = await freshAgent(offeredMeta(), { ok: false, status: "refused", code: "unknown_refusal" });
  const refusedAgent = await refused.use("agent");
  const refusedErr = await refusedAgent.notify().catch((e) => e);
  expect(refusedErr.code).toBe("unknown_refusal");
  expect(refusedErr.message).toBe(refused.pageAgent.COPY.refused);
});

// Guards: a browser AbortError from the passkey call when nobody aborted the Send is a
// cancelled prompt, not a stopped Send. Bug that fails it: reading every AbortError as aborted.
test("an AbortError from the passkey call with no aborted signal rejects passkey_cancelled", async () => {
  const credentials = passkeys();
  credentials.get.mockImplementationOnce(async () => { throw new DOMException("aborted", "AbortError"); });
  const { agent } = await remoteAgent([verifyStep()]);

  const err = await agent.notify().catch((e) => e);

  expect(err.code).toBe("passkey_cancelled");
  expect(err.resume).toBeUndefined();
});

// Guards: aborting as the host accepts the Send stops before any status report and before
// the hidden-tab wait starts. Bugs that fail it: watch() reporting onStatus after the abort,
// or sleep() and shown() waiting on a signal that was already aborted.
test("aborting as the host accepts the Send reports no status and starts no wait", async () => {
  passkeys();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  const added = [];
  const realAdd = document.addEventListener.bind(document);
  jest.spyOn(document, "addEventListener").mockImplementation((type, fn, opts) => {
    if (type === "visibilitychange") added.push(fn);
    return realAdd(type, fn, opts);
  });
  const controller = new AbortController();
  const onStatus = jest.fn();
  const { agent } = await remoteAgent([
    verifyStep(),
    { ...waitingStep(null), before: () => controller.abort() },
  ]);
  jest.useFakeTimers();

  const err = await agent.notify({ signal: controller.signal, onStatus }).catch((e) => e);

  expect(err.code).toBe("aborted");
  expect(onStatus.mock.calls.map(([update]) => update)).toEqual([{ status: "verifying" }]);
  expect(added).toHaveLength(0);
});
