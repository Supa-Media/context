/**
 * Calendar as a product on the shared `googleConnections` row: its flag, and
 * writing the row with Calendar's own settings object. The connect itself is
 * `googleConnect.ts`'s, for every product.
 *
 * Calendar's scope is sensitive, not restricted (`lib/googleOAuth.ts`), so it
 * has its own flag rather than waiting on Gmail's; unset means disabled.
 *
 * `applyCalendarConnectionBinding` recomputes every product's scope slice
 * from what Google returned, never from what was requested, so a Calendar-only
 * bind cannot carry a stale Gmail slice forward.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { recordOnboarding } from "./texOnboarding";
import type { Id } from "../_generated/dataModel";
import { recordAudit } from "./lib/audit";
import { grantedScopesFor, type GoogleProduct } from "./lib/googleOAuth";
import { planForBinding } from "./lib/googleConnect/consentPlan";
import { accountSlugFor, defaultGoogleDestinationFolder, takenAccountSlugs } from "./googleConnect";

/**
 * The flag. Unset must read as disabled, never as enabled — same rule
 * `mailConnectEnabled` states, restated here because this is a genuinely
 * separate gate: Calendar's scope is sensitive rather than restricted, so it
 * is not tied to Gmail's verification timeline.
 */
export const CALENDAR_CONNECT_ENABLED_ENV_VAR = "CALENDAR_CONNECT_ENABLED";

export function calendarConnectEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[CALENDAR_CONNECT_ENABLED_ENV_VAR] === "true";
}

/**
 * Write (or reconnect) the Google connection, with Calendar enabled on it.
 *
 * Keyed on `(workspaceId, address)` — same as Gmail's binding, and for the
 * same reason: the same account reconnecting updates the same row, and a
 * connect that lands on a *different* Google account for an address already
 * connected cannot happen, since the address comes from Google's own id
 * token for the account that completed consent.
 *
 * EVERY product's scope slice is recomputed from the ONE verbatim grant this
 * connect just received — including Gmail's and Chat's, not only Calendar's.
 * This is the fix `applyGmailConnectionBinding`'s own comment named as
 * outstanding for whichever product landed here first: a Calendar-only
 * reconnect must not leave a stale `gmail.scopes` claiming a consent this
 * grant may no longer carry.
 */
export const applyCalendarConnectionBinding = internalMutation({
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
      .withIndex("by_workspace_address", (q) =>
        q.eq("workspaceId", args.workspaceId).eq("address", args.address),
      )
      .unique();

    // The revival rule, stated in `applyChatConnectionBinding` and mirrored in
    // `applyGmailConnectionBinding`: a disconnect ended every product on this
    // account, so reviving the row for a Calendar connect revives Calendar and
    // nothing else. The other products' settings and cursors are kept — they
    // are folder names and sync positions, not consent — but they are off the
    // live `products` set until the person reconnects them deliberately.
    const revived = existing !== null && existing.disconnectedAt !== undefined;
    const products = new Set<GoogleProduct>(revived ? [] : ((existing?.products ?? []) as GoogleProduct[]));
    products.add("calendar");

    // AN HONEST ROW IS NOT THE SAME AS A ROW ANYBODY WILL LOOK AT. The same
    // check `applyChatConnectionBinding` makes, deliberately spelled the same
    // way and reaching the same `SCOPES_INCOMPLETE`, so a console reading a
    // connection does not have to know which product's flow last wrote it. Recording
    // an empty `gmail.scopes` beside a `products` that still lists `gmail` is
    // the true state (see the comment above), but nothing anywhere reads a
    // scope slice, so on its own it is a fact written into a table and then
    // never spoken again — a mail sync that has lost its scope would keep
    // being scheduled and keep getting 403s from Google, and the console
    // would go on showing the connection as healthy. So a bind that leaves
    // ANY product on this row without the scopes that product needs says so
    // in the one field a person is shown: the connection needs reconnecting,
    // with all of its products approved this time. `reconnect_required` is
    // exactly the existing word for that (`markReconnectRequired`), and the
    // remedy is the same one.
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
      // Gmail's settings and cursor are its own and are kept untouched by a
      // Calendar bind; only its scope slice is a view of the account's
      // grant and is derived fresh, same rule as every other slice here.
      gmail: existing?.gmail ? { ...existing.gmail, scopes: grantedScopesFor("gmail", args.scopes) } : undefined,
      calendar: {
        scopes: grantedScopesFor("calendar", args.scopes),
        // A reconnect keeps the cursor: it is the same account, and
        // resetting it would force a needless full resync. Cleared only by
        // `disconnectGoogleConnection`, exactly like Gmail's `historyId`.
        // Recorded at connect, like Gmail's — see `applyChatConnectionBinding`
        // for the whole argument. An absent folder is one a later edit to
        // `defaultGoogleDestinationFolder` answers differently, which would
        // move where an existing customer's days are written without them
        // doing anything.
        /*
          This account's own folder, since 2026-09-18 — two Google accounts
          used to write one file between them, which no folder rule in
          `privacy.md` could tell apart. Recorded here, like every other
          destination, so a later connect or disconnect can never rename the
          folder somebody's calendar is already in.
        */
        destinationFolder:
          existing?.calendar?.destinationFolder ??
          defaultGoogleDestinationFolder(
            "calendar",
            accountSlugFor(args.address, existing, await takenAccountSlugs(ctx, args.workspaceId, args.address)),
          ),
        syncToken: existing?.calendar?.syncToken,
        lastFullSyncDate: existing?.calendar?.lastFullSyncDate,
        lastSyncedAt: existing?.calendar?.lastSyncedAt,
      },
      chat: existing?.chat ? { ...existing.chat, scopes: grantedScopesFor("chat", args.scopes) } : undefined,
      // Calendar has no backfill phase the way Gmail's first sync does, so a
      // brand-new connection is simply active; an existing connection's
      // health is Gmail's (or Chat's) own state machine to manage and is
      // left alone here rather than reset by an unrelated product's bind.
      //
      // Two exceptions, both about this bind's own subject matter rather
      // than about Gmail's sync. A grant that does not cover every product
      // on the row needs a reconnect and says so. And a connection that was
      // DISCONNECTED has just been given a fresh grant by this very
      // mutation: leaving it on the `"error"` health `disconnectGoogleConnection`
      // set — while clearing the `disconnectedAt` that explained it — would
      // leave a working connection permanently showing a fault with no error
      // code and nothing to clear it but a Gmail reconnect it may not want.
      // A grant that now covers everything on the row clears a
      // `reconnect_required` left by an earlier, narrower grant: nothing else
      // would, since the meetings claim never mints for such a row.
      health: starved.length
        ? ("reconnect_required" as const)
        : existing === null || revived || existing.health === "reconnect_required"
          ? ("active" as const)
          : existing.health,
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
      action: existing === null ? "calendar.connected" : "calendar.reconnected",
      details: { address: args.address },
    });
    // Tex onboarding metrics (`functions/texOnboarding.ts`).
    await recordOnboarding(ctx, args.boundBy, { kind: "connect", name: "calendar", outcome: "finished" }, now);
    return connectionId;
  },
});
