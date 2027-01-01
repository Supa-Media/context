/**
 * A website's page, asked for as soon as its document arrives.
 *
 * The app asks `/_site/page` for the page it draws, but only once its whole
 * bundle has loaded and run, so a visitor waited for the bundle and then for
 * the page. This header has the browser ask at once, beside the bundle, and
 * the app's own request takes that answer instead of asking again.
 *
 * It names an address and nothing more: no word of the page is in the
 * document, and the answer is `/_site/page`'s own, judged when it is asked. The
 * page may be made private or published again while the bundle loads, so the
 * answer names the site's revision and the app asks again when the one it
 * watches differs (`siteAnswers.ts`).
 *
 * The browser pairs the two only when address and credentials mode are the
 * same: the address is spelled as `edgeAddressUrl` in the app spells it
 * (`apps/mobile/features/site/edgeAddress.ts`), and that fetch is
 * `same-origin`. A mismatch costs a second request and breaks nothing.
 */

import { SITE_PAGE_PATH, type SitePageAsk } from "./sitePages";

/** The address the app asks for this page at, from its own origin. */
export function pageAheadPath(ask: SitePageAsk): string {
  const query = new URLSearchParams({ handle: ask.handle, path: ask.routePath });
  if (ask.legacySlug !== null) query.set("legacy", ask.legacySlug);
  query.set("pictures", "linked");
  return `${SITE_PAGE_PATH}?${query.toString()}`;
}

/** `served` with the page's early request on it when it is a document; anything else untouched. */
export function withPageAhead(served: Response, ask: SitePageAsk): Response {
  if (served.status !== 200 || !(served.headers.get("Content-Type") ?? "").startsWith("text/html")) return served;
  const headers = new Headers(served.headers);
  headers.append("Link", `<${pageAheadPath(ask)}>; rel=preload; as=fetch; crossorigin=anonymous`);
  return new Response(served.body, { status: served.status, statusText: served.statusText, headers });
}
