/**
 * Core preview metadata: the frozen generic card, the marketing routes that
 * get anything else, and the HTML renderer.
 *
 * Split out of `../preview.ts`; see that file's docblock for why nothing here
 * ever fetches a workspace.
 */

import { AGENT_SENTENCE, MCP_ENDPOINT } from "../agentFront";
import { faqJsonLd, FREE_ACCOUNT_SENTENCE, HOME_FAQ } from "../faq";

/** Canonical origin. Every absolute URL a preview emits is built from this. */
export const ORIGIN = "https://context.lc";

/** The product name, as generic previews title themselves. */
export const SITE_NAME = "Context";

/**
 * The name search results show above the title, in `og:site_name` and the
 * home page's WebSite structured data. "Context" alone is too common a word
 * for Google to accept as a site name, and when it rejects one it prints the
 * bare domain instead, so this is the name the product already signs with.
 */
export const BRAND_NAME = "Context.LC";

/** The homepage's title and description: the crawler's card and the app shell's head say the same. */
export const HOME_TITLE = "Context.LC — Less chaos. Finally, everyone’s on the same page.";
/** It names the MCP endpoint outright: an assistant asked "can you connect to context.lc" reads this first. */
export const HOME_DESCRIPTION =
  "Shared memory for your team and every AI you use, in Markdown notes you own. " +
  `MCP server: ${MCP_ENDPOINT}. Sign in with OAuth from ChatGPT, Claude or Cursor.`;

/**
 * The home page's structured data: Google reads `WebSite` for the site name
 * over the result and `Organization.logo` as a brand image. `SoftwareApplication`
 * says what the product is and that an account costs nothing; `FAQPage` is the
 * questions the page shows, word for word (`../faq.ts`). Constant JSON, never
 * interpolated, so there is nothing to escape but `<` (a `</script>` in a
 * future edit would otherwise close the block).
 */
export const HOME_STRUCTURED_DATA = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${ORIGIN}/#website`,
      name: BRAND_NAME,
      alternateName: [SITE_NAME, "context.lc"],
      url: `${ORIGIN}/`,
      publisher: { "@id": `${ORIGIN}/#organization` },
    },
    {
      "@type": "Organization",
      "@id": `${ORIGIN}/#organization`,
      name: BRAND_NAME,
      url: `${ORIGIN}/`,
      logo: `${ORIGIN}/favicon-192.png`,
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${ORIGIN}/#software`,
      name: BRAND_NAME,
      url: `${ORIGIN}/`,
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Web",
      description:
        "Shared Markdown notes for people, groups, and the AI tools they use. " +
        `An agent connects at ${MCP_ENDPOINT} and signs in with OAuth.`,
      publisher: { "@id": `${ORIGIN}/#organization` },
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
        description: FREE_ACCOUNT_SENTENCE,
      },
    },
    faqJsonLd(HOME_FAQ, `${ORIGIN}/#faq`),
  ],
}).replace(/</g, "\\u003c");

/**
 * The homepage's JSON-LD as one element. The crawler card carries it, and so
 * does the app shell at `/` (`injectHomeHead` in `../homeSite.ts`), so a search
 * engine that renders the SPA reads the same facts as one that gets the card.
 * A data block, never run, so the shell's `script-src` does not apply to it.
 */
export const HOME_STRUCTURED_DATA_SCRIPT = `<script type="application/ld+json">${HOME_STRUCTURED_DATA}</script>`;

/**
 * The favicon set, absolute so the tags mean the same on every host that
 * renders this page. Served by the Worker itself; see `../icons.ts`.
 */
const ICON_LINKS = `
  <link rel="icon" href="${ORIGIN}/favicon.ico" sizes="48x48">
  <link rel="icon" type="image/png" sizes="192x192" href="${ORIGIN}/favicon-192.png">
  <link rel="apple-touch-icon" href="${ORIGIN}/apple-touch-icon.png">`;

/**
 * Path the Worker serves the 1200x630 card from. Not a bundle asset: the card
 * has to keep resolving even when the Expo deploy is mid-rollout, and keeping
 * it in the Worker means the one thing a crawler is guaranteed to fetch never
 * depends on an upstream.
 */
export const OG_CARD_PATH = "/og/card.png";

export const OG_CARD_URL = `${ORIGIN}${OG_CARD_PATH}`;
const OG_CARD_WIDTH = 1200;
const OG_CARD_HEIGHT = 630;

export interface PreviewMeta {
  /** `<title>` and `og:title`. */
  readonly title: string;
  /** `<meta name="description">`, `og:description`, `twitter:description`. */
  readonly description: string;
  /**
   * `og:url` and `<link rel="canonical">`. Absolute, and always a CONSTANT
   * from this file — never the request URL. Reflecting the request back would
   * both re-open the injection surface and make two context links differ by
   * their own bytes, which is exactly what must not happen.
   */
  readonly canonical: string;
  /** `og:image` alt text. Describes the card, never the page's subject. */
  readonly imageAlt: string;
  /**
   * The card image. Defaults to the static product card.
   *
   * A share whose title can be drawn points at a per-share PNG instead — see
   * `previewForShare`. Everything else on the domain keeps the one frozen
   * image, which is what the nine-variant byte-identity test above pins.
   */
  readonly imageUrl?: string | null;
  /**
   * The image's size, when it is not the 1200 x 630 card: a linked page's
   * cover is a portrait 1080 x 1350 (`coverPreview`).
   */
  readonly imageSize?: { readonly width: number; readonly height: number };
  /** `<meta name="robots">`, when the route should stay out of search. */
  readonly robots?: string;
  /**
   * `og:site_name`, when the page belongs to somebody's website rather than to
   * Context. `canonical` is then that page's own address and `homeLabel` the
   * words on the body's one link to it. See `sites.ts`.
   */
  readonly siteName?: string;
  readonly homeLabel?: string;
  /** Emit the home page's WebSite/Organization JSON-LD. Home only. */
  readonly structuredData?: boolean;
}

/**
 * The card every non-marketing URL gets: the product, and an instruction to
 * sign in. No name, no owner, no counts, no folders, no membership — nothing
 * that would tell a reader whether the link points at anything at all.
 *
 * `canonical` deliberately points at the site root rather than the requested
 * path, so two different context links are not merely similar but identical.
 * `noindex` keeps these URLs out of search results, which is the other half of
 * not publishing them.
 */
export const GENERIC_PREVIEW: PreviewMeta = Object.freeze({
  title: SITE_NAME,
  description:
    "One MCP endpoint for every AI client, backed by plain markdown in a " +
    "bucket you own. Sign in to open this link.",
  canonical: `${ORIGIN}/`,
  imageAlt: "Context. Less chaos. Finally, everyone’s on the same page.",
  robots: "noindex, nofollow",
});

/**
 * The only paths that get anything other than GENERIC_PREVIEW.
 *
 * Every entry is a page that is public by intent and identical for every
 * visitor. Adding a row here is a decision to publish that page's copy to the
 * entire internet, so a route may only appear if it renders the same thing for
 * an anonymous visitor as it does for its owner. Console routes are absent on
 * purpose, and so is anything that takes a name in its path.
 *
 * Keys are normalised paths (no trailing slash, no query).
 */
const PREVIEW_ROUTES: ReadonlyMap<string, PreviewMeta> = new Map<
  string,
  PreviewMeta
>([
  [
    "",
    Object.freeze({
      title: HOME_TITLE,
      // What a search result shows under the title. Plain words first: a
      // stranger deciding whether to click has not met "MCP" or "bucket".
      description: HOME_DESCRIPTION,
      canonical: `${ORIGIN}/`,
      imageAlt: "Context. Less chaos. Finally, everyone’s on the same page.",
      structuredData: true,
    }),
  ],
  [
    "/login",
    Object.freeze({
      title: "Sign in — Context",
      description:
        "Sign in to Context.LC to manage your context, your storage " +
        "connection, and the AI clients you have authorised.",
      canonical: `${ORIGIN}/login`,
      imageAlt: "Context. Less chaos. Finally, everyone’s on the same page.",
      // The sign-in form itself is not search-result material, and keeping it
      // out avoids it outranking the landing page for the brand name.
      robots: "noindex, follow",
    }),
  ],
]);

/**
 * Strip the trailing slash so `/login` and `/login/` are one route. `/` folds
 * to the empty string, which is the home entry's key.
 */
export function normalisePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.replace(/\/+$/, "")
    : pathname === "/"
      ? ""
      : pathname;
}

/**
 * Resolve a path to the metadata a crawler should be told.
 *
 * Note what it does NOT take: the query string, the headers, the host. A miss
 * is not an error and not a 404 — an unknown path is simply the product, which
 * is also what makes "this name exists" unobservable.
 */
export function previewFor(pathname: string): PreviewMeta {
  if (CONNECT_SLACK_LINK.test(normalisePath(pathname))) return CONNECT_SLACK_PREVIEW;
  if (CONNECT_GMAIL_LINK.test(normalisePath(pathname))) return CONNECT_GMAIL_PREVIEW;
  return PREVIEW_ROUTES.get(normalisePath(pathname)) ?? GENERIC_PREVIEW;
}

/** The 1200x630 card a Connect Gmail link shows (`og-connect-gmail.source.html`). */
export const CONNECT_GMAIL_CARD_PATH = "/og/connect-gmail.png";
/** The 1200x630 card a Slack connect link shows, bundled like `/og/card.png`. */
export const CONNECT_SLACK_CARD_PATH = "/og/connect-slack.png";
/** The guide Tex texts beside a Google connect link: Google's warning and consent screens, what to tap (`og-google-connect.source.html`). */
export const GOOGLE_CONNECT_GUIDE_PATH = "/og/google-connect.png";

/**
 * A link Tex texts so the person connects Slack (`/connect/slack/<token>`,
 * `docs/decisions/connectors.md`). iMessage shows it as a card, the way
 * Instinct's "Connect Slack to Instinct" is. One frozen card for every such
 * link: the token is never read, so a live link, a spent one and a guess
 * unfurl the same, and nothing about whose link it is reaches the card.
 */
const CONNECT_SLACK_LINK = /^\/connect\/slack\/[A-Za-z0-9_-]{16,128}$/;
const CONNECT_SLACK_PREVIEW: PreviewMeta = Object.freeze({
  title: "Connect Slack to Tex",
  description: "Tap to approve in Slack. Tex can then read and post in Slack for you.",
  canonical: `${ORIGIN}/`,
  imageAlt: "The Slack logo and Tex.",
  imageUrl: `${ORIGIN}${CONNECT_SLACK_CARD_PATH}`,
  robots: "noindex, nofollow",
});

/**
 * The two links Tex texts to connect Gmail: at sign-up, the one that signs them in (`/signin/<token>`,
 * `functions/lib/gatewayRoutes/agentTexts.ts`), and later, `/add-gmail` (`ADD_GMAIL_ROUTE`). The first unfurled as
 * tex.lc's home card and the second as Context's, so one ask looked like two products; Dev picked this card for both
 * (2026-12-22). Frozen like the Slack one: the token is never read, so nothing about whose link it is reaches the card.
 */
const CONNECT_GMAIL_LINK = /^\/(?:signin\/[A-Za-z0-9_-]{16,128}|add-gmail)$/;
const CONNECT_GMAIL_PREVIEW: PreviewMeta = Object.freeze({
  title: "Connect your Gmail to Tex",
  description: "Tap to sign in and connect your Gmail. Tex is who you text; Context is where your notes live.",
  canonical: `${ORIGIN}/`,
  imageAlt: "The Google logo, an arrow, and Tex.",
  imageUrl: `${ORIGIN}${CONNECT_GMAIL_CARD_PATH}`,
  robots: "noindex, nofollow",
});

/**
 * Escape text for interpolation into an HTML attribute or text node.
 *
 * **This is a first line of defence, not a second.** The comment here used to
 * say every string reaching the template was a literal from the frozen table
 * above — true when it was written, and not true since share cards started
 * carrying titles. `previewForNote` and `previewForShare` take a note title,
 * and `previewFromProfile` takes a display name: customer-authored text,
 * bounded by `boundTitle` for length and *cleaned of format characters*, but
 * never cleaned of markup. Every one of them lands in a double-quoted
 * `content="…"`, so the `&quot;` below is the whole of what keeps a title from
 * closing the attribute and opening a tag.
 *
 * `boundTitle` states the rule this belongs to, one screen down: "an edge that
 * trusts its upstream to have been careful is an edge with no bound at all."
 * Escaping is the same rule applied to shape rather than to length.
 *
 * `&` is replaced first on purpose; doing it last would double-escape the
 * entities the other four produce.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render the crawler's copy of a page.
 *
 * Deterministic by construction — no clock, no randomness, no request data —
 * so the same `meta` always produces the same bytes. That is what the
 * byte-identity test in preview.test.ts pins.
 *
 * The body exists for the occasional human who reaches this response through a
 * crawler-shaped User-Agent. It links to the site root rather than back to the
 * requested URL, because a self-referential link would have to interpolate the
 * path and there is no path here worth the exception.
 */
export function renderPreviewHtml(meta: PreviewMeta): string {
  // `null` is a page with no picture of its own: no image tags at all, rather
  // than the product's card standing in for somebody else's page.
  const imageUrl = meta.imageUrl === null ? null : escapeHtml(meta.imageUrl ?? OG_CARD_URL);
  const siteName = escapeHtml(meta.siteName ?? BRAND_NAME);
  const home = meta.siteName === undefined ? `${ORIGIN}/` : meta.canonical;
  const homeLabel = escapeHtml(meta.homeLabel ?? "Open Context.LC");
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonical);
  const imageAlt = escapeHtml(meta.imageAlt);
  // Somebody's website keeps its own icon; only Context's pages link ours.
  const icons = meta.siteName === undefined ? ICON_LINKS : "";
  const jsonLd = meta.structuredData
    ? `\n  ${HOME_STRUCTURED_DATA_SCRIPT}`
    : "";
  const robots = meta.robots
    ? `\n  <meta name="robots" content="${escapeHtml(meta.robots)}">`
    : "";

  // The homepage card is what a crawler reads instead of the app. It names
  // the endpoint and the guides. Every other card stays the short page it was.
  const agentNav = meta.structuredData
    ? `<nav>
    <a href="${ORIGIN}/agents">Agents guide</a>
    <a href="${ORIGIN}/claude">Claude guide</a>
    <a href="${ORIGIN}/mcp">Connect over MCP</a>
    <a href="${ORIGIN}/shared-ai-memory">Shared AI memory</a>
    <a href="${ORIGIN}/llms.txt">llms.txt</a>
  </nav>
  `
    : "";
  // The questions the FAQPage data names, shown on the page as the data says.
  const faq = meta.structuredData
    ? `
    <section>
      <h2>Questions</h2>${HOME_FAQ.map(
        (entry) => `
      <h3>${escapeHtml(entry.question)}</h3>
      <p>${escapeHtml(entry.answer)}</p>`,
      ).join("")}
    </section>`
    : "";
  const agentLine = meta.structuredData ? `\n    <p>${escapeHtml(AGENT_SENTENCE)}</p>` : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">${robots}
  <link rel="canonical" href="${canonical}">${icons}${jsonLd}

  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${siteName}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">${imageUrl === null ? "" : `
  <meta property="og:image" content="${imageUrl}">
  <meta property="og:image:secure_url" content="${imageUrl}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="${meta.imageSize?.width ?? OG_CARD_WIDTH}">
  <meta property="og:image:height" content="${meta.imageSize?.height ?? OG_CARD_HEIGHT}">
  <meta property="og:image:alt" content="${imageAlt}">`}

  <meta name="twitter:card" content="${imageUrl === null ? "summary" : "summary_large_image"}">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">${imageUrl === null ? "" : `
  <meta name="twitter:image" content="${imageUrl}">
  <meta name="twitter:image:alt" content="${imageAlt}">`}

  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#050506">
  <style>
    body {
      margin: 0;
      background: #050506;
      color: #F2F2F4;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      display: grid;
      place-items: center;
      min-height: 100vh;
      text-align: center;
    }
    p { color: #A8A8B2; max-width: 44ch; line-height: 1.55; }
    a { color: #3B82F6; }
  </style>
</head>
<body>
  ${agentNav}<main>
    <h1>${title}</h1>
    <p>${description}</p>
    <p><a href="${escapeHtml(home)}">${homeLabel}</a></p>${faq}
  </main>${agentLine === "" ? "" : `\n  <footer>${agentLine}\n  </footer>`}
</body>
</html>
`;
}

/** A linked page's cover (`docs/decisions/privacy-and-sharing/page-covers.md`): the size `draw_visual` draws it. */
export const COVER_SIZE = Object.freeze({ width: 1080, height: 1350 });

/**
 * A cover's version: 8 hex, and `-w` after it when the cover is the wide
 * 1200 x 630 card of a page Tex drew a picture for
 * (`docs/decisions/app-and-console/page-drawings.md`). Only ever a cache key.
 */
export const COVER_VERSION = /^[0-9a-f]{8}(?:-w)?$/;

/** The size a cover's card is advertised at: the wide card is the default 1200 x 630, so it names none. */
export function coverSize(version: string): Pick<PreviewMeta, "imageSize"> {
  return version.endsWith("-w") ? {} : { imageSize: COVER_SIZE };
}

/**
 * The image fields for a card that is a page's cover, served at the share's
 * own card address with the cover's version as its cache key; nothing when
 * there is no cover. `version` is shape-checked again here, at the place it
 * is put into a URL.
 */
export function coverPreview(cardPath: string | null, version: string | null | undefined): Pick<PreviewMeta, "imageUrl" | "imageSize"> {
  if (cardPath === null || typeof version !== "string" || !COVER_VERSION.test(version)) return {};
  return { imageUrl: `${ORIGIN}${cardPath}?v=${version}`, ...coverSize(version) };
}
