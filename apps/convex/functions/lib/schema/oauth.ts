import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * MCP OAuth clients, parked authorizations, and per-client grants.
 *
 * One slice of the control-plane schema, spread into `defineSchema` by
 * `apps/convex/schema.ts` in declaration order. Metadata only — see that
 * file's header.
 */
export const oauthTables = {
  /**
   * MCP clients registered dynamically (RFC 7591). A client is a piece of
   * software, not a person and not a tenant — it grants nothing on its own.
   * Authority lives in `oauthGrants`.
   */
  oauthClients: defineTable({
    clientId: v.string(),
    clientName: v.string(),
    redirectUris: v.array(v.string()),
    /** `null` for public clients (PKCE, no secret to store). */
    hashedClientSecret: v.union(v.string(), v.null()),
    /**
     * How the client proves who it is at the token endpoint.
     *
     * Stored rather than inferred from `hashedClientSecret === null`, because
     * the two can disagree and the disagreement is the interesting case: a
     * client that registered `none` but somehow acquired a stored secret must
     * still be treated as public, and a client that registered
     * `client_secret_post` and has no stored secret is broken rather than
     * silently public. RFC 7591's `client_secret_basic` is normalized to
     * `client_secret_post` by the gateway before it reaches here — one
     * credential-presentation path is one path to get wrong.
     *
     * Optional only because rows written before this field existed predate the
     * gateway flow entirely; readers fall back to the `hashedClientSecret`
     * shape.
     */
    tokenEndpointAuthMethod: v.optional(
      v.union(v.literal("none"), v.literal("client_secret_post")),
    ),
    /**
     * The rest of the RFC 7591 registration, kept because a re-registration
     * after a redeploy must be able to reproduce what the client asked for.
     * None of it is authority: the gateway enforces grant types and response
     * types itself, and `scope` here is a request, not a grant.
     */
    grantTypes: v.optional(v.array(v.string())),
    responseTypes: v.optional(v.array(v.string())),
    scope: v.optional(v.string()),
    applicationType: v.optional(v.union(v.literal("native"), v.literal("web"))),
    /**
     * RFC 7591's `software_id`: what the client says it *is*, as opposed to
     * what it called itself this time.
     *
     * **Client-asserted, and nothing here pretends otherwise.** Registration is
     * unauthenticated by construction, so anything that can register can claim
     * any string. It is stored because one reader needs it —
     * `approveOwnMachineGrant`, which mints the desktop shell's machine grant
     * with no approve screen and refuses to do that for a client that did not
     * declare itself the shell. That check is a *scope* on a convenience, never
     * an authentication: what actually bounds the convenience is that the code
     * can only be delivered to a loopback listener on the person's own machine
     * and the grant is exactly the default scope. See
     * `functions/lib/machineGrant.ts`.
     *
     * Optional: every client registered before this field existed has none, and
     * absent is refused by the one reader, which is the safe direction.
     */
    softwareId: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_clientId", ["clientId"]),

  /**
   * An authorization request parked by the gateway, and — once a human has
   * approved it — the single-use code that closes the flow.
   *
   * **One row, two phases, on purpose.** The alternative is a `requests` table
   * and a `codes` table, and then "the code carries the challenge forward
   * unchanged" is a join that a future refactor can get wrong. Here the code
   * cannot exist apart from the request that produced it, and the PKCE
   * challenge the gateway will verify against is the same field the gateway
   * wrote when it parked the request.
   *
   * `hashedCode` is a hash, not the code. The plaintext exists in the redirect
   * that carried it to the client and nowhere else — the same rule the grants
   * table follows, for the same reason: a dump of this table must not be a set
   * of spendable codes.
   *
   * `status` is what makes redemption single-use. `consume` moves `approved` →
   * `consumed` in the same transaction that reads the row, so two concurrent
   * redemptions cannot both see `approved`.
   */
  oauthAuthorizations: defineTable({
    /** Opaque, high-entropy, and the only handle on this row. */
    requestId: v.string(),
    clientId: v.string(),
    /** Exactly the URI the flow started with. Re-checked at the token call. */
    redirectUri: v.string(),
    state: v.union(v.string(), v.null()),
    codeChallenge: v.string(),
    /** S256 only. `plain` makes the challenge the verifier, which is no PKCE at all. */
    codeChallengeMethod: v.literal("S256"),
    /**
     * What the client **asked for**. A request, never a grant.
     *
     * Kept after approval rather than overwritten, because "what was asked" and
     * "what was given" are different facts, and an audit trail that cannot tell
     * them apart cannot show that a person narrowed anything.
     */
    scope: v.string(),
    /**
     * What the person **actually approved**, space-delimited.
     *
     * Written by `applyApproval` and by nothing else, already narrowed to the
     * request and already clamped to what the approver's role could hand over.
     * This is the field the token exchange reads, so a scope the person
     * unticked is a scope no grant ever carries.
     *
     * Optional only because a row that has not been approved yet has no answer.
     * An `approved` row without it can only be one parked before this field
     * existed — at most one authorization window old, since a request lives ten
     * minutes — and `consumeAuthorizationCode` falls back to `scope` for those.
     * That fallback cannot widen anything: `context:private` was not a grantable
     * scope when such a row was written, so the widest thing it reconstructs is
     * the old read/write pair, at `team` tier.
     */
    grantedScope: v.optional(v.string()),
    resource: v.union(v.string(), v.null()),
    /** A preselection hint for the consent screen. The person still chooses. */
    requestedWorkspaceSlug: v.union(v.string(), v.null()),
    /**
     * `pending` → `approved` → `consumed` is the happy path; `pending` →
     * `denied` is the person saying no.
     *
     * `denied` is a distinct terminal state rather than a reuse of `consumed`
     * because the two mean opposite things — one produced a code that was
     * spent, the other produced no code at all — and an audit trail that cannot
     * tell "the user refused" from "the client redeemed" is not worth keeping.
     * Everything downstream already fails closed on it: the consent screen
     * shows only `pending`, and `consumeAuthorizationCode` requires `approved`.
     */
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("consumed"),
      v.literal("denied"),
    ),
    /** SHA-256 of the authorization code. Set when a person approves. */
    hashedCode: v.optional(v.string()),
    /** The workspace the person picked. Never something the gateway named. */
    workspaceId: v.optional(v.id("workspaces")),
    /** The person who approved. Never something the gateway named. */
    userId: v.optional(v.id("users")),
    approvedAt: v.optional(v.number()),
    consumedAt: v.optional(v.number()),
    /** When the person refused. Set with `status: "denied"`, and only then. */
    deniedAt: v.optional(v.number()),
    /** Both phases expire. RFC 6749 §4.1.2 wants a code dead within 10 minutes. */
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_requestId", ["requestId"])
    .index("by_hashedCode", ["hashedCode"])
    /**
     * For the sweep, and for nothing else.
     *
     * An expired row is inert — every reader checks `expiresAt` — but inert is
     * not the same as gone, and this table grows by one row per authorization
     * attempt forever. The cron in `crons.ts` walks this index; without it the
     * sweep would be a full table scan of the thing it is trying to keep small.
     */
    .index("by_expiresAt", ["expiresAt"]),

  /**
   * One row per connected AI client, per user, per workspace — individually
   * revocable. Revoking ChatGPT must not log Claude out, which is why the
   * grant, not the user session, is the unit of authority.
   */
  oauthGrants: defineTable({
    /** Ephemeral first-party browser instance; never an authorization credential. */
    consoleInstanceId: v.optional(v.string()),
    /** The app's own grant: the sign-in that minted it, whose end ends it (`lib/accessHandOff/signedOut.ts`). */
    authSessionId: v.optional(v.id("authSessions")),
    /**
     * A Tex group chat's grant (`functions/textGroups.ts`): the chat it was
     * minted for, everyone else in it, and the tagger's own workspace the turn
     * is metered on. The grant resolves only while every one of them is still a
     * member of `workspaceId` (`lib/controlPlane/liveGrants.ts`).
     */
    texGroup: v.optional(
      v.object({
        groupId: v.id("textGroups"),
        coViewerIds: v.array(v.id("users")),
        meterWorkspaceId: v.id("workspaces"),
        /**
         * `guestGroupId` is left by guest mode (retired 2026-10-31): a grant holding one reads nothing
         * (`lib/controlPlane/liveGrants.ts`). `guestTagger`: whether the person who tagged Tex is a
         * guest (not a member of `workspaceId`), so the grant is the binder's and acts for nobody's own account.
         */
        guestGroupId: v.optional(v.id("workspaceGroups")),
        guestTagger: v.optional(v.boolean()),
        /**
         * Invited family (`lib/textGroupInvited.ts`): the phone invitations the chat counted as members, each of
         * which must still count for the grant to resolve, and the invitation's role when an invited person tagged
         * Tex, so the grant is the binder's, clamped to that role, and acts for nobody's own account.
         */
        coInvitationIds: v.optional(v.array(v.id("workspaceInvitations"))),
        /**
         * The hashed access token of the newest turn an account holder tagged Tex for themselves (the grant's person, or a
         * home-only grant's `taggerId`) (Dev2, 2026-11-12: a login
         * they saved for themselves, "only me", is used in the chat on their own tag). Compared with the token a
         * session presents, so a guest's or invited person's turn on the same grant, which acts through it, never
         * counts as its person's own (`lib/controlPlane/session.ts` `texOwnTag`).
         */
        ownTagToken: v.optional(v.string()),
        /**
         * The hashed tokens of the newest turns the grant's own person started with a text (`lib/groupTexter.ts`): what a
         * finished turn is told apart by from a job's report or a check-in on the same grant. Counting only, never access.
         */
        textTokens: v.optional(v.array(v.string())),
        /**
         * Who was in the chat on that newest own tag, as keyed hashes of their numbers (`lib/groupHoldPeople.ts`): what an
         * answer held on that tag is recorded with (`functions/groupHolds.ts`), never a number a caller names.
         */
        ownTagPresent: v.optional(v.array(v.string())),
        invitedTaggerRole: v.optional(v.union(v.literal("editor"), v.literal("member"))),
        /**
         * A home-only grant (`lib/textGroupHomeOnly.ts`, decided by the owner, 2026-10-31): minted on the pinned
         * workspace, reads only the chat's own home there, as the chat reads, and is held for its sponsor, who pays.
         * `taggerId` is the account that tagged Tex; `guestPhone` the number of a guest who did. Usage is recorded
         * against one or the other, never both. `guestPhone` is kept in the control plane only, never in logs.
         */
        homeOnly: v.optional(v.literal(true)),
        taggerId: v.optional(v.id("users")),
        guestPhone: v.optional(v.string()),
        /**
         * A group chat's turn's reach (`lib/textGroupReach.ts`, decided by the owner, 2026-10-31; the asker's since
         * 2026-11-25): the shared workspaces it read as of the turn that minted this grant, and the account holders it was
         * worked out for.
         * Only a snapshot of what to re-check: the rows a request is given are the ones that still hold for every one
         * of `reachPeople` and the holder (`grant.userId`), and for every number in `reachGuests` (people with no
         * account) still invited by phone there, re-read per request. Absent or empty: the home alone.
         */
        reach: v.optional(v.array(v.id("workspaces"))),
        reachPeople: v.optional(v.array(v.id("users"))),
        reachGuests: v.optional(v.array(v.string())),
        /**
         * Whose reach this grant carries (Dev2, 2026-11-25, `docs/decisions/texting-assistant.md`): `asker`,
         * the shared workspaces of the person who asked (held by them, or by the sponsor for a guest's ask), with
         * `reachPeople` that one person; `chat`, the chat's reach, for a turn nobody asked for; `home`, the chat's
         * home alone, for the judge that reads a group message before any turn (`lib/textGroupHomeSession.ts`). Absent
         * on a grant minted before, which is never reused.
         */
        reachFor: v.optional(v.union(v.literal("asker"), v.literal("chat"), v.literal("home"))),
        /**
         * A Lab test chat's grant in one of a developer's own group chats (`lib/textGroupLabSession.ts`, plan step 5):
         * never reused for a real turn's grant, nor a real one for it (`textGroupHomeOnly.ts` `mintHomeOnlyGrant`).
         */
        lab: v.optional(v.literal(true)),
      }),
    ),
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    clientId: v.string(),
    /**
     * Exactly what the person approved — **including the privacy tier**.
     *
     * `context:private` here is the only record that this client may reach
     * notes marked private, and its absence is the only record that it may not.
     * There is deliberately no separate `visibilityTier` column: a tier stored
     * twice is a tier that can disagree with itself, and the direction that
     * disagreement fails is "an AI client reads more than the person allowed".
     * The gateway derives the tier from this array on every request rather than
     * from the approver's role, so an owner who granted `team` keeps `team`
     * forever. See `functions/lib/consentScopes.ts`.
     *
     * A grant written before the tier was grantable carries no
     * `context:private`, and therefore resolves to `team`. Fail-closed: a
     * legacy row narrows rather than keeping the widest tier by default.
     */
    scopes: v.array(v.string()),
    /** Hash only. A raw refresh token never touches this database. */
    hashedRefreshToken: v.string(),
    /**
     * Hash only, same rule. This is what an inbound MCP request is resolved
     * by: the gateway forwards the bearer token the client presented, verbatim
     * over TLS, and it is hashed here on arrival.
     *
     * The direction is deliberate and it is the reason a dump of this table is
     * inert. If the gateway sent the *hash* instead, the stored value would be
     * a working credential and one database leak plus the gateway secret would
     * impersonate every connected client.
     *
     * Optional because grants written before the access-token flow existed
     * have none — and a grant with no access-token hash simply never resolves
     * an inbound request, which is the correct fail-closed behaviour.
     */
    hashedAccessToken: v.optional(v.string()),
    /** Epoch ms. A grant whose access token has expired resolves to nothing. */
    accessTokenExpiresAt: v.optional(v.number()),
    /**
     * The refresh-token hash this grant most recently rotated away from.
     *
     * OAuth 2.1 §4.3.1 makes rotation mandatory for public clients, which
     * makes reuse detection mandatory too: a refresh token presented twice is
     * a refresh token that leaked. Keeping one generation of history is what
     * lets `rotateGrant` tell "an unknown token" (refuse) from "a token this
     * grant already retired" (refuse **and** revoke the grant, because
     * somebody else is holding it).
     */
    previousHashedRefreshToken: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("revoked")),
    lastUsedAt: v.optional(v.number()),
    /**
     * Epoch ms of the last `tools/list` this grant's client asked for.
     *
     * A client caches our tool list and re-fetches on its own schedule, so a
     * connection can go on describing our tools as they were the day it
     * connected. `orient` names what changed since this moment (or since
     * `createdAt` for a client that has not listed since the field existed),
     * which is the only way to reach a client that never refreshes. A time,
     * nothing about what was listed.
     */
    toolsListedAt: v.optional(v.number()),
    /**
     * When this grant's token last came in a URL (`/t/<token>/...`) rather
     * than an Authorization header, at most hourly, and the coarse route it
     * came on (`mcp`, `presence`, ...). What says whether removing the URL
     * form would break a connection (`functions/tokenTransport.ts`).
     */
    pathTokenSeenAt: v.optional(v.number()),
    pathTokenRoute: v.optional(v.string()),
    /** Retired, never read or written: a bot's binding is kept in its workspace's object (`apps/mcp/src/workspaceStore/mailBots.js`). */
    bots: v.optional(v.array(v.object({ workspaceId: v.id("workspaces"), bot: v.string(), name: v.string() }))),
    /** Explicit Stop on this connection. Missing on old grants, where Stop only left an audit entry. */
    flagChangesStopped: v.optional(v.boolean()),
    /** Explicit Allow, including approvals made before staff write access became the default. */
    maySetFlags: v.optional(v.object({ at: v.number() })),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_user", ["userId"])
    .index("by_workspace_user", ["workspaceId", "userId"])
    // The live connections alone, so a list of them never reads the revoked
    // rows nothing sweeps (`grants.listGrants` with `activeOnly`).
    .index("by_workspace_status", ["workspaceId", "status"])
    /** The active grants of AI apps, without Context's own (`lib/outsideGrants.ts`). */
    .index("by_status_client", ["status", "clientId"])
    .index("by_workspace_user_status", ["workspaceId", "userId", "status"])
    // The console mint's read (`agentGrant.applyConsoleGrantWork`): one
    // client's live rows for a person in a workspace, so another client's
    // touch, mint or revoke is outside the range it read and does not
    // conflict with it (Sentry CONTEXT-LC-MOBILE-19).
    .index("by_workspace_user_client_status", ["workspaceId", "userId", "clientId", "status"])
    .index("by_refresh_token", ["hashedRefreshToken"])
    .index("by_access_token", ["hashedAccessToken"])
    .index("by_previous_refresh_token", ["previousHashedRefreshToken"])
    .index("by_path_token_seen", ["pathTokenSeenAt"])
    .index("by_user_status_client", ["userId", "status", "clientId"])
    .index("by_may_set_flags", ["maySetFlags.at"]),

  /**
   * A texting grant's access tokens that a newer mint replaced but that have
   * not expired yet (`textLinks.applyTextsGrant`). Every text, job and review
   * opens its own session, and one live texting grant per person used to mean
   * each mint killed the token a turn already running was using: its next
   * control-plane call (counting the turn) came back "no such grant" and the
   * person was told "I can't answer right now" (2026-10-31, a question sent
   * while a job started). Hashes only, honoured only while the grant itself is
   * live (`liveGrants.resolveLiveGrant`), swept at the next mint, and deleted
   * with the account.
   */
  textsEarlierTokens: defineTable({
    grantId: v.id("oauthGrants"),
    hashedAccessToken: v.string(),
    expiresAt: v.number(),
    /**
     * A seat run's bounded token (SUPA-254, `lib/controlPlane/seatRunGrants.ts`): a texting token that is never the
     * grant's own and never an earlier one, resolved only as a session that reads what the team can open in this one
     * shared workspace and answers these asks on this note. `earlierTextsToken` never takes a row that has it.
     */
    seatRun: v.optional(
      v.object({
        workspaceId: v.id("workspaces"),
        path: v.string(),
        mailboxId: v.string(),
        asks: v.array(v.object({ at: v.string(), from: v.string(), writer: v.optional(v.id("users")), attempt: v.optional(v.number()) })),
        person: v.optional(v.array(v.string())),
      }),
    ),
  })
    .index("by_access_token", ["hashedAccessToken"])
    .index("by_grant", ["grantId"]),

  /**
   * One row per person who has used an AI client other than this app, written
   * the first time a grant of theirs is stamped and never patched
   * (`lib/agentUse.ts`): the invite card's question, asked without reading
   * and re-reading every grant they hold.
   */
  agentUse: defineTable({
    userId: v.id("users"),
    firstAt: v.number(),
  }).index("by_user", ["userId"]),
};
