import { expect } from '@esm-bundle/chai';
import { executeServerCommand } from '@web/test-runner-commands';

const PAGE = '/tests/browser/fixtures/artifact.html';

const until = async (find) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) {
    const found = await find();
    if (found) return found;
  }
  throw new Error('it never came');
};

async function open() {
  const frame = document.createElement('iframe');
  frame.src = PAGE;
  await new Promise((resolve) => {
    frame.onload = resolve;
    document.body.append(frame);
  });
  return frame;
}

// Bug: Chrome gives a script from another address no address of its own, so the notice is not found there, and nobody hears
// that what he adds stays in his browser. jsdom cannot show this: it loads no modules.
it('a page made for claude.ai, on a host that keeps no data, says so and keeps it in this browser', async () => {
  expect(await executeServerCommand('clayjs-com')).to.deep.equal({ routed: true });
  localStorage.clear();
  const frame = await open();
  const { db, document: page } = await until(() => frame.contentWindow.db && frame.contentWindow);
  await db.doc('votes/ben').set({ n: 1 });
  const notice = await until(() => page.querySelector('clay-editor-ui[data-clay-ui="toasts"]')?.shadowRoot.querySelector('[data-clay-toast="info"]'));
  expect(notice.textContent).to.not.equal('');
  frame.remove();
  const again = await open();
  await until(() => again.contentDocument.getElementById('votes').textContent === 'ann,ben');
  again.remove();
});
