/**
 * What a presented token's hash resolves to: the live grant behind it, and
 * the set of contexts that grant reaches.
 *
 * Split out of `functions/controlPlane.ts`, which keeps every registered
 * function; this module registers none. It is on the gateway's path,
 * so `scripts/check-exit-is-ungated.mjs` scans it exactly as it scans that
 * file.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { TOKEN_HASH_PATTERN } from "../crypto";
import { grantedNamesFor } from "../grantedNames";
import { getMembership } from "../workspaceAuth";
import { pinnedContextRow, pinnedContextWorkspace, type PinnedContextRow } from "../pinnedContext";
import { PINNED_CONTEXT_ROLE } from "@context/shared";
import { homeOnlyRows, homeOnlyStillShares } from "../textGroupHomeOnly";
import type { RoomPerson, RoomRole } from "../textGroupReach";
import { pinReaderNames, READS_AS_GUEST_NAME } from "../pinnedReaders";
import { CONSOLE_CLIENT_ID } from "../../agentGrant";
import { TEXTS_GROUP_CLIENT_ID } from "../../textGroups";
import { TEXTS_CLIENT_ID } from "../../textLinks";
import { phoneSignInPaused } from "../emailProof";
import { mayOpenToGuests } from "../textGroupGuests";
import { invitationsStillCount } from "../textGroupInvited";
import { READS_AS_CHAT_NAME } from "../nodes/chatFolders";
import { chatHomeOf } from "../textGroupHome";
import { speaksUpOf } from "../texChatRules";
import { aliasesField } from "../workspaces/aliases";

/** What a live grant resolves to. Shared by the session and binding routes. */
export interface LiveGrant {
  grant: Doc<"oauthGrants">;
  workspace: Doc<"workspaces">;
  role: string;
}

/**
 * Resolve a presented access token's hash to a grant that is live *right now*.
 *
 * "Live" is checked, not assumed, and every check is a reason to return
 * nothing:
 *
 *  1. a grant carries that access-token hash,
 *  2. the grant is not revoked,
 *  3. the access token has not expired,
 *  4. the workspace still exists,
 *  5. **the user is still a member of it** — so removing someone from a shared
 *     context cuts off their already-issued clients immediately rather than
 *     whenever their token happens to expire,
 *  6. the OAuth client is still registered.
 *
 * A grant with no `accessTokenExpiresAt` is treated as expired rather than as
 * eternal. Failing closed on a missing field is the difference between a
 * legacy row that stops working and a legacy row that never stops working.
 */
export async function resolveLiveGrant(
  ctx: QueryCtx,
  hashedAccessToken: string,
): Promise<LiveGrant | null> {
  if (!TOKEN_HASH_PATTERN.test(hashedAccessToken)) return null;

  const grant = await ctx.db
    .query("oauthGrants")
    .withIndex("by_access_token", (q) =>
      q.eq("hashedAccessToken", hashedAccessToken),
    )
    .unique();
  if (grant !== null) return await validateLiveGrantRecord(ctx, grant);
  return await earlierTextsToken(ctx, hashedAccessToken);
}

/**
 * A texting token a newer mint replaced (`textsEarlierTokens`), still inside
 * its own lifetime: the turn that holds it finishes instead of being told
 * there is no model. Only Tex's texting clients' (1:1 and group chat), only
 * while that grant is live by every check below, and never once the person
 * paused sign-ins by phone. A seat run's token, kept in the same table, is never one of these.
 */
async function earlierTextsToken(ctx: QueryCtx, hashedAccessToken: string): Promise<LiveGrant | null> {
  const earlier = await ctx.db
    .query("textsEarlierTokens")
    .withIndex("by_access_token", (q) => q.eq("hashedAccessToken", hashedAccessToken))
    .first();
  if (earlier === null || earlier.expiresAt <= Date.now()) return null;
  // A seat run's bounded token is never the texting grant's (`seatRunGrants.ts` `resolveSeatRunGrant`).
  if (earlier.seatRun !== undefined) return null;
  const grant = await ctx.db.get(earlier.grantId);
  if (grant === null || (grant.clientId !== TEXTS_CLIENT_ID && grant.clientId !== TEXTS_GROUP_CLIENT_ID)) return null;
  if (await phoneSignInPaused(ctx, grant.userId)) return null;
  return await validateLiveGrantRecord(ctx, grant);
}

/**
 * A Tex machine job part's run grant (`texMachineRunGrants`): live only while its own time lasts, its machine is active,
 * and its parent texting grant passes every check `validateLiveGrantRecord` makes except the parent token's own expiry
 * (a part outlives the 15-minute texting token it was minted under). Resolved only for an MCP session
 * (`resolveGrantByAccessTokenHandler`) and its read clearance (`nodes/gatewayClearance.ts` `readClearanceHandler`, which a
 * job's note lookups need), never by `resolveLiveGrant`, so no owner clearance, share mint or Tex page route accepts it.
 */
export interface RunGrantInfo {
  machineId: Id<"texMachines">;
  runId: string;
  expiresAt: number;
  /** The job whose part this is, when the gateway named it. */
  jobId?: string;
}

export async function resolveRunGrant(
  ctx: QueryCtx,
  hashedAccessToken: string,
): Promise<(LiveGrant & { run: RunGrantInfo }) | null> {
  if (!TOKEN_HASH_PATTERN.test(hashedAccessToken)) return null;
  const row = await ctx.db
    .query("texMachineRunGrants")
    .withIndex("by_access_token", (q) => q.eq("hashedAccessToken", hashedAccessToken))
    .unique();
  // A cheap refusal before the reads below. The run's own expiry is enforced by `validateLiveGrantRecord`, through the
  // override further down, so this line is not what bounds the run.
  if (row === null || row.expiresAt <= Date.now()) return null;
  const machine = await ctx.db.get(row.machineId);
  if (machine === null || machine.status !== "active") return null;
  const parent = await ctx.db.get(row.parentGrantId);
  if (parent === null) return null;
  if (parent.clientId !== TEXTS_CLIENT_ID || (await phoneSignInPaused(ctx, parent.userId))) return null;
  // The parent's own token expiry is replaced by the run's, so only the run's time bounds this grant here.
  const live = await validateLiveGrantRecord(ctx, { ...parent, accessTokenExpiresAt: row.expiresAt });
  if (live === null) return null;
  return { ...live, run: { machineId: machine._id, runId: row.runId, expiresAt: row.expiresAt, ...(row.jobId !== undefined ? { jobId: row.jobId } : {}) } };
}

/**
 * Re-check a grant row that was selected by some other credential.  The
 * batch presence route receives grant ids from the already-authorized gateway,
 * so it cannot use the access-token lookup above; it must still apply exactly
 * the same live checks before exposing any context metadata.
 */
export async function validateLiveGrantRecord(
  ctx: QueryCtx,
  grant: Doc<"oauthGrants">,
): Promise<LiveGrant | null> {
  if (grant.status !== "active") return null;

  if (
    typeof grant.accessTokenExpiresAt !== "number" ||
    grant.accessTokenExpiresAt <= Date.now()
  ) {
    return null;
  }

  // A home-only group grant (`lib/textGroupHomeOnly.ts`) is the pin's, and its sponsor is not a member of it: its reach
  // is the chat's home alone, judged below. Any other grant, even one carrying the field under another client, needs
  // the membership it always did.
  const homeOnly = grant.clientId === TEXTS_GROUP_CLIENT_ID && grant.texGroup?.homeOnly === true;
  let workspace: Doc<"workspaces"> | null;
  let role: string;
  if (homeOnly) {
    const pinned = await pinnedContextWorkspace(ctx);
    if (pinned === null || pinned._id !== grant.workspaceId) return null;
    workspace = pinned;
    role = PINNED_CONTEXT_ROLE;
  } else {
    const membership = await getMembership(ctx, grant.workspaceId, grant.userId);
    if (membership === null) return null;
    workspace = await ctx.db.get(grant.workspaceId);
    role = membership.role;
  }
  if (workspace === null) return null;

  const client = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", grant.clientId))
    .unique();
  if (client === null) return null;

  if (grant.clientId === TEXTS_GROUP_CLIENT_ID && !(await groupStillShares(ctx, grant))) return null;

  return { grant, workspace, role };
}

/**
 * A Tex group chat's grant (`functions/textGroups.ts`) resolves only while the
 * chat it was minted for may still see its workspace: every co-viewer is still
 * a member and still texting, the tagger too, and the chat is not muted and
 * still bound there. Re-read on every request, so a member removed mid-turn
 * stops the turn's next call. A group grant with no `texGroup` is refused.
 */
async function groupStillShares(ctx: QueryCtx, grant: Doc<"oauthGrants">): Promise<boolean> {
  const texGroup = grant.texGroup;
  if (texGroup === undefined) return false;
  const group = await ctx.db.get(texGroup.groupId);
  if (group === null || speaksUpOf(group) === "off") return false;
  if (await phoneSignInPaused(ctx, grant.userId)) return false;
  // A home-only grant (`lib/textGroupHomeOnly.ts`): the chat is not muted, and the sponsor who minted it still may text.
  // Its chat is bound to nothing: the workspaces it reaches are re-checked per person, per workspace, on every request
  // in `chatPlaces` (`lib/textGroupReach.ts` `liveReach`), so someone removed from one drops it on the next call.
  if (texGroup.homeOnly === true) return await homeOnlyStillShares(ctx, grant, group);
  // Guest mode is retired (E2, 2026-10-31): a grant minted under it (`texGroup.guestGroupId`) reads nothing. Its chat is
  // answered from its home from the next turn, so a stale guest grant never reads its workspace at the binder's tier.
  if (texGroup.guestGroupId !== undefined) return false;
  if (group.workspaceId !== grant.workspaceId) return false;
  for (const userId of texGroup.coViewerIds) {
    if ((await getMembership(ctx, grant.workspaceId, userId)) === null) return false;
    if (await phoneSignInPaused(ctx, userId)) return false;
  }
  // Invited family (`lib/textGroupInvited.ts`): every invitation counted still counts, and an invited person's tag
  // stands on a binder who may still open the workspace to the chat.
  if (texGroup.coInvitationIds !== undefined && !(await invitationsStillCount(ctx, grant.workspaceId, texGroup.coInvitationIds))) return false;
  if (texGroup.invitedTaggerRole !== undefined && !(await mayOpenToGuests(ctx, grant.workspaceId, grant.userId))) return false;
  return true;
}

/** One workspace a grant reaches, as the person stands in it right now. */
export interface GrantPlace {
  workspaceId: Id<"workspaces">;
  slug: string;
  aliases?: string[];
  role: string;
  kind: "personal" | "shared";
  hosting?: "local";
  grantedNames?: string[];
  setupOnly?: true;
  chatHome?: string;
  homeOnly?: true;
  askerOwn?: true;
  people?: RoomPerson[];
  roomRoles?: RoomRole[];
  askerRole?: "member" | "editor" | "owner";
}

export interface ContextsOptions {
  /**
   * Read no row's `grantedNames`, for a caller that only compares ids, roles and the `setupOnly` / `homeOnly` /
   * `chatHome` / `askerOwn` marks (`noteMail.ts`). Each name read walks the person's groups, name identifiers and the
   * workspace's row access, so it was most of what a mail call read, for nothing (2026-12-02).
   */
  withoutNames?: true;
}

/**
 * The workspaces `named` that this grant's person reaches right now, each looked up on its own, in the order asked. An
 * id the grant does not reach has no row, and there is no list of all of them here: a person's is their object's
 * (`apps/mcp/src/workspaceStore/personRows.js`). Membership is read again on every call, so access given or taken away
 * between two calls counts on the second. The id is only ever half of a lookup: the other half is the grant's own person
 * (their membership), its own workspace, or the pin everybody reaches.
 */
export async function placesForGrant(ctx: QueryCtx, live: LiveGrant, named: readonly string[], options: ContextsOptions = {}): Promise<GrantPlace[]> {
  if (named.length === 0) return [];
  const chat = await chatPlaces(ctx, live, options);
  if (chat !== null) return chat.filter((row) => named.includes(row.workspaceId));
  const rows: GrantPlace[] = [];
  for (const name of new Set(named)) {
    const place = await onePlace(ctx, live, name, options);
    if (place !== null) rows.push(place);
  }
  return rows;
}

async function onePlace(ctx: QueryCtx, live: LiveGrant, named: string, options: ContextsOptions): Promise<GrantPlace | null> {
  if (named === live.workspace._id) return await ownPlace(ctx, live, options);
  const workspaceId = ctx.db.normalizeId("workspaces", named);
  if (workspaceId === null) return null;
  const membership = await getMembership(ctx, workspaceId, live.grant.userId);
  const workspace = membership === null ? null : await ctx.db.get(workspaceId);
  if (membership !== null && workspace !== null) return await memberPlace(ctx, live, workspace, membership.role, options);
  const pinned = await pinnedContextRow(ctx, new Set());
  return pinned?.workspaceId === workspaceId ? await pinPlace(ctx, live, pinned, options) : null;
}

/** The grant's own workspace, at the role the live check just read. */
async function ownPlace(ctx: QueryCtx, live: LiveGrant, options: ContextsOptions): Promise<GrantPlace> {
  return await memberPlace(ctx, live, live.workspace, live.role, options);
}

/**
 * The app's own client and every AI connection the person makes (Claude, ChatGPT, any OAuth client) hold the names
 * the person answers to: what opens a note or folder shared with them by name or through a group, and a Tex group
 * chat's sealed home (Dev, 2026-11-03). Context's own background clients (`context_*`) hold none, as before.
 */
async function memberPlace(ctx: QueryCtx, live: LiveGrant, workspace: Doc<"workspaces">, role: string, options: ContextsOptions): Promise<GrantPlace> {
  const names = options.withoutNames !== true && holdsGrantedNames(live.grant.clientId);
  return {
    workspaceId: workspace._id,
    slug: workspace.slug,
    ...aliasesField(workspace),
    role,
    kind: workspace.kind,
    ...(workspace.localServerHash ? { hosting: "local" as const } : {}),
    ...(names ? { grantedNames: await grantedNamesFor(ctx, workspace._id, live.grant.userId) } : {}),
  };
}

/**
 * The pin reader's guest mark goes to every client, not only the console's: it is what makes the gateway read the
 * pinned workspace as a guest (`lib/pinnedReaders.ts`), and without it an AI client would be judged as a member.
 */
async function pinPlace(ctx: QueryCtx, live: LiveGrant, pinned: PinnedContextRow, options: ContextsOptions): Promise<GrantPlace> {
  const names = options.withoutNames === true ? [] : ((await pinReaderNames(ctx, pinned.workspaceId, live.grant.userId)) ?? []);
  return names.length === 0 ? pinned : { ...pinned, grantedNames: names };
}

/**
 * A group chat's grant reaches its chat's workspaces and nothing else: not the tagger's other memberships, not their
 * personal workspace. The pin comes back marked `setupOnly`: the gateway never lists or addresses it, and reads only
 * Tex's own setup there (`ai/production/`), the file a 1:1 text already runs on (Tex's `gateway/agent/production.js`).
 * Null for any other grant.
 */
export async function chatPlaces(ctx: QueryCtx, live: LiveGrant, options: ContextsOptions): Promise<GrantPlace[] | null> {
  if (live.grant.clientId !== TEXTS_GROUP_CLIENT_ID) return null;
  // A home-only grant reaches its chat's home in the pin, then each shared workspace every person in the chat is a live
  // member of, at the lowest role among them (`lib/textGroupReach.ts`); nothing of its sponsor's own, no setup, and no
  // pin reader's names (`lib/textGroupHomeOnly.ts`).
  if (live.grant.texGroup?.homeOnly === true) {
    const homeRows = await homeOnlyRows(ctx, live.grant, live.workspace, options.withoutNames !== true);
    return options.withoutNames === true ? homeRows.map(({ grantedNames: _names, people: _people, ...row }) => row) : homeRows;
  }
  const own = await ownPlace(ctx, live, options);
  const setup = await groupSetupRow(ctx, live, own.workspaceId, options.withoutNames === true);
  // An invited person's tag: the binder's grant, never past the invitation's role, and never an owner's tools.
  const invitedRole = live.grant.texGroup?.invitedTaggerRole;
  if (invitedRole !== undefined) return [{ ...own, role: own.role === "member" ? "member" : invitedRole }, ...setup];
  return [own, ...setup];
}

/**
 * Whether a connection holds the person's granted names: the app's own client, and every client registered through
 * OAuth (an AI connection), never one of Context's own background clients (`context_*`: Tex, its routines, dreams and
 * the rest). Mirrored by `apps/mcp/src/workspaceStore/personRows.js` `holdsGrantedNames`.
 */
export function holdsGrantedNames(clientId: string): boolean {
  return clientId === CONSOLE_CLIENT_ID || !clientId.startsWith("context_");
}

/**
 * The pin for a group chat's grant, as a row the gateway may open only to read
 * Tex's setup, or nothing: no pin on this deployment, or the chat's own
 * workspace is the pin (then the setup is read there already).
 *
 * A chat with a home there (`lib/textGroupHome.ts`) holds its row's token to
 * edit beside every pin reader's mark, read as a chat reads
 * (`READS_AS_CHAT`, `lib/nodes/chatFolders.ts`): the home is the one row it
 * holds to edit, so the gateway's chat-home session (`sessionForChatHome`)
 * may change that folder and only read the rest. `chatHome` names the folder.
 */
/**
 * The group chat a grant is for, by its key (`textGroups.groupKey`), or null for any other grant. Read from the
 * grant's own row, never from the request: the gateway keys a chat's Tex notes by it (`store/texRouting.js`), so
 * this is the one place a turn learns which chat it is.
 */
export async function texChatIdOf(ctx: QueryCtx, live: LiveGrant): Promise<string | null> {
  const groupId = live.grant.texGroup?.groupId;
  if (groupId === undefined) return null;
  return (await ctx.db.get(groupId))?.groupKey ?? null;
}

async function groupSetupRow(ctx: QueryCtx, live: LiveGrant, own: Id<"workspaces">, withoutNames = false) {
  const pinned = await pinnedContextRow(ctx, new Set([own]));
  if (pinned === null) return [];
  const home = live.grant.texGroup === undefined ? null : await chatHomeOf(ctx, live.grant.texGroup.groupId);
  if (home !== null && home.workspaceId === pinned.workspaceId) {
    if (withoutNames) return [{ ...pinned, role: "editor", chatHome: home.folder, setupOnly: true as const }];
    const token = `#${home.noteId}`;
    const names = [READS_AS_GUEST_NAME, READS_AS_CHAT_NAME, token, `${token}!edit`];
    return [{ ...pinned, role: "editor", grantedNames: names, chatHome: home.folder, setupOnly: true as const }];
  }
  if (withoutNames) return [{ ...pinned, setupOnly: true as const }];
  const names = (await pinReaderNames(ctx, pinned.workspaceId, live.grant.userId)) ?? [];
  return [{ ...pinned, ...(names.length === 0 ? {} : { grantedNames: names }), setupOnly: true as const }];
}

/** The rows a clearance may act on: never the setup-only pin of a group chat's grant. */
export function addressable<T extends { setupOnly?: true }>(rows: T[]): T[] {
  return rows.filter((row) => row.setupOnly !== true);
}
