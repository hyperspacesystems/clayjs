import { defaultTreeAdapter, parse } from 'parse5';
import { parseStamp } from './live-data-ops.js';
import { parseBy } from './live-provenance.js';

const NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
// Long runs that cannot change how the rest of a page is read: base64, and the JSON of a data tag. parse5 takes text one
// character at a time and needs about 30 bytes for each, so a picture of 4 MB inside a page took 400 MB.
const LONG = /(;base64,)[A-Za-z0-9+/=]{2048,}|(<script\b[^<>]*\bapplication\/json\b[^<>]*>)[^<]{2048,}(?=<\/script)/gi;

export const attr = (node, name) => node.attrs.find((item) => item.name === name)?.value;
export const tokensOf = (node) => (attr(node, 'clay') ?? '').split(/\s+/);

/** The name of the live store a script element holds, or null when it is not a live tag. */
export function storeName(node) {
  const name = attr(node, 'merge');
  if (!name || !NAME.test(name) || attr(node, 'src') !== undefined || !tokensOf(node).includes('live')) return null;
  const type = (attr(node, 'type') ?? '').split(';')[0].trim().toLowerCase();
  return type === 'application/json' || type.endsWith('+json') ? name : null;
}

/** A page without its long runs, to parse; `place` gives the place in the page itself for a place in `text`. */
export function shortened(html) {
  const cuts = [];
  let gone = 0;
  const text = html.replace(LONG, (run, base64, opening, at) => {
    const head = (base64 ?? opening).length + 1;
    if (run.includes('-->')) return run;
    cuts.push([at + head - gone, run.length - head]);
    gone += run.length - head;
    return run.slice(0, head);
  });
  return { text, place: (offset) => cuts.reduce((sum, [at, length]) => (offset >= at ? sum + length : sum), offset) };
}

/** A script element of parse5 with its places in the page itself. Without its end tag it runs to the end: a file that was cut off. */
export function scriptOf({ attrs, sourceCodeLocation: { startOffset, startTag, endTag, attrs: at = {} } }, html, place) {
  return {
    attrs,
    attrsAt: Object.fromEntries(Object.entries(at).map(([name, range]) => [name, { start: place(range.startOffset), end: place(range.endOffset) }])),
    closed: Boolean(endTag),
    start: place(startOffset),
    textStart: place(startTag.endOffset),
    textEnd: endTag ? place(endTag.startOffset) : html.length,
    end: endTag ? place(endTag.endOffset) : html.length,
  };
}

/**
 * The scripts of a page as a browser finds them, outside <template> and <noscript>, each as `scriptOf` gives it.
 * Parsed with parse5, as a browser parses it: htmlparser2 is ten times faster but splits a tag differently on input
 * outside writers can produce (a JSON string holding `<!--<script>`, scripts inside <svg> or <iframe>). parse5 needs the
 * open elements and the last child of each, so the rest of the tree is let go: the whole tree of a page of 4 MB does not
 * fit in a Worker.
 */
export function scriptsIn(html) {
  const { text, place } = shortened(html);
  const nodes = [];
  const thin = {
    ...defaultTreeAdapter,
    createElement(...args) {
      const node = defaultTreeAdapter.createElement(...args);
      if (node.tagName === 'script') nodes.push(node);
      return node;
    },
    appendChild(parentNode, node) {
      parentNode.childNodes = [node];
      node.parentNode = parentNode;
    },
    insertBefore(parentNode, node) { node.parentNode = parentNode; },
    insertText(parentNode) { thin.appendChild(parentNode, thin.createTextNode('')); },
    insertTextBefore() {},
    detachNode(node) { node.parentNode = null; },
    getNodeSourceCodeLocation: (node) => node?.sourceCodeLocation,
    setNodeSourceCodeLocation(node, location) { if (node) node.sourceCodeLocation = location; },
  };
  parse(text, { sourceCodeLocationInfo: true, treeAdapter: thin });
  // The content of a <template> hangs on a fragment of its own, and parse5 reads <noscript> as text, as a browser does.
  const shown = nodes.filter((node) => {
    let top = node;
    while (top.parentNode) top = top.parentNode;
    return top.nodeName === '#document';
  });
  return shown.map((node) => scriptOf(node, html, place));
}

/**
 * The live tags in a document: inline JSON scripts with a valid merge name and
 * the live token, outside <template> and <noscript>. A name used twice is skipped
 * entirely unless includeDuplicates is requested for admission checks.
 * @param {string} html
 * @param {{ includeDuplicates?: boolean }} options
 * @returns {{ name: string, ephemeral: boolean, text: string, at: { epoch: string, seq: number, hash: string } | null, by: { client: string, n: number } | null }[]}
 */
export function liveTags(html, { includeDuplicates = false } = {}) {
  const tags = scriptsIn(html).filter(storeName).map((script) => ({
    name: storeName(script),
    ephemeral: tokensOf(script).includes('ephemeral'),
    text: html.slice(script.textStart, script.textEnd),
    at: parseStamp(attr(script, 'live-at')),
    by: parseBy(attr(script, 'live-by')),
  }));
  return includeDuplicates ? tags : tags.filter(({ name }) => tags.filter((tag) => tag.name === name).length === 1);
}
