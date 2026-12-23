/**
 * @jest-environment node
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildServerArtifact } from '../../scripts/build-server-artifact.mjs';
import { artifactIn } from '../../src/server/artifact/index.js';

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
  ['nothing at all', null],
])('%s is not an artifact', (_name, html) => {
  expect(artifactIn(html)).toBe(null);
});

// Bug: a page of one megabyte that opens the same tag over and over holds a host for a minute.
test.each(['<script ', '<script>', '<style ', '<meta ', '<!--', '</script'])('a megabyte of %s is read at once', (opening) => {
  expect(artifactIn('window.claude ' + opening.repeat(Math.ceil((1024 * 1024) / opening.length)))).toBe(null);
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
