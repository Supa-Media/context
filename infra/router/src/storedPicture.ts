/**
 * One stored picture of a published page, from where it is kept
 * (`docs/decisions/websites/picture-addresses.md`): the gateway reads it from
 * the workspace's own storage (`apps/mcp/src/http/sitePicture.js`). Where there
 * is no gateway to ask, or it cannot say, Convex is asked for that one picture.
 * Each of them judges the page again, as a stranger sees it, before it reads.
 */

import { MAX_SITE_PICTURE_BYTES } from "@context/shared/src/sitePictureAddress";
import type { SitePageAsk } from "./sitePages";

const GATEWAY_TIMEOUT_MS = 10_000;
const CONVEX_TIMEOUT_MS = 25_000;
/** On the gateway's 404: it is an answer, not a path it does not know. */
const ANSWERED = "Site-Picture";

/**
 * The answer holding its bytes, not read: a page's pictures are asked for
 * together and would not all fit in memory. `null` when the page shows no such
 * picture or it is not stored. Throws when nobody can say.
 */
export async function readStoredPicture(ask: SitePageAsk, leaf: string, convexOrigin: string, gateway: Fetcher | undefined): Promise<Response | null> {
  const named = { handle: ask.handle, routePath: ask.routePath, ...(ask.legacySlug === null ? {} : { legacySlug: ask.legacySlug }) };
  const post = (body: unknown, limitMs: number): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
  if (gateway !== undefined) {
    try {
      const answer = await gateway.fetch("https://gateway.invalid/site/picture", post({ ...named, leaf }, GATEWAY_TIMEOUT_MS));
      if (answer.ok && answer.headers.get("Content-Type")?.startsWith("image/")) return within(answer);
      await answer.body?.cancel();
      if (answer.status === 404 && answer.headers.get(ANSWERED) === "none") return null;
    } catch {
      // Convex is asked below.
    }
  }
  const answer = await fetch(`${convexOrigin}/site/page`, post({ ...named, picture: leaf }, CONVEX_TIMEOUT_MS));
  if (answer.status === 404) return null;
  // A Convex that does not know the question answers the page itself, as JSON.
  if (!answer.ok || answer.headers.get("Content-Type") !== "application/octet-stream") {
    await answer.body?.cancel();
    throw new Error(`HTTP ${answer.status}`);
  }
  return within(answer);
}

const within = (answer: Response) => (answer.body === null || Number(answer.headers.get("Content-Length") ?? 1) > MAX_SITE_PICTURE_BYTES ? null : answer);
