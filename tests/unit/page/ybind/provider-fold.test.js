import { createStore } from '../../../../src/live/store.js';
import { createFastLane } from '../../../../src/live/fast-lane.js';
import { createRooms } from '../../../../src/server/rooms/live-data-rooms.js';
import { buildPageValue, seedClientId } from '../../../../src/page/ybind/migrate.js';
import { createYProvider, docFromValue } from '../../../../src/page/ybind/provider.js';
import { blocksFromYValue } from '../../../../src/page/ybind/decode.js';
import { renderBlocks } from '../../../../src/page/projection.js';
import { foldPage } from '../../../../src/page/ybind/fold.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const seed = (c) => { const blocks = { p: { t: 'paragraph', pos: '00000001', c } }; return buildPageValue([{ blocks }], seedClientId(blocks)); };
const html = (value) => { const p = renderBlocks(blocksFromYValue(value)); return `<script type="application/json" merge="blockeditor" clay="live">${JSON.stringify(value)}</script><article data-blockeditor="1" data-rev="${p.rev}">${p.html}</article>`; };
const pause = () => new Promise((resolve) => setTimeout(resolve, 80));
const textOf = (value) => { const doc = docFromValue(value, { strict: true }); try { return doc.getText('flow').toString(); } finally { doc.destroy(); } };

function openTab(rooms, room, id) {
  const value = clone(room.stores.get('blockeditor').value);
  const store = createStore({ name: 'blockeditor', value });
  const ydoc = docFromValue(value, { strict: true });
  const stops = [];
  const at = { room, handlers: null };
  let lane = null;
  const provider = createYProvider({ store, ydoc, onStopped: (reason) => { stops.push(reason); lane.abandon('blockeditor'); } });
  lane = createFastLane({ entries: new Map([['blockeditor', { store }]]), transport: {
    start(h) { at.handlers = h; return () => {}; },
    async fetchState(cid, since) { return clone(rooms.state(at.room, cid, since)); },
    async send(cid, frame) {
      const result = rooms.apply(at.room, cid, frame);
      if (result.seq) at.handlers.frame({ ...clone(result), from: cid, n: frame.n });
      return { status: result.error ? 422 : 200, body: result };
    },
  } });
  store.onLocal((ops) => lane.local('blockeditor', ops, store.mark));
  lane.start();
  at.handlers.open({ clientId: id, lane: 'live' });
  const flow = ydoc.getText('flow');
  return {
    stops, at, provider, flow,
    text: () => flow.toString(),
    reconnect: async (next) => { at.room = next; at.handlers.open({ clientId: id, lane: 'live' }); await pause(); provider.settle(); await pause(); },
    close: () => { lane.stop(); provider.dispose(); ydoc.destroy(); },
  };
}

// A tab that slept through a fold comes back to a page whose items all have new ids. It keeps
// its typing for a version instead of putting the history the fold dropped back into the page.
test('a tab that slept through a fold keeps its typing and leaves the folded page alone', async () => {
  const original = seed('OLDER ARTICLE');
  const rooms = createRooms();
  const opened = rooms.open('fixture', html(original), { nodeId: 1 });
  const tab = openTab(rooms, opened, 'sleepy-tab');
  const other = openTab(rooms, opened, 'other-tab');
  try {
    await pause();
    other.flow.delete(other.flow.length - 1, 1);
    other.flow.insert(other.flow.length, 'E');
    await pause();
    other.provider.settle();
    await pause();
    tab.provider.settle();
    await pause();
    other.close();
    const room = tab.at.room.stores.get('blockeditor').value;
    expect(textOf(room)).toBe('OLDER ARTICLE');
    tab.at.handlers.close();
    tab.flow.insert(tab.flow.length, ' UNSAVED');
    const folded = foldPage(room, { minBytes: 0, keep: 2 }).value;
    expect(folded.g).toBe(1);
    await tab.reconnect(rooms.reset('fixture', html(folded)));
    expect(tab.stops).toEqual(['lineage']);
    expect(tab.at.room.stores.get('blockeditor').value).toEqual(folded);
    expect(tab.text()).toBe('OLDER ARTICLE UNSAVED');
  } finally { tab.close(); }
});

// A page cleared to nothing folds to a state with no Yjs client at all, which shares a client
// with nothing; only the generation tells a sleeping tab that the page it holds was replaced.
test('a tab that slept through the fold of a cleared page does not bring the page back', async () => {
  const rooms = createRooms();
  const opened = rooms.open('fixture', html(seed('GONE SOON')), { nodeId: 1 });
  const tab = openTab(rooms, opened, 'sleepy-tab');
  const other = openTab(rooms, opened, 'other-tab');
  try {
    await pause();
    tab.at.handlers.close();
    tab.flow.insert(tab.flow.length, ' UNSAVED');
    other.flow.delete(0, other.flow.length);
    await pause();
    other.provider.settle();
    await pause();
    other.close();
    const room = opened.stores.get('blockeditor').value;
    expect(blocksFromYValue(room)).toEqual({});
    const folded = foldPage(room, { minBytes: 0, keep: 2 }).value;
    await tab.reconnect(rooms.reset('fixture', html(folded)));
    expect(tab.stops).toEqual(['lineage']);
    expect(textOf(tab.at.room.stores.get('blockeditor').value)).toBe('');
    expect(tab.text()).toBe('GONE SOON UNSAVED');
  } finally { tab.close(); }
});

test('a tab opened on a folded page edits it like any other', async () => {
  const rooms = createRooms();
  const folded = foldPage(seed('FOLDED PAGE'), { minBytes: 0, keep: 2 }).value;
  const tab = openTab(rooms, rooms.open('fixture', html(folded), { nodeId: 1 }), 'fresh-tab');
  try {
    await pause();
    tab.flow.insert(tab.flow.length, ' TYPED');
    await pause();
    tab.provider.settle();
    await pause();
    const room = tab.at.room.stores.get('blockeditor').value;
    expect(tab.stops).toEqual([]);
    expect(room.g).toBe(1);
    expect(textOf(room)).toBe('FOLDED PAGE TYPED');
  } finally { tab.close(); }
});
