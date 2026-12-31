import { jest } from '@jest/globals';

let cursors;
let presence;
let corner;
let sent;
let answer = () => true;
let lease;
let time = 1000;
let under = null;
const ME = { id: 'p_me', name: 'Grace', you: true, canEdit: true };
const ADA = { id: 'p_ada', name: '<b>Ada</b>', you: false, canEdit: true };
const box = (left, top, width, height) => () => ({ left, top, width, height, right: left + width, bottom: top + height });
const roster = (...people) => cursors.roster(presence.receive({ people, anonymous: 0, selfSession: { id: 's', token: 'private' } }));
const move = (x, y, pointerType = 'mouse') => under.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: x, clientY: y, pointerType }));
const tick = async (ms) => { time += ms; await jest.advanceTimersByTimeAsync(ms); };
// jsdom leaves `inherit` as it is written.
const visibility = (el) => (getComputedStyle(el).visibility === 'inherit' ? visibility(el.parentElement) : getComputedStyle(el).visibility);
const drawn = () => [...document.querySelectorAll('[aria-hidden] > div')];

beforeAll(async () => {
  jest.useFakeTimers({ doNotFake: ['performance'] });
  jest.spyOn(performance, 'now').mockImplementation(() => time);
  globalThis.CSS = { escape: (value) => value };
  globalThis.requestAnimationFrame = (run) => setTimeout(run, 16);
  document.elementFromPoint = () => under;
  ({ presence } = await import('../../src/sync/presence-store.js'));
  ({ cursors } = await import('../../src/sync/cursors.js'));
  ({ presence: corner } = await import('../../src/sync/presence.js'));
});

beforeEach(() => {
  document.body.innerHTML = '<p data-id="p1">one</p>';
  under = document.querySelector('p');
  under.getBoundingClientRect = box(100, 100, 400, 40);
  sent = [];
  lease = presence.attachTransport({ send: async (body) => { sent.push(body); return answer(); } });
});
afterEach(async () => {
  cursors.clear();
  cursors.roster({ people: [] });
  lease.detach();
  await tick(1000);
});

test('nothing is sent while nobody else is here, nor for a finger, and four messages a second at most', async () => {
  roster(ME);
  move(200, 110);
  await tick(1000);
  expect(sent).toEqual([]);
  roster(ME, ADA);
  move(200, 110, 'touch');
  await tick(1000);
  expect(sent).toEqual([]);
  for (let i = 0; i < 60; i += 1) { move(200 + i, 110); await tick(17); }
  expect(sent.length).toBeGreaterThan(3);
  expect(sent.length).toBeLessThan(6);
  expect(sent[0].pointer).toMatchObject({ on: { 'data-id': 'p1' }, x: 0.25, y: 0.25 });
  const [[span, back]] = sent[1].pointer.trail;
  expect(span).toBeGreaterThanOrEqual(250);
  expect(back).toBeLessThan(-10);
  await tick(500);
  const last = sent.length;
  await tick(5000);
  expect(sent).toHaveLength(last);
  document.documentElement.dispatchEvent(new Event('pointerleave'));
  expect(sent.at(-1).pointer).toBeNull();
});

test('a person is drawn by the name the roster gave, fades at rest, and goes with a leave, a long rest or the roster', async () => {
  roster(ME, ADA);
  const at = { id: ADA.id, pointer: { on: { 'data-id': 'p1' }, x: 0.5, y: 0.5 } };
  cursors.hear({ people: [{ id: 'p_nobody', pointer: at.pointer }, { id: ME.id, pointer: at.pointer }, at] });
  await tick(20);
  expect(drawn()).toHaveLength(1);
  expect(drawn()[0].textContent).toBe('<b>Ada</b>');
  expect(drawn()[0].style.transform).toBe('translate(300px, 120px)');
  expect(drawn()[0].style.visibility).toBe('visible');
  for (const el of document.querySelectorAll('[aria-hidden], [aria-hidden] div, [aria-hidden] span')) expect(el.getAttribute('clay')).toBe('no-save no-watch no-snapshot');
  await tick(10_000);
  expect(drawn()[0].style.opacity).toBe('0.35');
  await tick(20_300);
  expect(drawn()).toHaveLength(0);
  cursors.hear({ people: [at] });
  cursors.hear({ people: [{ id: ADA.id, pointer: null }] });
  await tick(300);
  expect(drawn()).toHaveLength(0);
  cursors.hear({ people: [at] });
  roster(ME);
  await tick(300);
  expect(drawn()).toHaveLength(0);
});

test('a place under an open dialog is not drawn, and is drawn again when the dialog closes', async () => {
  roster(ME, ADA);
  cursors.hear({ people: [{ id: ADA.id, pointer: { on: { 'data-id': 'p1' }, x: 0.5, y: 0.5 } }] });
  under = document.body.appendChild(document.createElement('dialog'));
  await tick(20);
  expect(drawn()[0].style.visibility).toBe('hidden');
  under = document.querySelector('p');
  window.dispatchEvent(new Event('scroll'));
  await tick(20);
  expect(drawn()[0].style.visibility).toBe('visible');
});

const here = { id: ADA.id, pointer: { on: { 'data-id': 'p1' }, x: 0.5, y: 0.5 } };

test('a cursor catches no click, goes away whole when its place is covered, and keeps its size on a page that sizes every svg', async () => {
  document.head.innerHTML = '<style>svg { width: 18px; height: 18px; fill: none; stroke-width: 1.6 } path { pointer-events: auto !important }</style>';
  roster(ME, ADA);
  cursors.hear({ people: [here] });
  await tick(20);
  const [cursor] = drawn();
  const parts = [cursor, cursor.querySelector('svg'), cursor.querySelector('span'), ...cursor.querySelectorAll('path')];
  for (const part of parts) expect(getComputedStyle(part).pointerEvents).toBe('none');
  expect(getComputedStyle(parts[1]).width).toBe('22px');
  under = document.body.appendChild(document.createElement('dialog'));
  window.dispatchEvent(new Event('scroll'));
  await tick(20);
  for (const part of parts) expect(visibility(part)).toBe('hidden');
  document.head.innerHTML = '';
});

test('the name goes while its person edits the block under the mouse, and follows a new name', async () => {
  roster(ME, { ...ADA, editing: '0' });
  cursors.hear({ people: [here] });
  await tick(20);
  const tag = drawn()[0].querySelector('span');
  expect(visibility(tag)).toBe('hidden');
  cursors.hear({ people: [{ id: ADA.id, pointer: { ...here.pointer, x: -200 } }] });
  await tick(300);
  expect(visibility(tag)).toBe('visible');
  cursors.hear({ people: [here] });
  await tick(300);
  expect(visibility(tag)).toBe('hidden');
  roster(ME, { ...ADA, name: 'Ada L' });
  await tick(20);
  expect(visibility(tag)).toBe('visible');
  expect(tag.textContent).toBe('Ada L');
});

test('everybody is hidden for this reader only, from the faces or the page menu, and this browser remembers it', async () => {
  const items = new Map();
  window.clay = { menu: { addItem: (item) => items.set(item.id, item), removeItem: (id) => items.delete(id) } };
  roster(ME, ADA);
  document.dispatchEvent(new Event('clay:menu-ready'));
  cursors.hear({ people: [here] });
  await tick(20);
  const root = document.querySelector('[data-clay-cursors]');
  const faces = document.body.appendChild(document.createElement('div'));
  corner.dress(faces);
  faces.click();
  const choice = document.querySelector('[role="menuitem"]');
  expect(choice.textContent).toBe('Hide cursors');
  choice.click();
  expect(root.style.display).toBe('none');
  expect(localStorage.getItem('clay:cursors-hidden')).toBe('1');
  const before = sent.length;
  move(300, 110);
  await tick(300);
  expect(sent.length).toBeGreaterThan(before);
  expect(items.get('clay.cursors').label).toBe('Show cursors');
  items.get('clay.cursors').run();
  await tick(20);
  expect(root.style.display).toBe('block');
  expect(localStorage.getItem('clay:cursors-hidden')).toBeNull();
  roster(ME);
  expect(items.size).toBe(0);
  expect(corner.dress).toBeNull();
  delete window.clay;
});

test('a message that never gets an answer does not stop the ones after it', async () => {
  answer = () => new Promise(() => {});
  roster(ME, ADA);
  move(200, 110);
  await tick(300);
  move(260, 110);
  await tick(300);
  expect(sent).toHaveLength(1);
  await tick(3000);
  expect(sent).toHaveLength(2);
  answer = () => true;
  await tick(3000);
});

test('the faces in the corner open the switch with a mouse and with the keyboard, and are plain again when everybody left', async () => {
  corner.supported = async () => true;
  roster(ME, ADA);
  await corner.update({ people: [ME, ADA], anonymous: 0 });
  const squares = document.querySelector('[data-clay-presence] [role="button"]');
  const menu = () => document.querySelector('[role="menu"]');
  squares.firstElementChild.click();
  expect(menu()).not.toBeNull();
  squares.firstElementChild.click();
  expect(menu()).toBeNull();
  squares.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
  expect(menu().textContent).toBe('Hide cursors');
  squares.click();
  roster(ME);
  expect(squares.hasAttribute('role')).toBe(false);
  squares.click();
  expect(menu()).toBeNull();
  corner.clear();
});

test('the way over a part that keeps its mouse to itself is never sent, not even after the mouse left it', async () => {
  document.body.insertAdjacentHTML('beforeend', '<div clay="no-cursors"><button>1</button></div>');
  roster(ME, ADA);
  move(200, 110);
  await tick(300);
  under = document.querySelector('button');
  for (const x of [700, 720, 740]) { move(x, 700); await tick(60); }
  expect(sent.at(-1).pointer).toBeNull();
  under = document.querySelector('p');
  move(210, 110);
  await tick(300);
  const { pointer } = sent.at(-1);
  expect(pointer).not.toBeNull();
  for (const [, x, y] of pointer.trail ?? []) expect([x, y]).toEqual([0, 0]);
});

test('a reader who may not send has nothing looked up for their mouse', async () => {
  const looked = jest.spyOn(document, 'elementFromPoint');
  const { session } = presence;
  presence.session = null;
  cursors.roster({ people: [ME, ADA] });
  looked.mockClear();
  move(200, 110);
  await tick(500);
  expect(looked).not.toHaveBeenCalled();
  expect(sent).toEqual([]);
  presence.session = session;
  looked.mockRestore();
});

test('a name that came while cursors were hidden still turns at the edge of the window', async () => {
  const width = jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () { return this.closest('[data-clay-cursors]')?.style.display === 'none' ? 0 : 60; });
  cursors.toggle();
  roster(ME, ADA);
  under.getBoundingClientRect = box(window.innerWidth - 40, 100, 40, 40);
  cursors.hear({ people: [here] });
  await tick(20);
  cursors.toggle();
  await tick(20);
  expect(drawn()[0].querySelector('span').style.left).toBe('-60px');
  width.mockRestore();
});

test('leaving edit mode takes the mouse away while the tab may still say so, and a refused exit gives it back', async () => {
  roster(ME, ADA);
  move(200, 110);
  await tick(300);
  expect(sent.at(-1).pointer).not.toBeNull();
  document.dispatchEvent(new Event('clay:presence-quiesce'));
  expect(sent.at(-1).pointer).toBeNull();
  const { length } = sent;
  roster(ME, ADA);
  move(260, 110);
  await tick(500);
  expect(sent).toHaveLength(length);
  document.dispatchEvent(new Event('clay:presence-resume'));
  move(280, 110);
  await tick(500);
  expect(sent.at(-1).pointer).not.toBeNull();
});

test('the open switch closes when the last person leaves', async () => {
  roster(ME, ADA);
  await corner.update({ people: [ME, ADA], anonymous: 0 });
  document.querySelector('[data-clay-presence] [role="button"]').firstElementChild.click();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  roster(ME);
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

test('a mouse at rest is looked at when it lands and when the page changes, not on every frame somebody else moves', async () => {
  const BOB = { id: 'p_bob', name: 'Bob', you: false };
  roster(ME, ADA, BOB);
  cursors.hear({ people: [here] });
  await tick(300);
  const looked = jest.spyOn(document, 'elementFromPoint');
  cursors.hear({ people: [{ id: BOB.id, pointer: { ...here.pointer, trail: [[1000, -200, 0], [500, -100, 0]] } }] });
  await tick(900);
  expect(looked.mock.calls.length).toBeLessThan(30);
  looked.mockClear();
  await tick(2000);
  looked.mockClear();
  document.dispatchEvent(new Event('click'));
  await tick(20);
  expect(looked).toHaveBeenCalledTimes(2);
  looked.mockRestore();
});
