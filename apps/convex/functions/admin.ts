/**
 * The staff console: platform figures, and the platform's own credentials.
 *
 * Every function here begins with `requireAdmin` (`lib/admin.ts`), which
 * authorizes against an environment allowlist rather than a database flag —
 * the reasoning is in that module and it is the load-bearing decision in this
 * file. **The authorization call stays inline in each handler below, rather
 * than moving into `lib/adminFns/` with the rest of the logic** —
 * `__tests__/adminSurface.test.ts` walks this file's own source and fails on
 * any exported function whose handler does not reach `requireAdmin`,
 * `requireAdminActor` or `viewerIsAdmin` in its own body.
 *
 * ## The one rule that shapes everything below
 *
 * **No public function may reach `decryptSecret`.** That is
 * `__tests__/structure.test.ts`, enforced over the whole call graph rather
 * than over names, and it is why this file has the shape it does:
 *
 *  - `setSecret` is an `action` (it encrypts, which needs a random IV, which a
 *    deterministic mutation may not produce) that hands the finished envelope
 *    to an internal mutation. It never reads one back.
 *  - `listSecrets` returns names, fingerprints, descriptions and authorship.
 *    There is no `getSecret`, and adding one would fail the suite rather than
 *    merely be a bad idea.
 *  - `readIntegrationSecret` — the one function that opens an envelope — is an
 *    `internalAction`, reachable by the provisioner and the payment and mail
 *    integrations, and by nothing a client can call. Its body, including the
 *    `decryptSecret` call, stays in this file for the same reason the
 *    authorization calls do: `__tests__/structure.test.ts` enumerates exactly
 *    which modules may import `decryptSecret` at all, and this file is one of
 *    them.
 *
 * An admin is staff, not an exception to the credential boundary. The console
 * exists so somebody can *set* a token without a deploy, not so anybody can
 * read one out of the product.
 *
 * ## What this file may never grow
 *
 * A function that returns per-note, per-path or per-query figures. The usage
 * tables hold counters by day and nothing else (see `lib/usage.ts`), and the
 * reason is the first non-negotiable: an admin screen is not a licence to
 * hold a record of what customers wrote or searched for.
 */

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { action, internalAction, internalQuery, query } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { decryptSecret, requireKeyset } from "./lib/crypto";
import { normalizeSecretName } from "./lib/appSecrets";
import { requireAdmin, viewerIsAdmin as viewerIsAdminHelper, type AdminActor } from "./lib/admin";
import { agentReportHandler, agentReportValidator } from "./lib/adminFns/agentReport";
import { texReportHandler, texReportValidator } from "./lib/adminFns/texReport";
import { aiCostsAccountValidator, aiCostsCloudflareValidator, aiCostsReportValidator, type AiCostsCloudflare } from "./lib/adminFns/aiCostsShape";
import { cloudflareCheck } from "./lib/adminFns/aiCostsCloudflare";
import { clampAiCostsDays } from "./lib/adminFns/aiCostsRead";
import { aiCostsAccountHandler, aiCostsReportHandler } from "./lib/adminFns/aiCostsReport";
import { searchReportHandler, searchReportValidator } from "./lib/adminFns/searchReport";
import { toConvexError } from "./lib/adminFns/errors";
import { COUNT_CEILING, usageReportHandler, usageReportValidator, type CountedTotal, type MetricSeries } from "./lib/adminFns/usage";
import { ROSTER_LIMIT, censusReportHandler } from "./lib/adminFns/census";
import { censusReportValidator } from "./lib/adminFns/censusShape";
import { staffLeftOut } from "./lib/adminFns/growthStaff";
import { jevUsageReportHandler, jevUsageReportValidator, setJevSwitchHandler } from "./lib/jev/admin";
import {
  applySecretHandler,
  deleteSecretHandler,
  listSecretsHandler,
  normalizeSecretInput,
  setSecretHandler,
  type AdminSecretRow,
} from "./lib/adminFns/secrets";
import {
  addEmailsHandler,
  admitHandler,
  landingCountsHandler,
  landingCountsValidator,
  listWaitlistHandler,
  removeHandler,
  waitlistFilterValidator,
  waitlistRowValidator,
  waitlistStatusValidator,
} from "./lib/adminFns/waitlist";
import { textUntoldHandler, untoldCountHandler } from "./lib/adminFns/waitlistUntold";
import { getSignupAlertsHandler, setSignupAlertsHandler } from "./lib/adminFns/signupAlerts";
import {
  archiveResultValidator,
  listPeopleHandler,
  personValidator,
  setArchivedHandler,
  setPhoneHandler,
  setPhoneResultValidator,
} from "./lib/adminFns/people";
import {
  communityKindValidator,
  communityLinkValidator,
  deleteCommunityLinkHandler,
  grantInvitesHandler,
  inviteStatusValidator,
  listCommunityLinksHandler,
  listReferralsHandler,
  referralRowValidator,
  revokeReferralHandler,
  saveCommunityLinkHandler,
  setInvitesOffHandler,
  traceReferralHandler,
} from "./lib/adminFns/referrals";
import { recordAdminAudit } from "./lib/adminFns/audit";
import { codeLimitHandler, codeLimitValidator, resetCodeLimitHandler, resetCodeLimitResultValidator } from "./lib/adminFns/codeLimit";
import {
  SHARED_LINE_CAP,
  addToLinqLine,
  peopleForPhones,
  readTexLine,
  removeFromLinqLine,
  texAllowlistValidator,
  texChangeValidator,
  texPersonValidator,
  type LinqChange,
  type TexAllowlist,
  type TexPerson,
} from "./lib/adminFns/texAllowlist";
import {
  setSignInTextsSenderHandler,
  signInTextsHandler,
  signInTextsValidator,
} from "./lib/adminFns/signInTexts";

export { COUNT_CEILING, ROSTER_LIMIT };
export type { AdminSecretRow, CountedTotal, MetricSeries };

/**
 * Whether to render a link to `/admin`, and nothing more.
 *
 * Every admin read and write authorizes itself server-side. A client that
 * forces this to `true` gets a screen whose every query throws.
 */
export const amIAdmin = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => await viewerIsAdminHelper(ctx),
});

// -- the figures ----------------------------------------------------------

/**
 * Daily counters across the requested window.
 *
 * Zero-filled: a day with no rows reads `0` rather than being absent, because
 * a trend line with holes in it is read as missing data and a zero is a fact.
 *
 * The window is clamped (`clampReportDays`) so an argument cannot ask for a
 * full-table scan.
 */
export const usageReport = query({
  args: { days: v.optional(v.number()), leaveOutStaff: v.optional(v.boolean()) },
  returns: usageReportValidator,
  handler: async (ctx, args) => {
    const actor = await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await usageReportHandler(ctx, { days: args.days, leaveOutStaff: await staffLeftOut(ctx, actor.userId, args) });
  },
});

/** The Agent tab: answer times, outcomes and tool calls. See `lib/adminFns/agentReport.ts`. */
export const agentReport = query({
  args: {
    days: v.optional(v.number()),
    client: v.optional(v.union(v.literal("all"), v.literal("texts"), v.literal("app"))),
    workspace: v.optional(v.string()),
  },
  returns: agentReportValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await agentReportHandler(ctx, args);
  },
});

/** The Tex dashboard (tex.lc/admin): texts handled, spend, and every scored conversation to slice. See `lib/adminFns/texReport.ts`. */
export const texReport = query({
  args: { days: v.optional(v.number()) },
  returns: texReportValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await texReportHandler(ctx, args);
  },
});

/** The AI costs tab: what Jev and the assistant cost, by feature, model, day and account. See `lib/adminFns/aiCostsReport.ts`. */
export const aiCostsReport = query({
  args: { days: v.optional(v.number()) },
  returns: aiCostsReportValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await aiCostsReportHandler(ctx, args);
  },
});

/** One account's drawer on the AI costs tab. `null` for an unknown or malformed user id. See `lib/adminFns/aiCostsReport.ts`. */
export const aiCostsAccount = query({
  args: { userId: v.string(), days: v.optional(v.number()) },
  returns: aiCostsAccountValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await aiCostsAccountHandler(ctx, args);
  },
});

/**
 * The AI costs tab's check against Cloudflare's own usage count. An action,
 * because it asks Cloudflare; the staff check is the internal query every
 * admin action uses. See `lib/adminFns/aiCostsCloudflare.ts`.
 */
export const aiCostsCloudflare = action({
  args: { days: v.optional(v.number()) },
  returns: aiCostsCloudflareValidator,
  handler: async (ctx, args): Promise<AiCostsCloudflare> => {
    try {
      await ctx.runQuery(internal.functions.admin.requireAdminActor, {});
    } catch (error) {
      throw toConvexError(error);
    }
    return await cloudflareCheck(
      {
        CLOUDFLARE_ANALYTICS_TOKEN: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
        CLOUDFLARE_ANALYTICS_ACCOUNT_ID: process.env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID,
      },
      clampAiCostsDays(args.days),
    );
  },
});

/** The Search tab: how long searches take, and which index answered. See `lib/adminFns/searchReport.ts`. */
export const searchReport = query({
  args: {
    days: v.optional(v.number()),
    view: v.optional(v.union(v.literal("screen"), v.literal("app"), v.literal("ai"))),
    workspace: v.optional(v.string()),
  },
  returns: searchReportValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await searchReportHandler(ctx, args);
  },
});

// -- Jev smarts -----------------------------------------------------------

/**
 * Jev usage and estimated cost per feature, with each kill switch's state.
 * Counts only: no question, answer, path or workspace name. See
 * `lib/jev/README.md`.
 */
export const jevUsageReport = query({
  args: { days: v.optional(v.number()) },
  returns: jevUsageReportValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await jevUsageReportHandler(ctx, args);
  },
});

/**
 * The kill switch: one feature, or `"*"` for every Jev feature at once.
 * `off: null` removes the switch, returning the feature to its registry
 * default. Takes effect on the next request; a run in progress finishes the
 * request it is on and is refused the rest only when it next opens a session.
 */
export const setJevSwitch = mutation({
  args: { feature: v.string(), off: v.union(v.boolean(), v.null()), reason: v.optional(v.string()) },
  returns: v.object({ feature: v.string(), off: v.union(v.boolean(), v.null()) }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    const result = await setJevSwitchHandler(ctx, args);
    console.log(JSON.stringify({ event: "jev_switch", feature: result.feature, off: result.off, by: actor.userId }));
    return result;
  },
});

// -- the waitlist ---------------------------------------------------------

/**
 * Who is waiting to be let in. See `lib/waitlist.ts` for what admits an
 * address and `lib/adminFns/waitlist.ts` for the handlers.
 */
export const listWaitlist = query({
  args: {
    status: waitlistStatusValidator,
    /** Only rows whose answer contains this, any case. */
    search: v.optional(v.string()),
    /** Only rows with an answer. */
    answered: v.optional(v.boolean()),
  },
  returns: v.object({
    rows: v.array(waitlistRowValidator),
    more: v.boolean(),
    counts: v.object({ waiting: v.number(), admitted: v.number() }),
    /** Present when a filter was applied. */
    filter: v.optional(waitlistFilterValidator),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await listWaitlistHandler(ctx, args.status, { search: args.search, answered: args.answered });
  },
});

/**
 * Joins and admissions per landing page (`/a` to `/c`) and ad, for the
 * Waitlist tab's summary. Staff only, like the list above.
 */
export const waitlistLandingCounts = query({
  args: {},
  returns: landingCountsValidator,
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await landingCountsHandler(ctx);
  },
});

/** Let people in. Each is mailed "you're in" once. */
export const admitWaitlist = mutation({
  args: { ids: v.array(v.id("waitlist")) },
  returns: v.object({ changed: v.number() }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await admitHandler(ctx, args.ids, actor);
  },
});

/** Take people off the list. They are not told. */
export const removeFromWaitlist = mutation({
  args: { ids: v.array(v.id("waitlist")) },
  returns: v.object({ changed: v.number() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await removeHandler(ctx, args.ids);
  },
});

/** Let pasted addresses in before they ask. */
export const addToWaitlist = mutation({
  args: { emails: v.string() },
  returns: v.object({ changed: v.number(), invalid: v.array(v.string()) }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await addEmailsHandler(ctx, args.emails, actor);
  },
});

/** How many people let in by phone before texts existed were never told. */
export const untoldPhoneWaitlist = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await untoldCountHandler(ctx);
  },
});

/** Text each of them "You're in", once. */
export const textUntoldPhoneWaitlist = mutation({
  args: {},
  returns: v.object({ texted: v.number(), left: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await textUntoldHandler(ctx);
  },
});

/** Whether the caller is mailed about each new signup, and at which address. */
export const getSignupAlerts = query({
  args: {},
  returns: v.object({ on: v.boolean(), email: v.string() }),
  handler: async (ctx) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await getSignupAlertsHandler(ctx, actor);
  },
});

/** Turn the caller's signup alerts on or off. See `signupAlerts.ts`. */
export const setSignupAlerts = mutation({
  args: { on: v.boolean() },
  returns: v.object({ on: v.boolean(), email: v.string() }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await setSignupAlertsHandler(ctx, actor, args.on);
  },
});

// -- people -----------------------------------------------------------------

/**
 * Who somebody is: addresses, username, phone, workspaces. Searched by any
 * of them. See `lib/adminFns/people.ts`.
 */
export const listPeople = query({
  args: { search: v.string(), archived: v.optional(v.boolean()) },
  returns: v.array(personValidator),
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await listPeopleHandler(ctx, args.search, args.archived ?? false);
  },
});

/** Hide an account from the console, or bring it back. Deletes nothing. */
export const setPersonArchived = mutation({
  args: { userId: v.id("users"), archived: v.boolean() },
  returns: archiveResultValidator,
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await setArchivedHandler(ctx, actor, args.userId, args.archived);
  },
});

/** Set or remove somebody's phone; a typed phone counts as confirmed. */
export const setPersonPhone = mutation({
  args: { userId: v.id("users"), phone: v.union(v.string(), v.null()) },
  returns: setPhoneResultValidator,
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await setPhoneHandler(ctx, actor, args.userId, args.phone);
  },
});

/** How many "Check it's you" codes this person was mailed this hour. See `lib/adminFns/codeLimit.ts`. */
export const personCodeLimit = query({
  args: { userId: v.id("users") },
  returns: codeLimitValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await codeLimitHandler(ctx, args.userId);
  },
});

/** Give back this person's hour of "Check it's you" codes, so the next can be sent now. */
export const resetPersonCodeLimit = mutation({
  args: { userId: v.id("users") },
  returns: resetCodeLimitResultValidator,
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await resetCodeLimitHandler(ctx, actor, args.userId);
  },
});

// -- invited by friends, and community links -------------------------------

/**
 * Every referral invite, newest first, with what became of it. See
 * `lib/referrals.ts` for the rules and `lib/adminFns/referrals.ts` for these.
 */
export const listReferrals = query({
  args: {},
  returns: v.object({
    rows: v.array(referralRowValidator),
    more: v.boolean(),
    counts: v.object({
      pending: v.number(),
      joined: v.number(),
      expired: v.number(),
      cancelled: v.number(),
      revoked: v.number(),
    }),
    invitesOff: v.boolean(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await listReferralsHandler(ctx);
  },
});

/** One invite's story: sent, used, and who the new person invited next. */
export const traceReferral = query({
  args: { inviteId: v.id("referralInvites") },
  returns: v.union(
    v.null(),
    v.object({
      email: v.string(),
      status: inviteStatusValidator,
      inviterHandle: v.union(v.null(), v.string()),
      sentAt: v.number(),
      expiresAt: v.number(),
      cancelledAt: v.union(v.null(), v.number()),
      revokedAt: v.union(v.null(), v.number()),
      joinedAt: v.union(v.null(), v.number()),
      joinedHandle: v.union(v.null(), v.string()),
      onward: v.array(v.object({ email: v.string(), status: inviteStatusValidator, sentAt: v.number() })),
    }),
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await traceReferralHandler(ctx, args.inviteId);
  },
});

/** Stop an unused invite. It stays used and nobody is told. */
export const revokeReferral = mutation({
  args: { inviteId: v.id("referralInvites") },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await revokeReferralHandler(ctx, args.inviteId, actor);
  },
});

/** Give one person more invites. */
export const grantInvites = mutation({
  args: { userId: v.id("users"), add: v.number() },
  returns: v.object({ extra: v.number() }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await grantInvitesHandler(ctx, args.userId, args.add, actor);
  },
});

/** Pause or resume new invites for everyone. */
export const setInvitesOff = mutation({
  args: { off: v.boolean() },
  returns: v.object({ invitesOff: v.boolean() }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await setInvitesOffHandler(ctx, args.off, actor);
  },
});

/** The Discord join link and every other outside link, as the app shows them. */
export const listCommunityLinks = query({
  args: {},
  returns: v.array(communityLinkValidator),
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await listCommunityLinksHandler(ctx);
  },
});

/** Add or change one outside link. */
export const saveCommunityLink = mutation({
  args: {
    id: v.optional(v.id("communityLinks")),
    kind: communityKindValidator,
    label: v.string(),
    url: v.string(),
    audience: v.union(v.literal("members"), v.literal("everyone")),
  },
  returns: v.object({ id: v.id("communityLinks") }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await saveCommunityLinkHandler(ctx, args, actor);
  },
});

/** Remove one outside link. */
export const deleteCommunityLink = mutation({
  args: { id: v.id("communityLinks") },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await deleteCommunityLinkHandler(ctx, args.id, actor);
  },
});

// -- the census -----------------------------------------------------------

/**
 * The platform census: who is here, what they built, and what we run for them.
 *
 * See `lib/adminFns/census.ts`'s `censusReportHandler` for why this is not
 * part of `usageReport`, why every figure here is a floor when the page
 * filled, and the standing rule that this stays metadata only.
 */
export const censusReport = query({
  args: { days: v.optional(v.number()), leaveOutStaff: v.optional(v.boolean()) },
  returns: censusReportValidator,
  handler: async (ctx, args) => {
    const actor = await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await censusReportHandler(ctx, { days: args.days, leaveOutStaff: await staffLeftOut(ctx, actor.userId, args) });
  },
});

// -- the secrets ----------------------------------------------------------

/**
 * Every stored integration credential, as metadata.
 *
 * `encryptedValue` is not selected, not decrypted, and not returned. The
 * envelope never leaves the database through this function — not even in its
 * sealed form, because a sealed envelope plus a leaked key is the credential,
 * and a ciphertext on a client is a ciphertext an attacker can keep.
 */
export const listSecrets = query({
  args: {},
  returns: v.array(
    v.object({
      name: v.string(),
      fingerprint: v.string(),
      description: v.optional(v.string()),
      updatedAt: v.number(),
      createdAt: v.number(),
      updatedByEmail: v.optional(v.string()),
    }),
  ),
  handler: async (ctx): Promise<AdminSecretRow[]> => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await listSecretsHandler(ctx);
  },
});

/**
 * Store or replace one integration credential.
 *
 * An action rather than a mutation because `encryptSecret` draws a random IV,
 * which a Convex mutation may not do — the same split `bindStorage` uses for a
 * customer's storage key, and for the same reason.
 *
 * Replacing is deliberately the same call as creating. A separate "rotate"
 * path would be a second place for the envelope to be written, and the
 * difference an operator cares about — did this change, and to what — is the
 * fingerprint, which both paths recompute.
 */
export const setSecret = action({
  args: {
    name: v.string(),
    value: v.string(),
    description: v.optional(v.string()),
  },
  returns: v.object({ name: v.string(), fingerprint: v.string() }),
  handler: async (ctx, args): Promise<{ name: string; fingerprint: string }> => {
    let actor: AdminActor;
    let name: string;
    let value: string;
    let description: string | undefined;
    try {
      // An action has no `ctx.db`, so the authorization is a query call. It is
      // still server-side and still the same predicate — `runQuery` of an
      // internal query that re-derives the identity from the request, never a
      // boolean the client passed in.
      actor = await ctx.runQuery(internal.functions.admin.requireAdminActor, {});
      ({ name, value, description } = normalizeSecretInput(args));
    } catch (error) {
      throw toConvexError(error);
    }

    return await setSecretHandler(ctx, actor, name, value, description);
  },
});

export const deleteSecret = mutation({
  args: { name: v.string() },
  returns: v.object({ name: v.string() }),
  handler: async (ctx, args) => {
    let actor: AdminActor;
    let name: string;
    try {
      actor = await requireAdmin(ctx);
      name = normalizeSecretName(args.name);
    } catch (error) {
      throw toConvexError(error);
    }

    return await deleteSecretHandler(ctx, actor, name);
  },
});

// -- who may text Tex -------------------------------------------------------

/**
 * The Linq line's contact list: the only numbers whose texts reach Tex, twenty
 * on the free shared line. Linq keeps the list; this reads it and says whose
 * each number is. See `lib/adminFns/texAllowlist.ts`.
 */
export const texAllowlist = action({
  args: {},
  returns: texAllowlistValidator,
  handler: async (ctx): Promise<TexAllowlist> => {
    try {
      await ctx.runQuery(internal.functions.admin.requireAdminActor, {});
    } catch (error) {
      throw toConvexError(error);
    }
    const line = await readTexLine({ LINQ_API_KEY: process.env.LINQ_API_KEY, TEX_NUMBER: process.env.TEX_NUMBER, TEX_LINE_NUMBERS: process.env.TEX_LINE_NUMBERS });
    if (line.state !== "shared") return line;
    const people: TexPerson[] = await ctx.runQuery(internal.functions.admin.texPeople, {
      phones: line.contacts.map((contact) => contact.phone),
    });
    const contacts = line.contacts.map((contact, i) => ({ ...contact, person: people[i] ?? null }));
    return { state: "shared" as const, line: line.line, cap: SHARED_LINE_CAP, contacts };
  },
});

/** Add a number to Tex's list, or free its slot. Refuses a twenty-first. */
export const changeTexAllowlist = action({
  args: { phone: v.string(), change: v.union(v.literal("add"), v.literal("remove")) },
  returns: texChangeValidator,
  handler: async (ctx, args): Promise<LinqChange> => {
    try {
      await ctx.runQuery(internal.functions.admin.requireAdminActor, {});
    } catch (error) {
      throw toConvexError(error);
    }
    const env = { LINQ_API_KEY: process.env.LINQ_API_KEY };
    const result =
      args.change === "add" ? await addToLinqLine(env, args.phone) : await removeFromLinqLine(env, args.phone);
    if (result.status === "added" || result.status === "removed") {
      await ctx.runMutation(internal.functions.admin.recordTexAllowlist, {
        phone: result.phone,
        added: result.status === "added",
      });
    }
    return result;
  },
});

// -- internals ------------------------------------------------------------

/**
 * The authorization an action cannot perform for itself.
 *
 * Internal, and it returns the actor rather than a boolean so the calling
 * action cannot proceed having merely *asked* whether the caller is staff.
 */
export const requireAdminActor = internalQuery({
  args: {},
  handler: async (ctx): Promise<AdminActor> => {
    try {
      return await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
  },
});

export const applySecret = internalMutation({
  args: {
    actorUserId: v.id("users"),
    actorEmail: v.string(),
    name: v.string(),
    envelope: v.string(),
    fingerprint: v.string(),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => applySecretHandler(ctx, args),
});

export const secretEnvelope = internalQuery({
  args: { name: v.string() },
  handler: async (ctx, args): Promise<Doc<"appSecrets"> | null> =>
    await ctx.db
      .query("appSecrets")
      .withIndex("by_name", (q) => q.eq("name", args.name))
      .unique(),
});

/** The envelopes for `readIntegrationSecrets`, in the order asked. */
export const secretEnvelopes = internalQuery({
  args: { names: v.array(v.string()) },
  handler: async (ctx, args): Promise<Array<Doc<"appSecrets"> | null>> =>
    await Promise.all(
      args.names.slice(0, 8).map(async (name) => await ctx.db.query("appSecrets").withIndex("by_name", (q) => q.eq("name", name)).unique()),
    ),
});

/** Who sign-in codes come from, and whether they say Context. */
export const signInTexts = query({
  args: {},
  returns: signInTextsValidator,
  handler: async (ctx) => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await signInTextsHandler(ctx);
  },
});

/** Set the Messaging Service sign-in codes are texted through; empty clears it. */
export const setSignInTextsSender = mutation({
  args: { messagingServiceSid: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    return await setSignInTextsSenderHandler(ctx, args.messagingServiceSid, actor);
  },
});

/**
 * Open one integration credential, for the server code that uses it.
 *
 * **Internal, and it must stay internal.** `__tests__/structure.test.ts` walks
 * the call graph from every public function and fails if one reaches
 * `decryptSecret`; this is the reason that test covers this file. The D1
 * provisioner, the payment integration and the mail integration call it. A
 * screen never does.
 *
 * Returns `null` for an absent name rather than throwing, because "this
 * integration is not configured yet" is an ordinary state a caller should
 * handle with a clear message, not an exception it has to classify.
 */
export const readIntegrationSecret = internalAction({
  args: { name: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const name = normalizeSecretName(args.name);
    const row: Doc<"appSecrets"> | null = await ctx.runQuery(
      internal.functions.admin.secretEnvelope,
      { name },
    );
    if (row === null) return null;
    return await decryptSecret(row.encryptedValue, requireKeyset(), {
      platform: "integration",
    });
  },
});

/**
 * Several integration secrets in one action and one read (`secretEnvelopes`), each answered as `readIntegrationSecret`
 * answers it, in the order asked. The binding answer asks for both D1 secrets on every open (Convex overage cut).
 */
export const readIntegrationSecrets = internalAction({
  args: { names: v.array(v.string()) },
  handler: async (ctx, args): Promise<Array<string | null>> => {
    if (args.names.length > 8) throw new Error("At most 8 secrets at once.");
    const names = args.names.map(normalizeSecretName);
    const rows: Array<Doc<"appSecrets"> | null> = await ctx.runQuery(internal.functions.admin.secretEnvelopes, { names });
    return await Promise.all(
      rows.map(async (row) => (row === null ? null : await decryptSecret(row.encryptedValue, requireKeyset(), { platform: "integration" }))),
    );
  },
});

/** Whose each of Tex's listed numbers is, for `texAllowlist`. */
export const texPeople = internalQuery({
  args: { phones: v.array(v.string()) },
  returns: v.array(texPersonValidator),
  handler: async (ctx, args): Promise<TexPerson[]> => {
    await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    return await peopleForPhones(ctx, args.phones);
  },
});

/** The admin trail for a change to Tex's list: the last four digits only. */
export const recordTexAllowlist = internalMutation({
  args: { phone: v.string(), added: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const actor = await requireAdmin(ctx).catch((error: unknown) => {
      throw toConvexError(error);
    });
    await recordAdminAudit(ctx, actor, args.added ? "tex.allowlist_added" : "tex.allowlist_removed", "tex", {
      phone: args.phone.slice(-4),
    });
    return null;
  },
});
