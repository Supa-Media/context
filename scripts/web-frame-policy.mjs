#!/usr/bin/env node
/**
 * Writes into an exported web app which addresses its page may frame
 * (docs/decisions/app-and-console/live-mocks.md, "The page names what it may frame").
 *
 *   node scripts/web-frame-policy.mjs apps/mobile/dist
 *
 * A `<meta>` in the page rather than a header of the router's: the live-mock sandbox's address is read from Cloudflare
 * when the app is built (`workers-dev-origin.mjs`), and it is that build which frames it. Written by the same job from
 * the same variable, the two cannot disagree, an offline copy of the page carries the rule too, and the address is
 * needed nowhere else. With no address the build draws no live mock, and the rule names none.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** What the app frames besides the sandbox: its own pages, sign-in's check, and the page runtime (`pageWire.ts`). */
export const FRAME_SOURCES = ["'self'", "https://challenges.cloudflare.com", "https://*.ctxlc.site/_page/"];

/** The sandbox's origin, or null for an address the app would not frame either (`sandboxOrigin` in `mockFrame/bridge.ts`). */
export function framedOrigin(configured) {
  if (typeof configured !== "string") return null;
  let url;
  try {
    url = new URL(configured);
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !local) return null;
  // One plain host: nothing in it may widen the rule or end the attribute.
  return /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/.test(url.origin) ? url.origin : null;
}

export function framePolicy(configured) {
  const origin = framedOrigin(configured);
  return `frame-src ${[...FRAME_SOURCES, ...(origin === null ? [] : [origin])].join(" ")}`;
}

const CHARSET = '<meta charset="utf-8" />';

/** `html` with the rule right after its charset, ahead of anything that could load. Throws rather than leave a page without it. */
export function withFramePolicy(html, configured) {
  if (html.split(CHARSET).length !== 2) throw new Error("web-frame-policy: the page has no single charset tag to follow");
  if (/http-equiv="Content-Security-Policy"/i.test(html)) throw new Error("web-frame-policy: the page already has a policy");
  return html.replace(CHARSET, () => `${CHARSET}\n    <meta http-equiv="Content-Security-Policy" content="${framePolicy(configured)}" />`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!process.argv[2]) throw new Error("usage: web-frame-policy.mjs <export directory>");
  const page = join(process.argv[2], "index.html");
  writeFileSync(page, withFramePolicy(readFileSync(page, "utf8"), process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN));
  console.log("web-frame-policy: written");
}
