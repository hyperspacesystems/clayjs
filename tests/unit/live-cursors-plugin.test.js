import { jest } from '@jest/globals';

// The plugin file only waits. What it must get right is when it starts, and that a mouse the
// stream brings reaches the page.
const ADA = { id: 'p_ada', name: 'Ada', you: false };
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

async function load(extensions) {
  jest.resetModules();
  document.body.innerHTML = '<p data-id="p1">one</p>';
  const p = document.querySelector('p');
  p.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20 });
  document.elementFromPoint = () => p;
  globalThis.CSS = { escape: (value) => value };
  global.fetch = jest.fn(async () => ({ ok: true, text: async () => JSON.stringify({ spec: 1, extensions, document: null }) }));
  const { presence } = await import('../../src/sync/presence-store.js');
  const bridge = await import('../../src/live/stream-bridge.js');
  await import('../../src/plugins/live-cursors.js');
  await settle();
  const arrive = async () => {
    presence.receive({ people: [ADA], anonymous: 0 });
    await settle();
    bridge.streamEvent('pointers', { people: [{ id: ADA.id, pointer: { on: { 'data-id': 'p1' }, x: 0.5, y: 0.5 } }] });
    await settle();
    return document.querySelector('[data-clay-cursors] span')?.textContent ?? null;
  };
  return { arrive };
}

test('a mouse the stream brings is drawn, on a host that passes mice on', async () => {
  const { arrive } = await load(['sync', 'presence', 'presence-pointers']);
  expect(await arrive()).toBe('Ada');
});

test('nothing starts on a host that does not', async () => {
  const { arrive } = await load(['sync', 'presence']);
  expect(await arrive()).toBeNull();
});
