import { copyFileSync, existsSync, readFileSync } from "node:fs";

const SOURCE = new URL("../../malleabledocument/packages/conformance/vectors/share-image.json", import.meta.url);
const TARGET = new URL("../tests/fixtures/share-image/vectors.json", import.meta.url);
const check = process.argv.includes("--check");

if (!existsSync(SOURCE)) {
  process.stderr.write("sync-share-image-vectors: no malleabledocument checkout next to clayjs, so there is nothing to compare against\n");
  process.exit(check ? 0 : 1);
}
if (check) {
  if (!existsSync(TARGET) || !readFileSync(SOURCE).equals(readFileSync(TARGET))) {
    process.stderr.write("sync-share-image-vectors: tests/fixtures/share-image/vectors.json differs from the conformance package; run npm run sync:share-vectors\n");
    process.exit(1);
  }
  process.exit(0);
}
copyFileSync(SOURCE, TARGET);
process.stdout.write("sync-share-image-vectors: copied vectors/share-image.json\n");
