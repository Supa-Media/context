#!/usr/bin/env node
/**
 * Build the live-mock look kit: `infra/embed-sandbox/src/kit.generated.js`.
 *
 *     node scripts/build-mock-kit.mjs           # write it
 *     node scripts/build-mock-kit.mjs --check   # exit 1 when it is stale
 *
 * Every mock is written into the sandbox with the kit ahead of it
 * (`infra/embed-sandbox/src/frame.js`), so a mock looks like Context because
 * it is drawn from Context's own design system, not from somebody's guess at
 * it (docs/decisions/app-and-console/live-mocks.md, "The look kit"):
 *
 *  - **Tokens, read from the app's source.** The app's palettes
 *    (`darkColors`, `lightColors`: every key), shadows, type scale (pointer
 *    and touch densities), radii, spacing and font stacks are imported from
 *    `apps/mobile/features/design/tokens/*` by bundling those modules with
 *    esbuild (`react-native` stubbed to its web branch) and evaluating them
 *    here. Nothing is copied by hand: change a token and this file changes.
 *  - **Fonts, the app's own files.** The `@font-face` rules are the app's
 *    `public/context-fonts.css` and `public/libron.css`, rewritten to the
 *    kit's paths; the woff2 files are the app's, carried base64 (the Worker
 *    has no other storage). Latin subsets only, and Libron's upright faces.
 *  - **Faces, the app's own pictures.** The Supa mark a person has before they
 *    choose a picture (`faces/faceLogo.ts`) and every bot avatar in
 *    `infra/embed-sandbox/kit/avatars/<handle>.webp`, served at `/kit/faces/`.
 *  - **Components, `infra/embed-sandbox/kit/`.** `components.css` draws the
 *    `.cx-*` classes from the token variables, with sizes read off the real
 *    components' StyleSheets; `context-ui.js` is `window.ContextUI`.
 *
 * `apps/mobile/__tests__/livePreview/mockKit.test.ts` fails when the tokens
 * and this file disagree, so a token change cannot ship without a rebuild.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, transform } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS = join(ROOT, "apps/mobile/features/design/tokens");
const PUBLIC = join(ROOT, "apps/mobile/public");
const KIT = join(ROOT, "infra/embed-sandbox/kit");
const OUT = join(ROOT, "infra/embed-sandbox/src/kit.generated.js");
const FACE_LOGO = join(ROOT, "apps/mobile/features/console/faces/faceLogo.ts");
const AVATARS = join(KIT, "avatars");
export const FACE_PATH = "/kit/faces/";
/** A bundled avatar's file name: the bot's handle, as `botKey` writes it, and `.webp`. */
const AVATAR_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.webp$/;
/** Avatars are drawn at 24 to 32 pixels: a 64 pixel webp is a few KB. A bigger file was not resized. */
export const AVATAR_MAX_BYTES = 12 * 1024;

/** The app's font stylesheets, and which of their faces the kit carries. */
const FONT_SHEETS = ["context-fonts.css", "libron.css"];
const FONT_FILES = /^(InstrumentSans-latin(-ext)?|JetBrainsMono-latin(-ext)?|Libron-(Regular|Bold))\.woff2$/;
export const FONT_PATH = "/kit/fonts/";

const RN_STUB = `export const Platform = { OS: "web", select: (o) => ("web" in o ? o.web : o.default) };
export const StyleSheet = { create: (s) => s, hairlineWidth: 1 };
export const Dimensions = { get: () => ({ width: 1440, height: 900, scale: 2, fontScale: 1 }) };
export const PixelRatio = { get: () => 2, roundToNearestPixel: (n) => n };`;

async function loadTokens() {
  const dir = mkdtempSync(join(tmpdir(), "mock-kit-"));
  try {
    const out = join(dir, "tokens.mjs");
    await build({
      stdin: {
        contents: [
          ...["colors", "phoneColors", "typography", "radii", "spacing", "shadows", "layout"].map((name) => `export * from ${JSON.stringify(join(TOKENS, name))};`),
          `export { FACE_LOGO_DARK, FACE_LOGO_LIGHT } from ${JSON.stringify(FACE_LOGO)};`,
        ].join("\n"),
        resolveDir: TOKENS,
        loader: "ts",
      },
      bundle: true,
      format: "esm",
      platform: "neutral",
      outfile: out,
      logLevel: "silent",
      plugins: [
        {
          name: "react-native-web-branch",
          setup(b) {
            b.onResolve({ filter: /^react-native$/ }, () => ({ path: "react-native", namespace: "rn-stub" }));
            b.onLoad({ filter: /.*/, namespace: "rn-stub" }, () => ({ contents: RN_STUB, loader: "js" }));
          },
        },
      ],
    });
    return await import(pathToFileURL(out).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const kebab = (name) => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([a-zA-Z])([0-9])/g, "$1-$2").toLowerCase();

function block(selector, vars) {
  return `${selector} {\n${Object.entries(vars).map(([name, value]) => `  --cx-${name}: ${value};`).join("\n")}\n}\n`;
}

/** The CSS custom properties, from the tokens as the app holds them. */
export function tokenCss(t) {
  const palette = (colors, shadows) => ({
    ...Object.fromEntries(Object.entries(colors).map(([key, value]) => [kebab(key), value])),
    ...Object.fromEntries(Object.entries(shadows).map(([key, value]) => [`shadow-${kebab(key)}`, value])),
  });
  const fixed = {
    "font-body": t.fonts.body,
    "font-display": t.fonts.display,
    "font-reading": t.fonts.reading,
    "font-mono": t.fonts.mono,
    ...Object.fromEntries(Object.entries(t.space).map(([key, value]) => [`space-${kebab(key)}`, `${value}px`])),
    ...Object.fromEntries(Object.entries(t.radii).map(([key, value]) => [`radius-${kebab(key)}`, `${value}px`])),
    ...Object.fromEntries(Object.entries(t.pointerType).map(([key, value]) => [`type-${kebab(key)}`, `${value}px`])),
  };
  const touch = Object.fromEntries(Object.entries(t.touchType).map(([key, value]) => [`type-${kebab(key)}`, `${value}px`]));
  const changed = (base, phone) => Object.fromEntries(Object.entries(phone).filter(([key, value]) => base[key] !== value).map(([key, value]) => [kebab(key), value]));
  return (
    block(":root", fixed) +
    // Dark is the default, as the frame's own <html> says unless the viewer's app is light.
    block(':root, [data-theme="dark"]', { ...palette(t.darkColors, t.darkShadows), scheme: "dark" }) +
    block('[data-theme="light"]', { ...palette(t.lightColors, t.lightShadows), scheme: "light" }) +
    // A phone (a viewport under the app's `layout.narrowBreakpoint`): the touch type scale and the phone palettes.
    `@media (max-width: ${t.layout.narrowBreakpoint - 1}px) {\n` +
    block(":root", touch) +
    block(':root, [data-theme="dark"]', changed(t.darkColors, t.darkPhoneColors)) +
    block('[data-theme="light"]', changed(t.lightColors, t.lightPhoneColors)) +
    "}\n"
  );
}

/** The app's @font-face rules for the carried faces, pointed at the kit's paths, and the files they name. */
function fontCss() {
  const files = new Map();
  let css = "";
  for (const sheet of FONT_SHEETS) {
    const text = readFileSync(join(PUBLIC, sheet), "utf8");
    for (const rule of text.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
      const url = /url\("\/([^"]+)"\)/.exec(rule);
      if (url === null || !FONT_FILES.test(url[1])) continue;
      files.set(url[1], readFileSync(join(PUBLIC, url[1])).toString("base64"));
      css += `${rule.replace(`url("/${url[1]}")`, `url("${FONT_PATH}${url[1]}")`)}\n`;
    }
  }
  return { css, files };
}

/**
 * The face pictures the kit carries, as base64 by file name: the Supa mark a person has before they choose a picture
 * (`faces/faceLogo.ts`, in the ink for a dark ground and for a light one), and every bot avatar in `kit/avatars/`,
 * named by handle. Same-origin static files, so a mock draws a face without reading anything from anywhere.
 */
function faceFiles(tokens) {
  const files = new Map();
  const png = (dataUrl) => {
    const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
    if (match === null) throw new Error("faceLogo.ts: the mark is not a PNG data URL");
    return match[1];
  };
  // "mark-<ink>.png": the ink that reads on a ground, as DEFAULT_FACE_GROUNDS names it.
  files.set("mark-dark.png", png(tokens.FACE_LOGO_DARK));
  files.set("mark-light.png", png(tokens.FACE_LOGO_LIGHT));
  const avatars = [];
  for (const name of existsSync(AVATARS) ? readdirSync(AVATARS).sort() : []) {
    if (name === "README.md") continue;
    const match = AVATAR_FILE.exec(name);
    if (match === null) throw new Error(`kit/avatars/${name}: name it <handle>.webp (lowercase, hyphens)`);
    const bytes = readFileSync(join(AVATARS, name));
    if (bytes.length > AVATAR_MAX_BYTES) throw new Error(`kit/avatars/${name}: ${bytes.length} bytes; resize it to 64 pixels first`);
    files.set(`avatars/${name}`, bytes.toString("base64"));
    avatars.push(match[1]);
  }
  return { files, avatars };
}

export async function buildKit() {
  const tokens = await loadTokens();
  const fonts = fontCss();
  const faces = faceFiles(tokens);
  const components = readFileSync(join(KIT, "components.css"), "utf8");
  const css = `/* Context look kit: the app's tokens, fonts and components (scripts/build-mock-kit.mjs). */\n${fonts.css}${tokenCss(tokens)}${components}`;
  const source = readFileSync(join(KIT, "context-ui.js"), "utf8");
  const tokenData = {
    dark: tokens.darkColors,
    light: tokens.lightColors,
    darkPhone: tokens.darkPhoneColors,
    lightPhone: tokens.lightPhoneColors,
    space: tokens.space,
    radii: tokens.radii,
    type: { pointer: tokens.pointerType, touch: tokens.touchType },
    fonts: tokens.fonts,
    faceGrounds: tokens.DEFAULT_FACE_GROUNDS,
  };
  const js = (await transform(`${source}\nwindow.ContextUI.tokens = ${JSON.stringify(tokenData)};\nwindow.ContextUI.avatars = ${JSON.stringify(faces.avatars)};\n`, { minify: true, target: "es2018", legalComments: "none" })).code;
  // Not minified: the token values stay exactly as the app writes them, which is what mockKit.test.ts compares.
  const minCss = css;
  const fontsOut = Object.fromEntries([...fonts.files.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const facesOut = Object.fromEntries([...faces.files.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const body = [
    "// GENERATED by scripts/build-mock-kit.mjs from apps/mobile/features/design/tokens, apps/mobile/public's fonts",
    "// and infra/embed-sandbox/kit. Do not edit; run `node scripts/build-mock-kit.mjs`.",
    "/* eslint-disable */",
    `export const KIT_CSS = ${JSON.stringify(minCss)};`,
    `export const KIT_JS = ${JSON.stringify(js)};`,
    `export const KIT_FONTS = ${JSON.stringify(fontsOut, null, 0)};`,
    `export const KIT_FACES = ${JSON.stringify(facesOut, null, 0)};`,
    "",
  ].join("\n");
  return { body, css: minCss, js, fonts: fontsOut, faces: facesOut, avatars: faces.avatars };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { body, css, js, fonts, faces, avatars } = await buildKit();
  const bytesOf = (files) => Object.values(files).reduce((sum, b64) => sum + Buffer.from(b64, "base64").length, 0);
  const summary = `kit: css ${(css.length / 1024).toFixed(1)} KB, js ${(js.length / 1024).toFixed(1)} KB, fonts ${(bytesOf(fonts) / 1024).toFixed(1)} KB (${Object.keys(fonts).length} files), faces ${(bytesOf(faces) / 1024).toFixed(1)} KB (${Object.keys(faces).length} files, avatars: ${avatars.join(", ") || "none"})`;
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(OUT, "utf8");
    } catch {
      current = "";
    }
    if (current !== body) {
      console.error(`${OUT} is stale: run node scripts/build-mock-kit.mjs`);
      process.exit(1);
    }
    console.log(`up to date; ${summary}`);
  } else {
    writeFileSync(OUT, body);
    console.log(`wrote ${OUT}; ${summary}`);
  }
}
