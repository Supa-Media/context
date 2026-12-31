#!/usr/bin/env node
/**
 * Takes an optional app out of this checkout, as somebody building Context without it would: its package, the gateway's
 * folder for it, its line in the console's `package.json`, its tests in the console, and its registration files in the
 * console and the gateway: its lines in the console's go, and the gateway's become their plain versions. Its actions leave the Tex contract (`app-contracts.mjs`). A gateway test about the app stays and fails. `.github/workflows/without-app.yml` then installs, typechecks, exports the web app and opens it
 * (docs/decisions/app-and-console/app-removal.md).
 *
 *   node scripts/without-app.mjs projects     (refuses a checkout with unsaved changes)
 *   git checkout . && pnpm install            puts it back
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeContracts } from "./app-contracts.mjs";

const PLUGINS = "apps/mobile/features/console/plugins";
const CONSOLE = "apps/mobile/package.json";
/** Where the gateway registers apps. Each file has one plain version, since each keeps one list for every app. */
export const BINDINGS = "apps/mcp/src/apps/bindings";

export const REMOVALS = {
  projects: {
    package: "@context/projects",
    folders: ["packages/projects", "apps/mcp/src/projects", "apps/mobile/__tests__/apps/projects"],
    registers: { [`${PLUGINS}/bundledApps.ts`]: "./noApps", [`${PLUGINS}/bundledScreens.ts`]: "./noScreens" },
  },
};

/** A registration file without one app: the paragraphs that name its package go, and what they gave comes from the plain version. */
export const withoutLines = (source, name, plain) =>
  [...source.trimEnd().split("\n\n").filter(part => !part.includes(`"${name}/`)), `export * from "${plain}";`].join("\n\n") + "\n";

/** What changes under `root` when `app` goes. */
export function removeApp(root, app) {
  const removal = Object.hasOwn(REMOVALS, app) ? REMOVALS[app] : undefined;
  if (!removal) throw new TypeError(`No optional app called ${app}: ${Object.keys(REMOVALS).join(", ")}`);
  const manifest = JSON.parse(readFileSync(join(root, CONSOLE), "utf8"));
  if (!manifest.dependencies?.[removal.package]) throw new Error(`${CONSOLE} does not list ${removal.package}`);
  delete manifest.dependencies[removal.package];
  writeFileSync(join(root, CONSOLE), JSON.stringify(manifest, null, 2) + "\n");
  for (const [file, plain] of Object.entries(removal.registers)) writeFileSync(join(root, file), withoutLines(readFileSync(join(root, file), "utf8"), removal.package, plain));
  for (const file of readdirSync(join(root, BINDINGS))) writeFileSync(join(root, BINDINGS, file), 'export * from "../noApps.js";\n');
  for (const folder of removal.folders) rmSync(join(root, folder), { recursive: true });
  writeContracts(root);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) {
    console.error("This checkout has unsaved changes, and taking an app out deletes files. Commit or stash them first.");
    process.exit(1);
  }
  removeApp(root, process.argv[2] ?? "");
  console.log(`${process.argv[2]} is out. Next: pnpm install --no-frozen-lockfile`);
}
