import { artifactIn, codeOnly, scriptsIn } from './check.js';
import { isRecordPath, placeOf } from './lines.js';

// A path in the code of a page as the page puts it together: 'votes/' + uid, `polls/${poll}/votes/${uid}`, 'event/info'.
const TEXT = /"[^"\n]{0,200}"|'[^'\n]{0,200}'|`(?:[^`$]|\$(?!\{)|\$\{[^{}`]{0,200}\}){0,200}`/.source;
const NAME = /[A-Za-z_$][\w$]*(?:\??\.[\w$]{1,60}|\([^()]{0,200}\)|\[[^[\]]{0,200}\]){0,8}/.source;
const JOINED = new RegExp(`(?:${TEXT})(?:\\s*\\+\\s*(?:${TEXT}|${NAME})){0,12}`, 'g');
const PIECE = new RegExp(`(${TEXT})|${NAME}`, 'g');
const PATH = /^[\w-]+(?:\/[\w*~:.@-]+)+$/;
const WORD = /^[\w-]{1,100}$/;
const MADE_UP = '*';
const PERSONAL = /^data\/users\//;

const HANDLE = /(?<![\w$])([A-Za-z_$][\w$]*)\s*=\s*[\w$.?]{1,60}\.collection\s*\(\s*(["'`])([^"'`\n]{1,200})\2\s*\)(?!\s*\??\.)/g;
const FIXED = /\.doc\s*\(\s*(["'`])([\w/-]{1,200})\1\s*\)/g;
const FROM_COLLECTION = /\.collection\s*\(\s*(["'`])([^"'`\n]{1,200})\1\s*\)\s*\??\.\s*(?:add|doc)\s*\(/g;
const WRITES = /\.\s*(?:set|update|add|acquire)\s*\(/;
const SHARED_TEXT = /\bstorage\s*\??\.\s*set\s*\([^;\n]{0,300},\s*(?:true|!0)\s*\)/;

const pathOf = (joined) => [...joined.matchAll(PIECE)].map(([, text]) => (text ? text.slice(1, -1).replace(/\$\{[^{}]*\}/g, MADE_UP) : MADE_UP)).join('');

/**
 * The places of a page in which it writes records whose names it makes up: by an id, with add(), or by counting. A record
 * with a fixed name, such as "event/info", belongs to whoever owns the page. Read from the code, so a page that puts its
 * paths together in a way this does not know has no places.
 *
 * @param {string} html
 * @returns {{ places: string[], oneRecord: boolean }} `oneRecord`: the page keeps data, and all of it in records with a
 *   fixed name, so two people who add something write over each other.
 */
export function placesIn(html) {
  const calls = artifactIn(html)?.calls ?? [];
  if (!calls.includes('db') && !calls.includes('storage')) return { places: [], oneRecord: false };
  const code = scriptsIn(html).map((script) => codeOnly(script, { keepsNames: true })).join('\n;\n');
  const texts = [...code.matchAll(JOINED)].map(([joined]) => pathOf(joined));
  const named = new Set(texts.flatMap((text) => (WORD.test(text) ? [text] : PATH.test(text) && !isRecordPath(text) ? [placeOf(text)] : [])));
  // The page names the place on its own too, where it listens to it. Without that, "pictures/" + name would be a place.
  const found = texts.filter((path) => PATH.test(path) && isRecordPath(path) && !PERSONAL.test(path) && path.split('/').at(-1).includes(MADE_UP)).map(placeOf).filter((place) => named.has(place));
  for (const [, , name] of code.matchAll(FROM_COLLECTION)) found.push(placeOf(name));
  for (const [, handle, , name] of code.matchAll(HANDLE)) if (new RegExp(`(?<![\\w$.])${handle.replaceAll('$', '\\$')}\\s*\\??\\.\\s*(?:add|doc)\\s*\\(`).test(code)) found.push(placeOf(name));
  const writes = calls.includes('db') && WRITES.test(code);
  const places = writes ? [...new Set(found)].filter((place) => place.split('/').every((word) => WORD.test(word))).sort() : [];
  const isFixed = [...code.matchAll(FIXED)].some(([, , path]) => isRecordPath(path) && !PERSONAL.test(path));
  return { places, oneRecord: places.length === 0 && ((writes && isFixed) || SHARED_TEXT.test(code)) };
}
