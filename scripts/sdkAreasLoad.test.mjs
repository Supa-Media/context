// Nothing the Areas app draws loads before an area is opened. `BrowseDocument` asks it on every page whether the folder
// is one of its own, so one import too many there brings every folder page into the first load (224 files, when it
// happened). This follows the imports that load at once, from the slot the page asks. Run by SDK_CHECK.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CONSOLE = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/mobile/features/console");
const SLOT = join(CONSOLE, "files/folderPage/areasSlotHere.ts");
const fileOf = (path) => ["", ".ts", ".tsx"].map((end) => path + end).find((file) => /\.tsx?$/.test(file) && existsSync(file));

/** The files a file's own top-level imports bring, types aside. */
function brings(file) {
  const source = readFileSync(file, "utf8");
  return [...source.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;"']*?\sfrom\s+)?["'](\.[^"']+)["']/gm)]
    .map(([, spec]) => fileOf(join(dirname(file), spec))).filter(Boolean);
}

test("asking whether a folder is an area loads none of the pages that draw one", () => {
  const document = readFileSync(join(CONSOLE, "panes/browsePane/BrowseDocument.tsx"), "utf8");
  assert.match(document, /import \{ useAreasAppSlot \} from "\.\.\/\.\.\/files\/folderPage\/areasSlotHere";/);
  const seen = new Set([SLOT]);
  for (const file of seen) for (const next of brings(file)) seen.add(next);
  const names = [...seen].map((file) => file.slice(CONSOLE.length + 1));
  assert.ok(names.includes("files/folderPage/areas/app/AreasAppSlot.tsx"), "the slot was followed");
  const areas = names.filter((name) => name.startsWith("files/folderPage/areas/")).sort();
  assert.deepEqual(areas, ["app/AreasAppSlot.tsx", "app/flatSeats.ts", "rebuiltSwitch.ts", "seat.ts"].map((name) => `files/folderPage/areas/${name}`));
  const pages = names.filter((name) => /folderPage\/(?:bots|organization)\/|AreasPage|workspaceViews\.ts/.test(name));
  assert.deepEqual(pages, []);
});
