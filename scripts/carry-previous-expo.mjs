#!/usr/bin/env node
/**
 * Before a production web deploy, copy the files the live site's previous
 * builds still name into this build's `dist/_expo/`, so a page cached from
 * before the deploy can still load its own code.
 *
 * Why (SUPA-272, 2026-12-22 17:20Z): right after a deploy, `context.lc/login`
 * came back from Cloudflare's cache naming the previous build's entry. The new
 * version had no such file, the router turned the miss into a 404
 * (`infra/router/src/expoCache.ts`), and the app drew a blank page for about a
 * minute. Every deploy renames the entry, and production deploys 16 to 20
 * times a day. A browser that kept the old page (a background tab, the service
 * worker's offline copy) hits the same 404 for longer.
 *
 * How: each build writes `expo-generations.json` at the site root, listing its
 * own `/_expo/` files and the generations it carried. This script reads the
 * live one, fetches every file of the newest `keep` generations that this
 * build doesn't already have, and writes the new list. With no list live yet
 * (the first run), it reads the live page and follows the `/_expo/` names in it
 * and in the chunks it reaches.
 *
 * Never fatal: a file that can't be fetched (404, the HTML shell, a network
 * error) is skipped and named in the log, and the build ships as built. The
 * old files are byte-for-byte what production served, and Workers Static
 * Assets uploads only hashes it doesn't hold, so a carried file costs no
 * upload. Turn it off with the repository variable WEB_CARRY_PREVIOUS=0.
 *
 *   node scripts/carry-previous-expo.mjs --dist apps/mobile/dist --origin https://context.lc [--keep 8]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** Written at the site root, outside `/_expo/`, so the router doesn't mark it immutable. */
export const MANIFEST = "expo-generations.json";
/** Previous generations carried by default: about half a day at 16 to 20 production deploys a day, so a page left open that long still finds its files. */
export const DEFAULT_KEEP = 8;
/** Pages read on a first run, when production has no manifest yet. */
const SEED_PAGES = ["/login", "/"];
/** A safe `/_expo/` file name: no `..`, no query, no odd characters. */
const SAFE = /^\/_expo\/static\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_.-]+)*\.(js|css|map)$/;
const NAMES = /\/?_expo\/static\/[A-Za-z0-9_./-]+?\.(?:js|css)(?![A-Za-z0-9_])/g;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_FILES = 400;

/** Every `/_expo/` file named in `text`, in order of first mention, each with a leading slash. */
export function expoNames(text) {
  const seen = new Set();
  for (const match of text.matchAll(NAMES)) {
    const name = match[0].startsWith("/") ? match[0] : `/${match[0]}`;
    if (SAFE.test(name) && !name.includes("..")) seen.add(name);
  }
  return [...seen];
}

/** This build's own `/_expo/` files, as site paths. */
function builtFiles(dist) {
  const root = join(dist, "_expo");
  if (!existsSync(root)) return [];
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(`/${relative(dist, full).split(sep).join("/")}`);
    }
  };
  walk(root);
  return out.sort();
}

async function get(fetchImpl, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { signal: controller.signal, headers: { "Cache-Control": "no-cache" } });
  } finally {
    clearTimeout(timer);
  }
}

function isHtml(response) {
  const type = response.headers.get("Content-Type") ?? "";
  return type.split(";", 1)[0].trim().toLowerCase() === "text/html";
}

/** The live manifest's generations, or null when there is none to read. */
async function liveGenerations(origin, fetchImpl) {
  try {
    const response = await get(fetchImpl, `${origin}/${MANIFEST}?at=${Date.now()}`);
    if (!response.ok || isHtml(response)) return null;
    const body = await response.json();
    if (!Array.isArray(body?.generations)) return null;
    return body.generations
      .filter((g) => g && Array.isArray(g.files))
      .map((g) => ({ at: typeof g.at === "string" ? g.at : null, files: g.files.filter((f) => typeof f === "string" && SAFE.test(f) && !f.includes("..")) }));
  } catch {
    return null;
  }
}

/**
 * Carry the newest `keep` previous generations into `dist`.
 * Returns { carried, failed } as site paths.
 */
export async function carryPreviousExpo({ dist, origin, keep = DEFAULT_KEEP, fetchImpl = fetch, log = console.log, now = () => new Date().toISOString() }) {
  const built = new Set(builtFiles(dist));
  const carried = [];
  const failed = [];
  const fetched = new Map(); // path → text, for following names on a first run

  const fetchOne = async (path) => {
    if (built.has(path) || fetched.has(path)) return true;
    if (fetched.size + failed.length >= MAX_FILES) return false;
    try {
      const response = await get(fetchImpl, `${origin}${path}`);
      if (response.status !== 200 || isHtml(response)) {
        void response.body?.cancel();
        failed.push(path);
        log(`carry: skipped ${path} (${response.status}${isHtml(response) ? ", the HTML shell" : ""})`);
        return false;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const target = join(dist, ...path.split("/").filter(Boolean));
      if (!target.startsWith(join(dist, "_expo") + sep)) {
        failed.push(path);
        return false;
      }
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
      fetched.set(path, path.endsWith(".js") ? bytes.toString("utf8") : "");
      carried.push(path);
      return true;
    } catch (error) {
      failed.push(path);
      log(`carry: skipped ${path} (${error instanceof Error ? error.message : String(error)})`);
      return false;
    }
  };

  let previous = await liveGenerations(origin, fetchImpl);
  if (previous === null) {
    // First run: no manifest live. Follow the names from the live pages.
    const queue = [];
    for (const page of SEED_PAGES) {
      try {
        const response = await get(fetchImpl, `${origin}${page}`);
        if (response.ok) queue.push(...expoNames(await response.text()));
      } catch (error) {
        log(`carry: could not read ${page} (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    const reached = new Set();
    while (queue.length > 0) {
      const path = queue.shift();
      if (reached.has(path)) continue;
      reached.add(path);
      if (built.has(path)) continue;
      if (await fetchOne(path)) for (const next of expoNames(fetched.get(path) ?? "")) if (!reached.has(next)) queue.push(next);
    }
    const files = [...reached].filter((p) => built.has(p) || fetched.has(p)).sort();
    previous = files.length > 0 ? [{ at: null, files }] : [];
  } else {
    previous = previous.slice(0, keep);
    const wanted = [...new Set(previous.flatMap((g) => g.files))];
    const results = await Promise.all(wanted.map((path) => fetchOne(path)));
    const ok = new Set(wanted.filter((_, i) => results[i]));
    previous = previous.map((g) => ({ ...g, files: g.files.filter((f) => ok.has(f)) }));
  }

  const generations = [{ at: now(), files: [...built].sort() }, ...previous.slice(0, keep)];
  writeFileSync(join(dist, MANIFEST), `${JSON.stringify({ generations }, null, 2)}\n`);
  log(`carry: ${carried.length} file(s) from ${previous.length} previous build(s) carried; ${failed.length} skipped`);
  return { carried, failed };
}

function arg(argv, name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2);
  const dist = arg(argv, "dist", null);
  const origin = arg(argv, "origin", null);
  if (!dist || !origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) {
    console.error("usage: carry-previous-expo.mjs --dist <dir> --origin https://host [--keep N]");
    process.exit(2);
  }
  const keep = Number(arg(argv, "keep", String(DEFAULT_KEEP)));
  await carryPreviousExpo({ dist, origin, keep: Number.isInteger(keep) && keep >= 0 ? keep : DEFAULT_KEEP });
}
