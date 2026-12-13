import { pair, render, verify, nodeAt } from "../core/source-map.js";
import { noscriptsAsText, serializeCloneRaw } from "../core/snapshot.js";
import { TAB_LOCAL_ROOT_ATTRS, ROUTE_ROOT_PREFIX, HOST_IDENTITY_ATTRS } from "../lib/root-attrs.js";
import { KeptSaveError, KEPT_SELECTOR, MANAGED_SELECTOR, MANAGED_ROOT_ATTRS } from "../lib/region-policy.js";

const MAX_PRINT_ROUNDS = 8;
const ROOT_MARKS = ["editable", "clay-editable", "persist", "clay-persist"];
const KEPT_ATTR_NAMES = new Set(["save", "clay-save", "editable", "clay-editable", "persist", "clay-persist"]);
const ROOTS = new Set(["html", "head", "body"]);

export function topKept(root) {
  return [...root.querySelectorAll(KEPT_SELECTOR)].filter((el) => !ROOTS.has(el.localName) && !el.parentElement?.closest(KEPT_SELECTOR));
}

export function markedRoots(root) {
  const html = root.nodeType === 9 ? root.documentElement : root;
  if (!html) return [];
  const found = [];
  const rootValue = html.getAttribute("save") ?? html.getAttribute("clay-save");
  if (ROOT_MARKS.some((name) => html.hasAttribute(name)) || (rootValue !== null && rootValue !== "marked")) found.push(html);
  for (const el of html.children) {
    if ((el.localName === "head" || el.localName === "body") && el.matches(KEPT_SELECTOR)) found.push(el);
  }
  return found;
}

const keptSignature = (el) => el.localName + "|" + [...el.attributes].map((a) => a.name).filter((n) => KEPT_ATTR_NAMES.has(n)).sort().join(",");

// The page this tab would hold after taking another copy's kept parts and managed entries:
// a copy of localRoot with each top-level kept part replaced by its twin in incoming (by id,
// or for parts without one by order among parts of the same kind), and the managed entries
// applied. A part with no twin stays as it is, and nothing outside the parts changes.
export function overlayKept(localRoot, incoming) {
  const doc = document.implementation.createHTMLDocument("");
  doc.replaceChild(doc.importNode(localRoot, true), doc.documentElement);
  const theirs = topKept(incoming.documentElement);
  const byId = new Map();
  const bySig = new Map();
  for (const el of theirs) {
    if (el.id) byId.set(el.id, byId.has(el.id) ? null : el);
    else {
      const sig = keptSignature(el);
      if (!bySig.has(sig)) bySig.set(sig, []);
      bySig.get(sig).push(el);
    }
  }
  const mineBySig = new Map();
  for (const part of topKept(doc.documentElement)) {
    if (part.id) {
      const twin = byId.get(part.id);
      if (twin) part.replaceWith(doc.importNode(twin, true));
      continue;
    }
    const sig = keptSignature(part);
    if (!mineBySig.has(sig)) mineBySig.set(sig, []);
    mineBySig.get(sig).push(part);
  }
  for (const [sig, mine] of mineBySig) {
    const list = bySig.get(sig) ?? [];
    if (list.length !== mine.length) continue;
    mine.forEach((part, i) => part.replaceWith(doc.importNode(list[i], true)));
  }
  applyManaged(doc, incoming.documentElement);
  return doc;
}

export function managedKey(el) {
  if (el.localName === "title") return "title";
  // A kept look loses clay-variant and keeps its label, so the label pairs it with its block.
  if (el.localName === "style") return "look:" + (el.getAttribute("clay-variant-label") ?? el.getAttribute("clay-variant"));
  if (el.localName === "script") return "live:" + el.getAttribute("merge");
  if (el.localName === "template") return "template:share-image";
  if (el.localName === "link") return "link:" + el.getAttribute("rel") + "|" + (el.getAttribute("sizes") ?? "");
  return "meta:" + (el.getAttribute("name") ?? "") + "|" + (el.getAttribute("property") ?? "");
}

function storedTree(m) {
  const doc = noscriptsAsText(new DOMParser().parseFromString(m.src, "text/html"));
  const root = doc.documentElement;
  for (const { name } of [...root.attributes]) {
    if ((TAB_LOCAL_ROOT_ATTRS.has(name) && !HOST_IDENTITY_ATTRS.includes(name)) || name.startsWith(ROUTE_ROOT_PREFIX)) root.removeAttribute(name);
  }
  return doc;
}

function locIndex(doc, m) {
  const { map } = pair(doc.documentElement, m);
  const byLoc = new Map();
  for (const el of topKept(doc.documentElement)) {
    const loc = map.get(el);
    if (loc) byLoc.set(loc, el);
  }
  return byLoc;
}

export function composeKept(clone, m, locOfClone) {
  if (markedRoots(clone).length) throw new KeptSaveError("kept-marked-root", "html, head and body cannot be kept parts");
  const doc = storedTree(m);
  const stored = topKept(doc.documentElement);
  const byId = new Map();
  for (const el of stored) if (el.id) byId.set(el.id, byId.has(el.id) ? null : el);
  const parts = topKept(clone);
  const seen = new Set();
  for (const part of parts) {
    if (!part.id) continue;
    if (seen.has(part.id) || byId.get(part.id) === null) throw new KeptSaveError("kept-duplicate-id", "two kept parts share one id", { id: part.id });
    seen.add(part.id);
  }
  let byLoc = null;
  const unmatched = [];
  const replaced = new Set();
  for (const part of parts) {
    let twin = null;
    if (part.id) twin = byId.get(part.id) ?? null;
    else {
      byLoc ??= locIndex(doc, m);
      const loc = locOfClone(part);
      twin = loc ? byLoc.get(loc) ?? null : null;
    }
    if (!twin) { unmatched.push(part); continue; }
    replaced.add(twin);
    twin.replaceWith(doc.importNode(part, true));
  }
  applyManaged(doc, clone);
  return { doc, unmatched, missing: stored.filter((el) => !replaced.has(el)) };
}

function applyManaged(doc, clone) {
  const mine = new Map();
  for (const el of doc.querySelectorAll(MANAGED_SELECTOR)) {
    const key = managedKey(el);
    if (!mine.has(key)) mine.set(key, []);
    mine.get(key).push(el);
  }
  const used = new Map();
  const placed = new Map();
  for (const el of clone.querySelectorAll(MANAGED_SELECTOR)) {
    const key = managedKey(el);
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    const twin = mine.get(key)?.[n];
    let node = twin;
    if (twin) {
      if (twin.outerHTML !== el.outerHTML) {
        node = doc.importNode(el, true);
        twin.replaceWith(node);
      }
    } else {
      node = doc.importNode(el, true);
      const after = placed.get(key);
      if (after) after.after(node);
      else (el.closest("head") ? doc.head : doc.body).append(node);
    }
    placed.set(key, node);
  }
  for (const [key, list] of mine) for (const el of list.slice(used.get(key) ?? 0)) el.remove();
  for (const name of MANAGED_ROOT_ATTRS) {
    const value = clone.getAttribute(name);
    if (value === null) doc.documentElement.removeAttribute(name);
    else if (doc.documentElement.getAttribute(name) !== value) doc.documentElement.setAttribute(name, value);
  }
  for (const name of HOST_IDENTITY_ATTRS) {
    const value = clone.getAttribute(name);
    if (value !== null && doc.documentElement.getAttribute(name) !== value) doc.documentElement.setAttribute(name, value);
  }
}

export function widen(clone, node, print) {
  let el = node && node.nodeType === 1 ? node : node && node.parentNode;
  for (let a = el; a && a !== clone; a = a.parentNode) {
    if (print.has(a)) { print.delete(a); el = a.parentNode; break; }
  }
  if (!el || el.nodeType !== 1 || el === clone) return false;
  print.add(el);
  return true;
}

export function renderKept(doc, m, opts = {}) {
  const root = doc.documentElement;
  const { map } = pair(root, m);
  const today = serializeCloneRaw(root);
  const print = new Set();
  let firstDiff = null;
  for (let round = 0; round <= MAX_PRINT_ROUNDS; round++) {
    const out = render(root, map, m, (n) => n, { ...opts, print });
    const v = verify(out.text, today, doc, root, m.parseErrors);
    if (v.ok) return { text: out.text, ms: out.ms, printed: print.size };
    if (firstDiff === null) firstDiff = v.diff;
    if (!v.at || !widen(root, nodeAt(root, v.at), print)) break;
  }
  throw new KeptSaveError("kept-render-failed", "the saved bytes did not match the page", { diff: firstDiff });
}
