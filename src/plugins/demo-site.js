// What all pages of an app show, such as its name or its menu, for pages opened from disk. On the web these values are in
// the folder's site.json, and the host puts them on every page. A page from disk can neither read nor write that file, so a
// value that somebody changes is kept in this browser and each page takes it when it opens (core/site-edits.js).
//
// The folder that has site.json is the app, as on a host. A page without one shares nothing, so two apps that lie side by
// side in Downloads do not change each other.
import { isEditMode } from "../core/is-edit-mode.js";
import { captureForSave } from "../core/snapshot.js";
import { behindOn, putShared, ready, settleShared, sharedIn, takeShared } from "../core/site-edits.js";

// Pages in folders inside the app belong to it too. More levels than this would only look around on the person's disk.
const LEVELS = 4;
const WAIT_MS = 1000;

// A preload says whether a file is there, also where a page may not read it.
function isThere(href) {
  return new Promise((done) => {
    const link = document.createElement("link");
    const answer = (there) => { link.remove(); done(there); };
    link.setAttribute("clay", "no-save no-watch no-snapshot");
    link.rel = "preload";
    link.as = "fetch";
    link.onload = () => answer(true);
    link.onerror = () => answer(false);
    link.href = href;
    document.head.append(link);
  });
}

async function siteFile() {
  let folder = new URL(".", window.location.href);
  for (let level = 0; level < LEVELS; level += 1) {
    const file = new URL("site.json", folder);
    if (await isThere(file.href)) return file.pathname;
    const above = new URL("..", folder);
    if (above.href === folder.href) return null;
    folder = above;
  }
  return null;
}

/**
 * @param {number} fileTime - when this page's file last changed, or 0. A file that changed after a value wins over it
 * @returns {Promise<object|null>} null when this page is not part of an app with shared values
 */
export async function openSite(fileTime) {
  const file = await Promise.race([siteFile(), new Promise((done) => setTimeout(done, WAIT_MS, null))]);
  if (!file) return null;
  await ready;
  const key = "clay:demo:" + file;
  let seen = null;

  function kept() {
    try {
      seen = localStorage.getItem(key);
      return JSON.parse(seen) ?? {};
    } catch {
      return {};
    }
  }
  const values = (from) => Object.fromEntries(Object.entries(from).filter(([, one]) => one?.at > fileTime).map(([name, one]) => [name, one.value]));
  function keep(all) {
    try {
      localStorage.setItem(key, JSON.stringify(all));
      return true;
    } catch {
      return false;
    }
  }

  // Another tab of the app can have changed a value while this one was out of sight.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const before = seen;
    const now = values(kept());
    if (seen === before) return;
    if (isEditMode) takeShared(now, captureForSave({ emitForSync: false }));
    else putShared(now);
  });

  const site = {
    put: () => putShared(values(kept())),
    // What a host answers about shared values. The page's own copy is stored already and stays, whatever happens here.
    save(html) {
      const page = sharedIn(html);
      if (!page) return null;
      const all = kept();
      const written = [];
      const refused = [];
      const refuse = (name, code) => { delete all[name]; refused.push({ key: name, code }); };
      for (const name of page.keys) {
        const value = page.now[name] === undefined ? null : JSON.parse(page.now[name]);
        if (value === null) refuse(name, "unreadable");
        else if (Array.isArray(value) && !value.length) refuse(name, "empty-list");
        else {
          all[name] = { at: Date.now(), value };
          written.push(name);
        }
      }
      if (page.keys.length && !keep(all)) {
        for (const name of written.splice(0)) refuse(name, "store-too-large");
        keep(all);
      }
      const current = behindOn(values(all), page);
      const behind = Object.keys(current).length > 0;
      return written.length || refused.length || behind ? { written, refused, ...(behind ? { current } : {}) } : null;
    },
    leave(html) {
      if (site.save(html)) settleShared(html);
    },
    forget: () => localStorage.removeItem(key),
  };
  return site;
}
