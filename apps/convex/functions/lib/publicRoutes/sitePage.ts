/**
 * `/site/revision` and `/site/page`: what the router needs to keep a copy of
 * a website's pages at the edge, one copy per Publish.
 *
 * Every site's pages wait for Publish (`docs/decisions/websites.md`), so
 * between two Publishes the answer for an address does not change unless a
 * restriction lands, and a restriction moves the revision too. The router asks
 * `/site/revision` on each visit (one database read) and asks `/site/page`
 * only when it holds no copy for that revision, which is the one request that
 * reads the customer's bucket.
 *
 * Registered in `http.ts`; this module registers nothing. Both answer as an
 * anonymous visitor would be answered, whatever arrived with the request: a
 * copy kept at the edge is handed to anyone who asks, so it can only ever be
 * what anyone may see. A signed-in visitor asks Convex directly.
 */

import type { ResolvedWebsiteAddress, WebsiteNavigationItem } from "@context/shared";
import { api, internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { json, readJsonBody, stringField } from "../gatewayAuth";
import { drawnWithAddresses, resolveWebsiteAddressAs } from "../websites/addresses";
import { base64 } from "../websites/images";
import { pageFileResponse } from "../websites/pageFile";
import { heldPicturesResponse, pagePictureResponse } from "../websites/pagePicture";
import { siteIconHandler } from "../websites/siteIcon";
import { siteKey } from "../websites/siteVisits";
import { noteStillPublishes } from "../websites/treeFacts";

/** Under the router's limit for this ask (`SITE_NOTE_CHECK_TIMEOUT_MS`), so a slow note costs `stands` and never the rest of the answer. */
const STANDS_LIMIT_MS = 2_000;

/**
 * With a `routePath`, also whether the site has that page for anyone to open
 * (`page`), so the router can answer 404 before it sends the app. Rows only,
 * and only the plan every page is resolved from: members-only, draft and
 * absent are all "missing", so none is told from another. "Unknown" for every
 * page of a site no scan has reached, or with a restriction pending: its rows
 * still hold the page being restricted. It says nothing about the live note, which
 * `/site/page` still checks before any word of it is served.
 *
 * With `check: true` as well, `stands: true` when the live note was asked too and still publishes the page. The router
 * asks it for a page it holds and has not checked for a few minutes. Absent is no answer, never a no: the router then
 * asks `/site/page` to check, the long way, which also notes a restriction nobody reported.
 *
 * `memberParts` as in `/site/page` below, said here too so such a page's visitor on context.lc gets the app at once.
 */
export async function siteRevisionRouteHandler(ctx: ActionCtx, request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const handle = body === null ? null : stringField(body, "handle");
  if (handle === null) return json({ revision: null });
  const routePath = body === null ? null : stringField(body, "routePath");
  if (routePath === null) return json({ revision: await ctx.runQuery(api.functions.websites.siteRevision, { handle }) });
  const [revision, plan] = await Promise.all([
    ctx.runQuery(api.functions.websites.siteRevision, { handle }),
    ctx.runQuery(internal.functions.websites.websiteResolutionPlan, { handle, routePath, actorUserId: null }),
  ]);
  const page = plan.kind === "probe" || revision?.endsWith(":pending") ? "unknown" : plan.kind === "read" && plan.audience === "public" ? "published" : "missing";
  const stands =
    body?.check === true && page === "published" && plan.kind === "read" && (await noteStillPublishes(ctx, plan.workspaceId, plan.objectKey, STANDS_LIMIT_MS));
  // What the router counts a visit under (`infra/router/src/siteVisits.ts`): the page's one address, however it was typed.
  const visit = page === "published" && plan.kind === "read" ? { site: await siteKey(plan.workspaceId), page: plan.routePath } : null;
  const memberParts = page === "published" && plan.kind === "read" && plan.memberParts === true;
  return json({ revision, page, ...(memberParts ? { memberParts } : {}), ...(stands ? { stands } : {}), ...(visit === null ? {} : { visit }) });
}

/**
 * `{ revision, cacheable, stale?, address }`. The revision is read before the page, so
 * a copy is never kept under a revision newer than what it shows. `cacheable`
 * is false for "unavailable", which is also what a bucket that did not answer
 * looks like; a moment's outage must not be kept for a whole revision. It is
 * false too while a restriction is pending or before a site's first scan
 * (`siteRevisionHandler`'s last segment): then the page is judged from its
 * live bytes on every visit, as it has to be.
 *
 * With `check: true`, only `{ revision, kind }`: every decision above, the
 * live note read again included, and none of what draws the page. The router
 * asks it before serving a copy it has not checked for a few minutes, so a
 * page taken back is refused as soon as it was when the copy itself expired.
 * An answer that could not be read is "unknown", never the page's own kind.
 *
 * With `file`, the bytes of a PDF the page links instead (`lib/websites/pageFile.ts`).
 *
 * With `pictures: "linked"`, the page's stored pictures as addresses, not bytes (`lib/websites/images.ts`). With
 * `pictures: "held"` or `picture`, what those addresses are answered from instead of the page (`lib/websites/pagePicture.ts`).
 *
 * `memberParts` says a signed-in member may be shown more than this answer
 * holds, so the router leaves such a page to the app where people are signed in.
 */
export async function sitePageHandler(ctx: ActionCtx, request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const handle = body === null ? null : stringField(body, "handle");
  const routePath = body === null ? null : stringField(body, "routePath");
  if (body === null || handle === null || routePath === null) {
    return json({ revision: null, cacheable: false, address: unavailable() });
  }
  const legacySlug = stringField(body, "legacySlug") ?? undefined;
  const file = stringField(body, "file");
  if (file !== null) return await pageFileResponse(ctx, { handle, routePath, ...(legacySlug === undefined ? {} : { legacySlug }) }, file);
  const ask = { handle, routePath, ...(legacySlug === undefined ? {} : { legacySlug }) };
  if (body.pictures === "held") return await heldPicturesResponse(ctx, request, ask);
  const picture = stringField(body, "picture");
  if (picture !== null) return await pagePictureResponse(ctx, ask, picture);
  const revision = await ctx.runQuery(api.functions.websites.siteRevision, { handle });
  if (body.check === true) {
    const judged = await resolveWebsiteAddressAs(ctx, ask, null, async (_ctx, { page }) => page);
    return json({ revision, kind: "incomplete" in judged && judged.incomplete === true ? "unknown" : judged.kind });
  }
  const [address, plan, icon] = await Promise.all([
    resolveWebsiteAddressAs(ctx, ask, null, body.pictures === "linked" ? drawnWithAddresses : undefined),
    ctx.runQuery(internal.functions.websites.websiteResolutionPlan, { handle, routePath, actorUserId: null }),
    siteIcon(ctx, handle),
  ]);
  // Part of the page could not be read (its design, or the note itself): never
  // kept, and, on a settled revision, the router may serve the copy it kept
  // for this same revision instead (`stale`), since nothing a visitor may see
  // has changed since that copy was made.
  const incomplete = (address.kind === "page" || address.kind === "unavailable") && address.incomplete === true;
  return json({
    revision,
    cacheable: settled(revision) && address.kind !== "unavailable" && !incomplete,
    ...(incomplete && settled(revision) ? { stale: true } : {}),
    ...(plan.kind === "read" && plan.memberParts === true ? { memberParts: true } : {}),
    address: named(address, icon),
  });
}

/** The workspace's icon as the page carries it: its emoji, or its picture inline. Absent when it could not be read. */
async function siteIcon(ctx: ActionCtx, handle: string): Promise<string | undefined> {
  const icon = await siteIconHandler(ctx, { handle }).catch(() => null);
  if (icon === null) return undefined;
  return icon.kind === "emoji" ? icon.emoji : `data:${icon.contentType};base64,${base64(new Uint8Array(icon.bytes))}`;
}

function settled(revision: string | null): revision is string {
  return revision !== null && revision.endsWith(":scanned");
}

function unavailable(): ResolvedWebsiteAddress {
  return { kind: "unavailable", siteName: null, navigation: [] };
}

function menu(items: WebsiteNavigationItem[]): WebsiteNavigationItem[] {
  return items.map((item) => ({ title: item.title, routePath: item.routePath }));
}

/**
 * Named rather than spread, for the reason `http.ts` states over every
 * unauthenticated route: a spread is a shape nobody reviewed.
 */
function named(address: ResolvedWebsiteAddress, icon?: string): ResolvedWebsiteAddress {
  switch (address.kind) {
    case "page":
      return {
        kind: "page",
        siteName: address.siteName,
        routePath: address.routePath,
        audience: address.audience,
        title: address.title,
        description: address.description,
        markdown: address.markdown,
        navigation: menu(address.navigation),
        // The emoji the page shows, as inline pictures; see `lib/websites/emoji.ts`.
        emoji: address.emoji,
        // And its pasted pictures, the same way; see `lib/websites/images.ts`.
        images: address.images,
        favicon: address.favicon,
        previewImage: address.previewImage,
        // And its design, already sanitized; see `lib/websites/design.ts`.
        // Without it every signed-out visitor got the default look.
        design: address.design,
        siteIcon: icon,
      };
    case "authentication_required":
      return {
        kind: "authentication_required",
        siteName: address.siteName,
        navigation: menu(address.navigation),
        signInPath: address.signInPath,
      };
    case "legacy_short_link":
      return { kind: "legacy_short_link", handle: address.handle, slug: address.slug };
    case "unavailable":
      return { kind: "unavailable", siteName: address.siteName, navigation: menu(address.navigation) };
  }
}
