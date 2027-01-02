/**
 * @jest-environment node
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import * as Y from '../../src/vendor/yjs.vendor.js';
import { createRooms, liveTags, parseBy, serializeLive, stampOf } from '../../src/server/rooms/index.js';
import { captureCheckpoint, isCheckpointCurrent, keepStores, needsAdoption, pageOnly, renderCheckpoint, withoutStores } from '../../src/server/checkpoint/index.js';
import { buildServerArtifact } from '../../scripts/build-server-artifact.mjs';
import { buildServerCheckpoint } from '../../scripts/build-server-checkpoint.mjs';
import { buildServerRooms } from '../../scripts/build-server-rooms.mjs';
import { blocksFromYValue } from '../../src/page/ybind/decode.js';
import { boardKey } from '../../src/page/ybind/board.js';
import { createPageDoc } from '../../src/page/ybind/layout.js';
import { seedValue } from '../../src/page/ybind/seed.js';
import { classifyFile } from '../../src/page/adopt.js';
import { docFromValue, enc, yValueOf } from '../../src/page/ybind/provider.js';
import { chartModel, renderChartSvg } from '../../src/page/rich/chart.js';

const tag = (name, value, ephemeral = false) =>
  `<script type="application/json" clay="live${ephemeral ? ' ephemeral' : ''}" merge="${name}">${serializeLive(value)}</script>`;
const html = (value, other = '') =>
  `<!doctype html><html><head><title>Keep this title</title></head><body><article data-blockeditor data-rev="old">old article</article>${tag('blockeditor', value)}${tag('game', { score: 0 })}${tag('presence', { viewers: 1 }, true)}${other}<footer>Keep this footer</footer></body></html>`;
const createDocument = () => new JSDOM('').window.document;
const roomOf = (value) => {
  const rooms = createRooms({ newEpoch: () => 'checkpoint-test' });
  const source = html(value);
  const room = rooms.open('/test.html', source, { nodeId: 'node-1' });
  const capture = () => captureCheckpoint(room, { nodeId: 'node-1', roomKey: '/test.html' });
  const render = (text = source, pinned = capture()) => renderCheckpoint(text, pinned, { createDocument });
  return { rooms, room, source, capture, render };
};
const apply = (rooms, room, client, name, n, ops) => {
  const result = rooms.apply(room, client, { name, n, ops, epoch: room.epoch, blockeditorGeneration: room.blockeditorTransition?.id ?? null });
  expect(result.seq).toBeGreaterThan(0);
  return result;
};
const editPage = (rooms, room, client, n, change) => {
  const doc = docFromValue(room.stores.get('blockeditor').value, { strict: true });
  doc.clientID = Number(client);
  change(doc.getText('flow'));
  const update = enc(Y.encodeStateAsUpdateV2(doc));
  doc.destroy();
  return apply(rooms, room, client, 'blockeditor', n, [{ op: 'set', path: ['y', `edit-${client}-${n}`], value: update }]);
};
const normalized = (text) => text.replace(/>\s+</g, '><').trim();

test('captures both editors, writes persistent tags and matching article, and survives a child-process read', () => {
  const fixture = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  const { rooms, room, source, capture, render } = fixture;
  editPage(rooms, room, '100', 1, (flow) => flow.delete(2, 1));
  apply(rooms, room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  editPage(rooms, room, '200', 1, (flow) => flow.insert(2, 'X'));
  apply(rooms, room, '200', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  const pinned = capture();
  expect(pinned.seq).toBe(4);
  expect(pinned.stores.map((store) => store.name)).toEqual(['blockeditor', 'game']);
  expect(pinned.stores.every((store) => store.liveAt.startsWith('checkpoint-test:4:'))).toBe(true);
  for (const store of pinned.stores) {
    expect(parseBy(store.provenance).frames).toEqual([['100', [[1, 1]]], ['200', [[1, 1]]]]);
  }
  const result = render(source, pinned);
  expect(result.kind).toBe('ok');
  // No root H1 behind it: the author's own title is kept, never replaced by Untitled.
  expect(result.html).toContain('<head><title>Keep this title</title></head>');
  expect(result.html).toContain('<footer>Keep this footer</footer>');
  expect(result.html).toContain(tag('presence', { viewers: 1 }, true));
  expect(normalized(result.html.match(/<article[^>]*>([\s\S]*?)<\/article>/)[1])).toBe('<p data-id="p">aXc</p>');
  expect(isCheckpointCurrent(result.html, pinned)).toBe(true);
  const custom = render(source.replace('<head>', '<head><meta name="clay-seo-title-mode" content="custom">'), pinned);
  expect(custom.kind).toBe('ok');
  expect(custom.html).toContain('<head><meta name="clay-seo-title-mode" content="custom"><title>Keep this title</title></head>');
  expect(isCheckpointCurrent(custom.html, pinned)).toBe(true);
  const folder = mkdtempSync(join(tmpdir(), 'clayjs-checkpoint-'));
  const file = join(folder, 'page.html');
  try {
    writeFileSync(file, result.html);
    const script = `
      const { readFileSync } = await import('node:fs');
      const { liveTags } = await import(${JSON.stringify(new URL('../../src/server/rooms/index.js', import.meta.url).href)});
      const { blocksFromYValue } = await import(${JSON.stringify(new URL('../../src/page/ybind/decode.js', import.meta.url).href)});
      if (typeof document !== 'undefined' || typeof window !== 'undefined') throw Error('DOM globals present');
      const html = readFileSync(process.argv[1], 'utf8');
      const tags = Object.fromEntries(liveTags(html).map((tag) => [tag.name, JSON.parse(tag.text)]));
      console.log(JSON.stringify({ text: blocksFromYValue(tags.blockeditor).p.c, score: tags.game.score, article: html.match(/<article[^>]*>([\\s\\S]*?)<\\/article>/)[1] }));
    `;
    const restarted = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, file], { encoding: 'utf8' }));
    expect(restarted).toEqual({ text: 'aXc', score: 2, article: '<p data-id="p">aXc</p>' });
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('later frames remain dirty when the captured file is reconciled', () => {
  const { rooms, room, source, capture, render } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  editPage(rooms, room, '100', 1, (flow) => flow.delete(2, 1));
  apply(rooms, room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  const pinned = capture();
  const written = render(source, pinned);
  expect(written.kind).toBe('ok');
  editPage(rooms, room, '200', 1, (flow) => flow.insert(2, 'X'));
  apply(rooms, room, '200', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  rooms.fileWritten(room.key, written.html);
  expect(blocksFromYValue(room.stores.get('blockeditor').value).p.c).toBe('aXc');
  expect(room.stores.get('game').value.score).toBe(2);
  expect(room.stores.get('blockeditor').landed).toBeLessThan(room.stores.get('blockeditor').last);
  expect(room.stores.get('game').landed).toBeLessThan(room.stores.get('game').last);
  expect(isCheckpointCurrent(written.html, capture())).toBe(false);
});

test('renders hand-written expected heading, marked paragraph, list and board HTML', () => {
  const value = seedValue([
    { id: 'h', t: 'heading', text: 'Title' },
    { id: 'p', t: 'paragraph', text: 'bold now' },
    { id: 'l', t: 'list_item', text: 'task' },
    { id: 'b', t: 'board' },
  ]);
  const doc = docFromValue(value, { strict: true });
  const pd = createPageDoc(doc);
  pd.flow.format(7, 4, { 'strong~test': true });
  pd.boardFields.set(boardKey('b', 'column', 'todo', 'name'), 'Todo');
  pd.boardFields.set(boardKey('b', 'column', 'todo', 'pos'), '1');
  pd.boardFields.set(boardKey('b', 'card', 'c', 'title'), 'Card');
  pd.boardFields.set(boardKey('b', 'card', 'c', 'placement'), { columnId: 'todo', pos: '1' });
  const rich = yValueOf(doc);
  doc.destroy();
  const fixture = roomOf(rich);
  const result = fixture.render();
  expect(result.kind).toBe('ok');
  const expected = `<h2 data-id="h">Title</h2>
<p data-id="p"><strong>bold</strong> now</p>
<ul><li data-id="l">task</li></ul>
<section data-id="b" data-type="board"><div data-col="todo"><h4>Todo</h4><ul><li data-id="c">Card</li></ul></div></section>`;
  expect(normalized(result.html.match(/<article[^>]*>([\s\S]*?)<\/article>/)[1])).toBe(normalized(expected));
  expect(result.html).toContain(`data-rev="${result.revision}"`);
});

test('refuses incomplete page parts until the missing frame arrives', () => {
  const { rooms, room, source, capture, render } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'text' }]));
  const doc = docFromValue(room.stores.get('blockeditor').value, { strict: true });
  doc.clientID = 300;
  doc.getText('flow').insert(2, '!');
  const update = enc(Y.encodeStateAsUpdateV2(doc));
  doc.destroy();
  const middle = Math.ceil(update.length / 2);
  apply(rooms, room, '300', 'blockeditor', 1, [{ op: 'set', path: ['y', 'later.0.2'], value: update.slice(0, middle) }]);
  expect(render(source, capture())).toEqual({ kind: 'refused', reason: 'incomplete-blockeditor' });
  apply(rooms, room, '300', 'blockeditor', 2, [{ op: 'set', path: ['y', 'later.1.2'], value: update.slice(middle) }]);
  expect(render(source, capture()).kind).toBe('ok');
});

test('checkpoints unknown page content into its envelope and refuses table projection', () => {
  const unknown = seedValue([{ id: 'p', t: 'paragraph', text: 'text' }]);
  const doc = docFromValue(unknown, { strict: true });
  createPageDoc(doc).attrs.get('p').set('t', 'future_block');
  const bad = yValueOf(doc);
  doc.destroy();
  const kept = roomOf(bad).render();
  expect(kept.kind).toBe('ok');
  expect(kept.html).toContain('<div data-id="p" data-clay-blockeditor-opaque="1"');
  expect(kept.html).toContain('>text</div>');
  const table = seedValue([{ id: 't', t: 'table' }]);
  expect(roomOf(table).render()).toEqual({ kind: 'refused', reason: 'unsupported-projection' });
});

test('renders a table chart through the shared checkpoint projection', () => {
  const value = seedValue([
    { id: 'tbl', t: 'table', attrs: {
      cols: { c1: { pos: '1', name: 'Week' }, c2: { pos: '2', name: 'Count', kind: 'number' } },
      rows: { r1: { pos: '1', cells: { c1: 'First', c2: '2' } }, r2: { pos: '2', cells: { c1: 'Second', c2: '4' } } },
    } },
    { id: 'ch', t: 'chart', attrs: { source: 'tbl', x: 'c1', series: ['c2'], title: 'Counts' } },
  ]);
  const result = roomOf(value).render();
  expect(result.kind).toBe('ok');
  const model = chartModel({ id: 'ch', type: 'line', x: 'c1', series: ['c2'], title: 'Counts' }, {
    cols: [{ id: 'c1', name: 'Week' }, { id: 'c2', name: 'Count' }],
    rows: [{ id: 'r1', cells: { c1: 'First', c2: '2' } }, { id: 'r2', cells: { c1: 'Second', c2: '4' } }],
  });
  expect(result.html).toContain(renderChartSvg(model, { width: 640, height: 320 }));
  expect(result.html).toContain('<figcaption>Counts</figcaption>');
});

test('refuses a document missing its page article or a persistent tag', () => {
  const { source, capture, render } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'text' }]));
  expect(render(source.replace('article data-blockeditor', 'article'), capture()))
    .toEqual({ kind: 'refused', reason: 'invalid-document' });
  expect(render(source.replace('clay="live" merge="game"', 'clay="live ephemeral" merge="game"'), capture()))
    .toEqual({ kind: 'refused', reason: 'invalid-document' });
});

test('a later edit makes the previous file non-current', () => {
  const { rooms, room, source, capture, render } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  const first = capture();
  const result = render(source, first);
  expect(result.kind).toBe('ok');
  expect(isCheckpointCurrent(result.html, first)).toBe(true);
  const browserStamped = result.html.replace(/ live-at="[^"]*"/g, '').replace(/ live-by="[^"]*"/g, '');
  expect(isCheckpointCurrent(browserStamped, first)).toBe(true);
  apply(rooms, room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  expect(isCheckpointCurrent(result.html, capture())).toBe(false);
});

test('a hand-edited article refuses a dirty checkpoint until adoption', () => {
  const { rooms, room, source, capture, render } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  const saved = render(source);
  expect(saved.kind).toBe('ok');
  const handEdited = saved.html.replace('<p data-id="p">abc</p>', '<p data-id="p">HAND EDIT</p>');
  apply(rooms, room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  expect(isCheckpointCurrent(handEdited, capture())).toBe(false);
  expect(render(handEdited)).toEqual({ kind: 'refused', reason: 'needs-adoption' });
  const ordinary = render(saved.html);
  expect(ordinary.kind).toBe('ok');
  expect(ordinary.html).toContain('<p data-id="p">abc</p>');
  expect(ordinary.html).toContain('"score":1');
});

test('a room that already holds the hand edit checkpoints it', () => {
  const { rooms, room, source, capture } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  const saved = renderCheckpoint(source, capture(), { createDocument });
  expect(saved.kind).toBe('ok');
  const handEdited = saved.html.replace('<p data-id="p">abc</p>', '<p data-id="p">HAND EDIT</p>');
  apply(rooms, room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  expect(renderCheckpoint(handEdited, capture(), { createDocument }))
    .toEqual({ kind: 'refused', reason: 'needs-adoption' });
  const second = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'HAND EDIT' }]));
  apply(second.rooms, second.room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  const result = renderCheckpoint(handEdited, second.capture(), { createDocument });
  expect(result.kind).toBe('ok');
  expect(result.html).toContain('<p data-id="p">HAND EDIT</p>');
  expect(result.html).toContain('"score":1');
});

test('needsAdoption tells a hand-edited page from an ordinary one', () => {
  const { rooms, room, source, capture } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  const saved = renderCheckpoint(source, capture(), { createDocument });
  expect(saved.kind).toBe('ok');
  const handEdited = saved.html.replace('<p data-id="p">abc</p>', '<p data-id="p">HAND EDIT</p>');
  apply(rooms, room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  expect(needsAdoption(handEdited, { createDocument })).toBe(true);
  expect(needsAdoption(saved.html, { createDocument })).toBe(false);
  expect(needsAdoption('<!doctype html><p>x</p>', { createDocument })).toBe(false);
});

test('built CJS and ESM entries load in plain Node without DOM globals', async () => {
  await buildServerCheckpoint();
  const script = `
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    if (typeof window !== 'undefined' || typeof document !== 'undefined') throw Error('DOM globals present');
    const cjs = require('@panphora/clayjs/server/checkpoint');
    const esm = await import('@panphora/clayjs/server/checkpoint');
    console.log(JSON.stringify([Object.keys(cjs).sort(), ['captureCheckpoint', 'renderCheckpoint', 'isCheckpointCurrent', 'needsAdoption'].every((name) => typeof esm[name] === 'function')]));
  `;
  const loaded = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8' }));
  expect(loaded[0]).toEqual(['captureCheckpoint', 'isCheckpointCurrent', 'keepStores', 'needsAdoption', 'pageOnly', 'renderCheckpoint', 'withoutStores']);
  expect(loaded[1]).toBe(true);
});

test('the built CJS and ESM entries derive and compare the same title the source does', async () => {
  await buildServerCheckpoint();
  const fixture = roomOf(seedValue([{ id: 'h', t: 'heading', text: 'Built & titled', attrs: { level: 1 } }]));
  const script = `
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const { JSDOM } = require('jsdom');
    const createDocument = () => new JSDOM('').window.document;
    const render = (api, html, capture) => {
      const result = api.renderCheckpoint(html, capture, { createDocument });
      return [result.kind, result.html.match(/<title>([^<]*)<\\/title>/)[1], api.isCheckpointCurrent(result.html, capture)];
    };
    const cjs = require('@panphora/clayjs/server/checkpoint');
    const esm = await import('@panphora/clayjs/server/checkpoint');
    console.log(JSON.stringify([render(cjs, process.argv[1], JSON.parse(process.argv[2])), render(esm, process.argv[1], JSON.parse(process.argv[2]))]));
  `;
  const loaded = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, fixture.source, JSON.stringify(fixture.capture())], { encoding: 'utf8' }));
  expect(loaded).toEqual([['ok', 'Built &amp; titled', true], ['ok', 'Built &amp; titled', true]]);
});

test('the rooms and checkpoint entries share one Yjs, so loading both warns about nothing', async () => {
  await buildServerRooms();
  await buildServerCheckpoint();
  const script = `
    require('@panphora/clayjs/server/rooms');
    require('@panphora/clayjs/server/checkpoint');
    console.log(JSON.stringify(Object.keys(require.cache).filter((file) => file.includes('dist/server/')).map((file) => file.split('/').pop()).sort()));
  `;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: process.cwd(), encoding: 'utf8' });
  expect(run.status).toBe(0);
  expect(run.stderr).not.toMatch(/Yjs was already imported/);
  expect(JSON.parse(run.stdout)).toEqual(['checkpoint.cjs', 'core.cjs', 'rooms.cjs']);
});

test('a room whose writer merged an edit to the same words it changed checkpoints it once the frame says so', () => {
  const first = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'a b c d' }]));
  const saved = renderCheckpoint(first.source, first.capture(), { createDocument });
  expect(saved.kind).toBe('ok');
  const handEdited = saved.html.replace('<p data-id="p">a b c d</p>', '<p data-id="p">a b d</p>');
  expect(handEdited).not.toBe(saved.html);
  const fileDoc = createDocument();
  fileDoc.documentElement.innerHTML = handEdited.replace(/^<!doctype html>/i, '');
  const tags = [...fileDoc.querySelectorAll('script[merge="blockeditor"]')].map((tag) => JSON.parse(tag.textContent));
  const found = classifyFile(fileDoc.querySelector('article[data-blockeditor]'), tags);
  expect(found.kind).toBe('adopt');

  const r = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'a q d' }]));
  apply(r.rooms, r.room, '100', 'game', 1, [{ op: 'add', path: ['score'], n: 1 }]);
  expect(renderCheckpoint(handEdited, r.capture(), { createDocument })).toEqual({ kind: 'refused', reason: 'needs-adoption' });
  const y = r.room.stores.get('blockeditor').value.y;
  const key = Object.keys(y)[0];
  const claim = (n, adopted) => r.rooms.apply(r.room, '100', { name: 'blockeditor', n, epoch: r.room.epoch, blockeditorGeneration: r.room.blockeditorTransition?.id ?? null, ops: [{ op: 'set', path: ['y', key], value: y[key] }], adopted });
  expect(claim(1, 'not-this-article').seq).toBeGreaterThan(0);
  expect(renderCheckpoint(handEdited, r.capture(), { createDocument })).toEqual({ kind: 'refused', reason: 'needs-adoption' });
  expect(claim(2, found.A).seq).toBeGreaterThan(0);
  const result = renderCheckpoint(handEdited, r.capture(), { createDocument });
  expect(result.kind).toBe('ok');
  expect(result.html).toContain('<p data-id="p">a q d</p>');
  r.rooms.fileWritten('/test.html', handEdited);
  expect(r.room.adopted).toBeNull();
  expect(renderCheckpoint(handEdited, r.capture(), { createDocument })).toEqual({ kind: 'refused', reason: 'needs-adoption' });
});

// A page made with Claude: its data stands in a kept tag, and a new version of the page arrives.
const keptTag = (value, { epoch = 'web', seq = 0, name = 'claude', words = 'live kept', stamped = true } = {}) => {
  const text = typeof value === 'string' ? value : serializeLive(value);
  return `\n<script type="application/json" merge="${name}" clay="${words}"${stamped ? ` live-at="${stampOf(epoch, seq, text)}"` : ''}>${text}</script>`;
};
const poll = (title, ...tags) => `<!doctype html>\n<html><head><meta charset="utf-8"><title>${title}</title>${tags.join('')}\n<style>p{}</style></head><body><p>poll</p></body></html>`;
const votes = (...names) => ({ docs: Object.fromEntries(names.map((name) => ['votes/' + name, { n: 1 }])) });
const kept = (html, name = 'claude') => {
  const tags = liveTags(html, { includeDuplicates: true }).filter((tag) => tag.name === name);
  return tags.length === 1 ? JSON.parse(tags[0].text) : `${tags.length} tags`;
};
const people = (html, name) => Object.keys(kept(html, name).docs).map((path) => path.split('/')[1]).join(' ');
const outside = (html) => html.replace(/\n<script type="application\/json" merge="claude"[\s\S]*?(?:<\/script>|$)/g, '');
const at10 = poll('Poll', keptTag(votes('a', 'b'), { seq: 2 }));
const at11 = poll('Poll', keptTag(votes('a', 'b', 'c', 'd'), { seq: 4 }));
const counted = { added: 0, removed: 0, putBack: 0, notUsed: 0 };

describe('a new version of a page keeps the data people added', () => {
  // Each line is one way to lose or to bring back entries. Four people voted, and the title changes in every new version.
  test.each([
    ['Claude sends its own file, which has no tag', { html: poll('New') }, 'a b c d', {}],
    ['Claude sends its own file with an empty tag', { html: poll('New', keptTag({}, { stamped: false })) }, 'a b c d', {}],
    ['the word kept is lost on the way', { html: poll('New', keptTag(votes('a'), { words: 'live', stamped: false })) }, 'a b c d', {}],
    ['an agent reads at 10, is told the stamp of 11, and sends the page of 10 with it', { html: at10.replace('Poll', 'New'), base: at11 }, 'a b c d', {}],
    ['a model writes the page again with a shorter list, and copies the stamp', { html: at11.replace(/"votes\/b".*?\}\}</, '"votes/x":{"n":1}}}<').replace('Poll', 'New'), base: at11 }, 'a b c d x', { added: 1, putBack: 3 }],
    ['an agent takes one entry out of the stored text', { html: at11.replace('"votes/b":{"n":1},', '').replace('Poll', 'New'), base: at11, tracked: true }, 'a c d', { removed: 1 }],
    ['a file from 10 with an entry added on a desktop is uploaded', { html: poll('New', keptTag(votes('a', 'b', 'offline'), { epoch: 'desk', seq: 7 })) }, 'a b c d offline', { added: 1 }],
    ['a desktop that keeps count added one and took one out since 10', { html: poll('New', keptTag(votes('a', 'desk'), { epoch: 'desk', seq: 9 })), base: at10, tracked: true }, 'a c d desk', { added: 1, removed: 1 }],
    // Bug: somebody changed an entry while the sender took it out, and the change goes with it.
    ['an entry that was taken out has changed since', { html: at11.replace('"votes/b":{"n":1},', '').replace('Poll', 'New'), base: at11.replace('"votes/b":{"n":1}', '"votes/b":{"n":5}'), tracked: true }, 'a b c d', { notUsed: 1 }],
    // Bug: an entry that was deleted online comes back with every old copy of the file.
    ['an old copy still has an entry that was deleted since', { html: poll('New', keptTag(votes('a', 'gone'), { seq: 1 })), base: poll('Poll', keptTag(votes('a', 'gone'), { seq: 1 })) }, 'a b c d', {}],
    ['the tag stands in the new version twice', { html: poll('New', keptTag(votes('a', 'x'), { seq: 4 }), keptTag(votes('y'), { seq: 4 })), base: at11 }, 'a b c d x y', { added: 2 }],
    ['the new version stops in the middle of the tag', { html: poll('New', keptTag(votes('a', 'b'), { stamped: false })).split('"votes/b"')[0] }, 'a b c d', { notUsed: 1 }],
  ])('%s', (_case, sent, left, count) => {
    const { html, stores } = keepStores({ stored: at11, ...sent });
    expect(people(html)).toBe(left);
    expect(stores).toEqual({ claude: { ...counted, ...count, kept: { votes: left.split(' ').length } } });
    expect(html).toContain('<title>New</title>');
    expect(outside(html)).toBe(outside(sent.html));
  });

  // Bug: everybody's cards are gone because an old file brings its own copy of the one record that holds them all.
  test('a record both sides wrote to is joined, and a value or a list both sides changed stays as it is stored', () => {
    const board = (cards, order, title) => poll('Board', keptTag({ docs: { 'board/main': { cards, order, title } } }, { epoch: 'desk', seq: 3 }));
    const base = board({ a: 1 }, ['a'], 'Plan');
    const stored = board({ a: 1, web: 1 }, ['a', 'web'], 'Plan');
    const desktop = board({ a: 1, desk: 1 }, ['a', 'desk'], 'New plan');
    const joined = (options) => keepStores({ html: desktop, stored, ...options });
    expect(kept(joined({ base, tracked: true }).html).docs['board/main']).toEqual({ cards: { a: 1, web: 1, desk: 1 }, order: ['a', 'web'], title: 'New plan' });
    expect(joined({ base, tracked: true }).stores.claude).toEqual({ ...counted, added: 2, notUsed: 1, kept: { board: 1 } });
    expect(kept(joined({}).html).docs['board/main']).toEqual({ cards: { a: 1, web: 1, desk: 1 }, order: ['a', 'web'], title: 'Plan' });
    expect(joined({}).stores.claude).toEqual({ ...counted, added: 1, notUsed: 2, kept: { board: 1 } });
  });

  // Bug: the etag of the newest version is taken as proof that the sender read it, and somebody's change is taken back.
  test('a page of 10 that names version 11 changes nothing back', () => {
    const plan = (title, seq) => poll('Plan', keptTag({ docs: { 'plan/main': { title } } }, { seq }));
    const { html, stores } = keepStores({ html: plan('Trip', 2), stored: plan('Trip to Rome', 4), base: plan('Trip to Rome', 4) });
    expect(kept(html).docs['plan/main'].title).toBe('Trip to Rome');
    expect(stores.claude).toEqual({ ...counted, notUsed: 1, kept: { plan: 1 } });
  });

  // Bug: the first entries of a collection were made on both sides, and one side's wipe the other's.
  test('a part that is new on both sides holds both', () => {
    const value = (kv) => poll('Poll', keptTag({ docs: {}, ...(kv && { kv }) }));
    const { html } = keepStores({ html: value({ desk: '1' }), stored: value({ web: '2' }), base: value(), tracked: true });
    expect(kept(html)).toEqual({ docs: {}, kv: { web: '2', desk: '1' } });
  });

  test('a second kept tag is a store of its own, and a live tag without the word belongs to the new version', () => {
    const page = (...names) => poll('Sheet', keptTag(votes('owner')), keptTag(votes(...names), { name: 'claude-visitors', words: 'live kept no-copy-unless:owner' }), keptTag({ score: names.length }, { name: 'game', words: 'live' }));
    const { html, stores } = keepStores({ html: page('late'), stored: page('ana', 'tom') });
    expect([people(html), people(html, 'claude-visitors'), kept(html, 'game')]).toEqual(['owner', 'ana tom late', { score: 1 }]);
    expect(Object.keys(stores)).toEqual(['claude', 'claude-visitors']);
    expect(html).toContain('clay="live kept no-copy-unless:owner"');
  });

  // Bug: the owner puts back the data of last week, and what visitors have sent in since is gone from the page.
  test('data that takes the place of what is there leaves the tag of the visitors', () => {
    const own = (name) => ({ name: 'claude-visitors', words: 'live kept no-copy-unless:owner', ...name });
    const stored = poll('Sheet', keptTag(votes('owner')), keptTag(votes('ana', 'tom'), own()));
    const only = ['claude-visitors'];
    const lastWeek = keepStores({ html: poll('Sheet', keptTag(votes('early')), keptTag(votes('ana', 'eva'), own())), stored, only }).html;
    expect([people(lastWeek), people(lastWeek, 'claude-visitors')]).toEqual(['early', 'ana tom eva']);
    const before = keepStores({ html: poll('Sheet', keptTag(votes('early'))), stored, only }).html;
    expect([people(before), people(before, 'claude-visitors')]).toEqual(['early', 'ana tom']);
  });

  // Bug: Ana takes her entry out while Claude writes "paid" beside it. It comes back without its lock, and she can never
  // take it out again.
  test('an entry of a visitor stays out once it was taken out, and one that stays keeps its lock', () => {
    const list = (entries, locks = Object.keys(entries)) => ({ docs: entries, own: { docs: Object.fromEntries(locks.map((path) => [path, 'lock of ' + path])) } });
    const page = (value, seq) => poll('Sheet', keptTag(value, { name: 'claude-visitors', words: 'live kept no-copy-unless:owner', seq }));
    const [ana, tom] = [{ dish: 'Soup' }, { dish: 'Pie' }];
    const paid = { ...ana, paid: true };
    const base = page(list({ 's/ana': ana, 's/tom': tom }), 2);
    const after = (stored, sent, more = {}) => {
      const { html, stores } = keepStores({ html: page(sent, 2).replace(/ live-at="[^"]*"/, / live-at="[^"]*"/.exec(base)[0]), stored: page(stored, 4), base, ...more });
      const { added, removed, notUsed } = stores['claude-visitors'];
      return [kept(html, 'claude-visitors'), { added, removed, notUsed }];
    };
    const both = list({ 's/ana': paid, 's/tom': tom });
    for (const more of [{}, { tracked: true }]) expect(after(list({ 's/tom': tom }), both, more)).toEqual([list({ 's/tom': tom }), { added: 0, removed: 0, notUsed: 1 }]);
    expect(after(list({ 's/ana': { dish: 'Stew' }, 's/tom': tom }), list({ 's/tom': tom }), { tracked: true })[0]).toEqual(list({ 's/ana': { dish: 'Stew' }, 's/tom': tom }));
    expect(after(list({ 's/ana': ana, 's/tom': tom }), list({ 's/tom': tom }), { tracked: true })[0]).toEqual(list({ 's/tom': tom }));
    expect(after(list({ 's/ana': ana, 's/tom': tom }), { docs: { ...both.docs, 's/new': tom } })[0]).toEqual(list({ ...both.docs, 's/new': tom }, ['s/ana', 's/tom']));
  });

  // Bug: a tag that lost its words on somebody's desktop stays in the file that a stranger gets, with every name in it.
  test('a page without the tag of the visitors is the same page and keeps the data of its owner', () => {
    const bare = poll('Sheet', keptTag(votes('owner')));
    const at = (tag) => bare.replace('</title>', '</title>' + tag);
    const visitors = keptTag(votes('ana', 'tom'), { name: 'claude-visitors', words: 'live kept no-copy-unless:owner' });
    const wordless = visitors.replace(/ clay="[^"]*"/, '');
    expect(wordless).not.toBe(visitors);
    expect([at(visitors), at(wordless), at(visitors + visitors), bare].map((html) => withoutStores(html, ['claude-visitors']))).toEqual([bare, bare, bare, bare]);
  });

  // Bug: visitors fill their tag, both tags together are more than a room holds, and the owner's next change is refused.
  test('a room takes both tags when both are full, and a change of the owner after that', () => {
    const large = (letter) => ({ docs: Object.fromEntries(Array.from({ length: 95 }, (_, i) => ['votes/' + letter + i, { text: letter.repeat(40_000) }])) });
    const rooms = createRooms();
    const room = rooms.open('/poll.html', poll('Poll', keptTag(large('a')), keptTag(large('b'), { name: 'claude-visitors' })), { nodeId: 'n' });
    expect([...room.stores.keys()]).toEqual(['claude', 'claude-visitors']);
    expect(rooms.apply(room, 'tab', { name: 'claude', n: 1, ops: [{ op: 'set', path: ['docs', 'votes/owner'], value: { text: 'x'.repeat(100_000) } }], epoch: room.epoch }).seq).toBe(1);
  });

  // Bug: a tag somebody broke by hand keeps the good data of every later version out.
  test('a stored tag that cannot be read gives way to one that can, and stays when nothing better comes', () => {
    const broken = poll('Poll', keptTag('{"docs":{"votes/a":', { stamped: false }));
    expect(people(keepStores({ html: at10, stored: broken }).html)).toBe('a b');
    expect(keepStores({ html: poll('New'), stored: broken }).html).toContain('>{"docs":{"votes/a":</script>');
  });

  // Bug: one quote too many in a description, and the entries of everybody stand in the middle of the page's own script.
  test.each([
    ['a quote too many', '<meta name="description" content="Pick the best 27" monitor for your desk">'],
    ['a comment that is empty', '<!--><meta name="a" content="b">'],
    ['a line for XML in front', '', '<?xml version="1.0"?>\n'],
    ['a title that ends in an odd way', '<title>Desk</title foo>'],
  ])('the data stands where the page can read it: %s', (_case, head, front = '') => {
    const sent = `${front}<!doctype html><html><head>${head}<script>const a = "</title>", b = 'x" y > z';</script></head><body><p title="a">poll</p></body></html>`;
    const { html } = keepStores({ html: sent, stored: at11 });
    expect(people(html)).toBe('a b c d');
    expect(outside(html)).toBe(sent);
    expect(html.indexOf('<!doctype')).toBeLessThan(html.indexOf('merge="claude"'));
    expect(people(keepStores({ html: poll('Third'), stored: html }).html)).toBe('a b c d');
  });

  // Bug: a vote with a piece of HTML in it ends the data tag, and runs as a script for everybody who opens the page.
  test('what people write cannot leave the data tag', () => {
    const vote = { docs: { 'votes/eve': { text: '</script><img src=x onerror=alert(1)><!--<script>' } } };
    const { html } = keepStores({ html: poll('New', keptTag(votes('x'))), stored: poll('Poll', keptTag(vote)) });
    expect(kept(html).docs['votes/eve']).toEqual(vote.docs['votes/eve']);
    expect(html).not.toMatch(/<img|<!--/);
  });

  // Bug: the owner's new data and the data of the people are too large together, the room leaves both out, and nobody can add or delete.
  test('data that is too large together, or nested too deep to join, stays as it is stored', () => {
    const large = (letter) => ({ docs: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`votes/${letter}${i}`, { text: letter.repeat(40_000) }])) });
    const { html, stores } = keepStores({ html: poll('New', keptTag(large('b'))), stored: poll('Poll', keptTag(large('a'))) });
    expect(stores.claude).toEqual({ ...counted, notUsed: 1, tooLarge: true, kept: { votes: 60 } });
    expect(createRooms().open('/poll.html', html, { nodeId: 'n' }).stores.get('claude').value).toEqual(large('a'));
    for (const depth of [2000, 4000, 30_000]) {
      const deep = '{"docs":{"votes/ann":{"n":1},"votes/deep":' + '{"a":'.repeat(depth) + '1' + '}'.repeat(depth + 2);
      const stored = poll('Poll', keptTag(deep));
      expect(keepStores({ html: stored.replace('Poll', 'New'), stored }).html).toBe(stored.replace('Poll', 'New'));
      expect(keepStores({ html: poll('New', keptTag(votes('x'))), stored }).html).toContain('"votes/ann":{"n":1}');
    }
  });

  test('a page without kept data comes back as it was sent', () => {
    const html = poll('New', keptTag({ score: 1 }, { name: 'game', words: 'live' }));
    expect(keepStores({ html, stored: poll('Poll') })).toEqual({ html, stores: {} });
  });

  // Bug: the room places the new version at the wrong moment of its history, and a change that is not in the file yet is gone.
  test('the room takes what the new version brings and keeps what came after the last save', () => {
    const rooms = createRooms({ newEpoch: () => 'room' });
    const room = rooms.open('/poll.html', at10, { nodeId: 'n' });
    const vote = (n, who, value) => rooms.apply(room, 'tab', { name: 'claude', n, ops: [{ op: 'set', path: ['docs', 'votes/' + who], value: { n: value } }], epoch: room.epoch });
    vote(1, 'a', 2);
    vote(2, 'saved', 1);
    const written = renderCheckpoint(at10, captureCheckpoint(room, { nodeId: 'n', roomKey: '/poll.html' }), {});
    rooms.fileWritten('/poll.html', written.html);
    vote(3, 'a', 3);
    vote(4, 'late', 1);
    const arrives = (html, options) => rooms.fileWritten('/poll.html', keepStores({ html, stored: written.html, ...options }).html);
    const edited = written.html.replace('"votes/saved"', '"votes/agent":{"n":1},"votes/saved"').replace('"votes/b":{"n":1},', '');
    arrives(edited, { base: written.html, tracked: true });
    arrives(at10);
    expect(room.stores.get('claude').value.docs).toEqual({ 'votes/a': { n: 3 }, 'votes/agent': { n: 1 }, 'votes/late': { n: 1 }, 'votes/saved': { n: 1 } });
  });
});

// Bug: the save counts places in the page it parsed, which stands without its long pictures, and writes in the wrong place.
test('a save beside long pictures writes where it writes without them', () => {
  const { source, render } = roomOf(seedValue([{ id: 'p', t: 'paragraph', text: 'abc' }]));
  const picture = `<img src="data:image/png;base64,${'A'.repeat(3000)}">`;
  const beside = (html) => html.replace('<article', picture + '<article').replace('<footer>', picture + '<footer>');
  expect(render(beside(source)).html).toBe(beside(render().html));
});

// Bug: two data tags have one name, the host saves into the first, and the page reads the other.
test('a save into a page with two tags of one name is refused', () => {
  const rooms = createRooms();
  const room = rooms.open('/poll.html', at10, { nodeId: 'n' });
  const twice = poll('Poll', keptTag(votes('a')), keptTag(votes('b')));
  expect(renderCheckpoint(twice, captureCheckpoint(room, { nodeId: 'n', roomKey: '/poll.html' }), {})).toEqual({ kind: 'refused', reason: 'invalid-document' });
});

// Bug: every save adds a space to the data tag. A busy page grows for ever, and a save of another tag looks like a change to this one.
test('a save changes nothing in a data tag but its data and its stamp', () => {
  const rooms = createRooms();
  const page = poll('Poll', keptTag(votes('a'), { seq: 1 }), keptTag({ score: 1 }, { name: 'game', words: 'live', stamped: false }));
  const room = rooms.open('/poll.html', page, { nodeId: 'n' });
  const save = (html) => renderCheckpoint(html, captureCheckpoint(room, { nodeId: 'n', roomKey: '/poll.html' }), {}).html;
  const bare = (html) => html.replace(/ live-(?:at|by)="[^"]*"/g, '');
  expect(save(save(page))).toBe(save(page));
  expect(bare(save(page))).toBe(bare(page));
});

// Bug: one page that is badly nested, or made to be slow, stops the host for everybody. The time limit ends a host that hangs.
test('every page gets an answer, also an odd one', async () => {
  await buildServerRooms();
  await buildServerArtifact();
  const script = `
    const { createRooms, liveTags } = require('@panphora/clayjs/server/rooms');
    const { artifactIn } = require('@panphora/clayjs/server/artifact');
    const tag = '<script type="application/json" merge="claude" clay="live">{"a":1}</script>';
    const pages = [
      '<a href="/x"><div>Card</a></div>' + tag,
      '<b><p>x</b>' + tag,
      '<strong>List<ul><li>one</strong></li></ul>' + tag,
      '<p>' + tag + '<script ' + 'application/json '.repeat(120_000),
      tag + '<script type="application/json"'.repeat(60_000),
      Array.from({ length: 60_000 }, (_, i) => '<script type="application/json" merge="s' + i + '" clay="live">{}</script>').join('') + tag,
    ];
    for (const html of pages) console.log(liveTags(html).some(({ name }) => name === 'claude'), createRooms().open('/a', html, { nodeId: 'n' }).stores.size > 0);
    for (const code of ['(/a[', '(/[(', '(/[a]', '(/a']) console.log(artifactIn('<script>window.claude.use("db");' + code.repeat(500_000) + '</script>').calls.join());
  `;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: process.cwd(), encoding: 'utf8', timeout: 40_000 });
  expect(run.stdout.trim().split('\n')).toEqual([...Array(6).fill('true true'), ...Array(4).fill('db')]);
}, 60_000);

// Bug: the host keeps the whole tree of a large page to find one tag in it, dies, and takes the last votes along.
test('a host with 128 MB opens and saves a page of 4 MB', async () => {
  await buildServerRooms();
  await buildServerCheckpoint();
  const script = `
    const { createRooms } = require('@panphora/clayjs/server/rooms');
    const { captureCheckpoint, renderCheckpoint } = require('@panphora/clayjs/server/checkpoint');
    const html = process.argv[1] + '<p class="row">word <b>word</b></p>'.repeat(117_000);
    const room = createRooms().open('/a', html, { nodeId: 'n' });
    console.log(html.length > 4e6 && renderCheckpoint(html, captureCheckpoint(room, { nodeId: 'n', roomKey: '/a' }), {}).kind);
  `;
  const run = spawnSync(process.execPath, ['--max-old-space-size=128', '-e', script, poll('Poll', keptTag(votes('a')))], { cwd: process.cwd(), encoding: 'utf8' });
  expect(run.stdout.trim()).toBe('ok');
});

// Bug: a vote that lands while Claude writes its new version makes the host answer that the page changed.
test('two versions that differ in kept data and in the lines of the host are the same page', () => {
  const line = '\n<script src="https://clayjs.com/v1/artifact.js" data-calls="db"></script>';
  const bare = poll('Poll');
  expect([at10, at11, bare.replace('</title>', '</title>' + keptTag(votes('z')) + line)].map(pageOnly)).toEqual([bare, bare, bare]);
  expect(pageOnly(at11.replace('Poll', 'New'))).not.toBe(bare);
  expect(pageOnly(poll('Poll', keptTag({ score: 1 }, { name: 'game', words: 'live' })))).not.toBe(bare);
});
