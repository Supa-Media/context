/**
 * Counting visits to hosted sites, per site and page (asked by Dev2, 2026-12-31).
 *
 * A finished page (`finishedPage.ts`) runs none of the app's analytics, so the count is made here, where the page is
 * sent: one Analytics Engine point per opening, holding the site, the page's address and which host it was opened on.
 * Nothing about who opened it: no address, no browser, no cookie, and nothing runs on the page. The control plane says
 * what the site is counted under, a hash of its workspace, so a name somebody gave up brings its next owner no counts
 * (`apps/convex/functions/lib/websites/siteVisits.ts`, which also reads the totals).
 *
 * Counted: a published page opened as a document, whoever draws it. Left out: a page fetched ahead, link previews and
 * crawlers that say so, our own screenshots, and anything that is not a browser opening a page. What that gets wrong is
 * in `docs/decisions/observability/site-visits.md`.
 */

import { isCrawler } from "./preview/crawlers";

export interface VisitCounter {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

/** What one visit is counted under, as `/site/revision` answers it: the site's key and the page's one address. */
export interface SiteVisit {
  site: string;
  page: string;
}

/** A browser opening the page itself. Every current browser says so; a script fetching the address does not. */
function opens(request: Request): boolean {
  if (request.method !== "GET" || request.headers.get("Sec-Fetch-Mode") !== "navigate") return false;
  const ahead = `${request.headers.get("Sec-Purpose") ?? ""} ${request.headers.get("Purpose") ?? ""}`;
  const browser = request.headers.get("User-Agent") ?? "";
  // `HeadlessChrome` is what our own screenshots are taken with (`infra/site-shots`).
  return !/prefetch|prerender/i.test(ahead) && !/headless/i.test(browser) && !isCrawler(browser);
}

/** `name` is the one it was opened by, for a list a person reads. Never throws and never waits: a count must not cost anybody the page. */
export function countVisit(counter: VisitCounter | undefined, request: Request, visit: SiteVisit | null, name: string, host: "platform" | "own"): void {
  if (counter === undefined || visit === null || !opens(request)) return;
  try {
    counter.writeDataPoint({ indexes: [visit.site], blobs: [visit.page, host, name], doubles: [1] });
  } catch {
    // Uncounted.
  }
}
