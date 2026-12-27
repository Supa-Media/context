/**
 * Bundles `preload/console.ts` into the one script Rust compiles in.
 *
 * The output is committed, so `cargo build` needs no Node. `--check` rebuilds it
 * and fails when the committed copy is not what the source makes.
 *
 * esbuild is the Electron app's. A package.json here would change the
 * repository's lockfile, and a lockfile change redeploys every service.
 */

import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { build } = createRequire(join(root, "../desktop/package.json"))("esbuild");
const outfile = join(root, "app/src/preload.generated.js");

const result = await build({
  absWorkingDir: root,
  entryPoints: ["preload/console.ts"],
  bundle: true,
  write: false,
  minify: true,
  legalComments: "none",
  format: "iife",
  platform: "browser",
  // The oldest WebKit the app runs in: macOS 12's.
  target: "safari15",
});
const built = `// Built by scripts/build-preload.mjs from preload/console.ts. Do not edit.\n${result.outputFiles[0].text}`;

if (process.argv.includes("--check")) {
  const committed = await readFile(outfile, "utf8").catch(() => "");
  if (committed !== built) {
    console.error("app/src/preload.generated.js is out of date. Run: node apps/desktop-tauri/scripts/build-preload.mjs");
    process.exit(1);
  }
} else {
  await writeFile(outfile, built);
  console.log(`preload: ${built.length} bytes`);
}
