import { collectFormSignals, createPublicLane } from "../../src/plugins/public-lane.js";

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const html = (status) => ({ ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError("not json"); } });

function harness(answers, { start = 1_000_000 } = {}) {
  let t = start;
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new Error(`unexpected request to ${url}`);
    return next;
  };
  const lane = createPublicLane({ fetch, now: () => t, documentUrl: () => "https://site.test/blog/post" });
  return { lane, calls, advance: (ms) => { t += ms; } };
}

describe("public-lane request", () => {
  test("a write fetches one token and sends it with the signals and the page address", async () => {
    const { lane, calls } = harness([json(200, { token: "t1" }), json(200, { ok: true, id: 7, formToken: "t2" })]);
    const result = await lane.request("public-comments", "POST", { body: "Hi" });
    expect(result).toEqual({ ok: true, status: 200, id: 7, formToken: "t2" });
    expect(calls.map((c) => c.url)).toEqual(["/_/form-token", "/_/public-comments"]);
    expect(calls[1].body).toEqual({ body: "Hi", formToken: "t1", formSignals: collectFormSignals() });
    expect(calls[1].init.headers["Document-URL"]).toBe("https://site.test/blog/post");
    expect(calls[1].init.credentials).toBe("omit");
  });

  test("preserves a JSON body status field (such as pending) instead of clobbering it with HTTP status", async () => {
    const { lane } = harness([json(200, { token: "t1" }), json(201, { ok: true, status: "pending", comment: null, formToken: "t2" })]);
    const result = await lane.request("public-comments", "POST", { body: "Hi" });
    expect(result).toEqual({ ok: true, status: "pending", comment: null, formToken: "t2" });
  });

  test("a read spends no token and keeps the one the host returns for the next write", async () => {
    const { lane, calls } = harness([json(200, { comments: [], formToken: "t1" }), json(200, { ok: true, formToken: "t2" })]);
    await lane.request("public-comments?thread=main");
    await lane.request("public-comments", "POST", { body: "Hi" });
    expect(calls.map((c) => c.url)).toEqual(["/_/public-comments?thread=main", "/_/public-comments"]);
    expect(calls[0].init.body).toBeUndefined();
    expect(calls[1].body.formToken).toBe("t1");
  });

  test("refetches a token older than 90 minutes", async () => {
    const { lane, calls, advance } = harness([json(200, { formToken: "old" }), json(200, { token: "fresh" }), json(200, { ok: true })]);
    await lane.request("public-comments");
    advance(90 * 60 * 1000 + 1);
    await lane.request("public-comments", "POST", { body: "Hi" });
    expect(calls.map((c) => c.url)).toEqual(["/_/public-comments", "/_/form-token", "/_/public-comments"]);
    expect(calls[2].body.formToken).toBe("fresh");
  });

  test("retries a refused token exactly once, with the token the refusal carried", async () => {
    const refused = json(400, { ok: false, code: "form-token", error: "Try again", formToken: "again" });
    const { lane, calls } = harness([json(200, { token: "t1" }), refused, json(400, { ok: false, code: "form-token", error: "Try again", formToken: "x" })]);
    const result = await lane.request("subscribe", "POST", { email: "a@b.co" });
    expect(calls.map((c) => c.url)).toEqual(["/_/form-token", "/_/subscribe", "/_/subscribe"]);
    expect(calls[2].body.formToken).toBe("again");
    expect(result).toEqual({ ok: false, status: 400, code: "form-token", error: "Try again" });
  });

  test("reads a host without the lane as unsupported, and a 204 as success", async () => {
    const { lane } = harness([
      html(200),
      html(404),
      html(500),
      json(204, null),
      json(200, { token: "t1" }),
      html(405),
      json(404, { msg: "Not found", msgType: "error" }),
      json(200, { token: "t2" }),
      json(403, { msg: "Invalid CSRF token", msgType: "error" }),
    ]);
    expect(await lane.request("public-comments")).toMatchObject({ ok: false, unsupported: true, status: 200 });
    expect(await lane.request("public-comments")).toMatchObject({ ok: false, unsupported: true, status: 404 });
    expect(await lane.request("public-comments")).toMatchObject({ ok: false, unsupported: false, status: 500, code: "unavailable" });
    expect(await lane.request("collect", "GET")).toEqual({ ok: true, status: 204 });
    expect(await lane.request("subscribe", "POST", { email: "a@b.co" })).toMatchObject({ ok: false, unsupported: true, status: 405 });
    expect(await lane.request("public-comments")).toMatchObject({ ok: false, unsupported: true, status: 404, error: "Not found" });
    expect(await lane.request("public-comments-moderate-action", "POST", { id: 1 })).toEqual({
      ok: false,
      status: 403,
      code: "unavailable",
      error: "Invalid CSRF token",
    });
  });

  test("concurrent writes each claim their own single-use token without sending null", async () => {
    let tokenSeq = 0;
    const postedTokens = [];
    let releaseFirstToken;
    const firstTokenGate = new Promise((resolve) => { releaseFirstToken = resolve; });
    const lane = createPublicLane({
      fetch: async (url, init = {}) => {
        if (url === "/_/form-token") {
          const id = ++tokenSeq;
          if (id === 1) await firstTokenGate;
          return json(200, { token: `tok-${id}` });
        }
        postedTokens.push(JSON.parse(init.body).formToken);
        return json(200, { ok: true });
      },
      documentUrl: () => "https://site.test/post",
    });

    lane.warm();
    const p1 = lane.request("public-comments", "POST", { body: "One" });
    const p2 = lane.request("subscribe", "POST", { email: "a@b.co" });
    releaseFirstToken();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect([r1.ok, r2.ok]).toEqual([true, true]);
    expect(tokenSeq).toBe(2);
    expect(postedTokens.sort()).toEqual(["tok-1", "tok-2"]);
  });

  test("answers offline instead of rejecting when the network fails", async () => {
    const { lane } = harness([new TypeError("network")]);
    await expect(lane.request("public-comments")).resolves.toEqual({ ok: false, offline: true, status: 0, code: "offline", error: null });
  });
});

describe("collectFormSignals", () => {
  test("counts only trusted events, so a script's synthetic clicks add nothing", () => {
    const before = collectFormSignals().trusted.click;
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(collectFormSignals().trusted.click).toBe(before);
    expect(Object.keys(collectFormSignals().trusted).sort())
      .toEqual(["change", "click", "input", "keydown", "pointerdown", "touchstart"]);
  });
});
