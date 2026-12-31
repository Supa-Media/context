/** A site page's icons: the tab's and the Home Screen's, the same whether the app or the router draws the page. */

import { hashTitle } from "../cardHash";
import { publishedImages } from "../notePage/publishedImages";
import type { ResolvedWebsiteAddress } from "../websiteContract";

/** Only a picture supplied with this page may replace the workspace icon. */
export function pageFavicon(view: ResolvedWebsiteAddress | { kind: "off" } | undefined): string | null {
  if (view?.kind !== "page" || view.audience !== "public" || !view.favicon) return null;
  return publishedImages({ [view.favicon]: view.images?.[view.favicon] })[view.favicon] ?? null;
}

/**
 * An emoji as an SVG the browser draws in the tab.
 *
 * Escaped as XML and then percent-encoded, so nothing in the value can end the
 * `<text>` or the attribute the URL sits in. The server stores only a single
 * emoji; this does not rely on that.
 */
export function emojiFaviconHref(emoji: string): string {
  const text = emoji
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    `<text x="50" y="50" dy=".35em" text-anchor="middle" font-size="88">${text}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}`;
}

/** Use the public card endpoint, which checks the published page and version. */
export function pageIcon(
  page: ResolvedWebsiteAddress | { kind: "off" },
  handle: string | undefined,
  customDomain: boolean,
): string | null {
  if (page.kind !== "page" || page.audience !== "public" || !page.previewImage) return null;
  if (!customDomain && !handle) return null;
  const base = customDomain ? "/og/page.png" : `/og/w/@${encodeURIComponent(handle!)}.png`;
  const version = hashTitle(`image\n${page.previewImage}`);
  return `${base}?path=${encodeURIComponent(page.routePath)}&v=${version}`;
}
