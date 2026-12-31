/**
 * Every folder whose code is the gateway's: its own source, and each app package's `object/`, which runs inside the
 * workspace object there (`apps/mcp/src/apps/objectApps.js`). A guard over the gateway's source reads all of them, or an
 * app's code leaves the guard the day it moves into its package (SUPA-542).
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

export function gatewayFolders(rootDir = ROOT) {
  const packages = join(rootDir, "packages");
  const apps = existsSync(packages) ? readdirSync(packages).sort().map((name) => `packages/${name}/object`) : [];
  return ["apps/mcp/src", ...apps].filter((folder) => existsSync(join(rootDir, folder)));
}
