/**
 * The session route's answers: the grants a presence socket may join under,
 * the session a token resolves to, and owner clearance for the gateway routes
 * that act on somebody's behalf.
 *
 * Split out of `functions/controlPlane.ts`, which keeps every registered
 * function and wires these handlers to them; this module registers none. It is on the gateway's path,
 * so `scripts/check-exit-is-ungated.mjs` scans it exactly as it scans that
 * file.
 */

import { v } from "convex/values";
import type { Infer, ObjectType } from "convex/values";
import type { QueryCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { TOKEN_HASH_PATTERN } from "../crypto";
import { loadGrantWorkspaces, type GrantRemember } from "./grantCache";
import {
  addressable,
  contextsForGrant,
  holdsGrantedNames,
  resolveLiveGrant,
  resolveRunGrant,
  texChatIdOf,
  validateLiveGrantRecord,
  type LiveGrant,
  type RunGrantInfo,
} from "./liveGrants";
import { TEX_MACHINE_RUN_CLIENT_ID } from "../texMachineRules";
import { isDesktopShellClient } from "../machineGrant";
import { askerOf } from "../textGroupReach";
import { resolveHelperGrant, type HelperInfo } from "./helperGrants";
import { resolveSeatRunGrant, seatRunScopes, seatRunWorkspaces, type SeatRunGrant } from "./seatRunGrants";
import { userIsStaff } from "../admin";

export const resolveLivePresenceGrantsArgs = {
  expectedWorkspaceId: v.string(),
  grantIds: v.array(v.string()),
};

export const resolveLivePresenceGrantsReturns = v.array(
  v.union(
    v.null(),
    v.object({
      grantId: v.id("oauthGrants"),
      workspaceId: v.id("workspaces"),
      scopes: v.array(v.string()),
      role: v.string(),
      kind: v.union(v.literal("personal"), v.literal("shared")),
      grantedNames: v.optional(v.array(v.string())),
      userId: v.optional(v.id("users")),
    }),
  ),
);

/**
 * Resolve a bounded batch of already-issued grants for the live relay.
 *
 * The caller supplies a grant id only as a candidate.  Every row is validated
 * against current membership, client registration, expiry and the current
 * context set before it is returned.  Invalid entries deliberately become
 * null in their original position so a stale peer grant cannot suppress valid
 * peers in the same relay request.
 */
export async function resolveLivePresenceGrantsHandler(
  ctx: QueryCtx,
  args: ObjectType<typeof resolveLivePresenceGrantsArgs>,
) {
  if (
    args.grantIds.length > 24 ||
    new Set(args.grantIds).size !== args.grantIds.length
  ) {
    // The HTTP route rejects this shape before reaching the query. Keep the
    // internal function bounded too for callers in this module and future
    // tests that invoke it directly.
    return [];
  }

  const rawWorkspaceId = args.expectedWorkspaceId;
  const targetWorkspaceId = ctx.db.normalizeId("workspaces", rawWorkspaceId);
  if (targetWorkspaceId === null) return args.grantIds.map(() => null);
  return await Promise.all(
    args.grantIds.map(async (grantId): Promise<{
      grantId: Id<"oauthGrants">;
      workspaceId: Id<"workspaces">;
      scopes: string[];
      role: string;
      kind: "personal" | "shared";
      grantedNames?: string[];
      userId?: Id<"users">;
    } | null> => {
      const normalizedGrantId = ctx.db.normalizeId("oauthGrants", grantId);
      if (normalizedGrantId === null) return null;
      const grant = await ctx.db.get(normalizedGrantId);
      if (grant === null) return null;
      const live = await validateLiveGrantRecord(ctx, grant);
      if (live === null) return null;

      const target = addressable(await contextsForGrant(ctx, live)).find(
        (row) => row.workspaceId === targetWorkspaceId,
      );
      if (target === undefined) return null;

      return {
        grantId: live.grant._id,
        workspaceId: target.workspaceId,
        scopes: live.grant.scopes,
        role: target.role,
        kind: target.kind,
        ...(target.grantedNames === undefined
          ? {}
          : { grantedNames: target.grantedNames }),
        // Whom the workspace's own rows are asked about (the gateway's `live/relayAuthorization.js`), for a client that
        // reads as its person.
        ...(holdsGrantedNames(live.grant.clientId) ? { userId: live.grant.userId } : {}),
      };
    }),
  );
}

export const resolveGrantByAccessTokenArgs = { hashedAccessToken: v.string() };

/**
 * The registered `resolveGrantByAccessToken`'s arguments: the token, and optionally the one row its caller keeps.
 * `namesOnlyFor` (`null` for the grant's own workspace) reads `grantedNames` for that row only and builds the list
 * fresh instead of through the saved list (`liveGrants.ts` `ContextsOptions`). The rows, the live checks and that
 * row's names are what a call without it answers; every other row comes back without `grantedNames`, so only a
 * caller that keeps the selected row and nothing else may pass it (`openStorageBinding`).
 */
export const resolveGrantForCallerArgs = {
  hashedAccessToken: v.string(),
  namesOnlyFor: v.optional(v.union(v.null(), v.string())),
};

export const resolveGrantByAccessTokenReturns = v.union(
  v.null(),
  v.object({
    grantId: v.id("oauthGrants"),
    clientId: v.string(),
    /**
     * What the client called itself when it registered.
     *
     * Display text, and the gateway treats it as nothing else: it is what
     * lets a line in `activity.md` read "@sayo's Claude added three notes"
     * rather than naming a registration id nobody recognises. Every
     * authorization decision on both sides reads `clientId`, which we
     * issued; this is client-asserted, as `registerClient` says.
     *
     * `null` where the client row is gone — a registration removed while a
     * grant it minted is still live. The name is missing; nothing else
     * changes.
     */
    clientName: v.union(v.string(), v.null()),
    /**
     * The registered client behind this grant is the desktop shell that may
     * host a local workspace (`isDesktopShellClient`): the shell's software id
     * or name and only loopback redirect URIs, the same verdict the person
     * object's connection row keeps as `machine`. Present only when true; the
     * gateway refuses `/device-workspace/socket`
     * without it, so an older control plane fails closed.
     */
    clientDesktopShell: v.optional(v.literal(true)),
    actorUserId: v.id("users"),
    scopes: v.array(v.string()),
    expiresAt: v.number(),
    /**
     * Since when this connection's tool list may be stale: its last
     * `tools/list`, or the grant's creation for a client that has not listed
     * since that was recorded. `orient` names the tool changes after it.
     */
    toolsListedAt: v.number(),
    /**
     * A group chat's own key (`textGroups.groupKey`), on a chat's grant only: the chat whose Tex notes this turn may
     * reach (`store/texRouting.js`). Read from the grant, never from the request.
     */
    texChatId: v.optional(v.string()),
    /** The account whose own tag this turn is, in that chat (`textGroups.ts` `ownTagToken`): logins they saved for themselves count. */
    texTaggerId: v.optional(v.id("users")),
    /**
     * That tagger is staff (`lib/admin.ts` `userIsStaff`: a verified `ADMIN_EMAILS` address), so Tex counts the turn as
     * a staff turn for a flag set to "staff". A group chat's session is the room's, never the sender's, so without
     * this no group turn could be one. Present only beside `texTaggerId`.
     */
    texTaggerStaff: v.optional(v.literal(true)),
    /**
     * A bot's helper's token (`helperGrants.ts`): which bot it works for and its own name and note, so the gateway
     * signs and shows what it does as "<name> via <bot>". Names and paths only; it acts as the bot's grant.
     */
    helper: v.optional(
      v.object({
        helperId: v.string(),
        workspaceId: v.id("workspaces"),
        bot: v.string(),
        botName: v.string(),
        name: v.string(),
        mail: v.string(),
        note: v.string(),
      }),
    ),
    /**
     * A seat run's bounded token (`seatRunGrants.ts`, SUPA-254): the note and mailbox it answers on and the asks it
     * answers. The gateway refuses every tool but note reads and that one answer, and every route but Tex's door and
     * `/tex/mail-run`, for a session that has it (`apps/mcp/src/tools/seatRun.js`).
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
    workspaceId: v.id("workspaces"),
    slug: v.string(),
    role: v.string(),
    kind: v.union(v.literal("personal"), v.literal("shared")),
    workspaces: v.array(
      v.object({
        workspaceId: v.id("workspaces"),
        slug: v.string(),
        // A changed username's former names, still this workspace's own (`lib/workspaces/aliases.ts`).
        aliases: v.optional(v.array(v.string())),
        role: v.string(),
        kind: v.union(v.literal("personal"), v.literal("shared")),
        hosting: v.optional(v.literal("local")),
        // Only the first-party console grant carries this live, per-request
        // clearance. Older and ordinary OAuth grants omit it and therefore
        // resolve to no group visibility in the gateway.
        grantedNames: v.optional(v.array(v.string())),
        // A group chat's grant: the pin, opened only to read Tex's setup (`liveGrants.ts`).
        setupOnly: v.optional(v.literal(true)),
        // And the chat's home there, the one folder that row may change (`lib/textGroupHome.ts`).
        chatHome: v.optional(v.string()),
        // A home-only group chat's grant (`lib/textGroupHomeOnly.ts`): the one row it reads, the chat's home in the pin.
        homeOnly: v.optional(v.literal(true)),
        askerOwn: v.optional(v.literal(true)),
        // Rule A (flag `tex.group-rule-a`, `lib/textGroupReach.ts` `RoomPerson`): each person in a group chat as they stand here.
        people: v.optional(
          v.array(
            v.object({
              userId: v.id("users"),
              role: v.union(v.literal("member"), v.literal("editor"), v.literal("owner")),
              tier: v.union(v.literal("private"), v.literal("team")),
              grantedNames: v.array(v.string()),
            }),
          ),
        ),
        // Rule A, a shared workspace only: display names and roles for Tex's RIGHT NOW line, and the asker's role.
        roomRoles: v.optional(v.array(v.object({ person: v.string(), role: v.union(v.literal("member"), v.literal("editor"), v.literal("owner")) }))),
        askerRole: v.optional(v.union(v.literal("member"), v.literal("editor"), v.literal("owner"))),
      }),
    ),
  }),
);

/**
 * Resolve an access token to the session that serves one MCP request.
 *
 * `workspaces` is every context this connection may address — each one its
 * person is a live member of, not only the one the grant was approved against.
 * That widening was the owner's instruction (2026-09-02): *"if I have access to
 * someone's workspace, my MCP should be able to connect to it"*, against one
 * connection, one approval and one endpoint per context.
 *
 * **Reach is not permission, and nothing about permission moved.** The gateway
 * still clamps the grant's scopes to the caller's role in whichever context the
 * call addressed (`effectiveScopes`), and still reads the visibility tier as
 * `team` for anybody who is not that context's owner (`visibilityTierForGrant`).
 * A `member` in somebody's workspace reaches it read-only and sees no private note,
 * from any client, however wide the grant that reached it.
 *
 * `workspaceId`/`slug`/`role` stay the grant's *own* context, which the gateway
 * uses as the default — what a bare `/mcp` and an unaddressed tool call resolve
 * to. Two fields for two questions: which context did this person approve, and
 * which may this connection reach.
 */
/** How often a grant's `lastUsedAt` is stamped at most (`grants.ts` `touchGrant`). */
export const TOUCH_GRANT_EVERY_MS = 5 * 60 * 1000;

/**
 * The session, and whether `touchGrant` would write anything now: the same
 * test `touchGrant` makes, read in this query so `/gateway/session` skips the
 * mutation round trip on the requests where it would write nothing.
 */
export async function resolveGatewaySessionHandler(
  ctx: QueryCtx,
  args: ObjectType<typeof resolveGrantByAccessTokenArgs>,
) {
  const resolved = await resolveGrant(ctx, args);
  if (resolved.session === null) return { session: null, touchDue: false, remember: null };
  const grant = await ctx.db.get(resolved.session.grantId);
  const lastUsedAt = grant?.lastUsedAt;
  const touchDue = lastUsedAt === undefined || Date.now() - lastUsedAt >= TOUCH_GRANT_EVERY_MS;
  return { session: resolved.session, touchDue, remember: resolved.remember };
}

/** The session a token resolves to, as `/gateway/session` answers it. */
type ResolvedSession = NonNullable<Infer<typeof resolveGrantByAccessTokenReturns>>;

async function resolveGrant(
  ctx: QueryCtx,
  args: ObjectType<typeof resolveGrantForCallerArgs>,
  // Whether the caller saves a missed list (`/gateway/session` does); without it a miss skips building what to save.
  remember = true,
): Promise<{ session: ResolvedSession | null; remember: GrantRemember | null }> {
  const live: (LiveGrant & { run?: RunGrantInfo; helper?: HelperInfo }) | null =
    (await resolveLiveGrant(ctx, args.hashedAccessToken)) ??
    (await resolveRunGrant(ctx, args.hashedAccessToken)) ??
    (await resolveHelperGrant(ctx, args.hashedAccessToken));
  if (live === null) {
    // A seat run's bounded token (SUPA-254): one shared workspace at the team tier, never the person's whole reach.
    const seat = await resolveSeatRunGrant(ctx, args.hashedAccessToken);
    return { session: seat === null ? null : await seatRunSession(ctx, seat), remember: null as GrantRemember | null };
  }
  // A run grant reads as its own client, and as the parent grant for everything else: who it acts as, what it reaches.
  const client = live.run
    ? null
    : await ctx.db
        .query("oauthClients")
        .withIndex("by_clientId", (q) => q.eq("clientId", live.grant.clientId))
        .unique();
  const chatId = await texChatIdOf(ctx, live);
  const ownTag = ownTagOf(live, chatId, args.hashedAccessToken);
  const taggerStaff = ownTag.texTaggerId !== undefined && (await userIsStaff(ctx, ownTag.texTaggerId));
  // One row kept: build the list fresh, reading names for that row only. The saved list is skipped, since it is
  // saved only by `/gateway/session`, which a session the person's object answers never reaches (2026-11-28).
  const loaded =
    args.namesOnlyFor === undefined
      ? await loadGrantWorkspaces(ctx, args.hashedAccessToken, live, remember)
      : {
          remember: null,
          workspaces: await contextsForGrant(ctx, live, { namesOnlyFor: args.namesOnlyFor ?? live.grant.workspaceId }),
        };
  return {
    remember: loaded.remember,
    session: {
      grantId: live.grant._id,
      clientId: live.run ? TEX_MACHINE_RUN_CLIENT_ID : live.grant.clientId,
      // A helper is named as its bot's sub-agent wherever its client's name is shown ("Claude via Grok Bot").
      clientName: live.run ? "Tex on your computer" : live.helper ? `${live.helper.name} via ${live.helper.botName}` : (client?.clientName ?? null),
      // Device hosting is the desktop shell's own capability: its registered
      // client and a grant that is not a run or a bot's helper.
      ...(!live.run && !live.helper && client !== null && isDesktopShellClient(client)
        ? { clientDesktopShell: true as const }
        : {}),
      actorUserId: live.grant.userId,
      scopes: live.grant.scopes,
      expiresAt: live.run ? live.run.expiresAt : live.helper ? live.helper.expiresAt : (live.grant.accessTokenExpiresAt as number),
      toolsListedAt: live.grant.toolsListedAt ?? live.grant.createdAt,
      ...(chatId === null ? {} : { texChatId: chatId }),
      ...ownTag,
      ...(taggerStaff ? { texTaggerStaff: true as const } : {}),
      ...(live.helper ? { helper: (({ expiresAt, ...rest }) => rest)(live.helper) } : {}),
      // A run's token acts as Tex on a computer, never as a bot its parent grant bound.
      workspaceId: live.grant.workspaceId,
      slug: live.workspace.slug,
      role: live.role,
      kind: live.workspace.kind,
      workspaces: loaded.workspaces,
    },
  };
}

/**
 * A seat run's session (`seatRunGrants.ts`): the person and their texting client, as Tex in mail signs, reaching only
 * the asking thread's shared workspace, read as an editor or a member there, with read and write at most. Nothing here
 * is saved to the grant cache, so every call reads membership afresh.
 */
async function seatRunSession(ctx: QueryCtx, live: SeatRunGrant): Promise<ResolvedSession> {
  const client = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", live.grant.clientId))
    .unique();
  return {
    grantId: live.grant._id,
    clientId: live.grant.clientId,
    clientName: client?.clientName ?? null,
    actorUserId: live.grant.userId,
    scopes: seatRunScopes(live.grant.scopes),
    expiresAt: live.grant.accessTokenExpiresAt as number,
    toolsListedAt: live.grant.toolsListedAt ?? live.grant.createdAt,
    seatRun: live.seatRun,
    workspaceId: live.seatWorkspace._id,
    slug: live.seatWorkspace.slug,
    role: live.seatRole,
    kind: "shared" as const,
    workspaces: seatRunWorkspaces(live),
  };
}

export async function resolveGrantByAccessTokenHandler(
  ctx: QueryCtx,
  args: ObjectType<typeof resolveGrantForCallerArgs>,
) {
  return (await resolveGrant(ctx, args, false)).session;
}

export function gatewayOwnerClearance(
  session: {
    scopes: string[];
    workspaceId: Id<"workspaces">;
    workspaces: Array<{ workspaceId: Id<"workspaces">; role: string; homeOnly?: true; setupOnly?: true }>;
  },
  expectedWorkspaceId: string,
): Id<"workspaces"> | null {
  const covered = session.workspaces.find((entry) => entry.workspaceId === expectedWorkspaceId);
  if (covered === undefined) return null;
  // A group chat's home in the pin (or its setup row) is a folder's worth of the pin, never the pin: no clearance.
  if (covered.homeOnly === true || covered.setupOnly === true) return null;
  if (covered.role !== "owner") return null;
  if (!session.scopes.includes("context:write")) return null;
  if (!session.scopes.includes("context:private")) return null;
  return covered.workspaceId;
}

export const ownerClearanceForGatewayArgs = { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() };

export const ownerClearanceForGatewayReturns = v.union(
  v.null(),
  v.object({ workspaceId: v.id("workspaces"), actorUserId: v.id("users") }),
);

/**
 * Owner clearance for a gateway-borne access token, for the routes that mint
 * or revoke on somebody's behalf. INTERNAL.
 *
 * The same two-factor shape every gateway route here has, stated once more
 * because this one hands back an **identity** rather than a yes: the gateway
 * secret got the caller through the door in `http.ts`, and this is where the
 * *user's* proof is spent. The token's hash resolves to a live grant
 * independently of anything the gateway concluded, and both the workspace and
 * the acting user come off that grant — `expectedWorkspaceId` only ever
 * selects within the token's own set and is never a lookup key.
 *
 * `gatewayOwnerClearance` is the same predicate a queued job passes, and that
 * is deliberate rather than convenient: minting a share and queueing work are
 * both "this person may act as owner of this context through an agent", and
 * two predicates for one sentence is how one of them ends up laxer.
 *
 * The returned `actorUserId` is what the audit trail records. A share minted
 * through an agent is a share somebody minted, and the row has to say who.
 */
export async function ownerClearanceForGatewayHandler(
  ctx: QueryCtx,
  args: ObjectType<typeof ownerClearanceForGatewayArgs>,
) {
  if (!TOKEN_HASH_PATTERN.test(args.hashedAccessToken)) return null;
  const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
  if (live === null) return null;
  const workspaceId = gatewayOwnerClearance(
    {
      scopes: live.grant.scopes,
      workspaceId: live.grant.workspaceId,
      workspaces: await contextsForGrant(ctx, live),
    },
    args.expectedWorkspaceId,
  );
  if (workspaceId === null) return null;
  return { workspaceId, actorUserId: live.grant.userId };
}

/**
 * Editor clearance: the owner's predicate, widened to the one other role that
 * may change a website. Publishing is the only caller (the owner, 2026-10-03:
 * "owners and editors" may publish through MCP), and it asks for exactly what
 * the console's Publish button asks for — an owner or editor membership — plus
 * the grant's own `context:write`, because publishing is a write.
 *
 * `context:private` is deliberately NOT required, unlike the owner's
 * predicate: a site is read at the publication clearance whatever the caller
 * can see, so a team connection publishes exactly what an owner's would.
 *
 * The same shape as `ownerClearanceForGatewayHandler`: the token resolves to a
 * live grant on its own, `expectedWorkspaceId` only selects within that
 * grant's set, and the person and connection come off the grant for the audit.
 */
export function gatewayEditorClearance(
  session: {
    scopes: string[];
    workspaces: Array<{ workspaceId: Id<"workspaces">; role: string; homeOnly?: true; setupOnly?: true }>;
  },
  expectedWorkspaceId: string,
): Id<"workspaces"> | null {
  const covered = session.workspaces.find((entry) => entry.workspaceId === expectedWorkspaceId);
  if (covered === undefined) return null;
  if (covered.homeOnly === true || covered.setupOnly === true) return null;
  if (covered.role !== "owner" && covered.role !== "editor") return null;
  if (!session.scopes.includes("context:write")) return null;
  return covered.workspaceId;
}

export const editorClearanceForGatewayReturns = v.union(
  v.null(),
  v.object({ workspaceId: v.id("workspaces"), actorUserId: v.id("users"), clientId: v.string(), texChatId: v.optional(v.string()), chatNotAsked: v.optional(v.literal(true)) }),
);

/**
 * `chatNotAsked` marks a home-only chat's grant that is no account holder's own ask (`askerOf`): a routine's, or a
 * guest's standing on the sponsor's. A website's caller refuses it (`websites/agentSite.ts`).
 */
export async function editorClearanceForGatewayHandler(
  ctx: QueryCtx,
  args: ObjectType<typeof ownerClearanceForGatewayArgs>,
) {
  if (!TOKEN_HASH_PATTERN.test(args.hashedAccessToken)) return null;
  const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
  if (live === null) return null;
  const workspaceId = gatewayEditorClearance(
    { scopes: live.grant.scopes, workspaces: await contextsForGrant(ctx, live) },
    args.expectedWorkspaceId,
  );
  if (workspaceId === null) return null;
  const chatId = await texChatIdOf(ctx, live);
  const chatNotAsked = live.grant.texGroup?.homeOnly === true && askerOf(live.grant) === null;
  return {
    workspaceId,
    actorUserId: live.grant.userId,
    clientId: live.grant.clientId,
    ...(chatId === null ? {} : { texChatId: chatId }),
    ...(chatNotAsked ? { chatNotAsked: true as const } : {}),
  };
}

/**
 * Whose own tag a group chat's turn is, when the token it presents is the one minted for that person's tag
 * (`textGroups.ts`, `textGroupHomeOnly.ts` `ownTagToken`): the grant's person, or a home-only grant's tagger. Never
 * on a run's token, nor on an earlier token kept alive beside a newer tag.
 */
export function ownTagOf(live: LiveGrant & { run?: RunGrantInfo }, chatId: string | null, hashedAccessToken: string): { texTaggerId?: Id<"users"> } {
  const group = live.grant.texGroup;
  if (chatId === null || live.run || group?.ownTagToken === undefined || group.ownTagToken !== hashedAccessToken) return {};
  const tagger = group.homeOnly === true ? group.taggerId : live.grant.userId;
  return tagger === undefined ? {} : { texTaggerId: tagger };
}
