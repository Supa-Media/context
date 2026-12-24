/**
 * Draw the shared links' pictures into `src/og-share-<name>.png`.
 *
 *   node scripts/render-share-cards.mjs
 *
 * They come from `apps/convex/functions/lib/cardArt.ts`, which holds the
 * design. 1200x630, quantised because the bytes ship inside the Worker.
 */

import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import sharp from "sharp";

const here = dirname(fileURLToPath(import.meta.url));
const bundle = async (entry) => {
  const { outputFiles } = await build({ entryPoints: [resolve(here, entry)], bundle: true, write: false, format: "esm", platform: "node" });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
};
const { shareCardSvg } = await bundle("../../../apps/convex/functions/lib/cardArt.ts");
const { SHARE_CARDS } = await bundle("../src/preview/shareCards.ts");

for (const name of SHARE_CARDS) {
  const png = await sharp(Buffer.from(shareCardSvg(name)), { density: 144 }).resize(1200, 630).png({ palette: true, colours: 64, effort: 10 }).toBuffer();
  writeFileSync(resolve(here, `../src/og-share-${name}.png`), png);
  console.log(`${name} ${png.length}`);
}
