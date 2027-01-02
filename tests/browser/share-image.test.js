import { expect } from '@esm-bundle/chai';
import { resolveShareCard, findCardTemplate, starterTemplates } from '../../src/share-image/resolve.js';
import { createShareRender, CARD_WIDTH, CARD_HEIGHT } from '../../src/share-image/render-page.js';
import { STARTER_ORDER, STARTER_HTML } from '../../src/share-image/starters.js';

/**
 * The editor resolves a share card from the live DOM, so the conformance vectors run
 * in each browser engine, loaded as real documents with scripting on. Then every
 * starter renders at each title size into an isolated frame, the way the panel
 * previews it, and must fill 1200 by 630 with nothing spilling out.
 */

const vectors = await (await fetch(new URL('../fixtures/share-image/vectors.json', import.meta.url))).json();
const options = { ...vectors.options, starterTemplate: starterTemplates((html) => new DOMParser().parseFromString(html, 'text/html'), vectors.options.starters) };
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAAB4CAIAAAD6wG44AAAACXBIWXMAAAPoAAAD6AG1e1JrAAACLklEQVR4nO2VAQ3AIADD0DklVzK9V/E0400qgKwUTp5K7h3h4CeQKNhLEAv2EsQnOv/7EfyDiztQMD9TZrHg4g4UzM+UWSy4uAMF8zNlFgsu7kDB/EyZxYKLO1AwP1NmseDiDhTMz5RZLLi4AwXzM2UWCy7uQMH8TJnFgos7UDA/U2ax4OIOFMzPlFksuLgDBfMzZRYLLu5AwfxMmcWCiztQMD9TZrHg4g4UzM+UWSy4uAMF8zNlFgsu7kDB/EyZxYKLO1AwP1NmseDiDhTMz5RZLLi4AwXzM2UWCy7uQMH8TJnFgos7UDA/U2ax4OIOFMzPlFksuLgDBfMzZRYLLu5AwfxMmcWCiztQMD9TZrHg4g4UzM+UWSy4uAMF8zNlFgsu7kDB/EyZxYKLO1AwP1NmseDiDhTMz5RZLLi4AwXzM2UWCy7uQMH8TJnFgos7UDA/U2ax4OIOFMzPlFksuLgDBfMzZRYLLu5AwfxMmcWCiztQMD9TZrHg4g4UzM+UWSy4uAMF8zNlFgsu7kDB/EyZxYKLO1AwP1NmseDiDhTMz5RZLLi4AwXzM2UWCy7uQMH8TJnFgos7UDA/U2ax4OIOFMzPlFksuLgDBfMzZRYLLu5AwfxMmcWCiztQMD9TZrHg4g4UzM+UWSy4uAMF8zNlFgsu7kDB/EyZxYKLO1AwP1NmseDiDhTMz5RZLLi4AwXzM2UWCy7uQMH8TJnFgos7UDA/U2ax4OIOPhX8AkKcfijJbWnaAAAAAElFTkSuQmCC';
const TITLES = {
  sm: 'Field notes',
  md: 'Field notes from a slow summer of walking the coast path',
  lg: 'Field notes from a slow summer of walking the coast path, with every tide table, campsite and bakery we found along the way',
};

const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
const comparable = (plan) => canon(plan.problems ? { ...plan, problems: plan.problems.map(({ i, attr, value }) => ({ i, attr, value })) } : plan);
const frames = [];

function frame(html, width = 800, height = 600) {
  const f = document.createElement('iframe');
  f.setAttribute('style', 'position:absolute;left:0;top:0;border:0;color-scheme:light;width:' + width + 'px;height:' + height + 'px');
  frames.push(f);
  return new Promise((resolve) => {
    f.addEventListener('load', () => resolve(f.contentDocument), { once: true });
    f.srcdoc = html;
    document.body.append(f);
  });
}

afterEach(() => {
  for (const f of frames) f.remove();
  frames.length = 0;
});

describe('share image vectors on the live DOM', () => {
  for (const c of vectors.cases) {
    it(c.name, async () => {
      const doc = await frame(c.html);
      expect(comparable(resolveShareCard(doc, options))).to.deep.equal(c.expect);
    });
  }
});

describe('starters fill the card at every title size', () => {
  for (const name of STARTER_ORDER) {
    for (const [size, title] of Object.entries(TITLES)) {
      it(name + ' with a ' + size + ' title', async () => {
        const page = await frame('<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title><meta name="description" content="Tide tables, campsites and bakeries along the way.">' + STARTER_HTML[name] + '</head><body><h1>' + title + '</h1><img src="' + PHOTO + '" alt=""></body></html>');
        const plan = resolveShareCard(page, vectors.options);
        expect(plan.hostAttrs['data-title-size']).to.equal(size);
        const { look, rootVars } = await createShareRender(page).measure();
        const card = await frame('<!doctype html><html><head><meta name="color-scheme" content="light"></head><body style="margin:0"></body></html>', CARD_WIDTH, CARD_HEIGHT);
        const render = createShareRender(card);
        const host = render.mount({ templateInner: findCardTemplate(page).innerHTML, plan, look, rootVars });
        expect(host.getAttribute('data-title-size')).to.equal(size);
        const result = await render.settle(host, 5000);
        expect([result.width, result.height]).to.deep.equal([CARD_WIDTH, CARD_HEIGHT]);
        expect(result.overflow).to.deep.equal([]);
        // A long title may meet its line clamp where the platform's fallback serif is wider (Linux has no Georgia).
        expect(result.clipped.filter((field) => !(size === 'lg' && field === 'title'))).to.deep.equal([]);
        expect(result.brokenImages).to.equal(0);
      });
    }
  }
});

const mounted = async (html, slots) => {
  const page = await frame(html);
  const plan = resolveShareCard(page, { ...vectors.options, ...slots });
  const { look, rootVars } = await createShareRender(page).measure();
  const card = await frame('<!doctype html><html><head><meta name="color-scheme" content="light"></head><body style="margin:0"></body></html>', CARD_WIDTH, CARD_HEIGHT);
  const render = createShareRender(card);
  const host = render.mount({ templateInner: findCardTemplate(page).innerHTML, plan, look, rootVars });
  const result = await render.settle(host, 5000);
  return { look, host, result, style: (sel) => card.defaultView.getComputedStyle(sel ? host.shadowRoot.querySelector(sel) : host) };
};
const pageOf = (name, title, { body = '', head = '' } = {}) => '<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title><meta name="description" content="Jogging by the quay.">' + head + STARTER_HTML[name] + '</head><body' + body + '><h1>' + title + '</h1><img src="' + PHOTO + '" alt=""></body></html>';

describe('the letters of a headline', () => {
  // Bug it catches: the tails of g, p and y cut off in the last line, and the marks of Arabic letters.
  it('are shown whole while the text fits', async () => {
    for (const name of STARTER_ORDER) expect((await mounted(pageOf(name, 'Gym log'))).style('h1').overflowY, name).to.equal('visible');
  });
  // Bug it catches: the tops of the next line, which the design hides, showing under a headline that is too long.
  it('stay cut at the last line while the text does not fit', async () => {
    for (const name of STARTER_ORDER) {
      const { result, style } = await mounted(pageOf(name, 'Every tide table, campsite and bakery '.repeat(9)));
      expect(result.clipped, name).to.include('title');
      expect(style('h1').overflowY, name).to.not.equal('visible');
    }
  });
  // Bug it catches: one long word running out of the card.
  it('break inside one long word', async () => {
    for (const name of STARTER_ORDER) expect((await mounted(pageOf(name, 'Donaudampfschifffahrtsgesellschaftskapitaen'))).result.overflow, name).to.deep.equal([]);
  });
});

describe('the colors of a card', () => {
  // Bug it catches: a dark page that gets a light beige card as soon as it has a picture.
  it('with a picture are those of a dark page, and the design\'s own on a light page', async () => {
    const dark = await mounted(pageOf('split-folio', 'Night shift', { body: ' style="background:#0f172a;color:#e2e8f0"' }));
    expect([dark.style().backgroundColor, dark.style().color]).to.deep.equal(['rgb(15, 23, 42)', 'rgb(226, 232, 240)']);
    const light = await mounted(pageOf('split-folio', 'Day shift', { body: ' style="background:#eef2ff;color:#1e1b4b"' }));
    expect([light.style().backgroundColor, light.style().color]).to.deep.equal(['rgb(240, 236, 228)', 'rgb(31, 29, 26)']);
  });
  // Bug it catches: a grey frame, because the first variable named "primary" is almost white.
  it('take the first named color that can be seen on the page, and darken a pale one only when it is the only one', async () => {
    const accent = async (vars) => (await createShareRender(await frame('<!doctype html><html><head><style>:root{' + vars + '} body{background:#fff}</style></head><body></body></html>')).measure()).look['--share-page-accent'];
    expect(await accent('--bar-primary:#f4f5f7;--brand:#172b4d')).to.equal('#172b4d');
    expect(await accent('--brand:#f5b700')).to.match(/^#[0-9a-f]{6}$/i).and.not.equal('#f5b700');
  });
});

describe('inherit-styles', () => {
  it('brings the page CSS in under the card, without its !important', async () => {
    const card = '<template share-image="vector" inherit-styles><style>h1 { color: rgb(20, 40, 60) }</style><h1 share-image-field="title"></h1></template>';
    const page = await frame('<!doctype html><html><head><meta charset="utf-8"><style>h1 { color: rgb(200, 30, 30) !important; letter-spacing: 3px }</style>' + card + '</head><body><h1>Field notes</h1></body></html>');
    const plan = resolveShareCard(page, options);
    expect(plan.inherit).to.equal(true);
    const source = createShareRender(page);
    const { look, rootVars } = await source.measure();
    const inherit = source.collectPageCss();
    const target = await frame('<!doctype html><html><head><meta name="color-scheme" content="light"></head><body style="margin:0"></body></html>', CARD_WIDTH, CARD_HEIGHT);
    const host = createShareRender(target).mount({ templateInner: findCardTemplate(page).innerHTML, plan, look, rootVars, inherit });
    const h1 = host.shadowRoot.querySelector('h1');
    const cs = target.defaultView.getComputedStyle(h1);
    expect(cs.letterSpacing).to.equal('3px');
    expect(cs.color).to.equal('rgb(20, 40, 60)');
  });
});

describe('page look', () => {
  // Bug it catches: a page with a dark background but no text color gets the design's dark ink on its dark ground.
  it('gives a dark page with no text color a readable text color', async () => {
    const page = await frame('<!doctype html><html><head></head><body style="background:#0f172a"><h1>Notes</h1></body></html>');
    const { look } = await createShareRender(page).measure();
    expect(look['--share-page-bg']).to.equal('#0f172a');
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    const lum = (h) => { const [r, g, b] = rgb(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [hi, lo] = [lum(look['--share-page-text']), lum('#0f172a')].sort((a, b) => b - a);
    expect((hi + 0.05) / (lo + 0.05)).to.be.at.least(4.5);
  });

  // Bug it catches: a page's :root variable with the same name as a design's own (--card-ink) overrides the design's colors.
  it("keeps the card's own variables over the page's :root ones", async () => {
    const page = await frame('<!doctype html><html><head><style>:root { --card-ink: rgb(1, 2, 3) }</style></head><body></body></html>');
    const { look, rootVars } = await createShareRender(page).measure();
    expect(rootVars['--card-ink']).to.be.a('string');
    const card = await frame('<!doctype html><html><head><meta name="color-scheme" content="light"></head><body style="margin:0"></body></html>', CARD_WIDTH, CARD_HEIGHT);
    const host = createShareRender(card).mount({ templateInner: '<style>:host { --card-ink: rgb(10, 20, 30) } p { color: var(--card-ink) }</style><p>x</p>', plan: { slots: [], hostAttrs: {} }, look, rootVars });
    expect(card.defaultView.getComputedStyle(host.shadowRoot.querySelector('p')).color).to.equal('rgb(10, 20, 30)');
  });
});
