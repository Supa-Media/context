/**
 * Counting visits to hosted sites, per site and page (asked by Dev2, 2026-12-31).
 *
 * A finished page (`finishedPage.ts`) runs none of the app's analytics, so the count is made here, where the page is
 * sent: one Analytics Engine point per opening, holding the site's name, the page's address and which host it was opened
 * on. Nothing about who opened it: no address, no browser, no cookie, and nothing runs on the page. The control plane
 * reads the totals (`apps/convex/functions/lib/websites/siteVisits.ts`).
 *
 * Counted: a published page opened as a document, whoever draws it. Left out: a page fetched ahead and not yet looked at,
 * link previews and crawlers that say so, and anything that is not a browser opening a page. A bot that drives a real
 * browser is counted. Moving about inside a site the app draws opens no new document, so only its first page counts.
 */

import { isCrawler } from "./preview/crawlers";
import type { SitePageAsk } from "./sitePages";

export interface VisitCounter {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

/** A browser opening the page itself. Every current browser says so; a script fetching the address does not. */
function opens(request: Request): boolean {
  if (request.method !== "GET" || request.headers.get("Sec-Fetch-Mode") !== "navigate") return false;
  const ahead = `${request.headers.get("Sec-Purpose") ?? ""} ${request.headers.get("Purpose") ?? ""}`;
  return !/prefetch|prerender/i.test(ahead) && !isCrawler(request.headers.get("User-Agent"));
}

/** Never throws and never waits: a count must not cost anybody the page. */
export function countVisit(counter: VisitCounter | undefined, request: Request, ask: SitePageAsk, host: "platform" | "own"): void {
  if (counter === undefined || !opens(request)) return;
  try {
    const page = ask.routePath.replace(/\/index$/, "") || "/";
    counter.writeDataPoint({ indexes: [ask.handle], blobs: [page, host], doubles: [1] });
  } catch {
    // Uncounted.
  }
}
