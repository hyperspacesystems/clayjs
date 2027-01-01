// Bundles the deck codec and its plain data (src/slides/) into one ES module for hyper-html-api,
// which reads and changes a deck for AI agents and scripts. Run it after a change to src/slides/.
import { build } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const target = resolve(process.argv[2] ?? join(ROOT, '../hyper-html-api'), 'src/codecs/deck.vendor.js');

await build({
  stdin: {
    contents: [
      "export { codec } from './src/slides/deck-codec.js';",
      "export { DeckRefused, deckData, deckPatch } from './src/slides/deck-data.js';",
      "export { findRegion, spliceRegion } from './src/live-room/region.js';",
    ].join('\n'),
    resolveDir: ROOT,
    sourcefile: 'deck-vendor.js',
  },
  outfile: target,
  absWorkingDir: ROOT,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  banner: { js: '// GENERATED, do not edit. Bundled from clayjs/src/slides/ with `npm run copy-to-hyper-html-api` in\n// clayjs. Edit the source there and run it again.\n' },
});
console.log(target);
