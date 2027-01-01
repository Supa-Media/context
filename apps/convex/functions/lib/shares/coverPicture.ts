/**
 * A page's cover picture: what it is called in the owner's bucket, and how a
 * link made after it was drawn finds it. `gatewayRoutes/pageCover.ts` writes it.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashOneTimeCode } from "../oneTimeCodes";

async function hex(data: Uint8Array | string, chars: number): Promise<string> {
  const input = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(input)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, chars);
}

/**
 * Whether the PNG is wider than it is tall, read from its header (IHDR: width
 * at byte 16, height at 20): the 1200 x 630 card of a page Tex drew a picture
 * for, rather than the portrait first screen
 * (`docs/decisions/app-and-console/page-drawings.md`).
 */
export function isWide(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) > view.getUint32(20);
}

/**
 * `cover-<note>-<picture>.png`, or `card-…` for a wide one: the note's part is
 * hashed, so no id or name is in the object's name, and the prefix is how the
 * card's size is told later without reading the picture (`coverVersion`).
 */
export async function coverLeaf(workspaceId: string, key: string, bytes: Uint8Array): Promise<string> {
  return `${isWide(bytes) ? "card" : "cover"}-${await hex(`${workspaceId}:${key}`, 16)}-${await hex(bytes, 8)}.png`;
}

/**
 * Where a page's newest cover is always found, whichever links it has: the leaf a link made later reads
 * (`currentCover`). Keyed, because a picture is served to any member who names its leaf: a plain hash of the ids would
 * let one who knows a private page's id work out where its picture is.
 */
export async function newestCoverLeaf(workspaceId: string, noteId: string): Promise<string> {
  return `page-${(await hashOneTimeCode("page-cover", `${workspaceId}:${noteId}`)).slice(0, 32)}.png`;
}

/** The leaf of the cover a page has now, named as `coverLeaf` names it, or `null` for a page with none. A bucket that fails is asked once more. */
export async function currentCover(ctx: ActionCtx, workspaceId: Id<"workspaces">, noteId: string): Promise<string | null> {
  for (let tries = 0; tries < 2; tries++) {
    try {
      const held = await ctx.runAction(internal.functions.files.runFileOperation, {
        workspaceId,
        scope: "team",
        operation: { kind: "readImage", leaf: await newestCoverLeaf(workspaceId, noteId) },
      });
      return held.kind === "image" ? await coverLeaf(workspaceId, noteId, new Uint8Array(held.bytes)) : null;
    } catch {
      // None kept, no bucket, or a bucket that failed.
    }
  }
  return null;
}
