import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';

// Live sync merges in real Chromium: one tab edits its page the way a person
// does (typing, clicking, form fields), the other tab's page arrives, and the
// result keeps both people's work. jsdom has no real selection, focus or
// form state, so these are the checks it cannot make.

let frame;
async function tab(body) {
  frame = document.createElement('iframe');
  frame.src = '/tests/browser/fixtures/live-sync-robustness.html';
  await new Promise((resolve, reject) => {
    frame.onload = resolve;
    frame.onerror = reject;
    document.body.appendChild(frame);
  });
  const t = await frame.contentWindow.lsr;
  await t.setup(body);
  return { t, doc: frame.contentDocument, win: frame.contentWindow };
}
afterEach(() => frame?.remove());

const tabs = (on) =>
  '<div class="tabs" id="tabs">' +
  ['Home', 'Docs', 'Blog'].map((n) => `<button class="tab${n === on ? ' active' : ''}">${n}</button>`).join('') +
  '</div>';
const weeks = (on) =>
  '<nav id="weeks">' +
  [1, 2, 3, 4].map((i) => `<button class="tab${i === on ? ' active' : ''}">Week ${i}</button>`).join('') +
  '</nav>';
const caretIn = (win, el) => {
  const s = win.getSelection();
  return { inside: el.contains(s.anchorNode), offset: s.anchorOffset, text: s.anchorNode?.textContent };
};

describe('live sync merges in Chromium', () => {
  it('two people pick different tabs: one active tab, the same in every tab, no conflict', async () => {
    const { t, doc } = await tab(tabs('Home'));
    for (const b of doc.querySelectorAll('.tab')) b.classList.toggle('active', b.textContent === 'Docs');
    await t.remote(tabs('Blog'));
    expect([...doc.querySelectorAll('.tab.active')].map((b) => b.textContent)).to.deep.equal(['Docs']);
    expect(t.conflicts()).to.have.length(0);
    const other = await tab(tabs('Home'));
    for (const b of other.doc.querySelectorAll('.tab')) b.classList.toggle('active', b.textContent === 'Blog');
    await other.t.remote(tabs('Docs'));
    expect([...other.doc.querySelectorAll('.tab.active')].map((b) => b.textContent)).to.deep.equal(['Docs']);
  });

  it('look-alike rows keep their own labels when both people move the highlight', async () => {
    const { t, doc } = await tab(weeks(1));
    const buttons = [...doc.querySelectorAll('#weeks .tab')];
    buttons[0].classList.remove('active');
    buttons[1].classList.add('active');
    await t.remote(weeks(3));
    const labels = [...doc.querySelectorAll('#weeks .tab')].map((b) => b.textContent);
    expect(labels).to.deep.equal(['Week 1', 'Week 2', 'Week 3', 'Week 4']);
    expect(doc.querySelectorAll('#weeks .active')).to.have.length(1);
  });

  it('text typed while the other tab edits another paragraph: both land and the caret stays put', async () => {
    const { t, doc, win } = await tab('<p contenteditable="true" id="e">Hello world</p><p id="o">other</p>');
    const e = doc.getElementById('e');
    e.focus();
    win.getSelection().collapse(e.firstChild, 5);
    await sendKeys({ type: ' brave' });
    expect(e.textContent).to.equal('Hello brave world');
    await t.remote('<p contenteditable="true" id="e">Hello world</p><p id="o">other text</p>');
    expect(e.textContent).to.equal('Hello brave world');
    expect(doc.getElementById('o').textContent).to.equal('other text');
    expect(doc.activeElement).to.equal(doc.getElementById('e'));
    const c = caretIn(win, doc.getElementById('e'));
    expect(c.inside).to.equal(true);
    expect(c.offset).to.equal(11);
  });

  it('two texts typed into one empty paragraph both land, and the caret follows the typed text', async () => {
    const { t, doc, win } = await tab('<p contenteditable="true" id="e"></p>');
    const e = doc.getElementById('e');
    e.focus();
    await sendKeys({ type: 'abc' });
    await t.remote('<p contenteditable="true" id="e">xyz</p>');
    expect(doc.getElementById('e').textContent).to.equal('abc xyz');
    const c = caretIn(win, doc.getElementById('e'));
    expect(c.inside).to.equal(true);
    expect(c.offset).to.equal(3);
  });

  // persist is how an app asks ClayJS to save a field's state; a field without
  // it is never saved, so the other tab's page resets it.
  it('a value typed into a field and a ticked box survive an edit from the other tab', async () => {
    const { t, doc } = await tab('<input id="n" value="" persist><input type="checkbox" id="c" persist><p id="p">note</p>');
    doc.getElementById('n').focus();
    await sendKeys({ type: 'Ana' });
    doc.getElementById('c').click();
    await t.remote('<input id="n" value="" persist><input type="checkbox" id="c" persist><p id="p">note two</p>');
    expect(doc.getElementById('n').value).to.equal('Ana');
    expect(doc.getElementById('c').checked).to.equal(true);
    expect(doc.getElementById('p').textContent).to.equal('note two');
    expect(t.conflicts()).to.have.length(0);
  });

  it('a pretty-printed list merges an edit and an added item with its layout intact', async () => {
    const base = '<ul id="l">\n  <li>alpha</li>\n  <li>bravo</li>\n</ul>';
    const { t, doc } = await tab(base);
    doc.querySelector('#l li').firstChild.data = 'alpha one';
    await t.remote('<ul id="l">\n  <li>alpha</li>\n  <li>bravo</li>\n  <li>charlie</li>\n</ul>');
    expect(doc.getElementById('l').outerHTML).to.equal(
      '<ul id="l">\n  <li>alpha one</li>\n  <li>bravo</li>\n  <li>charlie</li>\n</ul>',
    );
    expect(t.conflicts()).to.have.length(0);
  });

  it('a merge the check flags keeps its result and warns once in the console', async () => {
    const { t, doc } = await tab('<p id="p">Price: </p><p id="q">x</p>');
    doc.getElementById('p').firstChild.data = 'Price: 12';
    await t.remote('<p id="p">Price: 15</p><p id="q">x</p>');
    const warnings = t.warns.filter((w) => w.includes('[LiveSync] A merge may have lost or doubled content'));
    expect(warnings, doc.getElementById('p').textContent).to.have.length(1);
    expect(warnings[0]).to.include('#when-a-merge-looks-wrong');
    doc.getElementById('q').firstChild.data = 'y';
    doc.getElementById('p').firstChild.data = 'Price: 1215 9';
    await t.remote('<p id="p">Price: 15 8</p><p id="q">x</p>');
    expect(t.warns.filter((w) => w.includes('[LiveSync] A merge may'))).to.have.length(1);
  });
});
