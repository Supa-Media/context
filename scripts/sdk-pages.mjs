/**
 * Pages draw through `<Page>` (`packages/sdk/page.tsx`), which waits for everything a page needs. A page that decides
 * for itself what to draw while something is missing is how lists came to be drawn three times over, so a loading state
 * written by hand is counted here, file by file, and a file's count only goes down.
 *
 *   node scripts/sdk-pages.mjs            check
 *   node scripts/sdk-pages.mjs --write    lower the counts after moving a page (never raises one)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

const { APP_SCREENS } = createRequire(import.meta.url)("./app-screens.cjs");
export const baseline = "scripts/sdk-pages.json";
const ROOTS = ["apps/mobile/features/console", ...APP_SCREENS];
const BY_HAND = [/\buseDetailsHold\(/g, /<Loading(?:Group)?\b/g, /\b(?:kind|state|status) [!=]== "(?:loading|pending)"/g];

/** How many loading states this source writes by hand. */
export function loadingByHand(source) {
  // Comments talk about them; only code draws them.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  return BY_HAND.reduce((sum, pattern) => sum + (code.match(pattern)?.length ?? 0), 0);
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((each) => {
    const path = join(dir, each.name);
    if (each.isDirectory()) return each.name === "node_modules" || each.name === "__tests__" || each.name === "tests" ? [] : files(path);
    return /\.tsx?$/.test(each.name) && !each.name.endsWith(".d.ts") ? [path] : [];
  });
}

export function counted() {
  return Object.fromEntries(ROOTS.flatMap(files).sort().map((path) => [path, loadingByHand(readFileSync(path, "utf8"))]).filter(([, count]) => count > 0));
}

/** The counts kept, under the new path of a file that moved with its name: its loading states are not new ones. */
function moved(now, kept) {
  const gone = Object.keys(kept).filter((path) => !(path in now) && !existsSync(path));
  const names = new Map();
  for (const path of Object.keys(now)) {
    if (path in kept) continue;
    const at = gone.findIndex((was) => basename(was) === basename(path));
    if (at >= 0) names.set(gone.splice(at, 1)[0], path);
  }
  return Object.fromEntries(Object.entries(kept).map(([path, count]) => [names.get(path) ?? path, count]));
}

/** What is wrong with `now` against the counts kept: a file over its count, or one that got lower without the list saying so. */
export function problems(now, before) {
  const kept = moved(now, before);
  return [...new Set([...Object.keys(now), ...Object.keys(kept)])].sort().flatMap((path) => {
    const [is, was] = [now[path] ?? 0, kept[path] ?? 0];
    if (is > was) return [`${path}: ${is - was} new loading state${is - was === 1 ? "" : "s"} written by hand. Say what the page needs and draw it with <Page> from @context/sdk/page.`];
    return is < was ? [`${path}: fewer than listed. Run node scripts/sdk-pages.mjs --write.`] : [];
  });
}

/** The counts after a page has moved: lower ones taken, higher ones left as they were, so writing can't let one in. */
export const lowered = (now, kept) => Object.fromEntries(Object.entries(moved(now, kept)).map(([path, was]) => [path, Math.min(was, now[path] ?? 0)]).filter(([, count]) => count > 0));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const now = counted();
  if (process.argv.includes("--write")) writeFileSync(baseline, JSON.stringify(existsSync(baseline) ? lowered(now, JSON.parse(readFileSync(baseline, "utf8"))) : now, null, 2) + "\n");
  const wrong = problems(now, JSON.parse(readFileSync(baseline, "utf8")));
  for (const each of wrong) console.error(each);
  if (wrong.length > 0) process.exit(1);
  console.log(`sdk-pages: ${Object.values(now).reduce((a, b) => a + b, 0)} loading states still written by hand, in ${Object.keys(now).length} files.`);
}
