/**
 * Connecting a Google account to a personal context, in two calls.
 *
 * PKCE, a parked server-side attempt keyed
 * by an opaque `state`, a callback that needs no session. The argument for
 * that shape is on the `googleConnectAttempts` table in `lib/schema/google.ts`.
 * This file restates only what a Google connect adds on top.
 *
 * **Generalized from a Gmail-only `mailConnect.ts` (2026-09-07)** to one
 * Google account connection carrying one OAuth grant and a `products` set —
 * see `schema.ts`'s `googleConnections` comment for the shape and why the
 * token stays top-level while each product gets its own nested settings
 * object. One flow connects any of Gmail, Calendar and Chat
 * (`startGoogleConnect` / `completeGoogleConnect`).
 *
 * ## Behind a flag, always
 *
 * `gmail.readonly` is a restricted scope: reading it into server-side storage
 * requires Google's app verification and an independent security assessment,
 * and until that lands Google caps the consent screen at 100 test users and
 * shows an "unverified app" interstitial. `MAIL_CONNECT_ENABLED` is the gate —
 * unset or not `"true"`, every entry point here refuses before anything is
 * parked, encrypted, or sent to Google. Named for Gmail because Gmail is the
 * only product with a connect flow today; `chat.messages.readonly` is
 * restricted the same way (`lib/googleOAuth.ts`), so this flag — or a
 * deliberately renamed successor — will gate Chat's connect flow too, a
 * decision to make explicitly when that flow is built rather than assumed
 * now. See `docs/decisions/communications.md`, "The Gmail restricted scope
 * is Google's decision, so v1 runs on fixtures".
 *
 * ## Only a personal context may connect a Google account
 *
 * `identity-and-access.md`, "Mail lands in a personal context and nowhere
 * else": a shared workspace scaffolds `0-inbox` as `team`
 * (`privacy-and-sharing.md`), so a mailbox synced into one would be readable
 * by every member from the first message with nobody having decided that —
 * and the same is true of a calendar or a chat history the moment those
 * exist. `requirePersonalOwner` below checks both that the caller owns the
 * context *and* that the context is `kind: "personal"` — refused with one
 * message either way, since a caller asking about their own workspace's kind
 * is not a cross-tenant oracle,
 * but two failure sentences for one refusal invites a client to branch on
 * which.
 *
 * ## Where the rest of it lives
 *
 * Every function is still registered here, under the same name, kind and
 * validators. Bodies that call, schedule or decrypt stay here in full, because
 * `__tests__/structure.test.ts` reads each registered function's own text to
 * decide what it can reach, and pins this module as one of the few that may
 * open a sealed token. The settings, validation, attempt and connection rows,
 * backfill bookkeeping and token cache rows are in `./lib/googleConnect/`.
 */

import { v } from "convex/values";
import { ConvexError } from "convex/values";
import { action, internalAction, internalQuery, query, type ActionCtx } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import { recordOnboarding } from "./texOnboarding";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "./lib/crypto";
import { encryptSecret, decryptSecret, requireKeyset } from "./lib/crypto";
import { randomOpaqueToken } from "./lib/gatewayAuth";
import { recordAudit } from "./lib/audit";
import {
  createPkcePair,
  exchangeGoogleCode,
  googleAuthorizeUrl,
  googleRedirectAllowed,
  isGoogleReconnectRequired,
  revokeGoogleToken,
  GoogleOAuthError,
  type GoogleProduct,
} from "./lib/googleOAuth";
import { agentScopesFor, standardScopesFor } from "./lib/googleConnect/aiScopes";
// eslint-disable-next-line import/extensions
import { chooseMailboxSlug } from "../../../packages/communications/src/paths.js";
import {
  BACKFILL_DAYS_DEFAULT,
  DEFAULT_ATTACHMENT_RETENTION_DAYS,
  STATE_BYTES,
  readCurrentGmailHistoryId,
  requireActor,
  requireGoogleClientId,
  readGoogleClientSecret,
  refuseAttempt,
} from "./lib/googleConnect/config";
import { adoptVerifiedAddress } from "./lib/googleConnect/mainEmail";
import {
  defaultGoogleDestinationFolder,
  requireGoogleProductsEnabled,
  validateAttachmentMode,
  validateAttachmentRetentionDays,
  validateBackfillDays,
  validateFolders,
  validateGoogleSyncServices,
  type GoogleConnectFlow,
} from "./lib/googleConnect/validation";
import * as attempts from "./lib/googleConnect/attempts";
import * as connections from "./lib/googleConnect/connections";
import * as binding from "./lib/googleConnect/binding";
import * as syncTokens from "./lib/googleConnect/syncTokens";
import * as validators from "./lib/googleConnect/validators";
import { validateLoginHint } from "./lib/googleConnect/loginHint";
import { googleClientFor, googleClientRole } from "./lib/googleConnect/clients";
import { mintAccessToken } from "./lib/googleConnect/mintTokens";
import { refreshTexting } from "./lib/textingRefresh";

export {
  BACKFILL_DAYS_DEFAULT,
  DEFAULT_ATTACHMENT_RETENTION_DAYS,
  DEFAULT_MAIL_QUOTA_BYTES,
  MAIL_CONNECT_ENABLED_ENV_VAR,
  MAIL_FOLDERS,
  mailConnectEnabled,
  type MailFolder,
} from "./lib/googleConnect/config";
export {
  accountSlugFor,
  defaultGoogleDestinationFolder,
  takenAccountSlugs,
} from "./lib/googleConnect/validation";

export const requirePersonalOwner = internalQuery({
  args: attempts.requirePersonalOwnerArgs,
  returns: attempts.requirePersonalOwnerReturns,
  handler: attempts.requirePersonalOwnerHandler,
});

export const parkAttempt = internalMutation({
  args: attempts.parkAttemptArgs,
  returns: attempts.parkAttemptReturns,
  handler: attempts.parkAttemptHandler,
});

/**
 * Begin a product-aware Google connect from the console.
 *
 * The older public actions stay product-specific because they are useful for
 * extending one product at a time. This action is the browser-facing "connect
 * this Google account for Gmail, Calendar and/or Chat" path: one OAuth consent
 * screen, one single-use Google code, then one callback that binds every
 * product selected before leaving the app.
 */
export const startGoogleConnect = action({
  args: validators.startGoogleConnectArgs,
  returns: validators.startGoogleConnectReturns,
  handler: async (
    ctx,
    args,
  ): Promise<{ authorizeUrl: string; completionSecret: string }> => {
    const products = validateGoogleSyncServices(args.syncServices);
    requireGoogleProductsEnabled(products);
    const userId = await requireActor(ctx);
    const isPersonalOwner: boolean = await ctx.runQuery(
      internal.functions.googleConnect.requirePersonalOwner,
      { workspaceId: args.workspaceId, userId },
    );
    if (!isPersonalOwner) {
      throw new ConvexError({
        code: "NOT_PERSONAL_OWNER",
        message: "Only the owner of your own personal context can connect a Google account to it.",
      });
    }

    if (!googleRedirectAllowed(args.redirectUri)) {
      throw new ConvexError({
        code: "REDIRECT_URI_NOT_ALLOWED",
        message: "That redirect URI is not one this deployment answers on.",
      });
    }

    const backfillDays = validateBackfillDays(args.backfillDays);
    const folders = validateFolders(args.folders);
    const attachmentMode = validateAttachmentMode(args.attachmentMode);
    const attachmentRetentionDays = validateAttachmentRetentionDays(args.attachmentRetentionDays);

    // One consent screen for everything (Dev, 2026-11-27): once the agent client is set
    // up, the connect asks it alone, for the person's own use and AI's together.
    const agent = googleClientFor("agent");
    const clientId = agent?.clientId ?? requireGoogleClientId();
    const { verifier, challenge } = await createPkcePair();
    const state = randomOpaqueToken(STATE_BYTES);
    const completionSecret = randomOpaqueToken(STATE_BYTES);

    const encryptedVerifier = await encryptSecret(verifier, requireKeyset(), {
      workspaceId: args.workspaceId as string,
    });

    await ctx.runMutation(internal.functions.googleConnect.parkAttempt, {
      ...(agent === null ? {} : { client: "agent" as const }),
      hashedState: await hashToken(state),
      hashedCompletion: await hashToken(completionSecret),
      encryptedVerifier,
      workspaceId: args.workspaceId,
      startedBy: userId,
      redirectUri: args.redirectUri,
      flow: "google",
      products,
      backfillDays,
      folders,
      attachmentMode,
      attachmentRetentionDays,
    });

    return {
      completionSecret,
      authorizeUrl: googleAuthorizeUrl({
        clientId,
        redirectUri: args.redirectUri,
        challenge,
        state,
        scopes: agent === null ? standardScopesFor(products) : agentScopesFor(products),
        loginHint: validateLoginHint(args.loginHint),
      }),
    };
  },
});

export const completeGoogleConnect = action({
  args: {
    state: v.string(),
    code: v.string(),
    completionSecret: v.optional(v.string()),
  },
  returns: v.object({ workspaceId: v.id("workspaces"), ai: v.optional(v.boolean()) }),
  handler: async (ctx, args): Promise<{ workspaceId: Id<"workspaces">; ai: boolean }> => {
    // An "allow AI access" consent comes back on this same callback (`googleClients.ts`).
    const hashed = { hashedState: await hashToken(args.state), code: args.code, hashedCompletion: await hashToken(args.completionSecret ?? "") };
    const agent = await ctx.runMutation(internal.functions.googleClients.consumeAgentAttempt, hashed);
    if (agent !== null) return agent.spent ? { workspaceId: agent.workspaceId, ai: true } : refuseAttempt();
    const consumed: { workspaceId: Id<"workspaces"> } | null = await ctx.runMutation(
      internal.functions.googleConnect.consumeGoogleAttemptAndExchange,
      hashed,
    );
    if (consumed === null) refuseAttempt();
    return { workspaceId: consumed.workspaceId, ai: false };
  },
});

export const consumeGoogleAttemptAndExchange = internalMutation({
  args: { hashedState: v.string(), code: v.string(), hashedCompletion: v.string() },
  returns: v.union(v.null(), v.object({ workspaceId: v.id("workspaces") })),
  handler: async (ctx, args) => {
    const attempt = await ctx.db
      .query("googleConnectAttempts")
      .withIndex("by_hashed_state", (q) => q.eq("hashedState", args.hashedState))
      .unique();
    // Each refusal says why in the deployment's log (a reason word only, never the state or a secret): the
    // app shows one sentence for all of them, and a reconnect that failed on staging (2026-12-01) left no trace.
    const refused = (reason: string) => {
      console.log(JSON.stringify({ event: "google.connect_refused", reason, workspaceId: attempt?.workspaceId ?? null }));
      return null;
    };
    if (attempt === null) return refused("no_attempt");

    if ((attempt.flow as GoogleConnectFlow | undefined) !== "google") return refused("other_flow");
    requireGoogleProductsEnabled(attempt.products as GoogleProduct[]);
    await ctx.db.delete(attempt._id);
    if (attempt.expiresAt < Date.now()) return refused("expired");
    if (attempt.hashedCompletion !== args.hashedCompletion) return refused("completion_mismatch");
    for (const product of attempt.products) await recordOnboarding(ctx, attempt.startedBy, { kind: "connect", name: product, outcome: "returned" });

    await ctx.scheduler.runAfter(0, internal.functions.googleConnect.exchangeAndBindGoogle, {
      ...(attempt.client === "agent" ? { client: "agent" as const } : {}),
      workspaceId: attempt.workspaceId,
      boundBy: attempt.startedBy,
      encryptedVerifier: attempt.encryptedVerifier,
      code: args.code,
      redirectUri: attempt.redirectUri,
      products: attempt.products,
      backfillDays: attempt.backfillDays ?? BACKFILL_DAYS_DEFAULT,
      folders: attempt.folders ?? (["inbox", "sent"] as const),
      attachmentMode: attempt.attachmentMode ?? "store",
      attachmentRetentionDays: attempt.attachmentRetentionForever
        ? "forever"
        : (attempt.attachmentRetentionDays ?? DEFAULT_ATTACHMENT_RETENTION_DAYS),
    });
    return { workspaceId: attempt.workspaceId };
  },
});

export const listMailboxSlugs = internalQuery({
  args: connections.listMailboxSlugsArgs,
  returns: connections.listMailboxSlugsReturns,
  handler: connections.listMailboxSlugsHandler,
});

export const listGoogleConnections = query({
  args: connections.listGoogleConnectionsArgs,
  returns: connections.listGoogleConnectionsReturns,
  handler: connections.listGoogleConnectionsHandler,
});

/** Wake a linked Tex signup after all requested products and AI access have settled. */
async function gmailReady(ctx: ActionCtx, { workspaceId, boundBy: userId }: { workspaceId: Id<"workspaces">; boundBy: Id<"users"> }) {
  const at = Date.now();
  if (await ctx.runQuery(internal.functions.googleConnect.requirePersonalOwner, { workspaceId, userId, linkedOnly: true })) {
    await ctx.scheduler.runAfter(0, internal.functions.texCheckIns.sendSignal, { signal: { signal: "gmailConnected", userId, at }, attempt: 1 });
  }
}

export const exchangeAndBindGoogle = internalAction({
  args: validators.exchangeAndBindGoogleArgs,
  returns: validators.exchangeAndBindGoogleReturns,
  handler: async (ctx, args): Promise<null> => {
    // A consent asked of the agent client is exchanged with it: a code is bound to its client.
    const agent = args.client === "agent" ? googleClientFor("agent") : null;
    if (args.client === "agent" && agent === null) return null;
    const clientId = agent?.clientId ?? requireGoogleClientId();
    const clientSecret = agent === null ? readGoogleClientSecret() : agent.clientSecret;
    const keyset = requireKeyset();
    const context = { workspaceId: args.workspaceId as string };
    const verifier = await decryptSecret(args.encryptedVerifier, keyset, context);

    let tokens;
    try {
      tokens = await exchangeGoogleCode({
        clientId,
        clientSecret,
        code: args.code,
        verifier,
        redirectUri: args.redirectUri,
      });
    } catch (error) {
      await ctx.runMutation(internal.functions.googleConnect.recordConnectFailure, {
        workspaceId: args.workspaceId,
        errorCode: isGoogleReconnectRequired(error) ? "GOOGLE_CODE_EXPIRED" : "GOOGLE_EXCHANGE_FAILED",
        message:
          error instanceof GoogleOAuthError
            ? error.message
            : "Google did not complete the connection.",
        products: args.products,
      });
      return null;
    }

    // A reconnect that came back with less than the account has today binds nothing (`googleNarrowing.ts`).
    const kept: boolean = await ctx.runMutation(internal.functions.googleNarrowing.keepRowIfNarrower, {
      workspaceId: args.workspaceId,
      googleAccountId: tokens.googleAccountId,
      scopes: tokens.scopes,
      agent: agent !== null,
    });
    if (kept) return null;

    const encryptedRefreshToken = await encryptSecret(tokens.refreshToken, keyset, context);
    const encryptedAccessToken = await encryptSecret(tokens.accessToken, keyset, context);

    if (args.products.includes("gmail")) {
      await adoptVerifiedAddress(ctx, args.boundBy, tokens);
      const taken: string[] = await ctx.runQuery(internal.functions.googleConnect.listMailboxSlugs, {
        workspaceId: args.workspaceId,
      });
      await ctx.runMutation(internal.functions.googleConnect.applyGmailConnectionBinding, {
        workspaceId: args.workspaceId,
        boundBy: args.boundBy,
        address: tokens.address,
        mailboxSlug: chooseMailboxSlug(tokens.address, taken),
        googleAccountId: tokens.googleAccountId,
        scopes: tokens.scopes,
        backfillDays: args.backfillDays,
        folders: args.folders,
        attachmentMode: args.attachmentMode,
        attachmentRetentionDays: args.attachmentRetentionDays,
        encryptedRefreshToken,
        encryptedAccessToken,
        accessTokenExpiresAt: tokens.expiresAt,
        historyId: await readCurrentGmailHistoryId(tokens.accessToken, tokens.scopes),
      });
    }

    if (args.products.includes("calendar")) {
      await ctx.runMutation(internal.functions.calendarConnect.applyCalendarConnectionBinding, {
        workspaceId: args.workspaceId,
        boundBy: args.boundBy,
        address: tokens.address,
        googleAccountId: tokens.googleAccountId,
        scopes: tokens.scopes,
        encryptedRefreshToken,
        encryptedAccessToken,
        accessTokenExpiresAt: tokens.expiresAt,
      });
    }

    if (args.products.includes("chat")) {
      await ctx.runMutation(internal.functions.chatProduct.applyChatConnectionBinding, {
        workspaceId: args.workspaceId,
        boundBy: args.boundBy,
        address: tokens.address,
        googleAccountId: tokens.googleAccountId,
        scopes: tokens.scopes,
        encryptedRefreshToken,
        encryptedAccessToken,
        accessTokenExpiresAt: tokens.expiresAt,
      });
    }

    if (agent !== null) {
      // One grant, issued to the agent client: the row's own fields refresh with that client,
      // and AI reads the same grant as its agent grant, so nothing asks for AI access again.
      await ctx.runMutation(internal.functions.googleClients.adoptOneConsent, {
        workspaceId: args.workspaceId,
        googleAccountId: tokens.googleAccountId,
        scopes: tokens.scopes,
        encryptedRefreshToken,
        encryptedAccessToken,
        accessTokenExpiresAt: tokens.expiresAt,
      });
    }

    if (args.products.includes("gmail")) await gmailReady(ctx, args);
    return null;
  },
});

export const recordConnectFailure = internalMutation({
  args: binding.recordConnectFailureArgs,
  returns: binding.recordConnectFailureReturns,
  handler: binding.recordConnectFailureHandler,
});

export const applyGmailConnectionBinding = internalMutation({
  args: binding.applyGmailConnectionBindingArgs,
  returns: binding.applyGmailConnectionBindingReturns,
  handler: binding.applyGmailConnectionBindingHandler,
});

/**
 * Disconnect a Google account: revoke the WHOLE grant at Google, delete the
 * token, keep the notes. There is no "disconnect just Gmail" — one refresh
 * token covers every enabled product, so revoking it ends all of them, and
 * `products` is left as a record of what this connection used to sync rather
 * than cleared, the same reasoning `disconnectedAt` on the row already
 * argues for the account as a whole.
 *
 * The row is kept, not deleted — see the schema comment on `disconnectedAt`.
 * A sync job checks `disconnectedAt` before doing anything and is a no-op the
 * instant this commits.
 */
export const disconnectGoogleConnection = mutation({
  args: { workspaceId: v.id("workspaces"), connectionId: v.id("googleConnections") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const userId = await requireActor(ctx);
    const membership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_user", (q) => q.eq("workspaceId", args.workspaceId).eq("userId", userId))
      .unique();
    if (membership?.role !== "owner") {
      throw new ConvexError({ code: "NOT_OWNER", message: "Only the owner can disconnect a Google account." });
    }

    const connection = await ctx.db.get(args.connectionId);
    if (connection === null || connection.workspaceId !== args.workspaceId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "That connection was not found." });
    }
    if (connection.disconnectedAt !== undefined) return null;

    const refreshToken = connection.encryptedRefreshToken;
    const agentRefreshToken = connection.agentGrant?.encryptedRefreshToken ?? "";
    await ctx.db.patch(args.connectionId, {
      encryptedRefreshToken: "",
      agentGrant: undefined,
      encryptedAccessToken: undefined,
      accessTokenExpiresAt: undefined,
      gmail: connection.gmail ? { ...connection.gmail, historyId: undefined } : connection.gmail,
      calendar: connection.calendar
        ? { ...connection.calendar, syncToken: undefined }
        : connection.calendar,
      health: "error" as const,
      // Notifications for this account stop finding it at once; revoking the
      // grant below ends Google's side of every watch.
      push: undefined,
      disconnectedAt: Date.now(),
      updatedAt: Date.now(),
    });
    await recordAudit(ctx, {
      workspaceId: args.workspaceId,
      actorUserId: userId,
      action: "mail.disconnected",
      details: { mailboxSlug: connection.gmail?.mailboxSlug ?? "" },
    });
    // Tex is told every turn which Google accounts are connected (`lib/texIdentity/identity.ts`): their person object hears now, as on connect.
    for (const person of new Set([userId, connection.boundBy])) await refreshTexting(ctx, person);

    // Best-effort, after the row is already gone from anything sync reads —
    // same ordering `disconnectGoogleConnection` uses, and the
    // same reason: the disconnect the person asked for has already happened
    // whether or not Google's revoke call succeeds.
    await ctx.scheduler.runAfter(0, internal.functions.googleConnect.revokeGoogleGrant, {
      workspaceId: args.workspaceId,
      encryptedRefreshToken: refreshToken,
    });
    const agentRevoke = { workspaceId: args.workspaceId, encryptedRefreshToken: agentRefreshToken };
    await ctx.scheduler.runAfter(0, internal.functions.googleClients.revokeAgentGrant, agentRevoke);
    return null;
  },
});

/**
 * Disable the WHOLE grant at Google after a disconnect. INTERNAL ACTION —
 * decrypts. Best-effort and swallows every failure, exactly as
 * the sibling revocation does, for the same reason: our copy of the
 * credential is already gone.
 */
export const revokeGoogleGrant = internalAction({
  args: { workspaceId: v.id("workspaces"), encryptedRefreshToken: v.string() },
  returns: v.null(),
  handler: async (_ctx, args): Promise<null> => {
    if (args.encryptedRefreshToken.length === 0) return null;
    try {
      const keyset = requireKeyset();
      const context = { workspaceId: args.workspaceId as string };
      const refreshToken = await decryptSecret(args.encryptedRefreshToken, keyset, context);
      // Google's revoke endpoint accepts a refresh token directly, so
      // no fresh access token is needed first.
      await revokeGoogleToken({ token: refreshToken });
      console.log(JSON.stringify({ event: "mail.grant_revoked", workspaceId: args.workspaceId }));
    } catch (error) {
      console.log(
        JSON.stringify({
          event: "mail.grant_revoke_skipped",
          workspaceId: args.workspaceId,
          errorCode: error instanceof GoogleOAuthError ? error.errorCode : "UNEXPECTED",
        }),
      );
    }
    return null;
  },
});

/**
 * Mint a short-lived Google access token for the gateway's sync job — usable
 * for whichever product asks, since it is one grant. INTERNAL ACTION —
 * decrypts. The gateway is handed the access token and nothing else, exactly
 * the shape the storage credentials use: a compromised gateway
 * yields minutes of one account's read access rather than the standing
 * refresh token. A disconnected connection refuses here too, so a sync job
 * cannot resurrect access to an account the owner revoked by simply holding
 * a stale access token past its expiry.
 */
export const mintGoogleAccessToken = internalAction({
  args: { connectionId: v.id("googleConnections"), role: googleClientRole },
  returns: v.union(v.null(), v.object({ accessToken: v.string(), expiresAt: v.number() })),
  handler: async (ctx, args): Promise<{ accessToken: string; expiresAt: number } | null> => {
    const outcome = await mintAccessToken(ctx, args.connectionId, false, args.role);
    return outcome.kind === "minted" ? { accessToken: outcome.accessToken, expiresAt: outcome.expiresAt } : null;
  },
});

/**
 * The same mint, saying why when there is no token: the sync pass and the
 * daily re-check of revoked grants need to tell "Google said no" (reconnect)
 * from "Google did not answer" (try again by itself). `forceRefresh` skips
 * the cached access token, because only a refresh proves the grant.
 */
export const mintGoogleAccessTokenOutcome = internalAction({
  args: { connectionId: v.id("googleConnections"), forceRefresh: v.optional(v.boolean()), role: googleClientRole },
  returns: syncTokens.mintOutcomeValidator,
  handler: async (ctx, args): Promise<syncTokens.MintOutcome> =>
    await mintAccessToken(ctx, args.connectionId, args.forceRefresh === true, args.role),
});

export const getConnectionForSync = internalQuery({
  args: syncTokens.getConnectionForSyncArgs,
  returns: syncTokens.getConnectionForSyncReturns,
  handler: syncTokens.getConnectionForSyncHandler,
});

export const cacheAccessToken = internalMutation({
  args: syncTokens.cacheAccessTokenArgs,
  returns: syncTokens.cacheAccessTokenReturns,
  handler: syncTokens.cacheAccessTokenHandler,
});

export const markReconnectRequired = internalMutation({
  args: syncTokens.markReconnectRequiredArgs,
  returns: syncTokens.markReconnectRequiredReturns,
  handler: syncTokens.markReconnectRequiredHandler,
});

export const dropCachedAccessToken = internalMutation({
  args: syncTokens.dropCachedAccessTokenArgs,
  returns: v.null(),
  handler: syncTokens.dropCachedAccessTokenHandler,
});
