/**
 * Tells IndexNow (Bing and the search tools that read it) which of
 * context.lc's pages a deploy added or changed. `deploy-router.yml` runs it:
 *
 *   node infra/router/scripts/indexnow.mjs snapshot <file>   before the deploy
 *   node infra/router/scripts/indexnow.mjs submit <file>     once it is live
 *
 * Production deploys many times a day and IndexNow asks for changed pages only,
 * so the sitemap's pages are read before and after, and only the differences
 * are sent. By hand, name the pages: `node …/indexnow.mjs / /guides`.
 * The key is public (`src/indexNow.ts`).
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ORIGIN = "https://context.lc";
export const KEY = "c570368c06e14de0a6153fa10b37e2a7";

/** What a page says: its words, tags and search data, without the build's script and style addresses. */
export function contentOf(body) {
  return body
    .replace(/<script(?![^>]*ld\+json)[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<link(?![^>]*canonical)[^>]*>/gi, "")
    .replace(/\snonce="[^"]*"/gi, "");
}

async function read(url, fetcher) {
  const response = await fetcher(url, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return await response.text();
}

/** Every sitemap page's fingerprint; `null` for one that could not be read, so it is never taken for a change. */
export async function snapshot(fetcher = fetch) {
  const urls = [...(await read(`${ORIGIN}/sitemap.xml`, fetcher)).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const pages = await Promise.all(
    urls.map(async (url) => {
      try {
        return [url, createHash("sha256").update(contentOf(await read(url, fetcher))).digest("hex")];
      } catch {
        return [url, null];
      }
    }),
  );
  return Object.fromEntries(pages);
}

/** The pages in `after` that are new, or that read differently from `before`. */
export function changedPages(before, after) {
  return Object.keys(after).filter((url) => after[url] !== null && before[url] !== null && before[url] !== after[url]);
}

export async function submit(urlList, fetcher = fetch) {
  const response = await fetcher("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(ORIGIN).host, key: KEY, keyLocation: `${ORIGIN}/${KEY}.txt`, urlList }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`IndexNow answered ${response.status} ${await response.text()}`);
  return response.status;
}

async function main([command, file, ...rest]) {
  if (command === "snapshot" && file) {
    const pages = await snapshot();
    writeFileSync(file, JSON.stringify(pages));
    console.log(`IndexNow: read ${Object.keys(pages).length} pages.`);
    return;
  }
  let urls;
  if (command === "submit" && file) {
    urls = changedPages(JSON.parse(readFileSync(file, "utf8")), await snapshot());
    if (urls.length === 0) return console.log("IndexNow: no page changed, nothing sent.");
  } else {
    const paths = [command, file, ...rest].filter((path) => path !== undefined);
    if (paths.length === 0 || paths.some((path) => !/^\/(?:[a-z0-9][a-z0-9/-]*)?$/.test(path))) throw new Error("Pass one or more paths, for example /guides");
    urls = [...new Set(paths)].map((path) => `${ORIGIN}${path}`);
  }
  const status = await submit(urls);
  console.log(`IndexNow: ${status} for ${urls.length} page(s):\n${urls.join("\n")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`IndexNow: ${error.message}`);
    process.exitCode = 1;
  });
}
