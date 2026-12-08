// Native live-session notification handle for clay.use("agent").
// Advertised only when HTML Clay holds a verified session binding for this
// HTML file. Exposes no session list, UUID, or path; the host resolves the
// target strictly from the page token and its own binding store.

import { isEditMode } from "./is-edit-mode.js";

const ALLOWED_ACTIONS = new Set(["answers", "review", "feedback", "done", "send"]);
const SAVE_FLUSH_TIMEOUT_MS = 10000;

export class AgentError extends Error {
  constructor(code, message) {
    super(message || "HTML Clay could not message the agent session.");
    this.name = "AgentError";
    this.code = code || "delivery_failed";
  }
}

function waitOnce(eventName, timeout) {
  return new Promise((resolve) => {
    const settle = () => {
      document.removeEventListener(eventName, settle);
      resolve();
    };
    document.addEventListener(eventName, settle);
    setTimeout(settle, timeout);
  });
}

// Flush pending edits to disk before notifying the live agent session so the
// agent never reads stale pre-edit bytes when collecting answers.
async function flushSave() {
  if (!isEditMode) return;
  const clay = window.clay;
  if (!clay || typeof clay.save !== "function") return;

  const { isSaveInProgress } = await import("./save-core.js");
  const { savesHeld, saveHoldReason } = await import("./save.js");
  if (savesHeld()) {
    throw new AgentError("not_saved", saveHoldReason() || "Could not save this HTML file before sending.");
  }
  const deadline = Date.now() + SAVE_FLUSH_TIMEOUT_MS;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (isSaveInProgress()) {
      await waitOnce("clay:save-saved", Math.max(0, deadline - Date.now()));
    }
    let result;
    try {
      result = await clay.save();
    } catch (err) {
      throw new AgentError("not_saved", err?.message || "Could not save this HTML file before sending.");
    }
    if (result === undefined || result?.ok) return;
    if (result?.msgType === "skipped" && !isSaveInProgress()) return;
    if (result?.msgType === "error" || result?.msgType === "unknown") {
      throw new AgentError("not_saved", `Could not save this HTML file first: ${result.msg || result.msgType}`);
    }
    if (Date.now() >= deadline) break;
  }
  throw new AgentError("not_saved", "Could not save this HTML file before sending.");
}

export function pageAgent(action) {
  const post = action?.post;
  const label = typeof action?.label === "string" && action.label ? action.label : "Agent";

  const notify = async (opts = {}) => {
    const kind = opts && typeof opts.action === "string" ? opts.action : "answers";
    if (!ALLOWED_ACTIONS.has(kind)) {
      throw new TypeError(`clay agent: unsupported action "${kind}"`);
    }
    await flushSave();
    let reply = null;
    try {
      const res = await fetch(post, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Document-URL": location.href },
        body: JSON.stringify({ mode: "notify", action: kind }),
      });
      reply = await res.json().catch(() => null);
    } catch {
      throw new AgentError("host_gone", "HTML Clay is not running.");
    }
    if (!reply?.ok) {
      throw new AgentError(reply?.code || "delivery_failed", reply?.message);
    }
    return Object.freeze({
      ok: true,
      via: typeof reply.via === "string" ? reply.via : "message",
      target: typeof reply.target === "string" && reply.target ? reply.target : label,
      busy: Boolean(reply.busy),
    });
  };

  return Object.freeze({
    available: true,
    bound: true,
    label,
    notify,
  });
}
