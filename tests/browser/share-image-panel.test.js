import { expect } from '@esm-bundle/chai';
import { createSharePreview } from '../../src/plugins/menu/share-image-preview.js';

/**
 * The SEO sheet's live card is measured in a hidden frame that must not see the page's
 * dark preference, must not run the page's scripts, and must read a noscript heading the
 * way a visitor with scripts would. Run with tests/browser/share-image-panel.wtr.config.mjs,
 * whose browser contexts ask for a dark colour scheme.
 */

const boxes = [];

function box() {
  const el = document.createElement('div');
  el.setAttribute('style', 'position:relative;width:800px;height:420px');
  document.body.append(el);
  boxes.push(el);
  return el;
}

afterEach(() => {
  for (const el of boxes) el.remove();
  boxes.length = 0;
  delete window.__ran;
});

describe('the panel preview frame', () => {
  // Bug it catches: the measuring frame inherits the browser's dark preference, so a page
  // whose dark background is 20, 20, 30 dresses the card in it.
  it('measures the card in a light frame whatever the browser preference is', async () => {
    expect(window.matchMedia('(prefers-color-scheme: dark)').matches, 'the browser prefers dark').to.equal(true);
    const saved = '<!doctype html><html><head><style>@media (prefers-color-scheme: dark) { body { background: rgb(20, 20, 30) } }</style><title>Doc title</title></head><body><h1>Field notes</h1></body></html>';
    const preview = createSharePreview(box());

    const { host } = await preview.update({ saved, draft: null });

    expect(host, 'the card was mounted').to.not.equal(null);
    const style = host.getAttribute('style') || '';
    expect(style).to.not.match(/--share-page-bg:\s*#14141e/i);
    preview.destroy();
  });

  // Bug it catches: a page that follows the browser with light-dark() is measured dark.
  it('measures light-dark() colours as light', async () => {
    const saved = '<!doctype html><html><head><style>:root { color-scheme: light dark } body { background: light-dark(rgb(250, 250, 250), rgb(20, 20, 30)) }</style><title>Doc title</title></head><body><h1>Field notes</h1></body></html>';
    const preview = createSharePreview(box());

    const { host } = await preview.update({ saved, draft: null });

    expect(host, 'the card was mounted').to.not.equal(null);
    expect(host.getAttribute('style') || '').to.not.match(/--share-page-bg:\s*#14141e/i);
    preview.destroy();
  });

  // Bug it catches: the page's scripts run in the frame the card is measured in.
  it('does not run the page\u2019s scripts', async () => {
    const saved = '<!doctype html><html><head><title>Doc title</title></head><body><h1>Field notes</h1><script>parent.__ran = true</script></body></html>';
    const preview = createSharePreview(box());

    await preview.update({ saved, draft: null });

    expect(window.__ran).to.equal(undefined);
    preview.destroy();
  });

  // Bug it catches: a heading inside noscript is read as the page's heading, so the card
  // takes the hidden text instead of the document title.
  it('reads a noscript heading as a visitor with scripts sees it', async () => {
    const saved = '<!doctype html><html><head><title>Doc title</title></head><body><noscript><h1>Hidden</h1></noscript></body></html>';
    const preview = createSharePreview(box());

    const { plan } = await preview.update({ saved, draft: null });

    expect(plan.fields.title).to.equal('Doc title');
    preview.destroy();
  });
});
