// Where a document's ordered-room region sits in its page. The room registry and a room codec read
// and write only the region: the inner bytes of the first element that carries the region attribute
// (a workbook's tabs or a deck's slides, and the one script with the commit record). The page around
// it is the host's. Comments, the doctype and the bodies of raw-text elements are stepped over, so a
// script or a comment that mentions the attribute is never taken for the region. The hosts find the
// region with this same file (./server/rooms), because a browser and a host have to agree on it.
import { OpenElements, asideEnd, closeOf, rawEnd, tagAt } from './tags.js';

export const REGIONS = Object.freeze({
  sheet: Object.freeze({ attribute: 'sheet-workbook', record: 'sheet-commit' }),
  deck: Object.freeze({ attribute: 'deck', record: 'deck-commit' }),
});

/** What an open page is: the first of REGIONS that it holds, as findRegion() finds it in the page's bytes, or null. */
export const regionKind = (page) => Object.keys(REGIONS).find((kind) => page.querySelector(`[${REGIONS[kind].attribute}]`)) ?? null;

const carries = (tag, attribute) => !tag.closing && tag.attrs.some(([name]) => name === attribute);

// Calls onTag(tag, at) for every start and end tag from `from` on, in order, until it returns
// false or the bytes end. The contents of a `<template>` are inert in a browser, so tags inside
// one are stepped over and never reported.
function walk(html, from, onTag) {
  let i = from;
  let template = 0;
  const open = new OpenElements();
  for (;;) {
    const lt = html.indexOf('<', i);
    if (lt < 0) return;
    const tag = tagAt(html, lt);
    if (!tag) {
      const end = asideEnd(html, lt, open.inDrawing() >= 0);
      if (end < 0) return;
      i = end || lt + 1;
      continue;
    }
    if (tag.name === 'template') template = Math.max(0, template + (tag.closing ? -1 : 1));
    else if (template === 0 && onTag(tag, lt) === false) return;
    i = tag.end;
    if (tag.closing) {
      const at = open.endedBy(tag.name);
      if (at >= 0) open.cut(at);
    } else if (!open.holdsRaw(tag.name)) {
      open.cut(open.leftBy(tag));
      if (!open.closesItself(tag) && !open.full) open.push(tag.name);
    } else {
      i = rawEnd(html, tag.name, i);
      if (i < 0) return;
    }
  }
}

/**
 * The region of a page: `{ codec, start, end, inner }` with html.slice(start, end) === inner, or
 * null when the page has no region element or the element never closes.
 * @param {string} html
 */
export function findRegion(html) {
  if (typeof html !== 'string') return null;
  for (const [codec, { attribute }] of Object.entries(REGIONS)) {
    if (!new RegExp(attribute, 'i').test(html)) continue;
    let open = null;
    walk(html, 0, (tag) => {
      if (!carries(tag, attribute)) return true;
      open = tag;
      return false;
    });
    if (!open) continue;
    const { start: end, end: past } = closeOf(html, open.name, open.end);
    if (end === past) return null;
    return { codec, start: open.end, end, inner: html.slice(open.end, end) };
  }
  return null;
}

/** The page with its region's inner bytes replaced. */
export const spliceRegion = (html, region, inner) => html.slice(0, region.start) + inner + html.slice(region.end);

/**
 * The region when it holds a commit record (a `<script ... sheet-commit>` or `<script ... deck-commit>` start tag), else null.
 * Every rule for documents that co-edit in an ordered room keys on this.
 * @param {string} html
 */
export function commitRegion(html) {
  const region = findRegion(html);
  if (!region) return null;
  const { record } = REGIONS[region.codec];
  let found = false;
  walk(region.inner, 0, (tag) => {
    if (tag.name !== 'script' || !carries(tag, record)) return true;
    found = true;
    return false;
  });
  return found ? region : null;
}

/** The page with its commit record replaced by `record`, or the page as it is when it has none. */
export function replaceRecord(html, record) {
  const region = commitRegion(html);
  if (!region) return html;
  const { record: attribute } = REGIONS[region.codec];
  let body = null;
  walk(region.inner, 0, (tag) => {
    if (tag.name !== 'script' || !carries(tag, attribute)) return true;
    body = { start: tag.end, end: rawEnd(region.inner, 'script', tag.end) };
    return false;
  });
  if (!body || body.end < 0) return html;
  const json = JSON.stringify(record).replaceAll('<', '\\u003c');
  return spliceRegion(html, region, region.inner.slice(0, body.start) + json + region.inner.slice(body.end));
}
