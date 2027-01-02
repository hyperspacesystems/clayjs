/**
 * @jest-environment node
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildServerArtifact } from '../../scripts/build-server-artifact.mjs';
import { JSDOM } from 'jsdom';
import { addArtifactLines, addVisitorsTag, artifactIn, insertionPoint, wordedVisitorsTag } from '../../src/server/artifact/index.js';

const page = (body, head = '') => '<!doctype html><html><head><title>t</title>' + head + '</head><body>' + body + '</body></html>';
const script = (code, attributes = '') => page('<script' + attributes + '>' + code + '</script>');
const META = '<meta name="claude:search" content="a poll">';

// Bug: a page made with Claude is taken for an ordinary one, so nothing answers its calls and people's votes stay in one browser.
test.each([
  ['its tag alone', page('<h1>Poll</h1>', META), { tag: true, calls: [] }],
  ['its tag and its calls', page('<script>const db = await window.claude.use("db"); await window.claude.use("user");</script>', META), { tag: true, calls: ['db', 'user'] }],
  ['two scripts that share the object', page('<script>const c = window.claude;</script><script>const s = await c.use("sample")</script>'), { tag: false, calls: ['sample'] }],
  ['a call inside a template hole', script('const text = `${await window.claude.use("db")}`'), { tag: false, calls: ['db'] }],
  ['a call after braces inside a template hole', script('const a = `${[1].map((n) => { const b = { n }; return window.claude.use("db", b); })}`'), { tag: false, calls: ['db'] }],
  ['a call after a pattern with a quote in it', script('const q = /["\']/g; const db = await window.claude.use("db");'), { tag: false, calls: ['db'] }],
  ['a call after a division', script('const half = total / 2; const name = "a/b"; await window.claude.use("db")'), { tag: false, calls: ['db'] }],
  ['the object under another name', script('const c = window.claude; const ask = c?.use && await c.use("sample");'), { tag: false, calls: ['sample'] }],
  ['the object taken apart', script('const { claude } = window; await claude.use("user")'), { tag: false, calls: ['user'] }],
  ['a question mark in every place', script('window.claude?.use?.("downloads")'), { tag: false, calls: ['downloads'] }],
  ['a call after a comment that names a script', page('<!-- see <script type="application/json"> --><script>await window.claude.use("db")</script>'), { tag: false, calls: ['db'] }],
  ['the older storage', script('const r = await window.storage.get("k", true);'), { tag: false, calls: ['storage'] }],
  ['the older complete()', script('const text = await window.claude.complete("hi");'), { tag: false, calls: ['complete'] }],
  ['a page that stops inside its last script', '<!doctype html><html><body><script>const db = await window.claude.use("db")', { tag: false, calls: ['db'] }],
])('an artifact is known by %s', (_name, html, found) => {
  expect(artifactIn(html)).toEqual(found);
});

// Bug: an ordinary page is named, so it starts private and carries a script it never asked for.
test.each([
  ['an article about it', page('<h1>How claude.use("db") works</h1><p>window.storage.get(key)</p>')],
  ['a code sample', page('<pre>&lt;script&gt;await window.claude.use("db")&lt;/script&gt;</pre>')],
  ['a code sample kept in a string', script('const sample = \'const db = await window.claude.use("db")\'; show(sample);')],
  ['a code sample kept in a template', script('const sample = `const db = await window.claude.use("db")`; show(sample);')],
  ['a comment', script('// like window.claude.use("db")\n/* window.storage.get(k) */ start();')],
  ['a data block', script('window.claude.use("db")', ' type="text/plain"')],
  ['the browser storage', script('localStorage.setItem("a", "1"); window.localStorage.getItem("a"); navigator.storage.persist()')],
  ['a storage object of its own', script('window.storage = make(); window.storage.get("a")')],
  ['the reload helper alone', script('const hot = window.claude?.hot; hot?.snapshot?.(() => 1);')],
  ['somebody else\'s use()', script('window.claude?.hot; app.use("cors"); app.use(false)')],
  ['a use("db") that is not Claude\'s', script('const storage = open(); app.use("db")')],
  ['a tag that is only shown', page('<pre>&lt;meta name="claude:search"&gt;</pre>', '<!-- ' + META + ' --><script>const s = \'' + META + '\'</script>')],
  ['a sample behind an end tag with something in it', script('start()</script x>\n<pre>Like\nwindow.claude.use("db")</pre>')],
  ['nothing at all', null],
])('%s is not an artifact', (_name, html) => {
  expect(artifactIn(html)).toBe(null);
});

// Bug: a page of one megabyte that opens the same tag over and over holds a host for a minute.
test.each(['<script ', '<script>', '<style ', '<meta ', '<!--', '</script', '<script></script '])('a megabyte of %s is read at once', (opening) => {
  expect(artifactIn('window.claude ' + opening.repeat(Math.ceil((1024 * 1024) / opening.length)))).toBe(null);
});

// Bug: every slash on a long line is taken for the start of a pattern and reads the line to its end.
test.each(['(/a[', '(/[(', '(/[a]', '(/a'])('half a million times %s on one line are read at once', (code) => {
  expect(artifactIn('<script>window.claude.use("db");' + code.repeat(500_000) + '\nq = /["]/; await claude.use("user")</script>')).toEqual({ tag: false, calls: ['db', 'user'] });
});

test('ten megabytes in one string are read', () => {
  expect(artifactIn(script('const image = "' + 'A'.repeat(10 * 1024 * 1024) + '"; await window.claude.use("db")'))).toEqual({ tag: false, calls: ['db'] });
});

// Bug: code that ends in the middle of a string, a template or a comment keeps the reader going round for ever.
test.each(['`', '`${', '"', '/*', '//', '/a', '}', '`${"', 'a`${`'])('code that ends with %s is read to its end', (end) => {
  expect(artifactIn(script('await window.claude.use("db"); ' + end))).toEqual({ tag: false, calls: ['db'] });
});

// Bug: the package names an entry that is not built, or one that brings the page and Yjs code along.
test('the built entry answers through import and through require, and stands alone', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'clayjs-artifact-'));
  try {
    await buildServerArtifact(folder);
    const poll = script('await window.claude.use("db")');
    const imported = await import(pathToFileURL(join(folder, 'artifact.mjs')).href);
    const required = createRequire(import.meta.url)(join(folder, 'artifact.cjs'));
    expect([imported.artifactIn(poll), required.artifactIn(poll)]).toEqual([{ tag: false, calls: ['db'] }, { tag: false, calls: ['db'] }]);
    expect(Object.keys(required).sort()).toEqual(Object.keys(imported).sort());
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

describe('the two lines a host adds', () => {
  const CALL = '<script>window.claude.use("db")</script>';
  const linesOf = (html) => {
    const { document } = new JSDOM(html.replace('\ufeff', '')).window;
    return [...document.querySelectorAll('*')].filter((each) => /^(?:script|style|link)$/i.test(each.tagName)).slice(0, 2)
      .map((each) => [each.parentElement.tagName, each.getAttribute('merge') ?? each.getAttribute('src')]);
  };

  // Bug: the script lands in the text of the page, or behind the page's own code, which then finds no window.claude.
  test.each([
    ['an ordinary page', page(CALL, '<style>p{}</style>')],
    ['a page with no head', '<!doctype html>' + CALL],
    ['a piece of a page', '<main>Poll</main>' + CALL],
    ['a mark and a comment in front', '\ufeff<!-- made by Claude --><!DOCTYPE HTML>\n<HTML lang="en" data-a="1 > 0"><HEAD>\n<META charset="utf-8"><BASE href="/a/">' + CALL + '</HEAD>'],
    ['the end of the head in its title', '<!doctype html><title></head> and </body> explained</title>' + CALL],
    ['the start of a head in its code', '<!doctype html><script>const t = "<head><title>"; window.claude.use("db")</script>'],
    ['a quote too many', page('<script>const a = "</title>"; window.claude.use("db")</script>', '<meta name="description" content="The best 27" monitor for your desk">')],
    ['a comment that is empty', '<!doctype html><!--><script>const a = "-->"; window.claude.use("db")</script>'],
    ['a header and no head', '<!doctype html><header>Poll</header>' + CALL],
    ['a line for XML in front', '<?xml version="1.0"?>\n<!doctype html><html><head><meta charset="utf-8">' + CALL + '</head></html>'],
    ['a title that ends in an odd way', '<!doctype html><title>Desk</title foo><script>const a = "</title>"; window.claude.use("db")</script>'],
    ['a data block with a script in its text', page(CALL, '<script type="application/json" id="sample">{"a":"<!--<script>"}</script>"}</script>')],
    ['a data block of its own first', page(CALL, '<script type="application/json" id="setup">{"a":"<head>"}</script>')],
  ])('%s', (_case, html) => {
    const { html: shown, added, blocked } = addArtifactLines(html);
    expect(linesOf(shown.replace(/<script type="application\/json" id="setup">.*?<\/script>/, ''))).toEqual([['HEAD', 'claude'], ['HEAD', 'https://clayjs.com/v1/artifact.js']]);
    expect([added, blocked]).toEqual([['data', 'script'], false]);
    expect(shown.replace(/\n<script type="application\/json" merge="claude" clay="live kept">\{"docs":\{\}\}<\/script>\n<script src="https:\/\/clayjs\.com\/v1\/artifact\.js" data-calls="db"><\/script>/, '')).toBe(html);
    expect(addArtifactLines(shown)).toEqual({ html: shown, added: [], blocked: false });
  });

  // Bug: the switch goes on, and the page has no place for what visitors send in, or gets a second one each time.
  test('the tag of the visitors stands behind the first one and in front of the script, once', () => {
    const { html } = addArtifactLines(page(CALL));
    const open = addVisitorsTag(html);
    expect([...open.matchAll(/merge="([^"]*)"|src="([^"]*)"/g)].map(([, name, src]) => name ?? src)).toEqual(['claude', 'claude-visitors', 'https://clayjs.com/v1/artifact.js']);
    expect(addVisitorsTag(open)).toBe(open);
    expect(addArtifactLines(open)).toEqual({ html: open, added: [], blocked: false });
  });

  // Bug: a new version of the page makes other calls, and the script goes on answering for the old ones.
  // Bug: Claude tidies the tag, the host adds a second one, and the names in the first go along with every copy.
  test('the tag of the visitors gets its words back, with what is in it, and one that has them is left alone', () => {
    const own = addVisitorsTag(page('<p>hi</p>'));
    const words = ' clay="live kept no-copy-unless:owner"';
    expect(own).toContain('merge="claude-visitors"' + words + '>');
    expect(wordedVisitorsTag(own)).toBe(own);
    expect(wordedVisitorsTag(page('<!-- merge="claude-visitors" -->'))).toBe(page('<!-- merge="claude-visitors" -->'));
    const filled = own.replace('{"docs":{},', '{"docs":{"a/b":{"n":"Ana $& </b>"}},').replace(words, words + ' live-at="a:1:0"');
    expect(filled).not.toBe(own);
    for (const lost of ['', ' clay="live"', " clay='kept' data-x"]) expect(wordedVisitorsTag(filled.replace(words, lost))).toBe(filled);
    expect(wordedVisitorsTag(own.replace(/\{"docs".*?(?=<\/script>)/, '\n'))).toBe(own);
  });

  test('the names of the calls are written again, and data that is there stays', () => {
    const full = addArtifactLines(page(CALL)).html.replace('{"docs":{}}', '{"docs":{"votes/ann":{"n":1}}}');
    expect(addArtifactLines(full, { calls: ['db', 'user'] })).toEqual({ html: full.replace('data-calls="db"', 'data-calls="db user"'), added: [], blocked: false });
    const below = page(CALL + '<script type="application/json" merge="claude" clay="live kept">{"docs":{}}</script>');
    expect(addArtifactLines(below).added).toEqual(['script']);
    expect(addArtifactLines(page(CALL), { calls: ['downloads'] }).added).toEqual(['script']);
  });

  const policy = (content) => page(CALL, `<meta http-equiv="Content-Security-Policy" content="${content}">`);
  // Bug: two scripts keep the same data, or a script that the page forbids is announced as working.
  test('a page that loads ClayJS, makes no call or forbids the script stays as it is', () => {
    const as = (html, blocked) => expect(addArtifactLines(html)).toEqual({ html, added: [], blocked });
    as(page(CALL, '<script src="https://clayjs.com/v1/clay.js?plugins=live"></script>'), false);
    as(page('<p>Poll</p>', META), false);
    for (const content of ["script-src 'unsafe-inline'", "default-src 'none'", "script-src 'strict-dynamic' https:", "default-src 'unsafe-inline' https://clayjs.com"]) as(policy(content), true);
    for (const content of ["script-src 'unsafe-inline' https://clayjs.com", "default-src 'self' 'unsafe-inline' https:", 'img-src *']) expect(addArtifactLines(policy(content)).blocked).toBe(false);
  });

  test('a megabyte of blanks, comments or open tags is passed at once', () => {
    for (const text of [' ', '<!-- ', '<meta ', '<title>', '<html a="', '<script type="application/json">', '<script type="application/json"></script ', '<title></title ']) expect(insertionPoint(text.repeat(Math.ceil((1024 * 1024) / text.length)))).toBeGreaterThanOrEqual(0);
  });
});
