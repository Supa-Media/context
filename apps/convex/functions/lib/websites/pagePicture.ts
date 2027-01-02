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
import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { json, requestIsFromGateway, unauthorized } from "../gatewayAuth";
import { resolveWebsiteAddressAs } from "./addresses";
import { linkedPictureLeaves } from "./images";
import { PUBLICATION_CLEARANCE } from "./publication";

type Ask = { handle: string; routePath: string; legacySlug?: string };
type Published = { workspaceId: Id<"workspaces">; leaves: string[] };

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
/** An outage is never told as a picture that is not there: the router would drop the copy it holds. */
const cannotSay = () => new Response(null, { status: 503, headers: HEADERS });

/** The pictures the page at `ask` publishes to anyone now, null for no such page, or "unknown" when its note could not be read. */
async function publishedPictures(ctx: ActionCtx, ask: Ask): Promise<Published | null | "unknown"> {
  const found: { in: Published | null } = { in: null };
  // Nothing is drawn: the page's own words say which pictures it shows.
  const page = await resolveWebsiteAddressAs(ctx, ask, null, async (_ctx, args): Promise<ResolvedWebsitePage> => {
    found.in = { workspaceId: args.workspaceId, leaves: linkedPictureLeaves(args) };
    return args.page;
  });
  if (page.kind === "unavailable" && page.incomplete === true) return "unknown";
  return page.kind === "page" && page.audience === "public" ? found.in : null;
}

export async function heldPicturesResponse(ctx: ActionCtx, request: Request, ask: Ask): Promise<Response> {
  if (!(await requestIsFromGateway(request))) return unauthorized();
  const pictures = await publishedPictures(ctx, ask);
  return pictures === "unknown" ? cannotSay() : json({ pictures });
}

export async function pagePictureResponse(ctx: ActionCtx, ask: Ask, leaf: string): Promise<Response> {
  const none = new Response(null, { status: 404, headers: HEADERS });
  const published = await publishedPictures(ctx, ask);
  if (published === "unknown") return cannotSay();
  if (published === null || !published.leaves.includes(leaf)) return none;
  try {
    const read = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: published.workspaceId,
      ...PUBLICATION_CLEARANCE,
      operation: { kind: "readImage", leaf },
    });
    return read.kind === "image" && read.bytes.byteLength <= MAX_SITE_PICTURE_BYTES
      ? new Response(read.bytes, { headers: { ...HEADERS, "Content-Type": "application/octet-stream" } })
      : none;
  } catch (error) {
    return error instanceof ConvexError && (error.data as { code?: string } | null)?.code === "FILE_NOT_FOUND" ? none : cannotSay();
  }
}
