/**
 * The entry for dist/artifact.js, the first script of an HTML page that Claude made. It answers the calls such a page
 * makes, over a live data tag and the room of the host. It must not load anything that saves the page or turns on edit
 * mode: the page draws itself, and saving what it drew would double it.
 */
import { createDb } from "./db.js";
import { joinHost } from "./host.js";
import { createShared, STORE, valueIn } from "./shared.js";
import { createStorage } from "./storage.js";

// null for every other name, as the page expects where a call cannot work.
function answers(shared) {
  const mayWrite = async () => {
    await shared.soon();
    return shared.where !== "viewer";
  };
  const all = {
    db: createDb(shared),
    user: {
      // A page that gets an id tells people that their work is saved to their account.
      id: async () => null,
      can: async (what) => what === "data.write" && mayWrite(),
      isOwner: async () => (await shared.soon(), shared.owned),
      canEdit: mayWrite,
    },
    downloads: { save },
  };
  return async (name) => (Object.hasOwn(all, name) ? all[name] : null);
}

async function save({ filename = "download", data }) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function install(line) {
  const dataTag = () => document.querySelector(`script[merge="${STORE}"][clay~="live"]`);
  const shared = createShared(dataTag());
  window.claude = { use: answers(shared) };

  // A page that can use both tries window.storage first and then looks every few seconds, where db hears at once. The
  // names come from the host, because the page's own scripts are not there yet.
  const named = line?.dataset.calls?.split(/\s+/);
  const usesDb = () => (named ? named.includes("db") : [...document.scripts].some((script) => /\buse\s*\(\s*["']db["']/.test(script.textContent)));
  const storage = createStorage(shared);
  Object.defineProperty(window, "storage", {
    configurable: true,
    get: () => (shared.keys("kv").length || !usesDb() ? storage : undefined),
    set: (value) => Object.defineProperty(window, "storage", { value, configurable: true, writable: true }),
  });
  if (dataTag() || document.readyState !== "loading") return joinHost(shared);
  // Somebody put the tag further down. The browser has not read it yet, and it holds the only data a plain file has.
  document.addEventListener("DOMContentLoaded", () => {
    shared.store.rebase(valueIn(dataTag()));
    joinHost(shared);
  });
}

if (!window.claude) install(document.currentScript);
