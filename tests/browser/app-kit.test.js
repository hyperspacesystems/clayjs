import { expect } from '@esm-bundle/chai';
import { executeServerCommand, resetMouse, sendKeys, sendMouse, setViewport } from '@web/test-runner-commands';
import { appKit } from '../../src/plugins/app-kit.js';
import { consent } from '../../src/ui/dialogs.js';

/**
 * A reading list on clay.appKit.mount() alone. tests/unit/appkit/app-kit.test.js proves what the kit does; these
 * cases need layout and a real mouse: what stands where, what stays in sight, and what lies over what.
 * Run: npx web-test-runner --config tests/browser/app-kit.wtr.config.mjs
 */

const deep = (root, selector) => [...root.querySelectorAll(selector), ...[...root.querySelectorAll('*')].flatMap((el) => (el.shadowRoot ? deep(el.shadowRoot, selector) : []))];
const all = (selector) => deep(document, selector).filter((el) => el.getClientRects().length);
const one = (selector) => all(selector)[0] ?? null;
const at = (el) => el.getBoundingClientRect();
const middle = (el) => [Math.round(at(el).left + at(el).width / 2), Math.round(at(el).top + at(el).height / 2)];
const click = (el) => sendMouse({ type: 'click', position: middle(el) });
const row = (words) => all('[role="menu"] [role^="menuitem"]').find((el) => el.textContent.trim().startsWith(words));
const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// What a press at the middle of this element would reach, through every shadow root.
function reaches(el) {
  const [x, y] = middle(el);
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot?.elementFromPoint(x, y) && hit.shadowRoot.elementFromPoint(x, y) !== hit) hit = hit.shadowRoot.elementFromPoint(x, y);
  return el === hit || el.contains(hit);
}
async function until(read, what) {
  for (const end = Date.now() + 4000; Date.now() < end; await settle()) if (read()) return read();
  throw new Error('waited for ' + what);
}

const STYLE = `body { margin: 0; font: 16px/1.5 Georgia, serif; } header { padding: 12px 20px; } h1 { margin: 0; font-size: 20px; }
#books { box-sizing: border-box; margin: 0; padding: 20px 40px; list-style: none; background: #f4efe4; } #books li { padding: 14px 0; border-bottom: 1px solid #d8cfbd; }`;
let app = null;
let state = null;
let page = null;

async function start({ width = 1100, height = 700, books = 40, css = '', change = {} } = {}) {
  await setViewport({ width, height });
  window.clay = { mode: 'edit' };
  state = { list: 2, sort: 'Newest', books, added: [], lists: ['To read', 'Read', 'Given away'].map((label, i) => ({ id: i + 1, label, detail: 3 * i + 1 })) };
  page = document.createElement('div');
  page.innerHTML = '<style>' + STYLE + css + '</style><header><h1>Reading list</h1></header><div class="room" id="room"><ul id="books">' + Array.from({ length: state.books }, (_, i) => '<li>Book ' + (i + 1) + '</li>').join('') + '</ul></div>';
  document.body.append(page);
  const form = document.createElement('div');
  form.innerHTML = '<label>Title <input name="title" required></label><label>Shelf <select name="shelf"><option>Kitchen<option>Hall</select></label>';
  app = await appKit.mount({
    id: 'reading',
    workArea: '#books',
    commands: {
      'add-book': { label: 'Add a book', icon: '<path d="M12 5v14M5 12h14"/>', keys: 'Mod+J', run: async () => {
        const values = await app.openDialog({ title: 'Add a book', content: form, confirmLabel: 'Add' });
        if (values) state.added.push(values);
      } },
      sort: { label: 'Sort', value: () => state.sort, items: () => ['Newest', 'Title'].map((label) => ({ label, checked: state.sort === label, run: () => (state.sort = label) })) },
      about: { label: 'About this list', icon: '<circle cx="12" cy="12" r="8"/>', run: () => app.openPanel({ command: 'about', place: 'dock', title: 'About', content: ['Books for the winter', look()] }) },
      empty: { label: 'Empty the list', keys: 'Delete', run: () => (state.books = 0) },
      look: { label: 'Look', icon: '<path d="M5 12h14"/>', run: () => app.openPanel({ command: 'look', title: 'Look', content: look() }) },
      ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['more-' + i, { label: 'Tool number ' + i, run: () => {} }])),
    },
    menus: [{ label: 'List', items: ['add-book', 'about'] }, { label: 'View', items: ['sort', 'look'] }],
    toolbar: { label: 'Reading tools', groups: [['add-book', 'sort'], ['about', 'look'], Array.from({ length: 9 }, (_, i) => 'more-' + i)], narrowPlace: 'bottom' },
    list: {
      place: 'side', label: 'Lists', entries: () => state.lists, current: () => state.list, onSelect: (id) => (state.list = id), onAdd: () => state.lists.push({ id: 9, label: 'New' }),
      onMove: (id, index) => state.lists.splice(index, 0, ...state.lists.splice(state.lists.findIndex((entry) => entry.id === id), 1)),
    },
    status: () => state.books + ' books',
    ...change,
  });
  await document.fonts?.ready;
  await settle();
}
const look = () => {
  const box = document.createElement('label');
  box.textContent = 'Size ';
  box.append(Object.assign(document.createElement('input'), { value: '14' }));
  return box;
};

afterEach(async () => {
  await resetMouse();
  app?.unmount();
  app = null;
  page?.remove();
  scrollTo(0, 0);
});

it('the tools stand above the work, the list beside it, and both stay in sight while the page scrolls', async () => {
  await start();
  const books = document.getElementById('books');
  const bar = one('[role="toolbar"]');
  const nav = one('[data-reading-list]').parentElement;
  const shot = () => [at(bar).bottom <= at(books).top + 1, Math.abs(at(nav).right - at(books).left) <= 1, Math.abs(at(nav).top - at(books).top) <= 1];
  expect(shot()).to.deep.equal([true, true, true]);
  expect(at(books).right).to.be.closeTo(document.documentElement.clientWidth, 1);
  await executeServerCommand('shot', 'kit-1-wide');
  scrollTo(0, 900);
  await settle();
  expect(at(bar).top).to.be.within(0, 60);
  expect(at(nav).top).to.be.closeTo(at(bar).bottom, 12);
  expect(at(one('[data-reading-status]')).bottom).to.be.closeTo(innerHeight, 12);
  for (const el of [one('[data-command="add-book"]'), one('[data-entry="2"]'), one('[data-reading-status]')]) expect(reaches(el), el.outerHTML.slice(0, 60)).to.equal(true);
  expect(document.documentElement.scrollWidth).to.equal(document.documentElement.clientWidth);
  await executeServerCommand('shot', 'kit-2-scrolled');
});

it('a menu lies over the list, the work and the status line, and takes the press', async () => {
  await start({ height: 420 });
  await click(all('[role="menubar"] [role="menuitem"]')[1]);
  await until(() => row('Sort'), 'the menu');
  expect(reaches(row('Sort'))).to.equal(true);
  await executeServerCommand('shot', 'kit-3-menu');
  await sendKeys({ press: 'Escape' });
  await click(one('[data-command="sort"]'));
  await until(() => row('Title'), 'the menu of the tool');
  await click(row('Title'));
  await until(() => one('[data-command="sort"]').textContent.includes('Title'), 'the new value');
});

it('a docked panel takes its room from the work, and gives it back', async () => {
  await start();
  const books = document.getElementById('books');
  const wide = at(books).width;
  await click(one('[data-command="about"]'));
  const dock = await until(() => one('[data-reading-dock]'), 'the panel');
  await settle();
  expect(at(books).width).to.be.closeTo(wide - at(dock).width, 1.5);
  expect(at(dock).top).to.be.closeTo(at(books).top, 1);
  expect(at(dock).left).to.be.closeTo(at(books).right, 1);
  await executeServerCommand('shot', 'kit-4-docked');
  // Its field has the look of the kit, which is no browser's own.
  const field = one('[data-reading-dock] input');
  const plain = document.body.appendChild(document.createElement('input'));
  expect(getComputedStyle(field).backgroundColor + getComputedStyle(field).borderTopColor).to.not.equal(getComputedStyle(plain).backgroundColor + getComputedStyle(plain).borderTopColor);
  plain.remove();
  await click(one('[data-reading-dock] [aria-label="Close"]'));
  await settle();
  expect(at(books).width).to.be.closeTo(wide, 1);
});

// The element around the work has a layout of its own on many pages, and the work a margin.
for (const [what, css] of Object.entries({
  'a column': '#room { display: flex; flex-direction: column; min-height: 100vh; align-items: center; }',
  'a row': '#room { display: flex; gap: 30px; }',
  'margins on the work': '#books { margin: 0 24px; }',
  'a work with a greatest width': '#books { max-width: 500px; margin: 0 auto; }',
})) {
  it('the list, the work and a docked panel stand side by side on a page with ' + what, async () => {
    await start({ css });
    app.run('about');
    const dock = await until(() => one('[data-reading-dock]'), 'the panel');
    await settle();
    const [bar, side, books] = [one('[role="toolbar"]'), one('[data-reading-list]').parentElement, document.getElementById('books')].map(at);
    expect(bar.width).to.be.at.least(1000);
    expect([books.left >= side.right - 1, books.right <= at(dock).left + 1, books.top >= bar.bottom - 1, Math.abs(side.top - at(dock).top) <= 1]).to.deep.equal([true, true, true, true]);
    expect(books.width).to.be.at.least(480);
    expect(document.documentElement.scrollWidth).to.equal(document.documentElement.clientWidth);
    await executeServerCommand('shot', 'kit-9-' + what.replaceAll(' ', '-'));
  });
}

it('a hanging panel has its field ready, and a press on its tool closes it', async () => {
  await start();
  await click(one('[data-command="look"]'));
  const field = await until(() => one('[role="dialog"] input'), 'the panel');
  await sendKeys({ type: '6' });
  expect(field.value).to.match(/6/);
  await executeServerCommand('shot', 'kit-5-panel');
  await click(one('[data-command="look"]'));
  await until(() => !one('[role="dialog"]'), 'the panel to close');
});

it('a dialog asks for what is needed, and Enter gives what somebody wrote', async () => {
  await start();
  await sendKeys({ press: /Mac/.test(navigator.platform) ? 'Meta+j' : 'Control+j' });
  await until(() => one('[role="dialog"] input[name="title"]'), 'the dialog');
  await sendKeys({ press: 'Enter' });
  await settle();
  const field = one('[role="dialog"] input[name="title"]');
  expect([state.added, field.matches(':invalid'), field.getRootNode().activeElement === field]).to.deep.equal([[], true, true]);
  await sendKeys({ type: 'Dune' });
  await executeServerCommand('shot', 'kit-6-dialog');
  await sendKeys({ press: 'Enter' });
  await until(() => state.added.length, 'the answer');
  expect(state.added).to.deep.equal([{ title: 'Dune', shelf: 'Kitchen' }]);
  expect(one('[role="dialog"]')).to.equal(null);
});

it('Enter in a small form of the app presses its own button, and the dialog stays with what was written', async () => {
  await start();
  const box = document.createElement('div');
  box.innerHTML = '<label>Title <input name="title"></label><form><label>Tag <input name="tag"></label><button>Add the tag</button></form>';
  const tags = [];
  box.querySelector('button').addEventListener('click', () => tags.push(box.querySelector('[name="tag"]').value));
  const asked = app.openDialog({ title: 'Edit a book', content: box, confirmLabel: 'Save', values: { title: 'Dune' } });
  const field = await until(() => one('[role="dialog"] input[name="tag"]'), 'the dialog');
  await click(field);
  await sendKeys({ type: 'desert' });
  await sendKeys({ press: 'Enter' });
  await settle();
  expect([tags, one('[role="dialog"]') !== null, field.value]).to.deep.equal([['desert'], true, 'desert']);
  await click(one('[role="dialog"] input[name="title"]'));
  await sendKeys({ press: 'Enter' });
  expect(await asked).to.deep.equal({ title: 'Dune', tag: 'desert' });
});

it('a button of the page opens a docked panel, and the next press on it closes the panel', async () => {
  await start();
  const button = page.querySelector('header').appendChild(Object.assign(document.createElement('button'), { innerHTML: '<b>Details</b>' }));
  button.addEventListener('click', async () => {
    await settle();
    app.openPanel({ place: 'dock', title: 'Details', anchor: button, content: 'Lent to Ann' });
  });
  for (const there of [true, false, true]) {
    await click(button);
    await until(() => (one('[data-reading-dock]') !== null) === there, there ? 'the panel' : 'the panel to close');
    await settle();
  }
});

it('a press on a button of the page closes the panel, saves what was typed in it, and is a press on that button too', async () => {
  const notes = ['', ''];
  const lent = [0, 0];
  const draw = () => {
    document.getElementById('books').innerHTML = lent.map((n, i) => '<li>Book ' + i + ' <button class="note">Note</button> <button class="lend">Lent ' + n + '</button></li>').join('');
  };
  await start({ books: 2, change: { onRefresh: draw } });
  const button = (i, what) => document.querySelectorAll('#books .' + what)[i];
  const field = () => one('[data-app-content] input');
  page.addEventListener('click', ({ target }) => {
    const i = [...document.querySelectorAll('#books li')].indexOf(target.closest('li'));
    if (target.className === 'lend') (lent[i]++, app.refresh());
    if (target.className === 'note') app.openPanel({ title: 'Note', anchor: target, content: Object.assign(document.createElement('input'), { value: notes[i], onchange: ({ target: { value } }) => (notes[i] = value) }) });
  });
  await click(button(1, 'note'));
  await until(field, 'the note');
  await sendKeys({ type: 'for Ann' });
  expect(reaches(button(0, 'lend'))).to.equal(true);
  await click(button(0, 'lend'));
  await until(() => lent[0] === 1, 'the press on the other button');
  expect([notes, lent, app.panelCommand()]).to.deep.equal([['', 'for Ann'], [1, 0], null]);
});

it('a press beside a panel closes the panel alone, and the dialog under it keeps what somebody wrote', async () => {
  await start();
  const note = Object.assign(document.createElement('textarea'), { name: 'note' });
  const shelves = Object.assign(document.createElement('button'), { textContent: 'Pick a shelf', onclick: () => app.openPanel({ title: 'Shelves', anchor: shelves, content: 'Kitchen, Hall' }) });
  const asked = app.openDialog({ title: 'Add a note', content: [note, shelves], confirmLabel: 'Add' });
  await until(() => one('[role="dialog"] textarea'), 'the dialog');
  await sendKeys({ type: 'Lent to Ann' });
  await click(shelves);
  await until(() => all('[role="dialog"]').length === 2, 'the panel');
  await sendMouse({ type: 'click', position: [30, 600] });
  await until(() => all('[role="dialog"]').length === 1, 'the panel to close');
  await settle();
  expect([one('[role="dialog"]').getAttribute('aria-label'), note.value]).to.deep.equal(['Add a note', 'Lent to Ann']);
  await sendMouse({ type: 'click', position: [30, 600] });
  expect(await asked).to.equal(null);
});

it('while the page asks something, a press on its words leaves the keys with the question', async () => {
  await start();
  consent('Give Dune away?').catch(() => {});
  const words = await until(() => one('[data-clay-modal] [role="heading"]'), 'the question');
  await click(words);
  await sendKeys({ press: 'Delete' });
  expect(state.books).to.equal(40);
  await sendKeys({ press: 'Escape' });
  await until(() => !one('[data-clay-modal]'), 'the question to close');
  await sendKeys({ press: 'Delete' });
  expect(state.books).to.equal(0);
});

it('an entry of the list takes a press and a drag while its clock ticks', async () => {
  await start();
  const tick = () => {
    for (const list of state.lists) list.detail++;
    app.refresh();
  };
  await sendMouse({ type: 'move', position: middle(one('[data-entry="3"]')) });
  await sendMouse({ type: 'down' });
  tick();
  await sendMouse({ type: 'up' });
  expect(state.list).to.equal(3);
  const from = middle(one('[data-entry="1"]'));
  await sendMouse({ type: 'move', position: from });
  await sendMouse({ type: 'down' });
  await sendMouse({ type: 'move', position: [from[0], from[1] + 20] });
  tick();
  await sendMouse({ type: 'move', position: [from[0], middle(one('[data-entry="3"]'))[1] + 12] });
  await sendMouse({ type: 'up' });
  await settle();
  expect(state.lists.map(({ id }) => id)).to.deep.equal([2, 3, 1]);
});

it('a page of the list is dragged to another place, and opens with a press', async () => {
  await start();
  const from = middle(one('[data-entry="1"]'));
  const to = middle(one('[data-entry="3"]'));
  await sendMouse({ type: 'move', position: from });
  await sendMouse({ type: 'down' });
  for (const part of [0.3, 0.7, 1]) await sendMouse({ type: 'move', position: [from[0], Math.round(from[1] + (to[1] + 12 - from[1]) * part)] });
  await sendMouse({ type: 'up' });
  await settle();
  expect(state.lists.map(({ id }) => id)).to.deep.equal([2, 3, 1]);
  await click(one('[data-entry="3"]'));
  expect(state.list).to.equal(3);
});

it('on a phone the list and the tools are at the bottom, large enough for a finger, and nothing is cut off', async () => {
  await start({ width: 390, height: 780 });
  const bar = at(one('[role="toolbar"]'));
  expect(app.layout()).to.equal('narrow');
  expect(bar.bottom).to.be.closeTo(innerHeight, 12);
  const nav = at(one('[data-reading-list]'));
  expect(nav.bottom).to.be.at.most(bar.top + 1);
  for (const el of [...all('[role="toolbar"] button'), ...all('[data-entry]')]) {
    expect(at(el).height, el.textContent).to.be.at.least(43);
    expect(at(el).right, el.textContent).to.be.at.most(innerWidth + (el.matches('[data-entry]') ? 400 : 0));
  }
  expect(document.documentElement.scrollWidth).to.equal(document.documentElement.clientWidth);
  await executeServerCommand('shot', 'kit-7-phone');
  await click(one('[data-command="more"]'));
  await until(() => row('Tool number 8'), 'the tools that had no room');
  await sendKeys({ press: 'Escape' });
  app.run('about');
  const dock = await until(() => one('[data-reading-dock]'), 'the panel');
  expect(at(dock).bottom).to.be.closeTo(innerHeight, 1);
  expect(reaches(one('[data-reading-dock] [aria-label="Close"]'))).to.equal(true);
  await executeServerCommand('shot', 'kit-8-phone-panel');
});

it('on a phone with one book, the tools are at the bottom edge of the screen, and the page does not scroll', async () => {
  await start({ width: 390, height: 780, books: 1 });
  expect(at(one('[role="toolbar"]')).bottom).to.be.closeTo(innerHeight, 1);
  expect(document.documentElement.scrollHeight).to.be.at.most(innerHeight + 1);
  await executeServerCommand('shot', 'kit-10-phone-short');
});
