/**
 * The homepage's live site, handed to the app inside the homepage's HTML.
 *
 * `/` is the Expo web app drawing `@context-lc`'s `website/` folder as a
 * workspace: the sidebar is the folder, and publishing it publishes the front
 * page. The app used to ask for the site after it loaded and
 * draw built-in copy meanwhile, so visitors saw one homepage and then another
 * (the flicker the owner asked to be rid of). Now the Worker asks Convex's
 * `/site/home` while it fetches the HTML, and puts the answer in the page as
 * an inert JSON block the app reads on its first render. The first paint is
 * the live site, and nothing replaces it.
 *
 * What goes in is every note in that folder the site publishes to anyone
 * (`apps/convex/functions/lib/websites/snapshot.ts`), re-checked field by
 * field here, and written so it cannot close its own `<script>` element.
 * Every failure (no CONVEX_ORIGIN, a timeout, a non-200, a site that is off)
 * leaves the site block out, and the app falls back on its own. `/` and `/a`
 * still carry the agent front (`agentFront.ts`), which does not come from the site.
 *
 * A page's own address, `/pricing`, carries it as well when the site has that
 * page: the app opens that address as the homepage on that page.
 */

import { injectAgentFront } from "./agentFront";
import { escapeHtml, HOME_DESCRIPTION, HOME_STRUCTURED_DATA_SCRIPT, HOME_TITLE, LINK_STILL_ALT, LINK_STILL_URL, LINK_VIDEO_TAGS, ORIGIN, SITE_NAME } from "./preview/meta";
import { GUIDE_PAGES } from "./guides";

/** The element the app reads (`apps/mobile/features/home/homeSnapshot.ts`). */
export const HOME_SITE_ELEMENT_ID = "context-home-site";

/** Whose `website/` folder is the homepage, unless `HOME_SITE_HANDLE` says. */
export const DEFAULT_HOME_SITE_HANDLE = "context-lc";

/** The HTML waits this long for the site at most, then goes without it. */
const SNAPSHOT_TIMEOUT_MS = 1_500;
/** How long the fetch itself may run after the HTML has gone, to fill the cache. */
const SNAPSHOT_FETCH_LIMIT_MS = 15_000;
/**
 * Per colo, per revision. Long, because a copy is never stale for its own
 * revision: a Publish is a new revision, so a new key.
 */
const SNAPSHOT_CACHE_SECONDS = 86_400;
/** Mirrors `MAX_SNAPSHOT_PAGES` in the Convex module. */
const MAX_PAGES = 200;
const MAX_TEXT = 200_000;

export interface HomeSnapshotPage {
  path: string;
  routePath: string;
  title: string;
  markdown: string;
}

export interface HomeSnapshot {
  siteName: string;
  revision: string | null;
  pages: HomeSnapshotPage[];
  /** The workspace emoji the pages use, `name → data: URL`; the site loads no images. */
  emoji: Record<string, string>;
  /** The pasted pictures the pages embed, `leaf → data: URL`, for the same reason. */
  images: Record<string, string>;
}

const MAX_EMOJI = 48;
const EMOJI_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// A picture Convex carried whole: one of the four types, base64, within its cap.
const EMOJI_PICTURE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_EMOJI_URL = 180_000;

/** Each entry re-checked; one that fails is dropped, and its page shows the name. */
function parseEmoji(value: unknown): Record<string, string> {
  const emoji: Record<string, string> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return emoji;
  for (const [name, url] of Object.entries(value).slice(0, MAX_EMOJI)) {
    if (EMOJI_NAME.test(name) && isText(url, MAX_EMOJI_URL) && EMOJI_PICTURE.test(url)) emoji[name] = url;
  }
  return emoji;
}

/** Mirrors `lib/websites/images.ts` in Convex: 24 pictures, 2 MB each, 4 MB in all, as base64. */
const MAX_IMAGES = 24;
const IMAGE_LEAF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(?:png|jpe?g|gif|webp)$/i;
const MAX_IMAGE_URL = 2_900_000;
const MAX_IMAGES_TEXT = 5_700_000;

/** Each entry re-checked, as emoji are; one that fails is dropped and shows as missing. */
function parseImages(value: unknown): Record<string, string> {
  const images: Record<string, string> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return images;
  let total = 0;
  for (const [leaf, url] of Object.entries(value).slice(0, MAX_IMAGES)) {
    if (!IMAGE_LEAF.test(leaf) || !isText(url, MAX_IMAGE_URL) || !EMOJI_PICTURE.test(url)) continue;
    if (total + url.length > MAX_IMAGES_TEXT) continue;
    total += url.length;
    images[leaf] = url;
  }
  return images;
}

/**
 * First segments that are never a homepage page: the app's own screens and
 * this Worker's paths. Mirrors `APP_SEGMENTS` in
 * `apps/mobile/features/home/homeSite.ts`, which the app's tests hold to its
 * routes and `homeSite.test.ts` here holds this to. Only a saving here: a page
 * is injected into a document only when the site has it, and the app never
 * draws the homepage at one of these anyway.
 */
const NOT_PAGES = new Set([
  "add-gmail", "admin", "agents", "alert", "authorize", "claude", "connect", "console", "data", "dev-sign-in", "download", "drawing-assets", "e2e-fixture", "grokbot", "ingest", "invite", "join", "lab", "login", "mail", "meetings",
  "not-me", "note", "org", "preview", "privacy", "render", "s", "shared-ai-memory", "signin", "stop-new-email", "support", "terms", "tex", "text", "texts", "texts-simulator", "vault", "waitlist", "welcome", "workspace", "_expo", "api", "og",
]);

/**
 * Homepage addresses that no longer have a page, and where they go instead.
 *
 * `/pricing` was the Pricing page until Context became free (decided by the
 * owner, 2026-10-20). Old links and search results land on the welcome page
 * rather than on a shell that says the page is missing. Permanent, so search
 * engines drop the old address.
 */
const RETIRED_HOME_PAGES: Readonly<Record<string, string>> = { "/pricing": "/" };

/** A 301 for a retired homepage address, or `null` for every other request. */
export function retiredHomePageRedirect(request: Request, url: URL): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  const target = RETIRED_HOME_PAGES[path];
  if (target === undefined) return null;
  return new Response(null, {
    status: 301,
    headers: { Location: new URL(target, url).toString() },
  });
}

/**
 * The homepage page a document's path may be — `/`, or a clean page address
 * such as `/pricing` that the app opens as that page — or `null` for a path
 * that is an app screen, somebody's website (`/@handle`), or a file.
 */
export function homePagePathOf(url: URL): string | null {
  if (url.pathname === "/") return "/";
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const segments = path.split("/").filter((segment) => segment !== "");
  const first = segments[0];
  const last = segments[segments.length - 1];
  if (first === undefined || last === undefined) return null;
  if (first.startsWith("@") || NOT_PAGES.has(first.toLowerCase()) || /\.[a-z0-9]+$/i.test(last)) return null;
  return `/${segments.join("/")}`;
}

/** A navigation to `/`, or to a page's own address: the documents that carry the site. */
export function isHomeDocument(request: Request, url: URL): boolean {
  return request.method === "GET" && homePagePathOf(url) !== null;
}

function isText(value: unknown, max = MAX_TEXT): value is string {
  return typeof value === "string" && value.length <= max;
}

/**
 * The answer, re-checked and rebuilt field by field, or `null`. Nothing Convex
 * adds later reaches a page unless it is named here.
 */
export function parseHomeSnapshot(value: unknown): HomeSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  if (!isText(body.siteName, 200) || !Array.isArray(body.pages)) return null;
  if (body.revision !== null && !isText(body.revision, 200)) return null;
  const pages: HomeSnapshotPage[] = [];
  for (const raw of body.pages.slice(0, MAX_PAGES)) {
    if (typeof raw !== "object" || raw === null) return null;
    const page = raw as Record<string, unknown>;
    if (!isText(page.path, 1024) || !/\.md$/i.test(page.path)) return null;
    if (!isText(page.routePath, 1024) || !page.routePath.startsWith("/")) return null;
    if (!isText(page.title, 200) || !isText(page.markdown)) return null;
    pages.push({ path: page.path, routePath: page.routePath, title: page.title, markdown: page.markdown });
  }
  return {
    siteName: body.siteName,
    revision: body.revision,
    pages,
    emoji: parseEmoji(body.emoji),
    images: parseImages(body.images),
  };
}

/**
 * The JSON block. `<`, `>` and `&` are written as escapes, so no page's words
 * can end the element or open a comment; U+2028/2029 for old parsers.
 */
export function snapshotElement(snapshot: HomeSnapshot): string {
  const json = JSON.stringify(snapshot)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<script type="application/json" id="${HOME_SITE_ELEMENT_ID}">${json}</script>`;
}

/** The HTML with the block at the end of its body, or unchanged without one. */
export function injectHomeSnapshot(html: string, snapshot: HomeSnapshot): string {
  // At the end of `<body>`, not in `<head>`: it is most of the document, and
  // ahead of the words an agent reads it pushed them past where many readers
  // stop. The app's script is deferred, so it still finds the element.
  const at = html.search(/<\/body>/i);
  if (at === -1) return html;
  return `${html.slice(0, at)}${snapshotElement(snapshot)}${html.slice(at)}`;
}

function cacheOrNull(): Cache | null {
  try {
    return caches.default;
  } catch {
    return null;
  }
}

async function postJson(url: string, body: unknown, limitMs: number): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
}

/**
 * The answer's shape, in the key: a copy kept before the snapshot carried its
 * pictures (`images`) would otherwise be served until the next Publish.
 */
const SNAPSHOT_FORMAT = "v2";

function keyFor(handle: string, revision: string): Request {
  return new Request(
    `https://home-site.invalid/${SNAPSHOT_FORMAT}/${encodeURIComponent(handle)}/${encodeURIComponent(revision)}`,
  );
}

/**
 * The site, from the copy kept for its current revision when there is one.
 *
 * A save does not move the revision; a Publish does (and so does a
 * restriction applied without one). So every visit costs one small question,
 * and the folder itself is read once per Publish per colo rather than once
 * per visit. The answer is kept whenever it arrives, so a visit that gave up
 * waiting still leaves it ready for the next one. Every failure is `null`.
 */
export async function fetchHomeSnapshot(
  convexOrigin: string | null,
  handle: string,
  ctx: ExecutionContext,
): Promise<HomeSnapshot | null> {
  if (convexOrigin === null) return null;
  const cache = cacheOrNull();
  const answer = (async (): Promise<HomeSnapshot | null> => {
    try {
      const asked = await postJson(`${convexOrigin}/site/home/revision`, { handle }, SNAPSHOT_TIMEOUT_MS);
      const revision = (asked as { revision?: unknown } | null)?.revision;
      if (!isText(revision, 200)) return null;
      const hit = await cache?.match(keyFor(handle, revision)).catch(() => undefined);
      if (hit) return parseHomeSnapshot(await hit.json());
      const snapshot = parseHomeSnapshot(
        await postJson(`${convexOrigin}/site/home`, { handle }, SNAPSHOT_FETCH_LIMIT_MS),
      );
      if (cache !== null && snapshot?.revision != null) {
        const stored = new Response(JSON.stringify(snapshot), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${SNAPSHOT_CACHE_SECONDS}`,
          },
        });
        await cache.put(keyFor(handle, snapshot.revision), stored).catch(() => undefined);
      }
      return snapshot;
    } catch {
      return null;
    }
  })();
  ctx.waitUntil(answer);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SNAPSHOT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The homepage's HTML with the site in it. Anything but a 200 HTML answer is
 * passed through untouched, and so is every answer when the site is absent.
 */
export async function homeDocumentResponse(
  upstream: Response,
  snapshot: Promise<HomeSnapshot | null>,
  routePath = "/",
): Promise<Response> {
  const type = upstream.headers.get("Content-Type") ?? "";
  if (upstream.status !== 200 || !type.toLowerCase().includes("text/html")) return upstream;
  const site = await snapshot;
  // `/` and `/a` are the homepage (`ShelfPage.web`). The agent block goes in even when the
  // live site cannot be read, so a fetch of the homepage still says how to
  // connect. Any other address carries the site only when the site has that
  // page, and is left as it came otherwise.
  const landing = routePath === "/" || routePath === "/a";
  const carriesSite = site !== null && (routePath === "/" || site.pages.some((page) => page.routePath === routePath));
  if (!landing && !carriesSite) return upstream;
  let html = await upstream.text();
  if (landing) html = injectAgentFront(html, GUIDE_LINKS);
  if (routePath === "/") html = injectHomeHead(html);
  if (carriesSite && site !== null) html = injectHomeSnapshot(html, site);
  const headers = new Headers(upstream.headers);
  // The body is no longer the upstream's bytes: its length, encoding and
  // validator describe something else now.
  for (const name of ["Content-Length", "Content-Encoding", "ETag", "Last-Modified"]) {
    headers.delete(name);
  }
  // A browser keeping this would keep a site that has since been edited.
  headers.set("Cache-Control", "no-cache");
  return new Response(html, { status: 200, headers });
}

/** The workspace whose `website/` is the homepage: `HOME_SITE_HANDLE` when it is shaped like a handle. */
export function homeSiteHandle(env: { HOME_SITE_HANDLE?: string }): string {
  const named = env.HOME_SITE_HANDLE ?? "";
  return /^[a-z0-9-]{1,64}$/.test(named) ? named : DEFAULT_HOME_SITE_HANDLE;
}

/**
 * A home page address (`/`, `/pricing`) with its site: asked for while the HTML is fetched, so waiting for one
 * costs no more than the other. `HOME_SITE_HANDLE` names another workspace
 * for a self-host; anything not shaped like a handle is ignored.
 */
export async function withHomeSite(
  document: () => Promise<Response>,
  env: { HOME_SITE_HANDLE?: string },
  convexOrigin: string | null,
  ctx: ExecutionContext,
  url: URL,
): Promise<Response> {
  const routePath = homePagePathOf(url) ?? "/";
  const handle = homeSiteHandle(env);
  const snapshot = fetchHomeSnapshot(convexOrigin, handle, ctx);
  return await homeDocumentResponse(await document(), snapshot, routePath);
}

/** The search guides, as plain links a fetch of the homepage can follow. */
const GUIDE_LINKS = [
  `<a href="/guides">All guides</a>`,
  ...GUIDE_PAGES.map((guide) => `<a href="${guide.path}">${escapeHtml(guide.title)}</a>`),
].join("\n");

const HOME_HEAD_MARK = 'data-context-home-head=""';

/**
 * `/`'s head says what the crawler's card says (`preview/meta.ts`): the same
 * title, a canonical URL, the OpenGraph tags and the JSON-LD (WebSite,
 * Organization, SoftwareApplication with its free Offer, FAQPage), so a search
 * engine that renders the app reads what one given the card reads. The shell is one document
 * for every route, so only the Worker, which knows this one is the homepage,
 * may give it a canonical. The description is already the homepage's in the
 * shell itself (`apps/mobile/public/index.html`). Constants only.
 */
export function injectHomeHead(html: string): string {
  if (html.includes(HOME_HEAD_MARK)) return html;
  const close = html.search(/<\/head>/i);
  if (close === -1) return html;
  const title = escapeHtml(HOME_TITLE);
  const description = escapeHtml(HOME_DESCRIPTION);
  const tags = [
    `<link rel="canonical" href="${ORIGIN}/" ${HOME_HEAD_MARK}>`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${ORIGIN}/">`,
    `<meta property="og:image" content="${LINK_STILL_URL}">`,
    `<meta property="og:image:alt" content="${escapeHtml(LINK_STILL_ALT)}">`,
    LINK_VIDEO_TAGS,
    `<meta name="twitter:card" content="summary_large_image">`,
    HOME_STRUCTURED_DATA_SCRIPT,
  ].join("\n    ");
  const head = `${html.slice(0, close)}    ${tags}\n  ${html.slice(close)}`;
  // The first title only: the shell has one, before anything the app adds.
  return head.replace(/<title>[^<]*<\/title>/i, `<title>${title}</title>`);
}
