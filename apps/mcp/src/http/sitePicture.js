/**
 * `POST /site/picture {handle, routePath, legacySlug?, leaf}`: one picture of a published page, read from the
 * workspace's own storage and answered to anybody (`docs/decisions/websites/picture-addresses.md`).
 *
 * The router asks it for a picture it does not hold (`infra/router/src/storedPicture.ts`), so a page's pictures go from
 * Cloudflare's storage to its edge and never through the control plane.
 *
 * Nobody is signed in, so the page is the whole authority: the control plane resolves it as a stranger would see it and
 * says which workspace it is in and which pictures it publishes (`publishedPictures`). A picture outside that list is not
 * asked for, whoever knows its name. What opens the storage is the sealed copy this gateway keeps in that workspace's own
 * object (`openedForPublishedPicture`): no credential crosses from the control plane for this, so the gateway's secret
 * alone still opens none. The caller names a page and never a workspace.
 *
 * A 404 marked `Site-Picture: none` is an answer. Anything else that is not a picture means this door could not say, and
 * the router asks the control plane for that one picture instead.
 */
import { createControlPlane } from "../controlPlane.js";
import { storeForOpenedBinding } from "../session.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { openedForPublishedPicture } from "../store/objectBinding.js";
import { imageRefFor } from "../tools/readImage.js";

export const SITE_PICTURE_PATH = "/site/picture";
/** As many as a picture can be stored with: `MAX_SITE_PICTURE_BYTES` in `@context/shared`. */
export const MAX_SITE_PICTURE_BYTES = 5_000_000;
/** Long enough that one page's pictures, asked for together, are one question. The router judges the page again itself. */
export const PUBLISHED_KEPT_MS = 30_000;

const MAX_BODY = 4_096;
const MAX_HELD = 200;
const DRAWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const none = () => new Response(null, { status: 404, headers: { ...HEADERS, "Site-Picture": "none" } });
const cannotSay = () => new Response(null, { status: 503, headers: HEADERS });

/** Which pictures a page publishes, by what was asked: ids and names only, never a credential. */
const published = new Map();

function publishedPictures(env, ask, now) {
  const key = JSON.stringify([env.CONTROL_PLANE_URL ?? "", ask.handle, ask.routePath, ask.legacySlug ?? null]);
  const held = published.get(key);
  if (held && now - held.at < PUBLISHED_KEPT_MS) return held.answer;
  const answer = createControlPlane(env).publishedPictures(ask);
  if (published.size >= MAX_HELD) published.delete(published.keys().next().value);
  published.set(key, { at: now, answer });
  // A question that failed is asked again by the next picture.
  answer.catch(() => published.get(key)?.answer === answer && published.delete(key));
  return answer;
}

export const forgetPublishedPictures = () => published.clear();

async function asked(request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const { handle, routePath, legacySlug, leaf } = JSON.parse(text) ?? {};
    const ref = imageRefFor(leaf);
    if (ref === null || ref.leaf !== leaf || !DRAWN.has(ref.mimeType)) return null;
    if (typeof handle !== "string" || !HANDLE.test(handle)) return null;
    if (typeof routePath !== "string" || !routePath.startsWith("/") || routePath.length > 1024) return null;
    if (legacySlug !== undefined && (typeof legacySlug !== "string" || !SLUG.test(legacySlug))) return null;
    return { ref, ask: { handle, routePath, ...(legacySlug === undefined ? {} : { legacySlug }) } };
  } catch {
    return null;
  }
}

export async function handleSitePicture(request, env, now = Date.now()) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...HEADERS, Allow: "POST" } });
  const named = await asked(request);
  if (named === null) return none();
  try {
    const page = await publishedPictures(env, named.ask, now);
    if (page === null || !page.leaves.includes(named.ref.leaf)) return none();
    const { opened, reason } = await openedForPublishedPicture(page.workspaceId, env);
    if (opened === null) {
      console.log(JSON.stringify({ event: "site_picture_not_opened", reason }));
      return cannotSay();
    }
    const file = await getWithLegacyFallback(storeForOpenedBinding(opened, page.workspaceId, env), named.ref.key);
    if (!file || file.size > MAX_SITE_PICTURE_BYTES) return none();
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_SITE_PICTURE_BYTES) return none();
    return new Response(bytes, { headers: { ...HEADERS, "Content-Type": named.ref.mimeType } });
  } catch {
    return cannotSay();
  }
}
