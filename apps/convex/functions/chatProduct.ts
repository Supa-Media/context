/**
 * Google Chat as a product on the shared `googleConnections` row: writing the
 * row with Chat's own settings object. The connect itself, disconnect,
 * rotation and access tokens are `googleConnect.ts`'s, for every product.
 *
 * Adding a product must not silently drop another one: `googleAuthorizeUrl`
 * always sets `include_granted_scopes=true`, and every product's scope slice
 * is recomputed here from what Google returned, never carried forward.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { Id } from "../_generated/dataModel";
import { randomOpaqueToken } from "./lib/gatewayAuth";
import { recordAudit } from "./lib/audit";
import { accountSlugFor, defaultGoogleDestinationFolder, takenAccountSlugs } from "./googleConnect";
import { grantedScopesFor, type GoogleProduct } from "./lib/googleOAuth";
import { planForBinding } from "./lib/googleConnect/consentPlan";


/** A random, non-secret seed for one connection's Chat day-note fence nonces. See the schema comment on `chat.nonceSeed`. */
function generateNonceSeed(): string {
  return randomOpaqueToken(32);
}

/**
 * Write (or reconnect) the Google connection, with Chat enabled on it.
 *
 * Keyed on `(workspaceId, address)`, same as `applyGmailConnectionBinding`.
 * Every OTHER product's scope slice is recomputed from this same verbatim
 * grant, mirroring that function's own rule exactly — the schema states it
 * once ("two views of one fact, never two facts") and both connect flows
 * that can patch this row honor it independently, because whichever flow
 * runs last is the one writing the row's only copy of the account's grant.
 */
export const applyChatConnectionBinding = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    boundBy: v.id("users"),
    address: v.string(),
    googleAccountId: v.string(),
    scopes: v.array(v.string()),
    encryptedRefreshToken: v.string(),
    encryptedAccessToken: v.string(),
    accessTokenExpiresAt: v.number(),
  },
  returns: v.id("googleConnections"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("googleConnections")
      .withIndex("by_workspace_address", (q) => q.eq("workspaceId", args.workspaceId).eq("address", args.address))
      .unique();

    // An explicit disconnect ended EVERY product on this account — one grant,
    // one revoke — and `products` is left behind only as a record of what the
    // connection used to sync. So reviving this row for a Chat connect
    // revives Chat and nothing else: the other products' settings objects are
    // kept (a mailbox slug is a folder somebody's mail is already sitting in,
    // and renaming it later is a migration nobody asked for), but they are
    // off the live `products` set until the person reconnects them
    // deliberately. Without this, "I disconnected my Google account, then
    // added Chat" silently puts Gmail back on the row.
    // `productsForConnection` above is the other half — it is what stops the
    // *request* re-asking Google for the mail scope in the first place.
    const revived = existing !== null && existing.disconnectedAt !== undefined;
    const products = new Set<GoogleProduct>(revived ? [] : ((existing?.products ?? []) as GoogleProduct[]));
    products.add("chat");

    // A grant NARROWER than the row's live products is exactly the failure
    // `include_granted_scopes=true` and the union request exist to prevent —
    // and until this, nothing anywhere noticed it: the slice was recorded
    // honestly as `[]` beside a `products` still listing the product, and the
    // row went on to report `health: "backfilling"`. The recomputation rule is
    // unchanged (the record stays honest); what changes is that the row says
    // so out loud, so a console and a sync scheduler read "reconnect" rather
    // than "healthy, and mysteriously syncing nothing". Every name in the
    // message is one of this file's own literals, never a provider string.
    const { consentPlan, starved } = planForBinding(args.workspaceId, existing, [...products], args.scopes);

    const fields = {
      workspaceId: args.workspaceId,
      provider: "google" as const,
      address: args.address,
      encryptedRefreshToken: args.encryptedRefreshToken,
      encryptedAccessToken: args.encryptedAccessToken,
      accessTokenExpiresAt: args.accessTokenExpiresAt,
      scopes: args.scopes,
      googleAccountId: args.googleAccountId,
      products: [...products], consentPlan,
      // Recomputed from the ONE verbatim grant this connect just received,
      // never carried forward — see this file's and `googleConnect.ts`'s
      // module comments for why, and `include_granted_scopes=true` /
      // the `connectionId`-informed union above for why this grant should
      // already cover Gmail's scopes when Gmail was already connected.
      gmail: existing?.gmail ? { ...existing.gmail, scopes: grantedScopesFor("gmail", args.scopes) } : undefined,
      calendar: existing?.calendar
        ? { ...existing.calendar, scopes: grantedScopesFor("calendar", args.scopes) }
        : undefined,
      chat: {
        scopes: grantedScopesFor("chat", args.scopes),
        // A reconnect keeps every space setting and every cursor: it is the
        // same account, and resetting either would re-ask a choice already
        // made or force re-reading history already synced. The nonce seed
        // is chosen once and never regenerated, for the same reason
        // `gmail.mailboxSlug` is — changing it would change the fence nonce
        // of every future day for no reason. All three are cleared only by
        // deleting the connection outright, which this product does not do.
        spaceSettings: existing?.chat?.spaceSettings,
        cursors: existing?.chat?.cursors,
        nonceSeed: existing?.chat?.nonceSeed ?? generateNonceSeed(),
        // Recorded at connect, the way Gmail's always has been, rather than
        // left absent for `defaultGoogleDestinationFolder` to answer again on
        // every pass. A Chat pass re-renders every day the contribution store
        // still holds, so a later edit to that constant would rewrite a year
        // of somebody's conversations at new keys — and an exception they had
        // set on one of those days (`note_overrides` names one exact path)
        // would not follow, the way `remapPrivacy` makes it follow a move.
        /*
          This account's own folder, since 2026-09-18 — two Google accounts
          used to write one file between them, which no folder rule in
          `privacy.md` could tell apart. Recorded here, like every other
          destination, so a later connect or disconnect can never rename the
          folder somebody's chat is already in.
        */
        destinationFolder:
          existing?.chat?.destinationFolder ??
          defaultGoogleDestinationFolder(
            "chat",
            accountSlugFor(args.address, existing, await takenAccountSlugs(ctx, args.workspaceId, args.address)),
          ),
        lastSyncedAt: existing?.chat?.lastSyncedAt,
      },
      health: (starved.length ? "reconnect_required" : "backfilling") as
        | "reconnect_required"
        | "backfilling",
      lastError: starved.length
        ? `This Google account's authorization no longer covers ${starved.join(", ")}. Reconnect to restore it.`
        : undefined,
      errorCode: starved.length ? "SCOPES_INCOMPLETE" : undefined,
      disconnectedAt: undefined,
      boundBy: args.boundBy,
      updatedAt: now,
    };

    let connectionId: Id<"googleConnections">;
    if (existing === null) {
      connectionId = await ctx.db.insert("googleConnections", { ...fields, createdAt: now });
    } else {
      await ctx.db.patch(existing._id, fields);
      connectionId = existing._id;
    }

    await recordAudit(ctx, {
      workspaceId: args.workspaceId,
      actorUserId: args.boundBy,
      action: existing === null ? "chat.connected" : "chat.reconnected",
      details: { googleAccountId: args.googleAccountId },
    });
    return connectionId;
  },
});

