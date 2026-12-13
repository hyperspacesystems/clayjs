/**
 * @jest-environment jsdom
 */
import { jest } from "@jest/globals";

/**
 * Repair ordering for the receive-only saved transport (Document 06 Step 1).
 *
 * A cursor is a stream watermark, not the version of a fetched body. So:
 *
 *   - a resync or reconnect refetches the served file, and the cursor becomes a
 *     covered replay floor rather than an ordering of saved versions;
 *   - a GET invalidated by something arriving while it was in flight is discarded
 *     and reissued at the latest watermark, but only twice: a steady writer makes
 *     every read overlap a frame, so the third body is applied instead of dropped,
 *     unless a frame applied while it was read, which a body never replaces;
 *   - while a fetched body's version is unconfirmed by any frame, a frame carrying
 *     another stamp refetches instead of overwriting bytes that may already be
 *     newer; a frame that names the body's own stamp establishes the match and
 *     direct application resumes;
 *   - the frame or notice that asked for a body names it too, so a body carrying
 *     that stamp resumes direct application at once, while a resync, a restart and
 *     the startup check name nothing;
 *   - a host that stamps neither the frame nor the response is ordered by the
 *     stream's sequence alone, so its frames apply directly and never rewind;
 *   - a failed GET advances nothing, so a later valid replay is still applied;
 *   - stop aborts the GET and invalidates its continuation; a restart is a new
 *     generation whose stream never inherits the old one.
 */

let sources;
let fetchCalls;
let metaAnswer;
let docSequencer;

class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
    this.closed = false;
    sources.push(this);
  }
  close() {
    this.closed = true;
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  await tick();
  await tick();
};

const response = (status, text) => ({ ok: status < 400, status, text: async () => text });

const served = (stamp, body) =>
  `<!DOCTYPE html><html${stamp ? ` documentetag="${stamp}"` : ""}><head></head><body>${body}</body></html>`;

const docResponse = (stamp, body) => () => Promise.resolve(response(200, served(stamp, body)));

const cursorEvent = (data) => new MessageEvent("cursor", { data: JSON.stringify(data) });
const frame = (data) => ({ data: JSON.stringify(data) });

const docCalls = () => fetchCalls.filter((call) => !call.url.includes("/_/meta"));

function installFetch() {
  fetchCalls = [];
  global.fetch = jest.fn((url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    if (String(url).includes("/_/meta")) {
      return Promise.resolve(response(200, JSON.stringify(metaAnswer)));
    }
    return docSequencer();
  });
}

function deferredDoc() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, release: (stamp, body) => resolve(response(200, served(stamp, body))) };
}

let createSavedStream;
let resetHostMeta;

beforeAll(async () => {
  sources = [];
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  ({ createSavedStream } = await import("../../src/sync/saved-stream.js"));
  ({ resetHostMeta } = await import("../../src/core/host-meta.js"));
});

beforeEach(() => {
  sources = [];
  metaAnswer = { spec: 1, extensions: ["sync"] };
  docSequencer = docResponse("disk-C", '<p id="v">C</p>');
  resetHostMeta();
  installFetch();
});

afterEach(() => {
  delete global.fetch;
});

async function startTransport({ servedEtag = null, represented } = {}) {
  const snapshots = [];
  const statuses = [];
  const handle = createSavedStream({
    documentURL: "/index.html",
    servedEtag,
    represented: represented || { bytes: served("disk-A", '<p id="v">A</p>'), etag: "disk-A", seq: 3 },
    onSnapshot: (candidate) => {
      snapshots.push(candidate);
      return true;
    },
    onStatus: (status) => statuses.push(status),
  });
  handle.start();
  await handle.ready;
  const source = sources.at(-1);
  source.onopen();
  return { handle, snapshots, statuses, source };
}

test("a resync refetches the served file and the cursor becomes a covered replay floor", async () => {
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await settle();

  expect(docCalls()).toHaveLength(1);
  expect(snapshots).toEqual([{ bytes: served("disk-C", '<p id="v">C</p>'), etag: "disk-C", seq: 7 }]);

  // A replay queued behind that repair carries an older sequence: the floor covers it.
  source.onmessage(frame({ seq: 6, html: served("disk-B", '<p id="v">B</p>'), etag: "disk-B" }));
  expect(snapshots).toHaveLength(1);
  expect(handle.represented.seq).toBe(7);

  handle.stop();
});

test("a cursor jump without resync is bookkeeping only and infers no missing frame", async () => {
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 40, resync: false }));
  await settle();

  expect(docCalls()).toHaveLength(0);
  expect(snapshots).toHaveLength(0);
  expect(handle.represented.seq).toBe(3);

  // The accepted floor, not the transport watermark, decides what still applies.
  const bytes = served("disk-B", '<p id="v">B</p>');
  source.onmessage(frame({ seq: 41, html: bytes, etag: "disk-B" }));
  expect(snapshots).toEqual([{ bytes, etag: "disk-B", seq: 41 }]);

  handle.stop();
});

test("a failed repair keeps the receipt and never makes later valid replay ineligible", async () => {
  docSequencer = () => Promise.resolve(response(500, ""));
  const { handle, snapshots, statuses, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await settle();

  expect(snapshots).toHaveLength(0);
  expect(handle.represented).toEqual({ bytes: served("disk-A", '<p id="v">A</p>'), etag: "disk-A", seq: 3 });
  expect(statuses.at(-1)).toEqual({ state: "recoverable", reason: "repair-failed", seq: 7 });

  const bytes = served("disk-B", '<p id="v">B</p>');
  source.onmessage(frame({ seq: 4, html: bytes, etag: "disk-B" }));
  expect(snapshots).toEqual([{ bytes, etag: "disk-B", seq: 4 }]);

  handle.stop();
});

test("a slow repair followed by a frame is discarded and reissued at the latest watermark", async () => {
  const first = deferredDoc();
  docSequencer = () => first.promise;
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await tick();
  expect(docCalls()).toHaveLength(1);

  const frameBytes = served("disk-E", '<p id="v">E</p>');
  source.onmessage(frame({ seq: 9, html: frameBytes, etag: "disk-E" }));
  expect(snapshots).toEqual([{ bytes: frameBytes, etag: "disk-E", seq: 9 }]);

  docSequencer = docResponse("disk-F", '<p id="v">F</p>');
  first.release("disk-C", '<p id="v">C</p>');
  await settle();

  // The stale response never overwrote the newer frame; the reissue asked from
  // the latest watermark, and its body covers that floor.
  expect(docCalls()).toHaveLength(2);
  expect(snapshots.at(-1)).toEqual({ bytes: served("disk-F", '<p id="v">F</p>'), etag: "disk-F", seq: 9 });

  handle.stop();
});

test("a body read while a frame applied is never laid over that frame, however often it happens", async () => {
  const queue = [];
  docSequencer = () => {
    const next = deferredDoc();
    queue.push(next);
    return next.promise;
  };
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await tick();

  // Three bodies in a row are read while a frame lands and applies. Each frame is a
  // whole file the body may be older than, so no body replaces one, and after the
  // third the reader stops asking: the stream is feeding it.
  let seq = 10;
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(docCalls()).toHaveLength(attempt + 1);
    source.onmessage(frame({ seq: ++seq, html: served(`disk-${seq}`, `<p>${seq}</p>`), etag: `disk-${seq}` }));
    queue.at(-1).release("disk-stale", "<p>stale</p>");
    await settle();
  }

  expect(docCalls()).toHaveLength(3);
  expect(snapshots.map((candidate) => candidate.etag)).toEqual(["disk-11", "disk-12", "disk-13"]);
  expect(handle.represented.etag).toBe("disk-13");

  handle.stop();
});

test("a reader whose frames only ask for repairs applies the third body instead of starving", async () => {
  const { handle, snapshots, source } = await startTransport();

  // A resync leaves the reader on a body no frame has named, so a frame naming
  // another stamp asks for a GET instead of applying.
  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await settle();
  expect(snapshots.map((candidate) => candidate.etag)).toEqual(["disk-C"]);

  const queue = [];
  docSequencer = () => {
    const next = deferredDoc();
    queue.push(next);
    return next.promise;
  };
  let seq = 10;
  const land = () =>
    source.onmessage(frame({ seq: ++seq, html: served(`disk-${seq}`, `<p>${seq}</p>`), etag: `disk-${seq}` }));

  // Under a steady writer every body is read while another frame lands.
  land();
  await tick();
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(docCalls()).toHaveLength(attempt + 2);
    land();
    queue.at(-1).release("disk-fetched", "<p>fetched</p>");
    await settle();
  }

  // The first two bodies were discarded and the third applied. The frame that landed
  // while it was read still gets a GET of its own.
  expect(snapshots.map((candidate) => candidate.etag)).toEqual(["disk-C", "disk-fetched"]);
  expect(docCalls()).toHaveLength(5);

  handle.stop();
});

test("a queued replay does not overwrite a newer repair, and a matching stamp resumes direct application", async () => {
  const { handle, snapshots, source } = await startTransport();

  source.onmessage(frame({ seq: 4, html: served("disk-B", '<p id="v">B</p>'), etag: "disk-B" }));
  expect(snapshots).toHaveLength(1);

  source.dispatchEvent(cursorEvent({ seq: 8, resync: true }));
  await settle();
  expect(snapshots.at(-1)).toEqual({ bytes: served("disk-C", '<p id="v">C</p>'), etag: "disk-C", seq: 8 });

  // An older version arrives late, with a higher sequence. It must not replace the
  // newer fetched bytes; it invalidates into another GET instead.
  docSequencer = docResponse("disk-D", '<p id="v">D</p>');
  source.onmessage(frame({ seq: 9, html: served("disk-B", '<p id="v">B</p>'), etag: "disk-B" }));
  expect(snapshots.map((candidate) => candidate.etag)).toEqual(["disk-B", "disk-C"]);
  await settle();
  expect(docCalls()).toHaveLength(2);
  expect(snapshots.at(-1)).toEqual({ bytes: served("disk-D", '<p id="v">D</p>'), etag: "disk-D", seq: 9 });

  // That body ran ahead of the frame that asked for it, so it is still unplaced:
  // the next queued version refetches too instead of replacing it.
  source.onmessage(frame({ seq: 10, html: served("disk-C", '<p id="v">C</p>'), etag: "disk-C" }));
  await settle();
  expect(docCalls()).toHaveLength(3);
  expect(snapshots.map((candidate) => candidate.etag)).toEqual(["disk-B", "disk-C", "disk-D", "disk-D"]);

  // A frame naming the fetched body's own stamp proves the stream is at that
  // version, so direct application resumes with no further GET.
  const bytes = served("disk-D", '<p id="v">D again</p>');
  source.onmessage(frame({ seq: 11, html: bytes, etag: "disk-D" }));
  await settle();

  expect(docCalls()).toHaveLength(3);
  expect(snapshots.at(-1)).toEqual({ bytes, etag: "disk-D", seq: 11 });

  handle.stop();
});

test.each([
  ["a full frame", { seq: 9, html: served("disk-D", '<p id="v">D</p>'), etag: "disk-D" }],
  ["an ETag notice with no document", { seq: 9, etag: "disk-D" }],
  [
    "an external-change notification with no HTML",
    { type: "notification", seq: 9, data: { kind: "external-change", etag: "disk-D" } },
  ],
])("a body carrying the stamp that %s named resumes direct application", async (name, asking) => {
  // A stamped page on a host that replays nothing: the startup check finds the same
  // file, and no frame will ever name the stamp this reader started from.
  docSequencer = docResponse("disk-A", '<p id="v">A</p>');
  const { handle, snapshots, source } = await startTransport({ servedEtag: "disk-A" });
  await settle();
  expect(docCalls()).toHaveLength(1);

  // The stream names disk-D and the served file carries that stamp, so this body is
  // the version the stream stands at.
  docSequencer = docResponse("disk-D", '<p id="v">D</p>');
  source.onmessage(frame(asking));
  await settle();
  expect(docCalls()).toHaveLength(2);
  expect(snapshots.at(-1)).toEqual({ bytes: served("disk-D", '<p id="v">D</p>'), etag: "disk-D", seq: 9 });

  // Every later save applies straight from the stream, with no further GET.
  docSequencer = docResponse("disk-Z", '<p id="v">Z</p>');
  for (const [seq, stamp] of [[10, "disk-E"], [11, "disk-F"]]) {
    const bytes = served(stamp, `<p id="v">${stamp}</p>`);
    source.onmessage(frame({ seq, html: bytes, etag: stamp }));
    await settle();
    expect(snapshots.at(-1)).toEqual({ bytes, etag: stamp, seq });
  }
  expect(docCalls()).toHaveLength(2);

  handle.stop();
});

test.each([
  ["a resync", (source) => source.dispatchEvent(cursorEvent({ seq: 8, resync: true }))],
  [
    "an external-change notification with no HTML and no stamp",
    (source) => source.onmessage(frame({ type: "notification", seq: 8, data: { kind: "external-change" } })),
  ],
  [
    "the fixed legacy disk message",
    (source) => source.onmessage(frame({ type: "notification", seq: 8, msg: "index.html changed on disk outside this tab" })),
  ],
])("%s names no version, so its body stays unplaced even when it carries an earlier frame's stamp", async (name, say) => {
  const { handle, snapshots, source } = await startTransport();

  source.onmessage(frame({ seq: 4, html: served("disk-B", '<p id="v">B</p>'), etag: "disk-B" }));
  expect(snapshots).toHaveLength(1);

  // The stream says the file moved and does not say where to. The file the host
  // serves is still disk-B, but that no longer places it on the stream.
  docSequencer = docResponse("disk-B", '<p id="v">B</p>');
  say(source);
  await settle();
  expect(docCalls()).toHaveLength(1);

  // A queued replay of an older version arrives with a higher sequence: it refetches
  // instead of rewinding the article.
  source.onmessage(frame({ seq: 9, html: served("disk-A", '<p id="v">A</p>'), etag: "disk-A" }));
  await settle();
  expect(docCalls()).toHaveLength(2);
  expect(snapshots.map((candidate) => candidate.etag)).not.toContain("disk-A");

  handle.stop();
});

test("a restart forgets what the old stream named, so the startup body waits for the new stream to name it", async () => {
  docSequencer = docResponse("disk-A", '<p id="v">A</p>');
  const { handle, snapshots, source } = await startTransport({ servedEtag: "disk-A" });
  await settle();

  docSequencer = docResponse("disk-B", '<p id="v">B</p>');
  source.onmessage(frame({ seq: 4, html: served("disk-B", '<p id="v">B</p>'), etag: "disk-B" }));
  await settle();
  expect(docCalls()).toHaveLength(2);
  expect(handle.represented.etag).toBe("disk-B");

  // The new stream's startup check finds the file the old stream named. That says
  // nothing about what this stream will replay.
  handle.start();
  await handle.ready;
  const restarted = sources.at(-1);
  restarted.onopen();
  await settle();
  expect(docCalls()).toHaveLength(3);

  restarted.onmessage(frame({ seq: 9, html: served("disk-A", '<p id="v">A</p>'), etag: "disk-A" }));
  await settle();
  expect(docCalls()).toHaveLength(4);
  expect(snapshots.map((candidate) => candidate.etag)).not.toContain("disk-A");

  handle.stop();
});

test("an unstamped host applies its frames straight from the stream after a repair", async () => {
  metaAnswer = { spec: 1, extensions: ["upload"] };
  const { handle, snapshots, source } = await startTransport({
    servedEtag: null,
    represented: { bytes: served(null, '<p id="v">A</p>'), etag: null, seq: null },
  });

  source.onmessage(frame({ html: served(null, '<p id="v">B</p>') }));
  expect(snapshots).toHaveLength(1);

  docSequencer = docResponse(null, '<p id="v">C</p>');
  source.dispatchEvent(cursorEvent({ seq: 5, resync: true }));
  await settle();
  expect(snapshots).toHaveLength(2);

  // No host stamps a saved frame, so there is no identity to confirm and the
  // sequence alone orders it: a differing frame applies with no further GET.
  const newer = served(null, '<p id="v">D</p>');
  source.onmessage(frame({ seq: 6, html: newer }));
  expect(snapshots).toHaveLength(3);
  expect(snapshots.at(-1)).toEqual({ bytes: newer, etag: null, seq: 6 });
  await settle();
  expect(docCalls()).toHaveLength(1);

  // The repair body stays the floor: an older sequence never rewinds the article.
  source.onmessage(frame({ seq: 4, html: served(null, '<p id="v">Z</p>') }));
  await settle();
  expect(snapshots).toHaveLength(3);
  expect(handle.represented.bytes).toBe(newer);

  handle.stop();
});

test("a duplicate delivery after a repair is ignored without reapplying", async () => {
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await settle();
  expect(snapshots).toHaveLength(1);

  const bytes = served("disk-C", '<p id="v">C</p>');
  source.onmessage(frame({ seq: 7, html: bytes, etag: "disk-C" }));
  source.onmessage(frame({ seq: 7, html: bytes, etag: "disk-C" }));
  expect(snapshots).toHaveLength(1);
  expect(handle.represented.seq).toBe(7);

  handle.stop();
});

test("stop aborts an outstanding repair and its continuation stays inert", async () => {
  const first = deferredDoc();
  docSequencer = () => first.promise;
  const { handle, snapshots, statuses, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await tick();
  const signal = docCalls()[0].init.signal;
  const before = { snapshots: snapshots.length, statuses: statuses.length };

  handle.stop();
  expect(signal.aborted).toBe(true);

  first.release("disk-C", '<p id="v">C</p>');
  await settle();

  expect(snapshots).toHaveLength(before.snapshots);
  expect(statuses).toHaveLength(before.statuses);
  expect(handle.represented).toEqual({ bytes: served("disk-A", '<p id="v">A</p>'), etag: "disk-A", seq: 3 });
});

test("a restart is a new generation: fresh stream, fresh resume id, inert old continuations", async () => {
  const { handle, snapshots, source } = await startTransport();
  const firstURL = source.url;

  handle.start();
  await handle.ready;

  const restarted = sources.at(-1);
  expect(restarted).not.toBe(source);
  expect(source.closed).toBe(true);
  expect(new URL(restarted.url).searchParams.get("resume-id")).not.toBe(
    new URL(firstURL).searchParams.get("resume-id")
  );
  expect(sources).toHaveLength(2);

  const bytes = served("disk-B", '<p id="v">B</p>');
  restarted.onmessage(frame({ seq: 4, html: bytes, etag: "disk-B" }));
  expect(snapshots).toEqual([{ bytes, etag: "disk-B", seq: 4 }]);

  handle.stop();
  expect(restarted.closed).toBe(true);
});

test("a document's own stamp names it even when the server adds an HTTP ETag of its own", async () => {
  docSequencer = () => Promise.resolve({
    ...response(200, served("disk-C", '<p id="v">C</p>')),
    headers: { get: (name) => (name.toLowerCase() === "etag" ? 'W/"12b4e-express"' : null) },
  });
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await settle();

  expect(snapshots.at(-1).etag).toBe("disk-C");
  handle.stop();
});

test("a weak HTTP ETag never names a document that carries no stamp of its own", async () => {
  docSequencer = () => Promise.resolve({
    ...response(200, '<!doctype html><html><body><p id="v">C</p></body></html>'),
    headers: { get: (name) => (name.toLowerCase() === "etag" ? 'W/"12b4e-express"' : null) },
  });
  const { handle, snapshots, source } = await startTransport();

  source.dispatchEvent(cursorEvent({ seq: 7, resync: true }));
  await settle();

  expect(snapshots.map((s) => s.etag)).not.toContain('W/"12b4e-express"');
  handle.stop();
});
