#!/usr/bin/env node
/**
 * Takes an optional app out of this checkout, as somebody building Context without it would: its package, the gateway's
 * folder for it, its line in the console's `package.json`, its tests in the console, and its registration files in the
 * console and the gateway: its lines in them go, and a file with no other app in it becomes its plain version. Its actions leave the Tex contract (`app-contracts.mjs`). A gateway test about the app stays and fails. `.github/workflows/without-app.yml` then installs, typechecks, exports the web app and opens it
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
const FOLDER_PAGE = "apps/mobile/features/console/files/folderPage";
const ORG_DOORS = "apps/mobile/features/console/appDoors/organization";
const FIXTURES = "apps/mobile/features/e2e";
/** Where the gateway registers apps. Every file there has a plain version in `noApps.js`. */
export const BINDINGS = "apps/mcp/src/apps/bindings";

/**
 * What goes with each app. `registers`: a file that lists every app, and keeps the others' lines. `handedOver`: a file that
 * is one app's alone, naming what the console takes from it, so the whole file becomes its plain version.
 */
export const REMOVALS = {
  areas: {
    package: "@context/areas",
    folders: ["packages/areas", "apps/mcp/src/areas", `${FOLDER_PAGE}/areas`, `${FIXTURES}/areas`, "apps/mobile/__tests__/apps/areas",
      // This Organization test uses the Areas chart metrics fixture.
      "apps/mobile/__tests__/apps/organization/orgAppAreasRoot.test.ts"],
    registers: { [`${PLUGINS}/bundledApps.ts`]: "./noApps" },
    handedOver: {
      [`${FOLDER_PAGE}/areasHere.ts`]: "./noAreas", [`${FOLDER_PAGE}/areaChartHere.ts`]: "./noAreas", [`${FOLDER_PAGE}/areaChoicesHere.ts`]: "./noAreas",
      [`${FOLDER_PAGE}/areaPreloadHere.ts`]: "./noAreas", [`${FOLDER_PAGE}/areasSlotHere.ts`]: "./noAreas",
      [`${FOLDER_PAGE}/AreasPage.tsx`]: "./noAreasPage", [`${FIXTURES}/areaPieces.ts`]: "./noAreaPieces",
    },
  },
  organization: {
    package: "@context/organization",
    folders: ["packages/organization", "apps/mcp/src/organization", "apps/mobile/features/console/appHosts/organization",
      `${FIXTURES}/organization`, "apps/mobile/__tests__/apps/organization"],
    registers: { [`${PLUGINS}/bundledApps.ts`]: "./noApps" },
    handedOver: {
      ...Object.fromEntries(["address", "draft", "entries", "folder", "opened", "people", "seatFields", "seats", "settings", "workspace"]
        .map(door => [`${ORG_DOORS}/${door}.ts`, "../noOrganization"])),
      [`${FIXTURES}/organizationPieces.ts`]: "./noOrganizationPieces",
    },
  },
  projects: {
    package: "@context/projects",
    folders: ["packages/projects", "apps/mcp/src/projects", "apps/mobile/__tests__/apps/projects"],
    registers: { [`${PLUGINS}/bundledApps.ts`]: "./noApps", [`${PLUGINS}/bundledScreens.ts`]: "./noScreens" },
    handedOver: {},
  },
};

/** A registration file without one app: the paragraphs that name its package go, and what they gave comes from the plain version. */
export const withoutLines = (source, name, plain) =>
  [...source.trimEnd().split("\n\n").filter(part => !part.includes(`"${name}/`)), `export * from "${plain}";`].join("\n\n") + "\n";

const NO_APPS = 'export * from "../noApps.js";\n';
/** What a line starts: a statement at the edge, or an entry of the exported list two spaces in. The lines after it, closers included, are its own. */
const partsAt = (lines, starts) => {
  const parts = [];
  let above = [];
  for (const line of lines) {
    if (starts.test(line)) parts.push([...above.splice(0), line]);
    else if (/^\s*(\/\/|$)/.test(line) && !/^ {4}/.test(line)) above.push(line);
    else parts.at(-1).push(...above.splice(0), line);
  }
  return parts;
};
const code = (lines) => lines.map((line) => line.replace(/\/\/.*$/, "")).join("\n");

/**
 * A gateway registration without `app`: its imports go, then what was built from them, then its entries in the exported
 * list. An entry is found by its line, so a file that registers two apps gives each its own line. The plain version where
 * nothing else is registered, and the file as it is where `app` isn't.
 */
export function bindingWithout(source, app) {
  const from = new RegExp(`from "(?:\\.\\./)+(?:packages/)?${app}/`);
  if (!from.test(source)) return source;
  const lost = [];
  const lostIn = (text) => lost.some((name) => new RegExp(`(?<![\\w.$])${name}\\b`).test(text));
  const kept = [];
  for (const part of partsAt(source.trimEnd().split("\n"), /^(import|const|export) /)) {
    const text = code(part);
    if (text.trim().startsWith("import ")) {
      if (from.test(text)) lost.push(...text.slice(0, text.indexOf(" from ")).replace(/\w+ as /g, "").match(/[\w$]+/g).filter((word) => word !== "import"));
      else kept.push(part);
    } else if (!lostIn(text)) kept.push(part);
    else if (text.trim().startsWith("const ")) lost.push(text.match(/const ([\w$]+)/)[1]);
    else {
      const opens = part.findIndex((line) => line.startsWith("export "));
      const entries = partsAt(part.slice(opens + 1, -1), /^ {2}[^\s/)}\]]/).filter((entry) => !lostIn(code(entry)));
      if (entries.length === 0) return NO_APPS;
      kept.push([...part.slice(0, opens + 1), ...entries.flat(), part.at(-1)]);
    }
  }
  return kept.flat().join("\n") + "\n";
}

/** What changes under `root` when `app` goes. */
export function removeApp(root, app) {
  const removal = Object.hasOwn(REMOVALS, app) ? REMOVALS[app] : undefined;
  if (!removal) throw new TypeError(`No optional app called ${app}: ${Object.keys(REMOVALS).join(", ")}`);
  const manifest = JSON.parse(readFileSync(join(root, CONSOLE), "utf8"));
  if (!manifest.dependencies?.[removal.package]) throw new Error(`${CONSOLE} does not list ${removal.package}`);
  delete manifest.dependencies[removal.package];
  writeFileSync(join(root, CONSOLE), JSON.stringify(manifest, null, 2) + "\n");
  for (const [file, plain] of Object.entries(removal.registers)) writeFileSync(join(root, file), withoutLines(readFileSync(join(root, file), "utf8"), removal.package, plain));
  for (const [file, plain] of Object.entries(removal.handedOver)) writeFileSync(join(root, file), `export * from "${plain}";\n`);
  for (const file of readdirSync(join(root, BINDINGS))) writeFileSync(join(root, BINDINGS, file), bindingWithout(readFileSync(join(root, BINDINGS, file), "utf8"), app));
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
