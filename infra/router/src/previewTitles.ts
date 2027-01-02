/**
 * What the gateway says a link's card is, for the preview routes in
 * `index.ts` (`apps/mcp/src/http/shareLinks.js`, from the workspace object
 * that holds the link). Every fetch here answers the frozen card's absence on
 * any failure, so a slow or broken upstream is one answer with "never linked".
 */

import { COVER_VERSION } from "./preview/meta";
import { isShareToken } from "@context/shared/src/shareLink";
import { shareCardOf, type ShareCard } from "./preview/shareCards";

/**
 * How long the gateway gets to answer before the card falls back.
 *
 * An unfurler waits a second or two and then shows nothing, so a slow lookup is
 * not worth having: a frozen card beats no card, and no card is what a timeout
 * upstream of us produces.
 */
export const SHARE_TITLE_TIMEOUT_MS = 1_500;

/**
 * One question about a share link, or `null` where nobody could be asked. POST, so that a token, a handle or a note's
 * path is never in an outbound address, and from there in a log.
 */
export async function askShare(gateway: Fetcher | undefined, route: string, body: object, limitMs: number): Promise<Response | null> {
  if (gateway === undefined) return null;
  return await gateway.fetch(`https://gateway.invalid${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
}

/**
 * A linked page's cover version, or `null` (`apps/convex/functions/lib/shares/pageCover.ts`).
 * Shape-checked, because it goes into a card address our own tags point at.
 */
export function coverOf(value: unknown): string | null {
  return typeof value === "string" && COVER_VERSION.test(value) ? value : null;
}

/**
 * The title, card and folder contents for a readable team link, or nothing.
 *
 * `[null, null, [], null, null]` on every failure — no gateway, a non-200, a body
 * that is not JSON, a timeout, a thrown fetch — and `previewForNote(null)`
 * renders GENERIC_PREVIEW byte for byte. So an unlinked note, a revoked link
 * and a gateway mid-deploy are one answer, which is what keeps the probe
 * to "which notes has the owner published a card for".
 *
 * The third element is **only ever a decoration on a card that already has a
 * title.** It is passed through untouched here and bounded inside
 * `previewForNote`, which is also where a falsy title short-circuits to the
 * frozen card — so a gateway that answered with children and no title
 * publishes nothing at all.
 */
export async function noteTitle(
  slug: string,
  path: string,
  gateway: Fetcher | undefined,
): Promise<[string | null, string | null, unknown[], string | null, ShareCard | null]> {
  try {
    const response = await askShare(gateway, "/share/note", { slug, path }, SHARE_TITLE_TIMEOUT_MS);
    if (!response?.ok) return [null, null, [], null, null];
    const body: unknown = await response.json();
    const title = (body as { title?: unknown } | null)?.title;
    const cardToken = (body as { cardToken?: unknown } | null)?.cardToken;
    const children = (body as { children?: unknown } | null)?.children;
    return [
      typeof title === "string" && title.trim() !== "" ? title : null,
      typeof cardToken === "string" && isShareToken(cardToken) ? cardToken : null,
      Array.isArray(children) ? children : [],
      coverOf((body as { cover?: unknown } | null)?.cover),
      shareCardOf((body as { card?: unknown } | null)?.card),
    ];
  } catch {
    return [null, null, [], null, null];
  }
}
