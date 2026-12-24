import { parse } from 'parse5';
import { liveTags } from '../../../src/server/rooms/index.js';

// liveTags must find what a browser finds: the server seeds rooms and merges
// outside writes from these tags, and the browser's live plugin reads the same
// tags from the DOM. Each case is a shape an outside writer (code editor,
// ai-edit, upload) can produce.
const page = (body, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;
const live = (name, json, attrs = '') => `<script type="application/json" merge="${name}" clay="live"${attrs}>${json}</script>`;
const LONG = JSON.stringify({ text: 'word '.repeat(1000) });
const found = (html) => liveTags(html).map((t) => [t.name, t.text]);

describe('liveTags reads tags as a browser does', () => {
  test.each([
    ['in head', page('<p>x</p>', live('cfg', '{"a":1}')), [['cfg', '{"a":1}']]],
    ['uppercase markup', page('<SCRIPT TYPE="application/json" MERGE="up" CLAY="live">{"u":1}</SCRIPT>'), [['up', '{"u":1}']]],
    ['single and no quotes', page(`<script type='application/json' merge='sq' clay='live'>{}</script><script type=application/json merge=uq clay=live>{}</script>`), [['sq', '{}'], ['uq', '{}']]],
    ['entities stay raw', page(live('g', '{"a":"&lt;b&gt; &amp;"}')), [['g', '{"a":"&lt;b&gt; &amp;"}']]],
    ['a JSON string holding a commented script', page(live('g', '{"a":"<!--<script>x</script>-->"}')), [['g', '{"a":"<!--<script>x</script>-->"}']]],
    ['one block per line', page(live('blockeditor', '{"blocks":{\n"p":{"c":"one"}\n},\n"deleted":{}}', ' live-format="lines"')), [['blockeditor', '{"blocks":{\n"p":{"c":"one"}\n},\n"deleted":{}}']]],
    ['in a table', page(`<table><tr>${live('t', '{"t":1}')}<td>x</td></tr></table>`), [['t', '{"t":1}']]],
    ['after </html>', `<!DOCTYPE html><html><head></head><body></body></html>${live('late', '{}')}`, [['late', '{}']]],
    ['inside <template>, nested too', page(`<template><div><template>${live('deep', '{}')}</template></div>${live('hidden', '{}')}</template>${live('top', '{}')}`), [['top', '{}']]],
    ['inside <noscript>', page(`<noscript>${live('n', '{}')}</noscript>`), []],
    ['inside <iframe>, beside a real tag of the same name', page(`<iframe>${live('i', '{}')}</iframe>${live('i', '{"r":1}')}`), [['i', '{"r":1}']]],
    ['inside <textarea>', page(`<textarea>${live('ta', '{}')}</textarea>${live('after', '{}')}`), [['after', '{}']]],
    ['inside <plaintext>', page(`<plaintext>${live('p', '{}')}`), []],
    ['in a comment', page(`<!-- ${live('c', '{}')} -->${live('real', '{}')}`), [['real', '{}']]],
    // Bug: a long run is left out before parsing, and every place behind it is counted without it.
    ['behind a picture and behind long data', page(`<img src="data:image/png;base64,${'A'.repeat(3000)}">${live('long', LONG)}${live('last', '{"z":1}')}`), [['long', LONG], ['last', '{"z":1}']]],
    ['behind a comment that names a data tag', page(`<!-- <script type="application/json"> --> ${'word '.repeat(1000)}</script>${live('real', '{}')}`), [['real', '{}']]],
    // Bug: the ">" in a value is taken for the end of the tag, and the data is cut away with the rest of the value.
    ['a value with ">" in it, and long data', page(live('gt', LONG, ' data-label="Score > 10"') + live('last', '{}')), [['gt', LONG], ['last', '{}']]],
    ['a null character', page(live('nul', '{"a":"x\0"}')), [['nul', '{"a":"x\ufffd"}']]],
    ['a name used twice', page(live('dup', '{"a":1}') + live('dup', '{"a":2}') + live('ok', '{}')), [['ok', '{}']]],
  ])('%s', (_, html, expected) => {
    expect(found(html)).toEqual(expected);
  });
});

// Bug: a page with one large photo in it does not open, because the search for the end of the photo remembers each
// character and V8 gives up between 4 and 8 MB.
test.each([
  ['a photo', (run) => page(`<img src="data:image/png;base64,${run}">${live('after', '{}')}`)],
  ['the data of a tag', (run) => page(`<script type="application/json">"${run}"</script>${live('after', '{}')}`)],
])('reads on behind 16 MB of %s', (_, html) => {
  expect(found(html('A'.repeat(16 * 1024 * 1024)))).toEqual([['after', '{}']]);
});

// Bug: the reader lets most of the tree go while it parses, and loses its way in a page that is badly nested. It has to
// find what parse5 finds with the whole tree, on pages put together from pieces at random.
test('finds the same tags as a parser that keeps the whole page', () => {
  let seed = 1;
  const random = (count) => (seed = (seed * 48271) % 2147483647) % count;
  const names = ['a', 'b', 'p', 'div', 'strong', 'table', 'tr', 'td', 'ul', 'li', 'template', 'svg', 'select', 'button', 'h1', 'form', 'body', 'title'];
  const pieces = [
    () => `<${names[random(names.length)]}${random(4) ? '' : ' title="a > b"'}>`,
    () => `<${names[random(names.length)]}>`,
    () => `</${names[random(names.length)]}>`,
    () => `</${names[random(names.length)]}>`,
    () => ['text ', '\r\n', '\u{1f600}', '&amp;', '<!-- <b> -->', '<!-->', '<br>', '\0'][random(8)],
    () => `<img src="data:image/png;base64,${'A'.repeat(random(2) * 2100)}">`,
    () => live('s' + random(6), random(2) ? LONG : '{"n":1}', ['', ' title="1 > 0"', " data-x='y'"][random(3)]),
  ];
  const whole = (html) => {
    const all = [];
    const visit = (node) => {
      const attr = (name) => node.attrs?.find((each) => each.name === name)?.value;
      const at = node.sourceCodeLocation;
      if (node.nodeName === 'script' && attr('merge')) all.push([attr('merge'), html.slice(at.startTag.endOffset, at.endTag?.startOffset).replaceAll('\0', '\ufffd')]);
      (node.childNodes ?? []).forEach(visit);
    };
    visit(parse(html, { sourceCodeLocationInfo: true }));
    return all.sort();
  };
  let tags = 0;
  for (let i = 0; i < 1500; i++) {
    const html = (random(5) ? '<!doctype html><html><head>' : '') + Array.from({ length: 3 + random(25) }, () => pieces[random(pieces.length)]()).join('');
    const mine = liveTags(html, { includeDuplicates: true }).map(({ name, text }) => [name, text]).sort();
    const theirs = whole(html);
    if (JSON.stringify(mine) !== JSON.stringify(theirs)) throw new Error('another answer for ' + JSON.stringify(html));
    tags += mine.length;
  }
  expect(tags).toBeGreaterThan(1000);
});
