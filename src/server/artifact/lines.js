// Where the host's lines go: after the byte order mark, the doctype and html, head, meta, title and base, and before the
// first script, style or link. The page is read tag by tag from its start, because a page can hold the words <head> and
// </body> in its own code. Data blocks are passed too, so that the lines that are there already are found in front.
const SPACE = /\s*/y;
const COMMENT = /<!--[\s\S]*?-->/y;
const DOCTYPE = /<!doctype[^>]*>/iy;
const OPENING = /<(html|head|meta|title|base|script)((?:"[^"]*"|'[^']*'|[^"'>])*)>/iy;
const DATA = /\btype\s*=\s*["']?application\/json\b/i;
const CLOSING = { title: /<\/title\s*>/gi, script: /<\/script\s*>/gi };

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
    if (closing && !end) return at;
    at = end ? end.index + end[0].length : next + tag.length;
  }
}

// How many entries each collection holds: "votes/ann" counts for votes, and "polls/p1/votes/ann" for polls/votes.
export function countsIn(value) {
  const counts = {};
  const add = (name) => { counts[name] = (counts[name] ?? 0) + 1; };
  for (const path of Object.keys(value?.docs ?? {})) add(path.split('/').filter((_part, i) => i % 2 === 0).join('/'));
  for (const _key of Object.keys(value?.kv ?? {})) add('window.storage');
  return counts;
}

export const ARTIFACT_SCRIPT = /^(?:https?:)?\/\/clayjs\.com\/[\w.-]+\/artifact\.js(?:[?#]|$)/i;

/** The edit that takes one of the host's lines out, together with the line break the host put in front of it. */
export const cut = (html, { start, end }) => ({ start: html[start - 1] === '\n' ? start - 1 : start, end, text: '' });
