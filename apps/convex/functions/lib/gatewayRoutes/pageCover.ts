/**
 * `POST /gateway/page-cover`: the gateway reports the cover it drew of a
 * `.page.md` note (`draw_visual` template `page`), so a linked page's card
 * can show it (`lib/shares/pageCover.ts`, owner 2026-10-27).
 *
 * The gateway secret gets the request in; the person's access token must
 * reach the workspace as `owner` or `editor` with `context:write`, as any
 * write's must (`writableWorkspace`). The path must be a live page in the
 * workspace object. The bytes must be a PNG and are written to the owner's own bucket,
 * at a leaf named for the note and the picture, so a new cover is a new
 * object and a new card address. Every refusal is `{ recorded: false }`.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import { GATEWAY_PATH_LENGTH } from "../nodes/gatewayClearance";
import { objectRowAt } from "../nodes/objectFacts";
import { coverLeaf, newestCoverLeaf } from "../shares/coverPicture";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

/** A cover is a 1080 x 1350 picture, or a 1200 x 630 card; past this it is not one. */
export const MAX_COVER_BYTES = 2_000_000;
/** The request: the picture as base64, and the rest. */
export const MAX_COVER_REQUEST_BYTES = 2_800_000;

const SCOPE_WRITE = "context:write";
const NOT_RECORDED = { recorded: false } as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The PNG's bytes, or `null` for anything that is not one or is too big. */
export function coverBytes(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value === "" || value.length > Math.ceil(MAX_COVER_BYTES / 3) * 4) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (bytes.length <= PNG_MAGIC.length || PNG_MAGIC.some((byte, i) => bytes[i] !== byte)) return null;
  return bytes;
}

/** The workspace this token may write, chosen from its grant's own set, or null. */
async function writableWorkspace(ctx: ActionCtx, accessToken: string, expected: string): Promise<Id<"workspaces"> | null> {
  const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken: await hashToken(accessToken),
    places: [expected],
  });
  if (session === null || !session.scopes.includes(SCOPE_WRITE)) return null;
  const entry = session.workspaces.find((workspace) => workspace.workspaceId === expected);
  if (entry === undefined || (entry.role !== "owner" && entry.role !== "editor")) return null;
  return entry.workspaceId as Id<"workspaces">;
}

export async function gatewayPageCoverHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const path = stringField(body, "path");
  const bytes = coverBytes(body.png);
  if (accessToken === null || expected === null || path === null || path.length > GATEWAY_PATH_LENGTH || bytes === null) return json(NOT_RECORDED);
  try {
    const workspaceId = await writableWorkspace(ctx, accessToken, expected);
    if (workspaceId === null) return json(NOT_RECORDED);
    const row = /\.page\.md$/i.test(path) ? await objectRowAt(ctx, workspaceId, path) : null;
    if (row?.kind !== "file" || row.noteId === null) return json(NOT_RECORDED);
    const leaf = await coverLeaf(workspaceId, row.noteId, bytes);
    for (const name of [leaf, await newestCoverLeaf(workspaceId, row.noteId)]) {
      await ctx.runAction(internal.functions.files.runFileOperation, {
        workspaceId,
        // Not consulted for an image write; the barrier's signature asks for a scope (`shareCard.ts`).
        scope: "team",
        operation: { kind: "writeImage", leaf: name, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, contentType: "image/png" },
      });
    }
    const kept = (await consoleWorkspaceClient(ctx, workspaceId, { caller: "pageCover", timeoutMs: 5_000 })?.shareLinks.cover({ noteId: row.noteId, leaf })) as { served?: boolean } | undefined;
    return json(kept?.served === true ? { recorded: true } : NOT_RECORDED);
  } catch {
    // No bucket, a refused write, a control plane mid-deploy: the card stays the title card.
    return json(NOT_RECORDED);
  }
}
