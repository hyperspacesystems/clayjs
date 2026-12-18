/**
 * @jest-environment node
 */
import { JSDOM } from 'jsdom';
import { buildCandidate, createRooms, roomIsDirty, serializeLive } from '../../../src/server/rooms/index.js';
import { buildCandidate as fromCompaction } from '../../../src/live/page-compaction.js';
import { captureCheckpoint, isCheckpointCurrent, renderCheckpoint } from '../../../src/server/checkpoint/index.js';
import { seedValue } from '../../../src/page/ybind/seed.js';

const tag = (name, value) => `<script type="application/json" clay="live" merge="${name}">${serializeLive(value)}</script>`;
const page = (blocks) => `<!doctype html><html><head><title>T</title></head><body><article data-blockeditor data-rev="old">old</article>${tag('blockeditor', seedValue(blocks))}</body></html>`;
const createDocument = () => new JSDOM('').window.document;
const PRESERVED = '<div class="note"><p>raw <b>block</p><table><tr><td>a<td>b</table></div>';
const BLOCKS = [{ id: 'h', t: 'heading', text: 'Title', attrs: { level: 2 } }, { id: 'x', t: 'preserved', attrs: { html: PRESERVED } }];
const pinnedOf = (rooms, room, key) => captureCheckpoint(room, { nodeId: 'n', roomKey: key });

test('newGeneration names the page generation of a new room, a reset room and a replaced page', () => {
  let n = 0;
  const rooms = createRooms({ newEpoch: () => 'e', newGeneration: () => `g-${(n += 1)}` });
  const source = page([{ id: 'p', t: 'paragraph', text: 'hi' }]);
  expect(rooms.open('/p.html', source, { nodeId: 'n' }).blockeditorTransition.id).toBe('g-1');
  expect(rooms.reset('/p.html', source).blockeditorTransition.id).toBe('g-2');
  const token = rooms.reservePageReplacement('/p.html', { nodeId: 'n', html: page([{ id: 'q', t: 'paragraph', text: 'new' }]) });
  rooms.commitPage(token);
  rooms.releasePage(token);
  expect(rooms.get('/p.html').blockeditorTransition.id).toBe('g-3');
});

test('without newGeneration a room still gets a random generation id', () => {
  const room = createRooms({ newEpoch: () => 'e' }).open('/p.html', page([{ id: 'p', t: 'paragraph', text: 'hi' }]), { nodeId: 'n' });
  expect(room.blockeditorTransition.id).toMatch(/^[0-9a-f-]{36}$/);
});

test('the rooms entry exports buildCandidate', () => {
  expect(buildCandidate).toBe(fromCompaction);
});

test('balanceFragment balances preserved markup in a checkpoint, and its answer is what gets written', () => {
  const rooms = createRooms({ newEpoch: () => 'e' });
  const source = page(BLOCKS);
  const pinned = pinnedOf(rooms, rooms.open('/b.html', source, { nodeId: 'n' }), '/b.html');
  const seen = [];
  const viaTemplate = (html) => {
    seen.push(html);
    const template = createDocument().createElement('template');
    template.innerHTML = html;
    return template.innerHTML;
  };
  const plain = renderCheckpoint(source, pinned, { createDocument });
  const hooked = renderCheckpoint(source, pinned, { createDocument, balanceFragment: viaTemplate });
  expect(seen).toContain(PRESERVED);
  expect(hooked).toEqual(plain);
  const marked = renderCheckpoint(source, pinned, { createDocument, balanceFragment: (html) => (html === PRESERVED ? '<p data-host="1">raw block</p>' : viaTemplate(html)) });
  expect(marked.kind).toBe('ok');
  expect(marked.html).toContain('<p data-host="1">raw block</p>');
  expect(plain.html).not.toContain('data-host');
});

test('a page of plain live stores renders without a DOM, and the room is clean once that file is written', () => {
  const source = `<!doctype html><html><body><h1>Score</h1>${tag('game', { score: 0 })}</body></html>`;
  const rooms = createRooms({ newEpoch: () => 'e' });
  const room = rooms.open('/g.html', source, { nodeId: 'n' });
  expect(rooms.apply(room, 'tab-a', { name: 'game', n: 1, ops: [{ op: 'add', path: ['score'], n: 4 }], epoch: room.epoch }).seq).toBe(1);
  const pinned = pinnedOf(rooms, room, '/g.html');
  const out = renderCheckpoint(source, pinned, {});
  expect(out.kind).toBe('ok');
  expect(out.html).toMatch(/<h1>Score<\/h1><script type="application\/json" clay="live" merge="game" live-at="[^"]+" live-by="[^"]+">\{"score":4\}<\/script>/);
  expect(isCheckpointCurrent(out.html, pinned)).toBe(true);
  expect(isCheckpointCurrent(source, pinned)).toBe(false);
  rooms.fileWritten('/g.html', out.html);
  expect(roomIsDirty(room)).toBe(false);
});

test('a store-only render refuses a page with an article and a file that lost the store', () => {
  const rooms = createRooms({ newEpoch: () => 'e' });
  const withArticle = `<article data-blockeditor></article>${tag('game', { score: 0 })}`;
  expect(renderCheckpoint(withArticle, pinnedOf(rooms, rooms.open('/h.html', withArticle, { nodeId: 'n' }), '/h.html'), {})).toEqual({ kind: 'refused', reason: 'invalid-document' });
  const source = `<p>x</p>${tag('game', { score: 0 })}`;
  const pinned = pinnedOf(rooms, rooms.open('/i.html', source, { nodeId: 'n' }), '/i.html');
  expect(renderCheckpoint('<p>x</p>', pinned, {})).toEqual({ kind: 'refused', reason: 'invalid-document' });
  expect(isCheckpointCurrent('<p>x</p>', pinned)).toBe(false);
});
