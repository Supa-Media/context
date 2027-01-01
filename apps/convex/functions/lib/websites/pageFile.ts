/**
 * One PDF a page links, as bytes: `/site/page` asked with `file`
 * (`docs/decisions/websites/page-files.md`).
 *
 * The page is resolved for nobody, as every other answer there is, and the
 * file is read only when that page is one anyone may see and its own words,
 * as they are served, link it. So a PDF named in a private note, a draft or a
 * members-only page answers nothing, whoever knows its name.
 */

import { MAX_PUBLISHED_FILE_BYTES, PUBLISHED_FILE_LEAF, publishedFileLeaves, type ResolvedWebsitePage } from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { resolveWebsiteAddressAs } from "./addresses";
import { PUBLICATION_CLEARANCE } from "./publication";

export async function pageFileResponse(
  ctx: ActionCtx,
  ask: { handle: string; routePath: string; legacySlug?: string },
  leaf: string,
): Promise<Response> {
  const bytes = PUBLISHED_FILE_LEAF.test(leaf) ? await pageFile(ctx, ask, leaf) : null;
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  return bytes === null
    ? new Response(null, { status: 404, headers })
    : new Response(bytes, { headers: { ...headers, "Content-Type": "application/octet-stream" } });
}

async function pageFile(ctx: ActionCtx, ask: { handle: string; routePath: string; legacySlug?: string }, leaf: string): Promise<ArrayBuffer | null> {
  const found: { in: Id<"workspaces"> | null } = { in: null };
  // Nothing is drawn: the page's words alone say whether it links the file.
  const page = await resolveWebsiteAddressAs(ctx, ask, null, async (_ctx, args): Promise<ResolvedWebsitePage> => {
    const linked = args.design?.html !== true && publishedFileLeaves(args.body).includes(leaf);
    if (args.page.audience === "public" && linked) found.in = args.workspaceId;
    return args.page;
  });
  if (page.kind !== "page" || found.in === null) return null;
  const read = await ctx
    .runAction(internal.functions.files.runFileOperation, {
      workspaceId: found.in,
      ...PUBLICATION_CLEARANCE,
      operation: { kind: "readPublishedFile", leaf },
    })
    .catch(() => null);
  return read?.kind === "image" && read.bytes.byteLength <= MAX_PUBLISHED_FILE_BYTES ? read.bytes : null;
}
