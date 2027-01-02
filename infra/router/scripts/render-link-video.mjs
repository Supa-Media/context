/**
 * Render `link-video/scene.cjs` into `src/og-less-chaos.mp4`, the short muted
 * loop a context.lc link previews with, and `src/og-less-chaos.png`, its first
 * frame, for the apps that play no video.
 *
 *   node scripts/render-link-video.mjs
 *
 * Needs `ffmpeg` with libx264 on the path; `CHROMIUM_PATH` names a browser other
 * than Playwright's own. Nothing is fetched: the wordmark's
 * face is the repository's one copy of Instrument Sans (see
 * `render-og-card.mjs`), and every frame is a pure function of its time.
 *
 * Apps keep a preview by its address. A changed picture needs a new address
 * (`LINK_VIDEO_PATH` and `LINK_STILL_PATH` in `src/preview/meta.ts`).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";
import scene from "../link-video/scene.cjs";

const FPS = 24;
const WIDTH = 1200;
const HEIGHT = 630;
const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../src");

function embeddedFontBase64() {
  const module = readFileSync(resolve(here, "../../../apps/convex/functions/lib/cardFont/instrumentSans.ts"), "utf8");
  const start = module.indexOf("INSTRUMENT_SANS_600_BASE64");
  const chunks = start === -1 ? [] : [...module.slice(start).matchAll(/"([A-Za-z0-9+/=]{16,})"/g)].map((m) => m[1]);
  if (chunks.length === 0) throw new Error("no Instrument Sans to draw the wordmark with");
  return chunks.join("");
}

const frames = mkdtempSync(join(tmpdir(), "link-video-"));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  // Drawn at 2x and brought down, so the brush edge is smooth.
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 });
  await page.setContent(scene.pageHtml(embeddedFontBase64()));
  const faces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((face) => face.status === "loaded").length;
  });
  if (faces !== 1) throw new Error("Instrument Sans did not load: the wordmark would be in a fallback face");
  for (let i = 0; i < scene.LOOP * FPS; i++) {
    await page.evaluate((svg) => (document.getElementById("scene").innerHTML = svg), scene.sceneSvg(i / FPS));
    await page.screenshot({ path: join(frames, `${String(i).padStart(4, "0")}.png`) });
  }
  const still = await sharp(readFileSync(join(frames, "0000.png")))
    .resize(WIDTH, HEIGHT, { kernel: "lanczos3" })
    .png({ palette: true, colours: 256, effort: 10 })
    .toBuffer();
  writeFileSync(join(src, "og-less-chaos.png"), still);
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-framerate", String(FPS), "-i", join(frames, "%04d.png"),
    // The matrix is named, or ffmpeg converts with 601 and the paper and the ink shift.
    "-vf", `scale=${WIDTH}:${HEIGHT}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`,
    "-c:v", "libx264", "-profile:v", "high", "-level", "4.0", "-preset", "veryslow", "-crf", "27",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    // The index goes first, so it plays before the whole file is in.
    "-movflags", "+faststart", "-an", join(src, "og-less-chaos.mp4"),
  ]);
  const bytes = readFileSync(join(src, "og-less-chaos.mp4")).byteLength;
  console.log(`wrote src/og-less-chaos.png (${still.byteLength} bytes) and .mp4 (${bytes} bytes)`);
} finally {
  await browser.close();
  rmSync(frames, { recursive: true, force: true });
}
