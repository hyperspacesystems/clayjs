import { build as esbuild } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FORM = 'src/pack/form.js';

// Only the form of a packed address. A host takes files out of a page and never puts any in, and it asks at every save.
export async function buildServerPack(outdir = resolve(ROOT, 'dist/server')) {
  for (const [format, name] of [['esm', 'pack.mjs'], ['cjs', 'pack.cjs']]) {
    const result = await esbuild({ entryPoints: [resolve(ROOT, FORM)], outfile: join(outdir, name), absWorkingDir: ROOT, bundle: true, platform: 'neutral', format, target: 'es2022', metafile: true });
    const foreign = Object.keys(result.metafile.inputs).filter((file) => file !== FORM);
    if (foreign.length) throw new Error(`the server pack bundle has to stay on its own, and it includes ${foreign.join(', ')}`);
  }
}
