/**
 * @jest-environment node
 */
import { execFileSync } from 'node:child_process';

// Bug it catches: render-page.js or starters.html changed without `npm run build:share-image`,
// so Hyperclay Desktop vendors a stale render-page.classic.js and the panel's starters drift from their
// source, or the vectors copy drifts from the conformance package, while every other test stays green.
const check = (script) => execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' });

test('the generated share image files match their sources', () => {
  expect(() => check('scripts/build-share-image.mjs')).not.toThrow();
});

test('the vendored share image vectors match the conformance package', () => {
  expect(() => check('scripts/sync-share-image-vectors.mjs')).not.toThrow();
});
