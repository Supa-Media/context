/**
 * The gateway's Gmail push routes (`functions/gmailPush.ts`), behind the gateway's secret only.
 *
 * What a caller holding only that secret can do here: list the connection ids of
 * flagged people's connected Gmail, each with its mailbox key (hex SHA-256 of the
 * lowercased address; never the address) (`/mailboxes`); pull a
 * flagged owner's next check-in forward, within `lookSoonForMail`'s spacing and
 * daily cap, and bring forward the mail looks and `wake: mail` routines of the
 * chats that mailbox is shared with (`/landed`); and renew a mailbox's Gmail watch to a topic of the
 * right shape (`/renew`). No Google token, no address, and no
 * mail content is ever returned. The token is minted and spent inside Convex.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { json, stringField } from "../gatewayAuth";

/** The longest value a field here may carry: an address, a connection id or a topic name. */
const FIELD_MAX = 320;

function boundedField(body: Record<string, unknown>, key: string): string | null {
  const value = stringField(body, key);
  return value === null || value.length > FIELD_MAX ? null : value;
}

/** Hex SHA-256 of the trimmed, lowercased address: the gateway's mailbox key (`apps/mcp/src/gmailPush/mailbox.js`). */
export async function mailboxKeyOf(address: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address.trim().toLowerCase())));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function gatewayGmailPushMailboxesHandler(ctx: ActionCtx): Promise<Response> {
  const rows = await ctx.runQuery(internal.functions.gmailPush.mailboxes, {});
  const mailboxes = await Promise.all(
    rows.map(async ({ connectionId, address }) => ({ connectionId, mailboxKey: await mailboxKeyOf(address) })),
  );
  return json({ mailboxes });
}

export async function gatewayGmailPushLandedHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const connectionId = boundedField(body, "connectionId");
  const address = boundedField(body, "address");
  if (connectionId === null || address === null) return json({ status: "unknown" });
  return json(await ctx.runMutation(internal.functions.gmailPush.landed, { connectionId, address }));
}

export async function gatewayGmailPushRenewHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const connectionId = boundedField(body, "connectionId");
  const topic = boundedField(body, "topic");
  if (connectionId === null || topic === null) return json({ ok: false, why: "bad_request" });
  return json(await ctx.runAction(internal.functions.gmailPush.renew, { connectionId, topic }));
}
