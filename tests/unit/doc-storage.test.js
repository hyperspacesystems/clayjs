import { jest } from "@jest/globals";
import { docKey, storage } from "../../src/lib/doc-storage.js";

const path = (p) => window.history.pushState({}, "", p);

afterEach(() => {
  path("/");
  document.documentElement.removeAttribute("data-clay-app");
  window.localStorage.clear();
  window.sessionStorage.clear();
  jest.restoreAllMocks();
});

test("two documents on one origin keep separate values under the same key", () => {
  path("/one.html");
  expect(storage.local.set("panel", "one")).toBe(true);
  path("/two.html");
  expect(storage.local.set("panel", "two")).toBe(true);

  expect(storage.local.get("panel")).toBe("two");
  path("/one.html");
  expect(storage.local.get("panel")).toBe("one");
});

test("values round-trip as JSON under clay:doc:<path>:<key>", () => {
  path("/entry.html");
  const value = { open: ["c-1", "c-2"], width: 320, pinned: false };
  storage.local.set("layout", value);
  storage.session.set("layout", value);

  expect(JSON.parse(window.localStorage.getItem("clay:doc:/entry.html:layout"))).toEqual(value);
  expect(JSON.parse(window.sessionStorage.getItem("clay:doc:/entry.html:layout"))).toEqual(value);
  expect(storage.local.get("layout")).toEqual(value);
  expect(storage.session.get("layout")).toEqual(value);

  storage.local.set("empty", null);
  expect(storage.local.get("empty")).toBe(null);
  expect(storage.local.get("never-written")).toBe(undefined);

  storage.local.remove("layout");
  expect(window.localStorage.getItem("clay:doc:/entry.html:layout")).toBe(null);
  expect(storage.local.get("layout")).toBe(undefined);
});

test("a setItem that throws keeps the value readable in this tab and returns false", () => {
  path("/denied.html");
  jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("denied", "QuotaExceededError");
  });

  expect(storage.local.set("draft", { text: "kept" })).toBe(false);
  expect(storage.local.get("draft")).toEqual({ text: "kept" });
});

test("a write that fails to persist wins over the older stored value until a write succeeds", () => {
  path("/full.html");
  const storageRef = window.sessionStorage;
  expect(storage.session.set("draft", "old")).toBe(true);
  const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });

  expect(storage.session.set("draft", "new")).toBe(false);
  expect(storage.session.get("draft")).toBe("new");
  expect(JSON.parse(storageRef.getItem("clay:doc:/full.html:draft"))).toBe("old");

  setItem.mockRestore();
  expect(storage.session.set("draft", "kept")).toBe(true);
  expect(storage.session.get("draft")).toBe("kept");
});

test("a removal that fails to persist hides the stored value until a write succeeds", () => {
  path("/full.html");
  const storageRef = window.sessionStorage;
  expect(storage.session.set("panel", "open")).toBe(true);
  const removeItem = jest.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });

  storage.session.remove("panel");
  expect(storage.session.get("panel")).toBe(undefined);
  expect(JSON.parse(storageRef.getItem("clay:doc:/full.html:panel"))).toBe("open");

  removeItem.mockRestore();
  expect(storage.session.set("panel", "shut")).toBe(true);
  expect(storage.session.get("panel")).toBe("shut");
});

test("a sessionStorage that throws falls back to memory for the life of the tab", () => {
  path("/blocked.html");
  const descriptor = Object.getOwnPropertyDescriptor(window, "sessionStorage");
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    get() {
      throw new DOMException("access denied", "SecurityError");
    },
  });

  try {
    expect(storage.session.set("seen", 7)).toBe(false);
    expect(storage.session.get("seen")).toBe(7);
    storage.session.remove("seen");
    expect(storage.session.get("seen")).toBe(undefined);
  } finally {
    Object.defineProperty(window, "sessionStorage", descriptor);
  }
});

test("a renamed app finds its stored values across path changes", () => {
  document.documentElement.setAttribute("data-clay-app", "0123456789abcdef");
  path("/notes/draft.htmlclay");

  expect(docKey("sidebar")).toBe("clay:doc:app:0123456789abcdef:sidebar");
  expect(storage.local.set("sidebar", { open: true, width: 280 })).toBe(true);
  expect(storage.session.set("scroll", 120)).toBe(true);
  expect(
    JSON.parse(window.localStorage.getItem("clay:doc:app:0123456789abcdef:sidebar")),
  ).toEqual({ open: true, width: 280 });

  path("/archive/final-2027.htmlclay");
  expect(storage.local.get("sidebar")).toEqual({ open: true, width: 280 });
  expect(storage.session.get("scroll")).toBe(120);
});

test("an installed app copies keys from clay:doc:<path>: once without resurrecting removed keys", () => {
  window.localStorage.setItem(
    "clay:doc:/Downloads/budget.htmlclay:theme",
    JSON.stringify("sepia"),
  );
  window.localStorage.setItem(
    "clay:doc:/Downloads/budget.htmlclay:temp",
    JSON.stringify(42),
  );
  window.localStorage.setItem(
    "clay:doc:/Downloads/other.htmlclay:theme",
    JSON.stringify("wrong"),
  );
  window.sessionStorage.setItem(
    "clay:doc:/Downloads/budget.htmlclay:tab",
    JSON.stringify("summary"),
  );

  path("/Downloads/budget.htmlclay");
  document.documentElement.setAttribute("data-clay-app", "fedcba9876543210");

  expect(storage.local.get("theme")).toBe("sepia");
  expect(storage.local.get("temp")).toBe(42);
  expect(storage.session.get("tab")).toBe("summary");
  expect(window.localStorage.getItem("clay:doc:app:fedcba9876543210")).toBe("1");

  storage.local.remove("temp");
  expect(storage.local.get("temp")).toBe(undefined);

  // Even while the old path key stays in localStorage, later reads never copy again.
  window.localStorage.setItem(
    "clay:doc:/Downloads/budget.htmlclay:theme",
    JSON.stringify("stale"),
  );
  expect(storage.local.get("temp")).toBe(undefined);
  expect(storage.local.get("theme")).toBe("sepia");

  // Moving to another path never imports unrelated legacy keys sitting at the new path.
  window.localStorage.setItem(
    "clay:doc:/archive/budget.htmlclay:temp",
    JSON.stringify(99),
  );
  path("/archive/budget.htmlclay");
  expect(storage.local.get("temp")).toBe(undefined);
  expect(storage.local.get("theme")).toBe("sepia");
});

test("a non-app document still keys by location.pathname", () => {
  path("/plain/notes.html");
  expect(docKey("mode")).toBe("clay:doc:/plain/notes.html:mode");
  storage.local.set("mode", "edit");
  expect(JSON.parse(window.localStorage.getItem("clay:doc:/plain/notes.html:mode"))).toBe("edit");
});

// Migration on a nearly full Web Storage area moves keys that cannot be
// duplicated, restores an old key when even moving overflows, and keeps an
// in-memory migrated set when the marker cannot be persisted so removed keys
// never resurrect. Bugs that fail it: aborting migrateAppArea on copy
// QuotaExceededError or omitting the in-memory set when marker setItem throws.
test("app storage migration survives a nearly full storage area without losing keys or resurrecting removals", () => {
  class QuotaStorage {
    constructor(limitChars) {
      this.limitChars = limitChars;
      this.map = new Map();
    }
    get length() { return this.map.size; }
    key(i) { return [...this.map.keys()][i] ?? null; }
    getItem(k) { return this.map.has(String(k)) ? this.map.get(String(k)) : null; }
    removeItem(k) { this.map.delete(String(k)); }
    usedChars() {
      let n = 0;
      for (const [k, v] of this.map) n += k.length + v.length;
      return n;
    }
    setItem(k, v) {
      k = String(k);
      v = String(v);
      const prev = this.map.has(k) ? k.length + this.map.get(k).length : 0;
      if (this.usedChars() - prev + k.length + v.length > this.limitChars) {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      }
      this.map.set(k, v);
    }
  }

  const desc = Object.getOwnPropertyDescriptor(window, "localStorage");
  const swapLocal = (store) => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() { return store; },
    });
  };

  try {
    // 1. 5 MB quota with ~56% pre-migration data: big notes must move when copy overflows.
    const fiveMB = new QuotaStorage(2_500_000);
    const bigNotes = "x".repeat(1_400_000);
    fiveMB.setItem("clay:doc:/apps/journal.htmlclay:settings", JSON.stringify({ theme: "sepia" }));
    fiveMB.setItem("clay:doc:/apps/journal.htmlclay:notes", JSON.stringify(bigNotes));
    swapLocal(fiveMB);
    path("/apps/journal.htmlclay");
    document.documentElement.setAttribute("data-clay-app", "0123456789abcdef");

    expect(storage.local.get("notes")).toBe(bigNotes);
    expect(storage.local.get("settings")).toEqual({ theme: "sepia" });
    expect(fiveMB.getItem("clay:doc:app:0123456789abcdef")).toBe("1");
    storage.local.remove("settings");
    expect(storage.local.get("settings")).toBe(undefined);

    // 2. Storage too tight even for the marker: in-memory set stops re-import after remove(),
    //    and a key whose longer app-key overflows even after removing oldKey is restored.
    const oldSettingsKey = "clay:doc:/a.html:s";
    const oldSettingsVal = JSON.stringify("ok");
    const oldHugeKey = "clay:doc:/a.html:h";
    const oldHugeVal = JSON.stringify("y".repeat(400));
    const appSettingsKey = "clay:doc:app:tightappid123456:s";
    const exactQuota =
      oldSettingsKey.length + oldSettingsVal.length +
      oldHugeKey.length + oldHugeVal.length +
      appSettingsKey.length + oldSettingsVal.length;
    const tight = new QuotaStorage(exactQuota);
    tight.setItem(oldSettingsKey, oldSettingsVal);
    tight.setItem(oldHugeKey, oldHugeVal);
    swapLocal(tight);
    path("/a.html");
    document.documentElement.setAttribute("data-clay-app", "tightappid123456");

    expect(storage.local.get("s")).toBe("ok");
    // Longer app key for huge value could not fit even after moving, so oldHugeKey was restored.
    expect(tight.getItem(oldHugeKey)).toBe(oldHugeVal);
    // Marker could not be written at exactQuota.
    expect(tight.getItem("clay:doc:app:tightappid123456")).toBe(null);
    // Removing "s" must not resurrect it from oldSettingsKey on the next read.
    storage.local.remove("s");
    expect(storage.local.get("s")).toBe(undefined);
  } finally {
    Object.defineProperty(window, "localStorage", desc);
  }
});
