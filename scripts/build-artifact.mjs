import { build as esbuild } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const MAY_LOAD = /^src\/(?:artifact|live)\/|^src\/core\/page-format(?:-wire)?\.js$/;

// The script an HTML page made by Claude loads first. Such a page draws itself, so nothing that saves a page may get in.
export async function buildArtifact(outfile = resolve(ROOT, 'dist/artifact.js')) {
  const { metafile } = await esbuild({
    entryPoints: [resolve(ROOT, 'src/artifact/artifact.js')],
    outfile,
    absWorkingDir: ROOT,
    bundle: true,
    format: 'iife',
    minify: true,
    legalComments: 'none',
    target: ['es2020'],
    metafile: true,
    // The toast is larger than this whole script and few pages need it, so it is fetched from the same release.
    plugins: [{ name: 'fetched', setup: (build) => build.onResolve({ filter: /^\.\.\/ui\// }, ({ path }) => ({ path: path.replace('../', './src/'), external: true })) }],
    banner: { js: `/* clayjs ${version} artifact.js: https://clayjs.com */` },
  });
  const foreign = Object.keys(metafile.inputs).filter((file) => !MAY_LOAD.test(file));
  if (foreign.length) throw new Error(`artifact.js may not load ${foreign.join(', ')}`);
  return { inputs: Object.keys(metafile.inputs) };
}
