/**
 * Render `og-card.source.html` into `src/og-card.png`.
 *
 *   node scripts/render-og-card.mjs        # the Context card
 *   node scripts/render-og-card.mjs google # the Google connect guide Tex texts (1080x1080)
 *   node scripts/render-og-card.mjs gmail  # the card a Connect Gmail link shows
 *   node scripts/render-og-card.mjs connect-slack # any app in APPS: its Connect card
 *   node scripts/render-og-card.mjs invite # or vault, tex-page, group-page, approve-computer
 *
 * ## Why this file exists
 *
 * The source HTML used to carry a regeneration command in its comment —
 * headless Chrome for the screenshot, ImageMagick for the downsample and the
 * palette. Neither is installed in this repository's own development
 * environment, so the one instruction for keeping the picture and its source in
 * agreement could not be run by the people most likely to need it. A command
 * nobody can execute is how a source file and the artefact beside it drift into
 * saying different things, quietly, for as long as nobody looks.
 *
 * So the pipeline is a script, in the repository, using what the repository
 * already installs: Playwright's bundled Chromium and `sharp`.
 *
 * ## What it must keep true
 *
 *  - **1200x630.** `src/preview.ts` advertises those numbers in
 *    `og:image:width` and `og:image:height`, and `preview.test.ts` reads them
 *    back out of the PNG header. A card of another size is a card every
 *    unfurler lays out wrong.
 *  - **Rendered at 2x, downsampled.** Type at 1x on a 1200px card is soft;
 *    this is the same trade the old pipeline made.
 *  - **Quantised.** The bytes ship inside the Worker bundle, so a truecolour
 *    PNG is several times the size for no visible gain on a flat design.
 *
 * ## The font comes from the repository, and is checked for
 *
 * The source used to link Google Fonts, which made the picture depend on the
 * network: behind a TLS-proxying environment the stylesheet fails with
 * `ERR_CERT_AUTHORITY_INVALID`, the page silently falls back to the system
 * sans, and the screenshot succeeds. The card was regenerated that way once —
 * right layout, wrong letterforms, no error.
 *
 * So the face is injected from `apps/convex/functions/lib/cardFont/
 * instrumentSans.ts`, the one copy of Instrument Sans this repository holds and
 * the same bytes the *generated* card is drawn with. Nothing is fetched.
 *
 * **`document.fonts.check` is not the guard**, and that is worth stating
 * because it looks like one: with zero faces loaded it answered `true` for
 * `600 72px "Instrument Sans"` — it reports whether text *can* be rendered,
 * and a fallback can. `document.fonts.size` counts faces that actually loaded,
 * so that is what is asserted.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import { texPoseSvg } from "../../../packages/shared/src/texShared/ink/texPoses.cjs";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The cards this script draws. Tex's adds Libron, its landing's serif, read
 * from the app's own copy of the official web file — the same rule as the
 * Instrument Sans below: one copy in the repository, nothing fetched.
 */
/** The apps with a Connect card, each a logo in `og-art/apps/` (`preview/linkCards.ts` titles them). */
const APPS = ["airtable", "atlassian", "calendly", "clickup", "linear", "microsoft", "monday", "notion", "slack", "todoist"];
const LINKS = ["invite", "vault", "tex-page", "group-page", "approve-computer"];
const wordless = (source, hash, name) => ({ source, hash, output: `og-${name}.png`, libron: false, wordless: true });
const CARDS = {
  context: { source: "og-card.source.html", output: "og-card.png", libron: false },
  // A phone-shaped picture, not a card: texted beside a Google connect link.
  google: { source: "og-google-connect.source.html", output: "og-google-connect.png", libron: true, width: 1080, height: 1080 },
  gmail: { source: "og-connect-gmail.source.html", output: "og-connect-gmail.png", libron: false, wordless: true },
  ...Object.fromEntries(APPS.map((app) => [`connect-${app}`, wordless("og-connect-app.source.html", app, `connect-${app}`)])),
  ...Object.fromEntries(LINKS.map((link) => [link, wordless("og-link-cards.source.html", link, link)])),
};
const which = process.argv[2] ?? "context";
const card = CARDS[which];
if (card === undefined) throw new Error(`unknown card "${which}"; one of ${Object.keys(CARDS).join(", ")}`);
const source = resolve(here, "..", card.source);
const output = resolve(here, "../src", card.output);
const libron = resolve(here, "../../../apps/mobile/public/Libron-Regular.woff2");
const fontModule = resolve(
  here,
  "../../../apps/convex/functions/lib/cardFont/instrumentSans.ts",
);

/**
 * The embedded font, read out of its TypeScript module as text.
 *
 * A `.ts` file cannot be imported from a plain `.mjs` script without a loader,
 * and adding one to extract a string constant is more machinery than the job
 * deserves. Regexing it out is grubby and is the honest cost of there being
 * exactly one copy of these bytes in the repository rather than two — the
 * arrangement `infra/router/src/fonts/Onest.ttf` was deleted for.
 *
 * It throws rather than falling back, because the failure this whole script
 * exists to prevent is a card that renders in the wrong typeface without
 * complaining.
 */
function embeddedFontBase64() {
  const module = readFileSync(fontModule, "utf8");
  const start = module.indexOf("INSTRUMENT_SANS_600_BASE64");
  if (start === -1) throw new Error(`no font constant in ${fontModule}`);
  const chunks = [...module.slice(start).matchAll(/"([A-Za-z0-9+/=]{16,})"/g)].map(
    (m) => m[1],
  );
  if (chunks.length === 0) throw new Error(`font constant in ${fontModule} is empty`);
  return chunks.join("");
}

const WIDTH = card.width ?? 1200;
const HEIGHT = card.height ?? 630;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 2,
  });
  await page.goto(`file://${source}${card.hash === undefined ? "" : `#${card.hash}`}`, { waitUntil: "load" });
  // Tex is the shared figure, drawn here rather than copied into the source.
  for (const pose of ["waving", "reading"]) {
    const src = `data:image/svg+xml;base64,${Buffer.from(texPoseSvg(pose)).toString("base64")}`;
    await page.evaluate(([name, uri]) => document.querySelectorAll(`[data-pose="${name}"]`).forEach((img) => (img.src = uri)), [pose, src]);
  }
  // A picture that failed to load would otherwise ship as a gap.
  const missing = await page.evaluate(async () => {
    const shown = [...document.images].filter((img) => img.offsetParent !== null);
    await Promise.all(shown.map((img) => img.decode().catch(() => undefined)));
    return shown.filter((img) => img.naturalWidth === 0).length;
  });
  if (missing > 0) throw new Error(`${missing} picture(s) did not load`);

  await page.addStyleTag({
    content:
      `@font-face{font-family:"Instrument Sans";font-style:normal;` +
      `font-weight:600;src:url(data:font/ttf;base64,${embeddedFontBase64()}) format("truetype")}` +
      (card.libron
        ? `@font-face{font-family:"Libron";font-style:normal;font-weight:400;` +
          `src:url(data:font/woff2;base64,${readFileSync(libron).toString("base64")}) format("woff2")}`
        : ""),
  });
  await page.evaluate(() => document.fonts.ready);

  // Every injected face must have actually loaded — counted per family, so a
  // Libron that failed to decode cannot hide behind an Instrument Sans that
  // did. A wordless card loads no face at all. See the note above on why `document.fonts.check` is not the guard.
  const families = await page.evaluate(() =>
    [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family.replace(/"/g, "")),
  );
  const faces = families.length;
  for (const family of [...(card.wordless ? [] : ["Instrument Sans"]), ...(card.libron ? ["Libron"] : [])]) {
    if (!families.includes(family)) {
      throw new Error(`${family} did not load — the card would render in a fallback face`);
    }
  }
  const shot = await page.screenshot({ type: "png" });

  const png = await sharp(shot)
    .resize(WIDTH, HEIGHT, { fit: "fill", kernel: "lanczos3" })
    .png({ palette: true, colours: 256, effort: 10 })
    .toBuffer();

  /*
    The buffer is written as it is, never re-encoded through `toFile`. Handing
    the quantised bytes back to sharp reopens and re-compresses them with
    default options — the palette is thrown away and the file comes out roughly
    twice the size, which is the opposite of the reason it was quantised. It
    read as a harmless "write it out" line and cost 42KB in the Worker bundle.
  */
  writeFileSync(output, png);
  const { width, height } = await sharp(output).metadata();
  if (width !== WIDTH || height !== HEIGHT) {
    throw new Error(`wrote ${width}x${height}, expected ${WIDTH}x${HEIGHT}`);
  }
  console.log(
    `wrote src/${card.output} — ${WIDTH}x${HEIGHT}, ${png.byteLength} bytes, ${faces} face(s)`,
  );
} finally {
  await browser.close();
}
