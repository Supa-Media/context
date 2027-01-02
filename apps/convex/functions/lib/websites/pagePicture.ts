/**
 * The stored pictures a page publishes, asked for after the page itself:
 * `/site/page` with `pictures: "held"` or with `picture`
 * (`docs/decisions/websites/picture-addresses.md`).
 *
 * The page is resolved for nobody, as every other answer there is, and only
 * `linkedPictureLeaves` says what it publishes. So a picture in a private note,
 * a draft or a members-only page answers nothing, whoever knows its name.
 *
 * - `held` is the gateway's question: which workspace the page is in and which
 *   pictures it publishes. The gateway then reads the picture itself, so its
 *   bytes never come here. It takes the gateway's secret, since it names the
 *   workspace; the answer opens nothing, and no credential goes with it.
 * - `picture` is the router's fallback for a picture the gateway could not
 *   read (a workspace whose storage it holds no opened copy of): one
 *   picture's bytes, for a page that shows it.
 */

import { MAX_SITE_PICTURE_BYTES, type ResolvedWebsitePage } from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { json, requestIsFromGateway, unauthorized } from "../gatewayAuth";
import { resolveWebsiteAddressAs } from "./addresses";
import { linkedPictureLeaves } from "./images";
import { PUBLICATION_CLEARANCE } from "./publication";

type Ask = { handle: string; routePath: string; legacySlug?: string };
type Published = { workspaceId: Id<"workspaces">; leaves: string[] };

/** The pictures the page at `ask` publishes to anyone now, or null for no such page. */
async function publishedPictures(ctx: ActionCtx, ask: Ask): Promise<Published | null> {
  const found: { in: Published | null } = { in: null };
  // Nothing is drawn: the page's own words say which pictures it shows.
  const page = await resolveWebsiteAddressAs(ctx, ask, null, async (_ctx, args): Promise<ResolvedWebsitePage> => {
    found.in = { workspaceId: args.workspaceId, leaves: linkedPictureLeaves(args) };
    return args.page;
  });
  return page.kind === "page" && page.audience === "public" ? found.in : null;
}

export async function heldPicturesResponse(ctx: ActionCtx, request: Request, ask: Ask): Promise<Response> {
  if (!(await requestIsFromGateway(request))) return unauthorized();
  return json({ pictures: await publishedPictures(ctx, ask) });
}

export async function pagePictureResponse(ctx: ActionCtx, ask: Ask, leaf: string): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  const published = await publishedPictures(ctx, ask);
  const read = published === null || !published.leaves.includes(leaf) ? null : await ctx
    .runAction(internal.functions.files.runFileOperation, {
      workspaceId: published.workspaceId,
      ...PUBLICATION_CLEARANCE,
      operation: { kind: "readImage", leaf },
    })
    .catch(() => null);
  return read?.kind === "image" && read.bytes.byteLength <= MAX_SITE_PICTURE_BYTES
    ? new Response(read.bytes, { headers: { ...headers, "Content-Type": "application/octet-stream" } })
    : new Response(null, { status: 404, headers });
}
