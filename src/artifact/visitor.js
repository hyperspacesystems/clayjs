import { tellOnce } from "./browser.js";

// How old a list of the host can be (KEPT_EDGE_S there), with half a second for the way.
const LIST_MS = 2500;
const TRY_MS = 90_000;
const PAUSE_MS = 1000;
const PAUSE_MAX_MS = 15_000;
// The browser sends no more than 64 KB for a tab that is closed, and refuses a longer request outright.
const KEEPALIVE_CHARS = 20_000;

/** An answer that says nothing about what was asked: the host is busy, starting, or was not reached in time. */
export const isPassing = (status) => status === 0 || status >= 500 || status === 408 || status === 425 || status === 429;

// What the page hears for a refusal of the host. Every other one means that the record or the place is not theirs. Most
// pages take "invalid_argument" for "you may only look" and lock themselves, so an entry that is too long is not one.
const HEARS = { full: "quota_exceeded", "too-large": "quota_exceeded", "bad-request": "invalid_argument", limited: "resource_exhausted" };
const NOT_REACHED = "The page could not be reached, so your entry was not kept. Check your connection and try again.";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Somebody without an account, on a page whose owner lets visitors add to `places`. They are in no room: a record goes to
 * the host whole, one request at a time for each record, and stays on top of what the host lists until a list has it.
 */
export function createVisitor({ places }) {
  const records = new Map();
  let token = null;
  let coming = null;

  const newToken = () => coming ??= (async () => {
    const given = await fetch("/_/form-token", { credentials: "same-origin" });
    if (given.ok) token = (await given.json()).token;
    return given.status;
  })().finally(() => { coming = null; });
  // Asked for ahead, so that the first entry goes out at once. Many people vote and close the tab.
  if (places.length) newToken().catch(() => {});

  async function ask(path, value) {
    if (!token) {
      const status = await newToken();
      if (!token) return { status };
    }
    const body = JSON.stringify({ path, value, formToken: token });
    const response = await fetch("/_/entries", {
      method: "POST", credentials: "same-origin", redirect: "manual", keepalive: body.length < KEEPALIVE_CHARS,
      headers: { "Content-Type": "application/json", "Document-URL": location.href },
      body,
    });
    const { code, msg } = (await response.json().catch(() => null)) ?? {};
    return { status: response.status, wait: Number(response.headers.get("Retry-After")) * 1000, code, msg };
  }

  // null when the host has it, and what to say when it does not take it.
  async function deliver(path, value) {
    const end = Date.now() + TRY_MS;
    let renewed = false;
    for (let pause = PAUSE_MS; ; pause = Math.min(pause * 2, PAUSE_MAX_MS)) {
      const { status, code, msg, wait } = await ask(path, value).catch(() => ({ status: 0 }));
      if (status === 200) return null;
      if (code === "form-token" && !renewed) {
        renewed = true;
        token = null;
        continue;
      }
      if (isPassing(status) && Date.now() + (wait || pause) <= end) {
        await sleep(wait || pause);
        continue;
      }
      return isPassing(status) && status !== 429 ? { code: "unavailable", message: NOT_REACHED } : { code: HEARS[code] ?? "permission_denied", message: msg ?? NOT_REACHED };
    }
  }

  return {
    mayWrite: places.length > 0,
    isSending: (path) => Boolean(records.get(path)?.sending),
    /** Resolves to null when the host has the record, or to { code, message }. Of several that wait only the newest goes. */
    put(path, value) {
      const record = records.get(path) ?? {};
      records.set(path, record);
      record.value = value;
      const before = record.sending;
      record.waiting ??= (async () => {
        await before;
        record.waiting = null;
        const sent = record.value;
        const no = await (record.sending = deliver(path, sent));
        if (!no) record.kept = { value: sent, at: Date.now() };
        // Many pages take a refusal without a word, so the person reads it here. A page that writes something by itself
        // while it opens greets nobody with a refusal.
        else if (navigator.userActivation?.hasBeenActive !== false) tellOnce(no.message);
        if (record.waiting) return no;
        record.sending = null;
        if (record.kept) record.value = record.kept.value;
        else records.delete(path);
        return no;
      })();
      record.sending ??= record.waiting;
      return record.waiting;
    },
    /** `list`, asked for at `asked`, with the records on top that it may not have yet. */
    over(list, asked) {
      const docs = { ...list.docs };
      for (const [path, { value, sending, kept }] of records) {
        if (!sending && kept.at + LIST_MS <= asked) records.delete(path);
        else if (value === null) delete docs[path];
        else docs[path] = value;
      }
      return { ...list, docs };
    },
  };
}
