import { STORE, VISITORS } from '../../artifact/joined.js';
import { addressOf } from '../../pack/form.js';
import { artifactIn, META, NOT_MARKUP } from './check.js';

// Where the host's lines go: after the byte order mark, the doctype and html, head, meta, title and base, and before the
// first script, style or link. The page is read tag by tag from its start, because a page can hold the words <head> and
// </body> in its own code. Data blocks are passed too, so that the lines that are there already are found in front. One
// with "<!--" in it is not passed: a browser may look for its end somewhere else.
const SPACE = /\s*/y;
// "<?xml ...?>" is a comment too for a browser, and "<!-->" is a whole one.
const COMMENT = /<!--(?:-?>|[\s\S]*?--!?>)|<[?!](?!--|doctype)[^>]*>/iy;
const DOCTYPE = /<!doctype[^>]*>/iy;
// A quote counts only right after "=": content="a 27" screen" ends at the second quote, and the third is a letter like any other.
const OPENING = /<(html|head|meta|title|base|script)(?=[\s/>])((?:=\s*(?:"[^"]*"|'[^']*')|(?!=\s*["'])[^>])*)>/iy;
const DATA = /\btype\s*=\s*["']?application\/json\b/i;
const CLOSING = { title: /<\/title(?=[\s/>])[^>]*(?:>|$)/gi, script: /<\/script(?=[\s/>])[^>]*(?:>|$)/gi };

export function insertionPoint(html) {
  let at = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  const take = (pattern, from) => {
    pattern.lastIndex = from;
    return pattern.exec(html);
  };
  for (;;) {
    const next = at + take(SPACE, at)[0].length;
    const passed = take(COMMENT, next) ?? take(DOCTYPE, next);
    if (passed) {
      at = next + passed[0].length;
      continue;
    }
    const opening = take(OPENING, next);
    if (!opening) return at;
    const [tag, name, attributes] = opening;
    if (name.toLowerCase() === 'script' && !DATA.test(attributes)) return at;
    const closing = CLOSING[name.toLowerCase()];
    const end = closing ? take(closing, next + tag.length) : null;
    if (closing && (!end || (name.toLowerCase() === 'script' && html.slice(next, end.index).includes('<!--')))) return at;
    at = end ? end.index + end[0].length : next + tag.length;
  }
}

/** The name of the collection a path is in: "votes" for votes/ann, and "polls/votes" for polls/p1/votes/ann. */
export const placeOf = (path) => path.split('/').filter((_part, i) => i % 2 === 0).join('/');
export const isRecordPath = (path) => path.split('/').length % 2 === 0;

/** How many entries each collection holds. */
export function countsIn(value) {
  const counts = {};
  const add = (name) => { counts[name] = (Object.hasOwn(counts, name) ? counts[name] : 0) + 1; };
  for (const path of Object.keys(value?.docs ?? {})) add(placeOf(path));
  for (const _key of Object.keys(value?.kv ?? {})) add('window.storage');
  return counts;
}

export const ARTIFACT_SCRIPT = /^(?:https?:)?\/\/clayjs\.com\/[\w.-]+\/artifact\.js(?:[?#]|$)/i;
const SCRIPT_LINE = (calls) => `\n<script src="https://clayjs.com/v1/artifact.js" data-calls="${calls.join(' ')}"></script>`;
const DATA_LINE = '\n<script type="application/json" merge="claude" clay="live kept">{"docs":{}}</script>';
const VISITORS_OPENING = `<script type="application/json" merge="${VISITORS}" clay="live kept no-copy-unless:owner"`;
const NO_ENTRIES = '{"docs":{},"own":{"docs":{}}}';
const VISITORS_LINE = `\n${VISITORS_OPENING}>${NO_ENTRIES}</script>`;
const CLAYJS = /(?:^|\/)clay(?:\.standalone)?\.js(?:[?#]|$)/i;

/** The edit that takes one of the host's lines out, together with the line break the host put in front of it. */
export const cut = (html, { start, end }) => ({ start: html[start - 1] === '\n' ? start - 1 : start, end, text: '' });

const attributeOf = (tag, name) => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return found ? found[1] ?? found[2] ?? found[3] : null;
};

const scriptsOf = (html) => [...html.matchAll(NOT_MARKUP)].filter(([, name]) => name?.toLowerCase() === 'script').map((found) => {
  const [opening] = /^<script\b[^>]*>?/i.exec(found[0]);
  return { start: found.index, end: found.index + found[0].length, src: addressOf(attributeOf(opening, 'src') ?? ''), opening };
});
const holds = (scripts, name) => scripts.some(({ opening }) => attributeOf(opening, 'merge') === name && /(?:^|\s)live(?:\s|$)/.test(attributeOf(opening, 'clay') ?? ''));

// Whether a content policy in the page itself stops the script, or stops it from asking the host.
function isBlocked(html) {
  return (html.replace(NOT_MARKUP, '').match(META) ?? []).some((tag) => {
    if (!/^content-security-policy$/i.test(attributeOf(tag, 'http-equiv') ?? '')) return false;
    const rules = (attributeOf(tag, 'content') ?? '').toLowerCase().split(';').map((rule) => rule.trim().split(/\s+/));
    const allows = (names, wanted) => {
      const sources = names.map((name) => rules.find(([each]) => each === name)).find(Boolean);
      return !sources || (sources.some((source) => wanted.includes(source)) && !sources.includes("'strict-dynamic'"));
    };
    return !allows(['script-src-elem', 'script-src', 'default-src'], ['*', 'https:', 'clayjs.com', 'https://clayjs.com', 'https://clayjs.com/', 'https://clayjs.com/v1/artifact.js']) ||
      !allows(['connect-src', 'default-src'], ['*', "'self'"]);
  });
}

/**
 * The page as a host shows it, with the two lines that make its calls to Claude work: the tag its data sits in, when it
 * keeps any, and the script. A page that has them gets the script's line again, with the names of the calls it makes now.
 *
 * @param {string} html
 * @param {{ calls?: string[] }} [options] - the names `artifactIn` found. Without them the page is checked here.
 * @returns {{ html: string, added: ('data'|'script')[], blocked: boolean }} `added` names the lines the page did not have.
 *   `blocked`: the page has a content policy of its own that would stop the script, so it stays as it is.
 */
export function addArtifactLines(html, { calls = artifactIn(html)?.calls ?? [] } = {}) {
  const names = calls.filter((name) => /^[a-z]+$/.test(name));
  const scripts = scriptsOf(html);
  if (!names.length || scripts.some(({ src }) => CLAYJS.test(src))) return { html, added: [], blocked: false };
  if (isBlocked(html)) return { html, added: [], blocked: true };
  const own = scripts.filter(({ src }) => ARTIFACT_SCRIPT.test(src));
  const needsData = !holds(scripts, STORE) && (names.includes('db') || names.includes('storage'));
  const bare = own.map((line) => cut(html, line)).reduceRight((text, { start, end }) => text.slice(0, start) + text.slice(end), html);
  const at = insertionPoint(bare);
  return {
    html: bare.slice(0, at) + (needsData ? DATA_LINE : '') + SCRIPT_LINE(names) + bare.slice(at),
    added: [...(needsData ? ['data'] : []), ...(own.length ? [] : ['script'])],
    blocked: false,
  };
}

/**
 * The page with each tag for what visitors send in as the host writes it. A tag that lost its words on the way through
 * Claude or an editor is read by nobody, so what is in it stays in the page for good and goes along with every copy.
 */
export function wordedVisitorsTag(html) {
  if (!html.includes(VISITORS)) return html;
  return scriptsOf(html).filter(({ opening }) => attributeOf(opening, 'merge')?.trim() === VISITORS).reduceRight((text, { start, end, opening }) => {
    const stamps = ['live-at', 'live-by'].map((name) => [name, attributeOf(opening, name)]).filter(([, value]) => value).map(([name, value]) => ` ${name}="${value}"`).join('');
    const tag = opening.startsWith(VISITORS_OPENING) ? opening : VISITORS_OPENING + stamps + '>';
    const rest = text.slice(start + opening.length, end);
    return text.slice(0, start) + tag + (/^\s*<\/script/i.test(rest) ? NO_ENTRIES + rest.trimStart() : rest) + text.slice(end);
  }, html);
}

/** The page with the tag that what visitors send in goes into. */
export function addVisitorsTag(html) {
  if (holds(scriptsOf(html), VISITORS)) return html;
  const at = insertionPoint(html);
  return html.slice(0, at) + VISITORS_LINE + html.slice(at);
}
