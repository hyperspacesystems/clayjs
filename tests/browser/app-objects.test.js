import { expect } from '@esm-bundle/chai';
import { executeServerCommand, resetMouse, sendKeys, sendMouse, setViewport } from '@web/test-runner-commands';
import { corners } from '../../src/appkit/objects/geometry.js';
import { mountObjectStage } from './fixtures/object-stage.js';

/**
 * The object layer (src/appkit/objects/) with a real mouse, real keys and a real finger. The jsdom
 * suites (tests/unit/appkit) prove what is selected and what the app is told. These cases need layout
 * and the browser's own habits: where the handles are on the screen, words that would be selected and
 * pictures that would be dragged, which element has the keys, and a page that would scroll.
 * Run: npx web-test-runner --config tests/browser/app-objects.wtr.config.mjs
 */

const PICTURE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#256056"/></svg>');
const THINGS = () => ({
  a: { x: 100, y: 100, w: 200, h: 100, html: 'some words to select' },
  b: { x: 700, y: 400, w: 200, h: 120, r: 30, html: 'turned' },
  photo: { x: 400, y: 100, w: 200, h: 100, ratio: true, html: `<img src="${PICTURE}" width="200" height="100">` },
});

let app;
const ZOOM = 0.5;
const setup = (things = THINGS()) => (app = mountObjectStage(document.body, { things, zoom: ZOOM }));
const px = (point) => ({ x: 100 + point.x * ZOOM, y: 80 + point.y * ZOOM });
const mouse = ({ x, y }) => sendMouse({ type: 'move', position: [Math.round(x), Math.round(y)] });
const middleOf = (el) => {
  const at = el.getBoundingClientRect();
  return { x: at.left + at.width / 2, y: at.top + at.height / 2 };
};
const handle = (name) => app.overlay.querySelector(`[data-handle="${name}"]`);
async function drag(from, by, { steps = 3, drop = true } = {}) {
  await mouse(from);
  await sendMouse({ type: 'down' });
  for (let i = 1; i <= steps; i++) await mouse({ x: from.x + (by.x * i) / steps, y: from.y + (by.y * i) / steps });
  if (drop) await sendMouse({ type: 'up' });
}
const click = async ({ x, y }) => sendMouse({ type: 'click', position: [Math.round(x), Math.round(y)] });

beforeEach(() => setViewport({ width: 900, height: 600 }));
afterEach(async () => {
  await resetMouse();
  app?.remove();
  app = null;
  document.querySelectorAll('.extra').forEach((el) => el.remove());
  scrollTo(0, 0);
});

it('the handles are on the corners a person sees, also on a turned thing', async () => {
  setup();
  for (const id of ['a', 'b']) {
    await click(middleOf(app.el(id)));
    const at = corners(app.box(id)).map(px);
    ['nw', 'ne', 'se', 'sw'].forEach((name, i) => {
      const spot = middleOf(handle(name));
      expect(Math.hypot(spot.x - at[i].x, spot.y - at[i].y), id + ' ' + name).to.be.below(1);
      expect(document.elementFromPoint(spot.x, spot.y)).to.equal(handle(name));
    });
  }
});

it('a drag moves the thing under the pointer, and selects no words', async () => {
  setup();
  const from = middleOf(app.el('a'));
  await drag(from, { x: 33, y: 51 }, { drop: false });
  expect(middleOf(app.el('a')).x - from.x).to.be.closeTo(33, 6.5);
  expect(app.log).to.have.length(0);
  await sendMouse({ type: 'up' });
  expect(app.log.map(({ how }) => how)).to.deep.equal(['move']);
  expect(String(getSelection())).to.equal('');
});

// The browser would start its own drag of the picture, and send no more pointer moves.
it('a picture is moved, not picked up by the browser', async () => {
  setup();
  let started = 0;
  app.root.addEventListener('dragstart', (event) => (started += event.defaultPrevented ? 0 : 1));
  await drag(middleOf(app.el('photo')), { x: 60, y: 90 }, { steps: 8 });
  expect(started).to.equal(0);
  expect(app.box('photo').y).to.be.closeTo(280, 13);
});

it('a corner of a turned thing follows the pointer, and the one across from it stays', async () => {
  setup();
  await click(middleOf(app.el('b')));
  const [stays] = corners(app.box('b'));
  const from = middleOf(handle('se'));
  await drag(from, { x: 40, y: 30 });
  const spot = middleOf(handle('se'));
  expect(Math.hypot(spot.x - from.x - 40, spot.y - from.y - 30)).to.be.below(1.5);
  const [now] = corners(app.box('b'));
  expect(Math.hypot(now.x - stays.x, now.y - stays.y)).to.be.below(0.01);
});

it('the round handle turns the thing to where the pointer is', async () => {
  setup();
  await click(middleOf(app.el('a')));
  const from = middleOf(handle('turn'));
  const middle = middleOf(app.el('a'));
  await drag(from, { x: middle.x + 80 - from.x, y: middle.y - from.y });
  expect(app.box('a').r).to.be.closeTo(90, 1.5);
  expect(app.log.at(-1).how).to.equal('turn');
});

// Bug it catches: after a click on a thing, Delete and the arrow keys still go to the search field.
it('a click gives the stage the keys', async () => {
  setup();
  const field = document.body.appendChild(document.createElement('input'));
  field.className = 'extra';
  field.focus();
  await click(middleOf(app.el('a')));
  expect(document.activeElement).to.equal(app.stage);
  await sendKeys({ press: 'ArrowRight' });
  expect(app.box('a').x).to.equal(110);
});

it('a double click opens the words, and then the pointer belongs to them', async () => {
  setup();
  await executeServerCommand('double-click', middleOf(app.el('a')));
  expect(document.activeElement).to.equal(app.el('a'));
  const r = app.el('a').getBoundingClientRect();
  await drag({ x: r.left + 4, y: r.top + 9 }, { x: 60, y: 0 });
  expect(String(getSelection())).to.not.equal('');
  expect(app.log).to.have.length(0);
});

// Bug it catches: the handles of a flat thing lie over it, so nobody can move it or open its words.
it('the middle of a chosen title of one line is free, for a finger too', async () => {
  const wasMatch = window.matchMedia;
  for (const coarse of [false, true]) {
    window.matchMedia = () => ({ matches: coarse });
    setup({ line: { x: 100, y: 100, w: 500, h: 40, html: 'one line of words' }, card: { x: 100, y: 300, w: 300, h: 200, html: 'a card' } });
    for (const id of ['line', 'card']) {
      const at = middleOf(app.el(id));
      await click(at);
      expect(document.elementFromPoint(at.x, at.y), id).to.equal(app.el(id));
    }
    await executeServerCommand('double-click', middleOf(app.el('line')));
    expect(document.activeElement).to.equal(app.el('line'));
    app.remove();
  }
  window.matchMedia = wasMatch;
  app = null;
});

it('a handle gives the stage the keys as well', async () => {
  setup();
  await click(middleOf(app.el('a')));
  const field = document.body.appendChild(document.createElement('input'));
  field.className = 'extra';
  field.focus();
  await drag(middleOf(handle('e')), { x: 40, y: 0 });
  expect(document.activeElement).to.equal(app.stage);
});

it('a line is pulled by an end, and the other end stays', async () => {
  setup({ line: { x: 200, y: 298, w: 400, h: 4, line: true } });
  await click(px({ x: 400, y: 300 }));
  expect([...app.overlay.querySelectorAll('.handle:not([hidden])')]).to.have.length(2);
  const from = middleOf(handle('end'));
  await drag(from, { x: -60, y: 110 });
  const [start, end] = ['start', 'end'].map((name) => middleOf(handle(name)));
  expect(Math.hypot(start.x - px({ x: 200, y: 300 }).x, start.y - px({ x: 200, y: 300 }).y)).to.be.below(1);
  expect(Math.hypot(end.x - from.x + 60, end.y - from.y - 110)).to.be.below(4);
});

it('a drag goes on outside the stage, and ends there', async () => {
  setup();
  const from = middleOf(app.el('a'));
  await drag(from, { x: 0, y: 420 });
  expect(app.box('a').y).to.be.closeTo(940, 13);
  await mouse({ x: 300, y: 300 });
  expect(app.log).to.have.length(1);
});

it('Tab goes through the things and then out of the stage', async () => {
  setup();
  const after = document.body.appendChild(document.createElement('button'));
  after.className = 'extra';
  after.textContent = 'after';
  app.stage.focus();
  for (const id of ['a', 'b', 'photo']) {
    await sendKeys({ press: 'Tab' });
    expect(app.layer.selection.ids()).to.deep.equal([id]);
    expect(document.activeElement).to.equal(app.stage);
  }
  await sendKeys({ press: 'Tab' });
  expect(document.activeElement).to.not.equal(app.stage);
});

const chromium = /Chrome\//.test(navigator.userAgent);
(chromium ? it : it.skip)('a finger moves a thing without scrolling the page, and scrolls beside the stage', async () => {
  setup();
  const tall = document.body.appendChild(document.createElement('div'));
  tall.className = 'extra';
  tall.style.height = '3000px';
  const swipe = ({ x, y }, dy) => executeServerCommand('touch', [
    { type: 'touchStart', points: [[x, y]] },
    ...[1, 2, 3, 4, 5].map((i) => ({ type: 'touchMove', points: [[x, y + (dy * i) / 5]] })),
    { type: 'touchEnd', points: [] },
  ]);
  await swipe(middleOf(app.el('a')), 100);
  expect(app.log.map(({ how }) => how)).to.deep.equal(['move']);
  expect(app.box('a').y).to.be.closeTo(300, 13);
  expect(scrollY).to.equal(0);
  await swipe({ x: 820, y: 500 }, -200);
  expect(scrollY).to.be.above(50);
});
