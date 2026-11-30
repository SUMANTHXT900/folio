import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const expected = {
  "doccornernet_lean.ort":
    "732eb8d02d83cc63efb3f9467f01e0c458205a89b2547de3870bc6db1a80c8b3",
  "ort-wasm-simd-threaded.wasm":
    "8acb4d26fe0537379e83478e52b20e681035ca70a3eca45f2a147c19e1241f87",
  "ort-wasm-simd-threaded.mjs":
    "d6841aca121bba413020e1de9009c9e557cc8b424cc4b5d3ebfd8c5e0fec4fce",
};
for (const [name, digest] of Object.entries(expected)) {
  const data = await readFile(
    new URL(`../app/public/assets/scanic-ml/${name}`, import.meta.url),
  );
  if (createHash("sha256").update(data).digest("hex") !== digest)
    throw new Error(`Digest mismatch: ${name}`);
  console.log(`Verified ${name}`);
}
