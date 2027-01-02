/**
 * The shape of a share link's URL, built and read back in one place.
 *
 * ## Why this is in `packages/shared` rather than in the app
 *
 * Two places build this URL. The console builds it when somebody presses
 * Copy link; the gateway builds it when an agent asks for a link through
 * the gateway and gets one back rather than a token to assemble. A second
 * builder is a second opinion about what a share link looks like, and the one
 * that drifts is the one nobody pastes into a chat and notices.
 *
 * This package is the sanctioned way anything reaches both the app's bundle
 * (Metro is configured with `sharedPackages: ["@context/shared"]`) and the gateway.
 * `links.ts` beside this file is the same arrangement for the same reason.
 *
 * It is read back here too (`shareTokenFromSegment`), for the app's own page
 * and for the edge, which both run it over `shareSegment.fixtures.json`.
 */

/** Where a shared note lives. Must match `SHARE_PATH_PREFIX` in the console. */
const SHARE_ROUTE = "/s";

/**
 * The longest a readable slug may be. Bounded because it goes in a URL people
 * paste into chat clients that truncate, and because an unbounded prefix is an
 * unbounded thing to validate at the edge.
 */
const MAX_SHARE_SLUG = 60;

/**
 * A note's title as the readable half of a link — Notion's shape.
 *
 * `/s/<64 hex>` says nothing about what it points at, and a URL that says
 * nothing is one people paste without knowing what they are sending and open
 * without knowing what they are opening. `/s/Chapter-transition-<64 hex>` is
 * the same link with its subject in it.
 *
 * **The slug is decoration and the token is the capability**, which is the
 * property everything else here depends on: nothing looks the slug up, a
 * renamed note does not break a link already sent, and two links whose slugs
 * differ by a character are two different links only if their tokens differ.
 *
 * Latin alphanumerics only, joined by hyphens. Not a transliteration: a title
 * with no Latin letters yields `""` and the link is the bare token, which is
 * the honest outcome — a slug of percent-escapes is less readable than none,
 * and this feature is *only* about readability. Case is kept, because a title
 * is somebody's own words and lowercasing them reads as a machine's.
 */
function shareSlug(title) {
  if (typeof title !== "string") return "";
  return title
    .normalize("NFKD")
    // Anything that is not a Latin alphanumeric becomes a separator, including
    // the marks NFKD just split off — so "Chapter — transition" is two words
    // rather than two words and a stray dash.
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SHARE_SLUG)
    // Re-trimmed: the bound can cut mid-separator and leave a trailing hyphen,
    // which would make the slug run straight into the token's own separator
    // and the segment would stop parsing.
    .replace(/-+$/g, "");
}

/**
 * The path segment a link carries: `Chapter-transition-<64 hex>`, or the bare
 * token when there is no usable slug.
 *
 * One function, so the console and the viewer cannot build two shapes.
 */
function shareSegment(token, title) {
  const slug = shareSlug(title);
  return slug === "" ? token : `${slug}-${token}`;
}

/**
 * A link's token, whole: 64 lowercase hex characters for one made before 2027,
 * or `cst1.<workspace id>.<43 base64url characters>` since, which names the
 * object that holds it (`apps/mcp/src/workspaceStore/shareTokens.js`).
 */
const TOKEN = "[0-9a-f]{64}|cst1\\.[A-Za-z0-9_-]{1,64}\\.[A-Za-z0-9_-]{43}";
const WHOLE_TOKEN = new RegExp(`^(?:${TOKEN})$`);
const SEGMENT = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9-]*-)?(${TOKEN})$`);

/** Whether `value` is shaped like a token. Whether anything opens by it is the object's answer. */
const isShareToken = (value) => WHOLE_TOKEN.test(value);

/**
 * The token inside a segment, or `null`.
 *
 * Strict, so nothing a stranger types becomes a lookup: the token is read off
 * the end, and what precedes it is a slug and one hyphen. Anchoring rather than
 * searching is what makes it unambiguous: a title that happens to contain hex
 * is still just slug, and a dot is in no slug, so a newer token starts at the
 * only `cst1.` there can be.
 */
const shareTokenFromSegment = (segment) => SEGMENT.exec(segment)?.[1] ?? null;

module.exports = { SHARE_ROUTE, MAX_SHARE_SLUG, shareSlug, shareSegment, isShareToken, shareTokenFromSegment };
