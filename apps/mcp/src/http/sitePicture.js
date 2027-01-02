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
import { leasedTurns } from "./turns.js";

export const SITE_PICTURE_PATH = "/site/picture";
/** As many as a picture can be stored with: `MAX_SITE_PICTURE_BYTES` in `@context/shared`. */
export const MAX_SITE_PICTURE_BYTES = 5_000_000;
/** Long enough that one page's pictures are a question or two. The router judges the page again itself, on every picture. */
export const PUBLISHED_KEPT_MS = 30_000;

const MAX_BODY = 4_096;
const MAX_HELD = 200;
const DRAWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const none = () => new Response(null, { status: 404, headers: { ...HEADERS, "Site-Picture": "none" } });
const cannotSay = () => new Response(null, { status: 503, headers: HEADERS });

/**
 * Pictures one isolate reads at once: each holds its bytes up to three times over while it is opened (sealed, plain,
 * answered), and a page's are all asked for together. One that gets no turn is asked of the control plane by the router.
 */
export const reading = leasedTurns({ limit: 3, waitMs: 6_000 });

/** Which pictures a page publishes, by what was asked: ids and names only, never a credential, and only settled answers. */
const published = new Map();

/** The workspace whose published page at `ask` shows `leaf`, or null. Only a yes is taken from what is kept: a picture just published is asked about. */
async function workspaceShowing(env, ask, leaf, now) {
  const key = JSON.stringify([env.CONTROL_PLANE_URL ?? "", ask.handle, ask.routePath, ask.legacySlug ?? null]);
  const held = published.get(key);
  if (held && now - held.at < PUBLISHED_KEPT_MS && held.page.leaves.includes(leaf)) return held.page.workspaceId;
  const page = await createControlPlane(env).publishedPictures(ask);
  published.delete(key);
  if (page === null) return null;
  if (published.size >= MAX_HELD) published.delete(published.keys().next().value);
  published.set(key, { at: now, page });
  return page.leaves.includes(leaf) ? page.workspaceId : null;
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
    return (await reading.run(() => readPicture(env, named, now))) ?? cannotSay();
  } catch {
    return cannotSay();
  }
}

async function readPicture(env, { ref, ask }, now) {
  const workspaceId = await workspaceShowing(env, ask, ref.leaf, now);
  if (workspaceId === null) return none();
  const { opened, reason } = await openedForPublishedPicture(workspaceId, env);
  if (opened === null) {
    console.log(JSON.stringify({ event: "site_picture_not_opened", reason }));
    return cannotSay();
  }
  return (await readStored(env, opened, workspaceId, ref, HEADERS)) ?? none();
}

/** A stored picture, whole, or null where there is none or it is no picture's size. Whoever asks has judged it first. */
export async function readStored(env, opened, workspaceId, ref, headers) {
  const file = await getWithLegacyFallback(storeForOpenedBinding(opened, workspaceId, env), ref.key);
  if (!file || file.size > MAX_SITE_PICTURE_BYTES) return null;
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SITE_PICTURE_BYTES) return null;
  return new Response(bytes, { headers: { ...headers, "Content-Type": ref.mimeType, "Content-Length": String(bytes.byteLength) } });
}
