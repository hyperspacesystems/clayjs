import { build as esbuild } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OWN = 'src/server/artifact/';
const ALSO = ['src/pack/form.js', 'src/artifact/joined.js'];

// A bundle of its own and not a part of core.cjs: a host asks artifactIn() about every page it stores, and a Worker
// would then read all of core.cjs, page and Yjs code included, at its start.
export async function buildServerArtifact(outdir = resolve(ROOT, 'dist/server')) {
  const inputs = new Set();
  for (const [format, name] of [['esm', 'artifact.mjs'], ['cjs', 'artifact.cjs']]) {
    const result = await esbuild({
      entryPoints: [resolve(ROOT, OWN, 'index.js')],
      outfile: join(outdir, name),
      absWorkingDir: ROOT,
      bundle: true,
      platform: 'neutral',
      format,
      target: 'es2022',
      metafile: true,
    });
    for (const file of Object.keys(result.metafile.inputs)) inputs.add(file);
  }
  const foreign = [...inputs].filter((file) => !file.startsWith(OWN) && !ALSO.includes(file));
  if (foreign.length) throw new Error(`the server artifact bundle has to stay on its own, and it includes ${foreign.join(', ')}`);
  return { inputs: inputs.size };
}
