import { jest } from "@jest/globals";

// Scenario: clay.use for the app powers in a Hyperclay Desktop app window. The
// launcher's `clay` handler answers every call with a value: {ok, value} or
// {ok: false, code}. These tests stand in for it.

async function fresh() {
  jest.resetModules();
  return {
    use: (await import("../../src/core/use.js")).use,
    bridge: await import("../../src/core/app-bridge.js"),
  };
}

function fakeHandler(answer) {
  const sent = [];
  const pending = [];
  const postMessage = jest.fn((message) => {
    sent.push(message);
    if (message.cancel) return Promise.resolve({ ok: true });
    const reply = answer(message);
    if (reply === "hold") return new Promise((resolve) => pending.push({ message, resolve }));
    return Promise.resolve(reply);
  });
  window.webkit = { messageHandlers: { clay: { postMessage } } };
  return { sent, pending, postMessage };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  delete window.webkit;
});

test("in a tab every app power is null and nothing is posted", async () => {
  const { use } = await fresh();
  for (const name of ["app", "ai", "files", "full-access", "clipboard"]) {
    expect(await use(name)).toBeNull();
  }
});

test("a power the host refuses is null, and a bridged power asks the host", async () => {
  const { use } = await fresh();
  const { sent } = fakeHandler((m) => (m.power === "files" ? { ok: false, code: "not_declared" } : { ok: true, value: {} }));
  expect(await use("files")).toBeNull();
  const clipboard = await use("clipboard");
  expect(sent.map((m) => m.power)).toEqual(["files", "clipboard"]);
  expect(sent[1]).toMatchObject({ power: "clipboard", method: "use" });
  expect(typeof clipboard.writeText).toBe("function");
  expect(typeof clipboard.readText).toBe("function");
  delete window.webkit;
  expect(await use("clipboard")).toBeNull();
  expect(sent.map((m) => m.power)).toEqual(["files", "clipboard"]);
});

// Guards: a developer whose clay.use(name) resolved null reads why in the
// console, once per feature and reason: the host's code and sentence (or the
// fallback when an older host sent none), the script it named, and a link to
// that code in the permissions docs. Bugs that fail it: appFeature's catch
// swallowing the refusal (every release before A1), a warning on every call,
// or a dropped error.url.
test("a refused power warns once with its code, the host's sentence, its url and the docs", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { use, bridge } = await fresh();
    fakeHandler((m) =>
      m.power === "files" ? { ok: false, code: "not_declared", message: "Add files to the declaration." }
      : m.power === "full-access" ? { ok: false, code: "unpinned_script", message: "Pin it.", url: "https://cdn.example/x.js" }
      : { ok: false, code: "never" });
    expect(await use("files")).toBeNull();
    expect(await use("files")).toBeNull();
    expect(await use("full-access")).toBeNull();
    expect(await use("clipboard")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(3);
    const [files, full, clipboard] = warn.mock.calls.map(([line]) => line);
    expect(files).toContain('clay.use("files")');
    expect(files).toContain("not_declared");
    expect(files).toContain("Add files to the declaration.");
    expect(files).toContain("https://clayjs.com/docs/advanced/app-permissions/#not-declared");
    expect(full).toContain("https://cdn.example/x.js");
    expect(full).toContain("#unpinned-script");
    expect(clipboard).toContain("never");
    expect(clipboard).toContain(bridge.REFUSED_FALLBACK);
  } finally {
    warn.mockRestore();
  }
});

// Guards: a refusal code without its own heading on the permissions page (a
// service error, or a host older or newer than the docs) still links a
// developer somewhere useful, while a code with a heading keeps its own.
test("a refusal links to its code's section, or to why a call was refused", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { use } = await fresh();
    fakeHandler((m) =>
      m.power === "files" ? { ok: false, code: "not_declared" }
      : { ok: false, code: "host_stopped" });
    expect(await use("files")).toBeNull();
    expect(await use("full-access")).toBeNull();
    const [files, stopped] = warn.mock.calls.map(([line]) => line);
    expect(files).toContain("https://clayjs.com/docs/advanced/app-permissions/#not-declared");
    expect(stopped).toContain("https://clayjs.com/docs/advanced/app-permissions/#why-a-call-was-refused");
  } finally {
    warn.mockRestore();
  }
});

test("files: pick a folder, write bytes and read them back through base64", async () => {
  const { use } = await fresh();
  const stored = {};
  const { sent } = fakeHandler((m) => {
    if (m.method === "use") return { ok: true, value: {} };
    if (m.method === "chooseFolder") return { ok: true, value: { id: "a".repeat(32), name: "Notes", kind: "directory" } };
    if (m.method === "writeBytes") {
      stored[m.args.path] = m.args.bytes;
      return { ok: true, value: null };
    }
    if (m.method === "readBytes") return { ok: true, value: stored[m.args.path] };
    return { ok: false, code: "invalid" };
  });
  const files = await use("files");
  const notes = await files.chooseFolder({ keep: true, title: "Pick", ignored: 1 });
  expect(notes.kind).toBe("directory");
  expect(sent[1].args).toEqual({ keep: true, title: "Pick" });
  const bytes = new Uint8Array([0, 1, 254, 255, 10]);
  await notes.writeBytes("a/b.bin", bytes);
  expect(sent[2].args).toEqual({ handle: "a".repeat(32), path: "a/b.bin", bytes: "AAH+/wo=" });
  expect(Array.from(await notes.readBytes("a/b.bin"))).toEqual([0, 1, 254, 255, 10]);
});

test("an error reply rejects with the host's code and url", async () => {
  const { bridge } = await fresh();
  fakeHandler(() => ({ ok: false, code: "unpinned_script", message: "m", url: "https://cdn.example.com/x.js" }));
  await expect(bridge.call("full-access", "run")).rejects.toMatchObject({ code: "unpinned_script", url: "https://cdn.example.com/x.js" });
});

test("more than eight calls wait their turn", async () => {
  const { bridge } = await fresh();
  const { pending, postMessage } = fakeHandler(() => "hold");
  const calls = Array.from({ length: 10 }, () => bridge.call("ai", "available"));
  await flush();
  expect(postMessage).toHaveBeenCalledTimes(8);
  pending[0].resolve({ ok: true, value: 1 });
  await calls[0];
  await flush();
  expect(postMessage).toHaveBeenCalledTimes(9);
});

test("aborting sends a cancel for a running call and drops a queued one", async () => {
  const { bridge } = await fresh();
  const { sent, pending } = fakeHandler(() => "hold");
  const controllers = Array.from({ length: 9 }, () => new AbortController());
  const calls = controllers.map((c) => bridge.call("ai", "ask", { prompt: "x" }, { signal: c.signal }));
  await flush();
  controllers[0].abort();
  controllers[8].abort();
  await expect(calls[8]).rejects.toMatchObject({ code: "stopped" });
  await flush();
  expect(sent.filter((m) => m.cancel)).toEqual([{ cancel: sent[0].id }]);
  pending[0].resolve({ ok: false, code: "stopped" });
  await expect(calls[0]).rejects.toMatchObject({ code: "stopped" });
});

// Bug: a page hands over the AbortController in place of its signal eight times, and every later call waits for ever.
test("a call with something that is no signal fails and takes no place in the queue", async () => {
  const { bridge } = await fresh();
  const { postMessage } = fakeHandler(() => ({ ok: true, value: 1 }));
  for (let i = 0; i < 8; i++) await expect(bridge.call("ai", "ask", {}, { signal: new AbortController() })).rejects.toThrow("signal must be an AbortSignal");
  expect(postMessage).not.toHaveBeenCalled();
  expect(await bridge.call("ai", "available")).toBe(1);
});

test("streamed text reaches only its own call's onText", async () => {
  const { use } = await fresh();
  const { pending } = fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : "hold"));
  const ai = await use("ai");
  const chunks = [];
  const answer = ai.ask("hi", { onText: (t) => chunks.push(t) });
  await flush();
  const id = pending[0].message.id;
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id, name: "text", data: "Hel" } }));
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id: id + "9", name: "text", data: "other" } }));
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id, name: "text", data: "lo" } }));
  pending[0].resolve({ ok: true, value: { text: "Hello", engine: "claude" } });
  expect(await answer).toEqual({ text: "Hello", engine: "claude" });
  expect(chunks).toEqual(["Hel", "lo"]);
});

test("ask sends read as folder, files or path", async () => {
  const { use } = await fresh();
  const { sent } = fakeHandler((m) => {
    if (m.power === "app" && m.method === "use") return { ok: true, value: { platform: "macos", document: { name: "j.htmlclay" } } };
    if (m.method === "ask") return { ok: true, value: { text: "ok" } };
    return { ok: true, value: {} };
  });
  const ai = await use("ai");
  const app = await use("app");
  const folder = { id: "f1", kind: "directory", name: "Notes" };
  expect(await ai.ask("q", { read: folder })).toEqual({ text: "ok" });
  expect(await ai.ask("q", { read: [app.document, { id: "h2", kind: "file", name: "a.md" }] })).toEqual({ text: "ok" });
  expect(await ai.ask("q", { read: "/Users/me/notes" })).toEqual({ text: "ok" });
  expect(await ai.ask("q", { read: "C:\\Users\\me\\notes" })).toEqual({ text: "ok" });
  expect(await ai.ask("q", { read: "C:/Users/me/notes" })).toEqual({ text: "ok" });
  expect(await ai.ask("q", { read: "\\\\server\\share\\notes" })).toEqual({ text: "ok" });
  expect(sent.filter((m) => m.method === "ask").map((m) => m.args.read)).toEqual([
    { folder: "f1" },
    { files: ["document", "h2"] },
    { path: "/Users/me/notes" },
    { path: "C:\\Users\\me\\notes" },
    { path: "C:/Users/me/notes" },
    { path: "\\\\server\\share\\notes" },
  ]);
  await expect(ai.ask("q", { read: "notes" })).rejects.toBeInstanceOf(TypeError);
  await expect(ai.ask("q", { read: "notes\\today.md" })).rejects.toBeInstanceOf(TypeError);
  expect(sent.filter((m) => m.method === "ask")).toHaveLength(6);
});

test("a shortcut press runs only its own callback", async () => {
  const { use } = await fresh();
  const ids = ["s1", "s2"];
  const { sent } = fakeHandler((m) => {
    if (m.method === "use") return { ok: true, value: {} };
    if (m.method === "register") return { ok: true, value: { id: ids.shift() } };
    return { ok: true, value: null };
  });
  const shortcuts = await use("shortcuts");
  const ran = [];
  await shortcuts.register("Cmd+1", () => ran.push("one"));
  const off = await shortcuts.register("Cmd+2", () => ran.push("two"));
  const press = (id) => window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "signal", name: "shortcut", id } }));
  press("s2");
  expect(ran).toEqual(["two"]);
  await off();
  expect(sent.find((m) => m.method === "unregister")).toMatchObject({ power: "shortcuts", method: "unregister", args: { id: "s2" } });
  press("s2");
  expect(ran).toEqual(["two"]);
});

test("menu, menu bar and notification clicks reach their handlers", async () => {
  const { use } = await fresh();
  fakeHandler(() => ({ ok: true, value: {} }));
  const app = await use("app");
  const menuBar = await use("menu-bar");
  const notifications = await use("notifications");
  const menus = [];
  const bars = [];
  const notes = [];
  const offMenu = app.onMenu((id) => menus.push(id));
  menuBar.onSelect((id) => bars.push(id));
  notifications.onClick((tag) => notes.push(tag));
  const signal = (name, id) => window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "signal", name, id } }));
  signal("menu", "export");
  signal("menu-bar", "start");
  signal("notification", "");
  signal("notification", "t1");
  expect(menus).toEqual(["export"]);
  expect(bars).toEqual(["start"]);
  expect(notes).toEqual([undefined, "t1"]);
  offMenu();
  signal("menu", "import");
  expect(menus).toEqual(["export"]);
});

test("setMenu sends sections and null removes", async () => {
  const { use } = await fresh();
  const { sent } = fakeHandler(() => ({ ok: true, value: {} }));
  const app = await use("app");
  await app.setMenu([{ label: "Timer", items: [{ id: "start", label: "Start", accelerator: "Cmd+Shift+S", extra: 1 }] }]);
  expect(sent.find((m) => m.method === "setMenu").args.sections).toEqual([
    { label: "Timer", items: [{ id: "start", label: "Start", accelerator: "Cmd+Shift+S" }] },
  ]);
  await app.setMenu(null);
  expect(sent.filter((m) => m.method === "setMenu")[1].args).toEqual({ sections: null });
  await expect(app.setMenu("x")).rejects.toBeInstanceOf(TypeError);
  expect(sent.filter((m) => m.method === "setMenu")).toHaveLength(2);
});

test("onRevoke hears the powers Hyperclay Desktop took back", async () => {
  const { use } = await fresh();
  fakeHandler(() => ({ ok: true, value: { platform: "macos", document: { name: "journal.html" } } }));
  const app = await use("app");
  expect(app.document.name).toBe("journal.html");
  const heard = [];
  const off = app.onRevoke((powers) => heard.push(powers));
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "revoke", powers: ["files"] } }));
  off();
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "revoke", powers: ["ai"] } }));
  expect(heard).toEqual([["files"]]);
});

test("full-access: a run that streams sends stream and routes stdout and stderr by name", async () => {
  const { use } = await fresh();
  const { sent, pending } = fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : "hold"));
  const full = await use("full-access");
  const out = [];
  const err = [];
  const result = full.run("git", ["status"], { onStdout: (t) => out.push(t), onStderr: (t) => err.push(t) });
  await flush();
  expect(sent[1]).toMatchObject({ power: "full-access", method: "run", args: { command: "git", args: ["status"], stream: true } });
  const id = pending[0].message.id;
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id, name: "stdout", data: "a" } }));
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id, name: "text", data: "nope" } }));
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id, name: "stderr", data: "b" } }));
  pending[0].resolve({ ok: true, value: { exitCode: 0, stdout: "a", stderr: "b" } });
  expect(await result).toEqual({ exitCode: 0, stdout: "a", stderr: "b" });
  expect(out).toEqual(["a"]);
  expect(err).toEqual(["b"]);
});

test("full-access: no callbacks means no stream requested", async () => {
  const { use } = await fresh();
  const { sent, pending } = fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : "hold"));
  const full = await use("full-access");
  const result = full.run("ls");
  await flush();
  expect(sent[1].args).toEqual({ command: "ls", args: [] });
  pending[0].resolve({ ok: true, value: { exitCode: 0, stdout: "", stderr: "" } });
  expect(await result).toEqual({ exitCode: 0, stdout: "", stderr: "" });
});

test("full-access: a host_gone after some output resolves with end host-gone", async () => {
  const { use } = await fresh();
  const { pending } = fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : "hold"));
  const full = await use("full-access");
  const out = [];
  const result = full.run("sleep", ["100"], { onStdout: (t) => out.push(t) });
  await flush();
  window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id: pending[0].message.id, name: "stdout", data: "a" } }));
  pending[0].resolve({ ok: false, code: "host_gone" });
  expect(await result).toEqual({ exitCode: null, stdout: "a", stderr: "", end: "host-gone" });
  expect(out).toEqual(["a"]);
});

test("full-access: a long stream keeps only the first 4 MiB for its result but hands every chunk on", async () => {
  const { use } = await fresh();
  const { pending } = fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : "hold"));
  const full = await use("full-access");
  let heard = 0;
  const result = full.run("tail", ["-f", "log"], { onStdout: (t) => (heard += t.length) });
  await flush();
  const chunk = "x".repeat(1024 * 1024);
  for (let i = 0; i < 6; i++) {
    window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id: pending[0].message.id, name: "stdout", data: chunk } }));
  }
  pending[0].resolve({ ok: false, code: "host_gone" });
  const value = await result;
  expect(value.stdout.length).toBe(4 * 1024 * 1024);
  expect(heard).toBe(6 * 1024 * 1024);
});

test("full-access: a run that never started still rejects", async () => {
  const { use } = await fresh();
  fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : { ok: false, code: "busy" }));
  const full = await use("full-access");
  await expect(full.run("ls")).rejects.toMatchObject({ code: "busy" });
});

// Guards: an app window lists the commands it runs in the shape a tab gets, stops
// one, and hears the rest of its output through wait. Bug that fails it: a run
// with no callbacks never streaming, so running() shows no output; a command
// listed before it started or after it ended; or stop cancelling another run.
test("full-access: running lists this window's commands, and stop and wait act on one", async () => {
  const { use } = await fresh();
  const { sent, pending } = fakeHandler((m) => (m.method === "use" ? { ok: true, value: { files: true, running: true } } : "hold"));
  const full = await use("full-access");
  const event = (id, name, data) => window.dispatchEvent(new CustomEvent("clayapp", { detail: { kind: "event", id, name, data } }));
  const first = full.run("npm", ["run", "watch"]);
  const second = full.run("git", ["log"]);
  await flush();
  expect(sent[1].args.stream).toBe(true);
  expect(await full.running()).toEqual([]);

  const [watch, log] = pending.map((p) => p.message.id);
  event(watch, "started", { pid: 42, command: "npm run watch", started: "2026-12-29T10:00:00Z" });
  event(log, "started", { pid: 43, command: "git log", started: "2026-12-29T10:00:01Z" });
  event(watch, "stdout", "x".repeat(70 * 1024));
  event(watch, "stderr", "late");

  const list = await full.running();
  expect(list.map((r) => [r.run, r.command, r.started, r.pid])).toEqual([
    [watch, "npm run watch", "2026-12-29T10:00:00Z", 42],
    [log, "git log", "2026-12-29T10:00:01Z", 43],
  ]);
  expect([list[0].stdout.length, list[0].stderr]).toEqual([64 * 1024, "late"]);
  expect(Object.isFrozen(list[0])).toBe(true);

  const heard = [];
  const waiting = list[0].wait({ onStdout: (t) => heard.push(t) });
  event(watch, "stdout", "more");
  expect(heard).toEqual(["more"]);
  await list[0].stop();
  expect(sent.filter((m) => m.cancel)).toEqual([{ cancel: watch }]);

  const stopped = { exitCode: null, stdout: "", stderr: "", end: "stopped" };
  pending[0].resolve({ ok: true, value: stopped });
  expect(await waiting).toEqual(stopped);
  expect(await first).toEqual(stopped);
  expect((await full.running()).map((r) => r.run)).toEqual([log]);
  pending[1].resolve({ ok: true, value: stopped });
  await second;
  expect(await full.running()).toEqual([]);
});

// Guards: on a Hyperclay Desktop that never says a command started, running() rejects
// with a code the page can check. Bug that fails it: an empty list while a
// command runs.
test("full-access: running rejects as unavailable on an older Hyperclay Desktop", async () => {
  const { use } = await fresh();
  fakeHandler((m) => (m.method === "use" ? { ok: true, value: {} } : "hold"));
  const full = await use("full-access");
  await expect(full.running()).rejects.toMatchObject({ name: "AppError", code: "unavailable" });
});

test("full-access: a relative path throws a TypeError before anything is posted", async () => {
  const { use } = await fresh();
  const { sent } = fakeHandler(() => ({ ok: true, value: {} }));
  const full = await use("full-access");
  expect(() => full.readText("relative.md")).toThrow(TypeError);
  expect(() => full.readText("notes\\today.md")).toThrow(TypeError);
  expect(() => full.readText("C:relative.md")).toThrow(TypeError);
  expect(sent.filter((m) => m.method === "readText")).toEqual([]);
});

test("full-access: absolute paths keep the file calls going", async () => {
  const { use } = await fresh();
  const { sent } = fakeHandler((m) => {
    if (m.method === "use") return { ok: true, value: {} };
    if (m.method === "readText") return { ok: true, value: "# today" };
    if (m.method === "readBytes") return { ok: true, value: "AAH+/wo=" };
    return { ok: true, value: null };
  });
  const full = await use("full-access");
  expect(await full.readText("/Users/name/notes/today.md")).toBe("# today");
  expect(sent[1].args).toEqual({ path: "/Users/name/notes/today.md" });
  expect(await full.readText("C:\\Users\\name\\notes\\today.md")).toBe("# today");
  expect(sent[2].args).toEqual({ path: "C:\\Users\\name\\notes\\today.md" });
  expect(await full.readText("C:/Users/name/notes/today.md")).toBe("# today");
  expect(sent[3].args).toEqual({ path: "C:/Users/name/notes/today.md" });
  expect(await full.readText("\\\\server\\share\\notes\\today.md")).toBe("# today");
  expect(sent[4].args).toEqual({ path: "\\\\server\\share\\notes\\today.md" });
  expect(Array.from(await full.readBytes("/Users/name/notes/today.bin"))).toEqual([0, 1, 254, 255, 10]);
  await full.writeBytes("/Users/name/notes/today.bin", new Uint8Array([0, 1, 254, 255, 10]));
  expect(sent[6].args).toEqual({ path: "/Users/name/notes/today.bin", bytes: "AAH+/wo=" });
  await full.mkdir("/Users/name/notes");
  expect(sent[7]).toMatchObject({ power: "full-access", method: "mkdir", args: { path: "/Users/name/notes" } });
  expect(await full.mkdir("/Users/name/notes")).toBeUndefined();
});
