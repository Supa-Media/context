#!/usr/bin/env node
/**
 * Stops the app getting slower before a merge (Seyi, 2026-12-25: "we need to see what we can add in pnpm check that
 * catches code smells and speed anti patterns"). `pnpm check` runs it. What each rule costs a person, and what to write
 * instead: docs/design/instant-screens.md.
 *
 * 1. Slow patterns (scripts/lib/speed-patterns.mjs), in the app and, for the two about waiting, the gateway. No file may
 *    hold more of a kind than scripts/app-speed-limits.json allows; a file not in it may hold none. `--update`
 *    writes lower counts and refuses higher ones; a limit raised by hand passes, so a reviewer looks at that file. One that has to stay says why on its line or the
 *    line above: `// speed: in order, <why>`.
 * 2. Code loaded at launch (scripts/lib/launch-code.mjs): a limit on its size, and no library that isn't in it already.
 *    `--update` never raises either. Raising one is an edit to the file, for a reviewer to see.
 *
 * It reads source and times nothing, so it can't say a screen is fast. Real times: Actions, App load times
 * (docs/decisions/observability/app-timings.md); the real download: scripts/web-first-load-budget.mjs, on main.
 *
 *   node scripts/check-app-speed.mjs [--update]
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchCode } from "./lib/launch-code.mjs";
import { findSlow, KINDS, RULES } from "./lib/speed-patterns.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LIMITS = "scripts/app-speed-limits.json";
const GUIDE = "docs/design/instant-screens.md";
/** Where to look, and which kinds count there. The gateway draws nothing. */
const PLACES = [
  { dir: "apps/mobile/features", kinds: KINDS },
  { dir: "apps/mobile/app", kinds: KINDS },
  { dir: "apps/mcp/src", kinds: ["serial", "waterfall"] },
];
const SKIP_DIR = new Set(["node_modules", "dist", "build", "test", "tests", "__tests__", "e2e", "fake", "fixtures", "_generated"]);
const SKIP_FILE = /\.(?:test|spec|shots)\.|\.generated\.|\.d\.ts$|[Ff]ixtures?\./;

function sources(root, dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((each) => {
    const path = `${dir}/${each.name}`;
    if (each.isDirectory()) return SKIP_DIR.has(each.name) ? [] : sources(root, path);
    return /\.(?:tsx?|m?js)$/.test(each.name) && !SKIP_FILE.test(each.name) ? [path] : [];
  });
}

/** `{ path: [{ kind, line }] }` for every file holding a slow pattern. */
export function survey(root = ROOT) {
  const found = {};
  for (const { dir, kinds } of PLACES) {
    for (const path of sources(root, dir)) {
      const slow = findSlow(readFileSync(join(root, path), "utf8"), path).filter((each) => kinds.includes(each.kind));
      if (slow.length > 0) found[path] = slow;
    }
  }
  return found;
}

const count = (slow, kind) => (slow ?? []).filter((each) => each.kind === kind).length;

/** What is over its limit, in words, and whether any limit could come down. */
export function judge({ found, launch, limits }) {
  const over = [];
  let lower = false;
  for (const path of new Set([...Object.keys(found), ...Object.keys(limits.patterns)])) {
    for (const kind of KINDS) {
      const has = count(found[path], kind);
      const may = limits.patterns[path]?.[kind] ?? 0;
      if (has < may) lower = true;
      if (has <= may) continue;
      const at = found[path].filter((each) => each.kind === kind).map((each) => each.line).join(", ");
      over.push(`${path}: ${kind} ${has}, ${may} allowed (line ${at}).\n  It ${RULES[kind]}.`);
    }
  }
  const { limit, libraries } = limits.launch;
  if (launch.size > limit) {
    over.push(
      `Launch code: ${launch.size} characters, ${launch.size - limit} over the limit of ${limit}.\n` +
        "  Every visit loads this before the first screen. Load what the first screen doesn't show with lazyView (apps/mobile/features/app/lazyView.tsx).",
    );
  }
  const added = launch.libraries.filter((name) => !libraries.includes(name));
  if (added.length > 0) over.push(`Launch code: ${added.join(", ")} now loads before the first screen.\n  Import it from a view loaded with lazyView, or with import() where it is used.`);
  if (libraries.some((name) => !launch.libraries.includes(name))) lower = true;
  return { over, lower };
}

/** The limits brought down to what is there now; nothing goes up. */
export function lowered({ found, launch, limits }) {
  const patterns = {};
  for (const path of Object.keys(limits.patterns).sort()) {
    const kinds = KINDS.map((kind) => [kind, Math.min(count(found[path], kind), limits.patterns[path][kind] ?? 0)]).filter(([, n]) => n > 0);
    if (kinds.length > 0) patterns[path] = Object.fromEntries(kinds);
  }
  return { launch: { limit: limits.launch.limit, libraries: limits.launch.libraries.filter((name) => launch.libraries.includes(name)) }, patterns };
}

/** One line to a file, so two pull requests that lower different files don't conflict. */
export function format({ launch, patterns }) {
  const rows = Object.entries(patterns).map(([path, kinds]) => `    ${JSON.stringify(path)}: ${JSON.stringify(kinds)}`);
  return `{\n  "launch": ${JSON.stringify(launch)},\n  "patterns": {${rows.length > 0 ? `\n${rows.join(",\n")}\n  ` : ""}}\n}\n`;
}

export function run(root = ROOT, update = false) {
  const now = { found: survey(root), launch: launchCode(root), limits: JSON.parse(readFileSync(join(root, LIMITS), "utf8")) };
  const { over, lower } = judge(now);
  if (over.length > 0) return { ok: false, words: `${over.join("\n")}\nHow to write it instead, and how to keep one that has to stay: ${GUIDE}` };
  if (update) writeFileSync(join(root, LIMITS), format(lowered(now)));
  const totals = KINDS.map((kind) => `${kind} ${Object.values(now.found).reduce((sum, slow) => sum + count(slow, kind), 0)}`).join(", ");
  const words = `app speed: launch code ${now.launch.size} of ${now.limits.launch.limit} characters, ${now.launch.libraries.length} libraries; old slow patterns: ${totals}`;
  return { ok: true, words: lower && !update ? `${words}\nSome limits can come down: node scripts/check-app-speed.mjs --update` : words };
}

// A checkout reached through a link still runs it: `argv` keeps the link and `import.meta.url` does not.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const { ok, words } = run(ROOT, process.argv.includes("--update"));
  console[ok ? "log" : "error"](words);
  process.exit(ok ? 0 : 1);
}
