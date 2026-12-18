// npm run watch -- --outdir <folder>: rebuilds ClayJS's chunks and bootstraps into <folder>
// whenever a file under src/ or entries/ changes, so a page that loads ClayJS from that
// folder can check what changed and run the new code (src/lib/runtime-swap.js). Run
// `npm run build` into the folder once first for the rest of a release (styles, bevel).
// Old chunks stay on disk while it runs: a tab on an earlier build still lazy imports them.
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chunkContext, emitBootstraps } from "./build-chunks.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const at = args.findIndex((arg) => arg === "--outdir" || arg.startsWith("--outdir="));
const given = at < 0 ? "dist" : args[at].startsWith("--outdir=") ? args[at].slice("--outdir=".length) : args[at + 1];
const outdir = path.resolve(root, given);
const chunks = await chunkContext({ root, outdir: path.join(outdir, "m") });

let running = null;
let again = false;
async function build() {
  if (running) {
    again = true;
    return;
  }
  const started = Date.now();
  running = chunks.rebuild()
    .then(({ manifest, satellites }) => emitBootstraps({ root, outdir, manifest, satellites }).then(() => manifest))
    .then((manifest) => console.log(`clayjs watch: built ${manifest.version} in ${Date.now() - started} ms`))
    .catch((err) => console.error("clayjs watch: build failed, the folder keeps the last good build:", err.message));
  await running;
  running = null;
  if (again) {
    again = false;
    build();
  }
}

let timer = null;
for (const dir of ["src", "entries"]) {
  watch(path.join(root, dir), { recursive: true }, (event, name) => {
    // The build reads the loader's tables once, when it starts.
    if (/(^|[\\/])(loader-logic|boot-imports)\.js$/.test(name ?? "")) {
      console.error(`clayjs watch: ${dir}/${name} changed; run npm run watch again to pick up the loader's tables`);
      process.exit(1);
    }
    clearTimeout(timer);
    timer = setTimeout(build, 50);
  });
}
await build();
console.log(`clayjs watch: watching src/ and entries/, writing ${outdir}`);
