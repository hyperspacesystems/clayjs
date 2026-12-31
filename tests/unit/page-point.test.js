/**
 * A place on the page, said by one window and found by another. jsdom has no layout, so
 * each test lays its elements out by hand: this proves the naming and the arithmetic, and
 * the browser test proves the drawing.
 */
import { anchorAt, elementOf, nameOf, placeIn, pointAt, shows } from '../../src/sync/page-point.js';
import { Trail, motionTo, offsetAt } from '../../src/sync/pointer-motion.js';
import { PresenceStore } from '../../src/sync/presence-store.js';

const lay = (element, left, top, width, height, scale = 1) => {
  element.getBoundingClientRect = () => ({ left, top, width: width * scale, height: height * scale, right: left + width * scale, bottom: top + height * scale });
  Object.defineProperty(element, 'offsetWidth', { configurable: true, value: width });
  Object.defineProperty(element, 'offsetHeight', { configurable: true, value: height });
  return element;
};
const $ = (selector) => document.querySelector(selector);

beforeAll(() => {
  globalThis.CSS ??= {};
  CSS.escape ??= (value) => String(value).replace(/[^\w-]/g, (character) => '\\' + character);
});

let under;
beforeEach(() => {
  document.body.innerHTML = `
    <div clay="no-save no-watch no-snapshot">chrome</div>
    <header style="position: sticky">bar</header>
    <main><p>one <b style="display:inline">two</b></p><ul id="list"><li data-id="a"><i>x</i><span class="block" style="display:block">A</span></li><li data-id="twin"><div class="deep"></div></li><li data-id="twin"><div class="deep"></div></li></ul>
    <div sheet-workbook><div class="cell"></div></div><div clay="no-cursors"><button>pay</button></div><dialog><p class="in">closed</p></dialog></main>`;
  under = null;
  document.elementFromPoint = () => under;
});

test('a place is named by the nearest id that is the only one, and by its path when there is none', () => {
  expect(nameOf($('[data-id="a"]'))).toEqual({ 'data-id': 'a' });
  expect(nameOf($('.block'))).toEqual({ 'data-id': 'a', path: '1' });
  expect(nameOf($('.deep'))).toEqual({ id: 'list', path: '1.0' });
  expect(nameOf($('main > p'))).toEqual({ path: '1.0' });
  expect(nameOf(document.body)).toBeNull();
  for (const selector of ['[data-id="a"]', '.block', '.deep', 'main > p']) expect(elementOf(nameOf($(selector)))).toBe($(selector));
});

test('a card another person moved keeps the place, and a card that is gone has none', () => {
  const on = nameOf($('.block'));
  $('#list').append($('[data-id="a"]'));
  expect(elementOf(on)).toBe($('.block'));
  $('[data-id="a"]').remove();
  expect(elementOf(on)).toBeNull();
  $('#list').innerHTML = '<li data-id="a">1</li><li data-id="a">2</li>';
  expect(elementOf({ 'data-id': 'a' })).toBeNull();
});

test('nothing is told over ClayJS\'s own controls, a sheet, or a part the page keeps to itself', () => {
  for (const selector of ['[clay~="no-save"]', '.cell', 'button']) {
    under = $(selector);
    expect(pointAt(5, 5)).toBeNull();
  }
});

test('formatted words stand for their paragraph, and a gap beside it for the nearest block, never for a sticky bar', () => {
  lay($('main'), 300, 60, 600, 4000);
  lay($('header'), 0, 0, 1200, 50);
  lay($('main > p'), 300, 100, 600, 80);
  lay($('#list'), 300, 200, 600, 300);
  under = $('b');
  expect(anchorAt(310, 110)).toBe($('main > p'));
  under = document.body;
  lay(document.body, 0, 0, 1200, 4000);
  expect(pointAt(200, 140)).toEqual({ on: { path: '1.0' }, x: -100, y: 0.5, scale: 1 });
  expect(pointAt(960, 90)).toEqual({ on: { path: '1.0' }, x: 61, y: -10, scale: 1 });
});

test('the same place in a wider window, and in one zoomed to half', () => {
  const p = $('main > p');
  under = lay(p, 300, 100, 600, 80);
  const point = pointAt(450, 120);
  expect(point).toMatchObject({ x: 0.25, y: 0.25 });
  lay(p, 100, 500, 1000, 40);
  expect(placeIn(p, point.x, point.y)).toMatchObject({ x: 350, y: 510 });
  lay(p, 100, 500, 1000, 40, 0.5);
  expect(placeIn(p, 21, -10)).toEqual({ x: 610, y: 495, scale: 0.5 });
});

test('a place under a dialog, in a closed part or scrolled out of its box is not drawn', () => {
  const p = $('main > p');
  const at = { x: 0.5, y: 0.5 };
  under = $('b');
  expect(shows(p, at, { x: 1, y: 1 })).toBe(true);
  under = $('dialog');
  expect(shows(p, at, { x: 1, y: 1 })).toBe(false);
  under = document.body;
  expect(shows(p, at, { x: 1, y: 1 })).toBe(false);
  expect(shows(p, { x: -100, y: 0.5 }, { x: 1, y: 1 })).toBe(true);
  under = null;
  expect(shows(p, at, { x: 1, y: -900 })).toBe(false);
});

test('a place past the edge of a wide element is left where it is, and only a gap beside it ends at the edge of the window', () => {
  const p = $('main > p');
  document.elementFromPoint = (x) => (x >= 0 && x < window.innerWidth ? p : null);
  lay(p, 600, 100, 1000, 40);
  const past = placeIn(p, 0.8, 0.5);
  expect(past.x).toBe(1400);
  expect(shows(p, { x: 0.8, y: 0.5 }, past)).toBe(false);
  lay(p, 100, 100, 800, 40);
  expect(placeIn(p, 301, 0.5).x).toBe(window.innerWidth - 2);
  expect(placeIn(p, -300, 0.5).x).toBe(0);
});

test('a place in a gap is not drawn over a bar, a dialog or ClayJS\'s own controls, and is over a plain neighbour', () => {
  const p = $('main > p');
  const gap = { x: -100, y: 0.5 };
  $('dialog').style.position = 'absolute';
  $('main').prepend($('header'));
  $('main').prepend($('[clay~="no-save"]'));
  for (const [selector, drawn] of [['dialog', false], ['.in', false], ['header', false], ['[clay~="no-save"]', false], ['#list', true], ['main', true]]) {
    under = $(selector);
    expect([selector, shows(p, gap, { x: 1, y: 1 })]).toEqual([selector, drawn]);
  }
  under = document.body;
  expect(() => shows(document.documentElement, gap, { x: 1, y: 1 })).not.toThrow();
});

test('a card that is folded to nothing still gives numbers', () => {
  const p = $('main > p');
  under = lay(p, 300, 100, 600, 80, 0);
  const { x, y } = pointAt(290, 90);
  expect([x, y].every(Number.isFinite)).toBe(true);
});

test('a drawn mouse starts where it was, follows the way it came and ends on its element', () => {
  const trail = new Trail();
  trail.add(0, 100, 100);
  trail.take(0, 100, 100);
  for (const [at, x] of [[60, 160], [80, 180], [120, 220], [180, 280]]) trail.add(at, x, 100);
  const steps = trail.take(250, 300, 100);
  expect(steps).toEqual([[250, -200, 0], [190, -140, 0], [130, -80, 0], [70, -20, 0]]);
  const end = { x: 300, y: 100, scale: 1 };
  const same = motionTo(steps, end, { x: 100, y: 100 });
  expect(offsetAt(same, 250, 1)).toEqual({ x: -200, y: 0 });
  expect(offsetAt(same, 160, 1)).toEqual({ x: -110, y: 0 });
  expect(offsetAt(same, 0, 1)).toEqual({ x: 0, y: 0 });
  const late = motionTo(steps, end, { x: 60, y: 140 });
  expect(offsetAt(late, 250, 1)).toEqual({ x: -240, y: 40 });
  expect(offsetAt(late, 125, 1).y).toBe(20);
  expect(offsetAt(motionTo([], end, null), 0, 1)).toEqual({ x: 0, y: 0 });
});

test('a rest is cut short, and nothing of the way before it is lost', () => {
  const trail = new Trail();
  trail.add(0, 0, 0);
  trail.take(0, 0, 0);
  trail.add(200, 500, 0);
  trail.add(900, 505, 0);
  expect(trail.take(910, 510, 0)).toEqual([[210, -510, 0], [110, -10, 0], [10, -5, 0]]);
});

test('a mouse and a caret go out beside each other, each with its own count', async () => {
  const store = new PresenceStore();
  const sent = [];
  let answer;
  const lease = store.attachTransport({ send: (body) => { sent.push(body); return new Promise((resolve) => { answer = resolve; }); } });
  expect(store.sendPointer(null)).toBeNull();
  store.receive({ people: [], anonymous: 0, selfSession: { id: 's', token: 'private' } });
  store.setTarget('1.2');
  store.flush();
  store.sendPointer({ on: { path: '0' }, x: 0, y: 0 });
  store.sendPointer(null);
  expect(sent.map(({ n, editing, pointer }) => [n, editing, pointer])).toEqual([[undefined, '1.2', undefined], [1, undefined, { on: { path: '0' }, x: 0, y: 0 }], [2, undefined, null]]);
  expect(store.inflight).toBe(true);
  answer(true);
  lease.detach();
  expect(store.sendPointer(null)).toBeNull();
});
