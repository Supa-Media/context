/**
 * What a Tex group chat reaches (decided by the owner, 2026-10-31, from the Tex Devs meeting of 2026-10-30;
 * `docs/decisions/texting-assistant/chat-homes.md`; the asker's reach decided by Dev2, 2026-11-25, `docs/decisions/texting-assistant.md`).
 *
 * A turn somebody asked for (a text, their job's report, their ask from another chat) runs on the ASKER's own access
 * (`askerReach`), and the asker is the verified sender only, so "Seyi, tell Tex to show it" from John runs on John's.
 * Since 2026-11-28 the room is its ceiling (Dev2, least privilege): `textGroupHomeOnly.ts` keeps of it only what the
 * chat's reach holds, plus a workspace of the asker's own their text names (`@slug`) or a hold they shared opened. Their
 * own personal workspace is read only when named.
 *
 * A turn nobody asked for (a routine, a check-in, the hello) reads the CHAT's reach (`reachOf` over everyone): every
 * SHARED workspace that ALL of its people with accounts are
 * live members of, worked out on the fly, so the chat sees no more than its least-privileged person could. Someone
 * with no account at all counts in a workspace that invited their number (a pending phone invitation, as "Tex, add
 * everyone here to @slug" sends, `lib/textGroupInvited.ts`), at that invitation's role, and keeps the chat from every
 * other one (Dev2, 2026-11-16: "some guests are added to workspaces so the entire premise is wrong"; before this any
 * guest emptied the reach). Only someone who is neither a member nor invited by number keeps a workspace out. A chat
 * that reaches none has only its home (`lib/textGroupHomeOnly.ts`, `lib/textGroupHome.ts`).
 *
 * Three rules are enforced here and nowhere else, so a second implementation cannot be laxer:
 *
 *  - A personal workspace is never in a chat's reach, and neither is the pinned workspace. The one exception is the
 *    asker's own personal workspace on a turn they asked for, on their own grant (`askerOwnPersonal`, Dev2 2026-11-26:
 *    "doesn't make sense for tex being able to read shared workspaces and not personal notes"), read-only, and since
 *    2026-11-30 opening none of its notes to the chat (P-8; `apps/mcp/src/session.js` `askerOwnNames`); the
 *    pinned workspace: a chat's access to that is its home, by the home door, and never as a workspace of its own.
 *  - Reach is a hint taken at the turn (`texGroup.reach`, `textGroups.reach`); what a request is given is
 *    `liveReach`, which re-reads every person's membership, and every guest's invitation, of every workspace on every
 *    call. Someone removed from a workspace, or an invitation revoked, drops it from the chat's next call. The grant's sponsor (the account that acts, `grant.userId`) must be
 *    a member too, since writes are audited as them.
 *  - Each workspace in reach carries the LOWEST role among the chat's people there, so one member who can only read
 *    makes the whole chat read-only in that workspace. Tier is `team` with no granted names: the grant never holds
 *    `context:private`. Under rule A (feature flag `tex.group-rule-a`, `docs/decisions/texting-assistant/group-rule-a.md`) a row
 *    also carries every person in the chat as they stand there (`people`), and the gateway reads it per note for all
 *    of them, at `private` only when every one is an owner; the asker's own role decides writes.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { phoneSignInPaused } from "./emailProof";
import { pinnedContextWorkspace } from "./pinnedContext";
import { pendingPhoneInvitation } from "./textGroupInvited";
import { grantedNamesFor, roomGrants } from "./grantedNames";
import { guestViewOf } from "./grants/outsider";
import { accessRowsOf } from "./nodes/accessRows";
import { copyStale } from "./nodes/treeCopyStop";
import { editNameFor, viewNameFor, type AccessRow } from "./nodes/rowAccess";
import { getMembership, type WorkspaceRole } from "./workspaceAuth";
import { flagOnFor } from "./featureFlags";

/** Most workspaces read per person when intersecting; nobody is in this many. */
const MEMBERSHIP_SCAN = 200;

const RANK: Record<WorkspaceRole, number> = { member: 0, editor: 1, owner: 2 };

/**
 * One person of a chat in one workspace it reaches, under rule A (flag `tex.group-rule-a`, Sayo's rule, signed by Seyi
 * 2026-12-11; `docs/decisions/texting-assistant/group-rule-a.md`): their own role, their own tier (`private` only for an
 * owner of that workspace, `team` otherwise) and the names they reach rules through. The gateway opens a note to the
 * chat only when it opens for every one of these, and writes only when the asker's own role can edit. Re-read on every
 * call (`liveReach`), never cached.
 */
export interface RoomPerson {
  userId: Id<"users">;
  role: WorkspaceRole;
  tier: "private" | "team";
  grantedNames: string[];
}

/** One person of a chat as Tex's RIGHT NOW line names them (`roomRoles`): a display name, never an address, and a role. */
export interface RoomRole {
  person: string;
  role: WorkspaceRole;
}

/**
 * Who the room is under rule A: everyone in the chat with an account and every guest's number, as the chat's row last
 * worked them out (`textGroups.reachPeople` / `reachGuests`). An ask's own grant reads the asker's reach, so without
 * this its room would be the asker alone, and a note only they could open would open to the whole chat.
 */
export interface ChatRoom {
  people: readonly Id<"users">[];
  guests: readonly string[];
}

/** One workspace a chat reaches, and the role the whole chat holds there. */
export interface ReachRow {
  workspace: Doc<"workspaces">;
  role: WorkspaceRole;
  /** Under rule A only: every person in the chat (sponsor included), as they stand in this workspace now. */
  people?: RoomPerson[];
  /** Under rule A only, a shared workspace: each person's display name and role there, for Tex's RIGHT NOW line. */
  roomRoles?: RoomRole[];
  /** Under rule A only, a shared workspace: the grant's own person's role there (the asker, on an ask). */
  askerRole?: WorkspaceRole;
  /** The asker's own personal workspace, on their own ask (`askerOwnPersonal`): none of its notes opens, never written. */
  askerOwn?: true;
}

/** The lower of two roles. */
function lowest(a: WorkspaceRole, b: WorkspaceRole): WorkspaceRole {
  return RANK[a] <= RANK[b] ? a : b;
}

function bySlug(a: ReachRow, b: ReachRow): number {
  return a.workspace.slug < b.workspace.slug ? -1 : a.workspace.slug > b.workspace.slug ? 1 : 0;
}

/** Rule A's feature flag (`packages/shared/src/texShared/flags.cjs`); the console's `off` row is the kill-switch. */
export const GROUP_RULE_A_FLAG = "tex.group-rule-a";

/**
 * Whether rule A applies to a chat of `people`: the unified feature flag is on for every one of them. On for everyone by
 * default (`defaultOn`, Seyi's Dec 17 flag policy; SUPA-209 moved it off the `CONTEXT_GROUP_RULE_A` Convex env,
 * Seyi via Linus, 2026-12-22). Staff set it to `off` in the console's Features tab to roll it back everywhere, or to
 * `people` to keep it for a list, when it applies only to a chat whose every person is on that list.
 */
export async function groupRuleAOn(ctx: Pick<QueryCtx, "db">, people: readonly Id<"users">[]): Promise<boolean> {
  for (const userId of new Set(people)) if (!(await flagOnFor(ctx, userId, GROUP_RULE_A_FLAG))) return false;
  return true;
}

/** Longest display name a room row carries: a name, never a paragraph. */
const MAX_ROOM_NAME = 80;

/** A person's display name for `roomRoles`: their account name, else their handle; never anything with an `@`. */
async function displayNameOf(ctx: QueryCtx, userId: Id<"users">): Promise<string> {
  const name = (await ctx.db.get(userId))?.name;
  const plain = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, MAX_ROOM_NAME) : "";
  if (plain !== "" && !plain.includes("@")) return plain;
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MEMBERSHIP_SCAN);
  for (const membership of memberships) {
    if (membership.role !== "owner") continue;
    const workspace = await ctx.db.get(membership.workspaceId);
    if (workspace?.kind === "personal") return workspace.slug;
  }
  return "someone";
}

/** Whether `path` is a sealed folder or under one (`sealedCovers`): its tokens open to their holders alone, owners too. */
function underSealed(path: string, sealed: readonly string[]): boolean {
  return sealed.some((folder) => path === folder || path.startsWith(`${folder}/`));
}

/**
 * The names an owner is judged by in a room: their own, plus the row tokens the room's `team`-tier people hold outside
 * any sealed folder. An owner already opens every such note at `private` (`canSee`), so holding its token gives them
 * nothing; it lets the gateway's one-set reading (`apps/mcp/src/session.js` `roomReading`, which holds every row token
 * to every person, because a sealed note opens to tokens alone) open a note shared by name with everyone else. A sealed
 * folder's tokens are never added: there an owner opens only what they hold.
 */
export function ownerRoomNames(own: readonly string[], rows: readonly AccessRow[], others: readonly (readonly string[])[]): string[] {
  const sealed = rows.filter((row) => row.sealed === true).map((row) => row.path);
  const open = new Set<string>();
  for (const row of rows) {
    if (underSealed(row.path, sealed)) continue;
    open.add(viewNameFor(row.noteId).slice(1));
    open.add(editNameFor(row.noteId).slice(1));
  }
  const names = new Set(own);
  for (const held of others) for (const name of held) if (open.has(name)) names.add(name);
  return [...names];
}

/** `people` with each owner's names widened by `ownerRoomNames`; unchanged when everyone is an owner or nobody is. */
async function withOwnerNames(people: RoomPerson[], readRows: () => ReturnType<typeof accessRowsOf>): Promise<RoomPerson[]> {
  const others = people.filter((person) => person.tier === "team").map((person) => person.grantedNames);
  if (others.length === 0 || others.length === people.length) return people;
  const rows = await readRows();
  return people.map((person) => (person.tier === "private" ? { ...person, grantedNames: ownerRoomNames(person.grantedNames, rows, others) } : person));
}

/** Each of `who` as they stand in shared `workspace` now (rule A), or null when any of them is not a live member. */
async function roomOf(
  ctx: QueryCtx,
  workspace: Doc<"workspaces">,
  who: readonly Id<"users">[],
  held: ReadonlyMap<Id<"users">, Doc<"workspaceMembers">>,
  names: boolean,
): Promise<RoomPerson[] | null> {
  const grants = roomGrants(ctx, workspace._id);
  const people: RoomPerson[] = [];
  for (const userId of who) {
    const membership = held.get(userId) ?? await getMembership(ctx, workspace._id, userId);
    if (membership === null) return null;
    const role = membership.role as WorkspaceRole;
    people.push({ userId, role, tier: role === "owner" ? "private" : "team", grantedNames: names ? await grants.namesFor(userId, membership) : [] });
  }
  return names ? await withOwnerNames(people, grants.rows) : people;
}

/**
 * The asker's own personal workspace as a room reads it (rule A, `group-rule-a.md`, "Personal workspaces"): the asker,
 * its owner, and everyone else in the chat as an outsider holding only what a row names them on (`guestViewOf`). The
 * gateway opens a note there only when it is shared by name with every one of them, never a `team` note (it adds the
 * guest marker) and never at `private`, and never writes there. Null when nobody else in the room has an account.
 */
async function personalRoomOf(
  ctx: QueryCtx,
  workspace: Doc<"workspaces">,
  asker: Id<"users">,
  room: readonly Id<"users">[],
  names = true,
): Promise<RoomPerson[] | null> {
  const others = room.filter((userId) => userId !== asker);
  if (others.length === 0) return null;
  // A stopped (or marked stale) copy names no guests: Convex's rows are the stale side (SUPA-93).
  const stale = names ? await copyStale(ctx, workspace._id) : false;
  const people: RoomPerson[] = [{ userId: asker, role: "owner", tier: "private", grantedNames: names ? await grantedNamesFor(ctx, workspace._id, asker) : [] }];
  for (const userId of others) {
    const view = names && !stale ? await guestViewOf(ctx, userId, workspace._id) : null;
    people.push({ userId, role: "member", tier: "team", grantedNames: (view?.names ?? []).map((name) => (name.startsWith("@") ? name.slice(1) : name)) });
  }
  return names ? await withOwnerNames(people, () => accessRowsOf(ctx, workspace._id)) : people;
}

/** `roomRoles` and `askerRole` for a shared row's people (display names only). */
async function rolesOf(ctx: QueryCtx, people: readonly RoomPerson[], asker: Id<"users"> | null): Promise<Pick<ReachRow, "roomRoles" | "askerRole">> {
  const roomRoles: RoomRole[] = [];
  for (const person of people) roomRoles.push({ person: await displayNameOf(ctx, person.userId), role: person.role });
  const own = asker === null ? undefined : people.find((person) => person.userId === asker)?.role;
  return { roomRoles, ...(own !== undefined ? { askerRole: own } : {}) };
}

/** The room rule A judges by: `room` when given, with the grant's own readers added; else the readers alone. */
function roomPeopleOf(who: readonly Id<"users">[], room: ChatRoom | undefined): { people: Id<"users">[]; guests: readonly string[] } {
  if (room === undefined) return { people: [...who], guests: [] };
  return { people: [...new Set([...room.people, ...who])], guests: room.guests };
}

/** Whether `workspace` may be in any chat's reach at all: shared, and not the pin. */
function mayBeInReach(workspace: Doc<"workspaces"> | null, pin: Doc<"workspaces"> | null): workspace is Doc<"workspaces"> {
  return workspace !== null && workspace.kind === "shared" && (pin === null || workspace._id !== pin._id);
}

/**
 * The shared workspaces every one of `people` is a live member of, each at the lowest role they hold there, by slug.
 * Empty when `people` is empty or any of them paused texting. `people` is the chat's accounts (the sponsor too, when
 * the caller wants them to count).
 */
async function sharedByAll(ctx: QueryCtx, people: Id<"users">[]): Promise<ReachRow[]> {
  if (people.length === 0) return [];
  const pin = await pinnedContextWorkspace(ctx);
  const roles = new Map<Id<"workspaces">, WorkspaceRole>();
  let first = true;
  for (const userId of people) {
    if (await phoneSignInPaused(ctx, userId)) return [];
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MEMBERSHIP_SCAN);
    const mine = new Map(memberships.map((membership) => [membership.workspaceId, membership.role as WorkspaceRole]));
    if (first) {
      for (const [id, role] of mine) roles.set(id, role);
      first = false;
    } else {
      for (const [id, role] of roles) {
        const held = mine.get(id);
        if (held === undefined) roles.delete(id);
        else roles.set(id, lowest(role, held));
      }
    }
    if (roles.size === 0) return [];
  }
  const rows: ReachRow[] = [];
  for (const [id, role] of roles) {
    const workspace = await ctx.db.get(id);
    if (mayBeInReach(workspace, pin)) rows.push({ workspace, role });
  }
  return rows.sort(bySlug);
}

/**
 * `rows` kept only where every one of `guests` (numbers with no account) holds a pending phone invitation, each at the
 * lower of its role and the invitation's: a guest invited as a member makes the chat a member's there.
 */
async function invitedByNumber(ctx: QueryCtx, rows: ReachRow[], guests: readonly string[], now: number): Promise<ReachRow[]> {
  if (guests.length === 0) return rows;
  const kept: ReachRow[] = [];
  for (const row of rows) {
    let role: WorkspaceRole | null = row.role;
    for (const phone of new Set(guests)) {
      const invitation = await pendingPhoneInvitation(ctx, row.workspace._id, phone, now);
      if (invitation === null) {
        role = null;
        break;
      }
      role = lowest(role, invitation.role);
    }
    if (role !== null) kept.push({ workspace: row.workspace, role });
  }
  return kept;
}

/**
 * A chat's reach at a turn: `people` are the chat's accounts (the sponsor too), and `guests` the numbers in it with no
 * account, each of which must be invited by number to a workspace for the chat to reach it. The chat's own pinned
 * workspace is never in it (`chat` is accepted so a caller states whose reach it asks for).
 */
export async function reachOf(
  ctx: QueryCtx,
  _chat: Doc<"textGroups">,
  people: Id<"users">[],
  guests: readonly string[] = [],
  now: number = Date.now(),
): Promise<ReachRow[]> {
  return await invitedByNumber(ctx, await sharedByAll(ctx, [...new Set(people)]), guests, now);
}

/**
 * The person whose own ask a group chat's grant is: its holder, or null for a run nobody asked for (`reachFor: "chat"`),
 * a guest's or an invited person's ask (each stands on the sponsor's grant) and any grant that is no chat's.
 */
export function askerOf(grant: { userId: Id<"users">; texGroup?: Doc<"oauthGrants">["texGroup"] }): Id<"users"> | null {
  const chat = grant.texGroup;
  if (chat === undefined || chat.reachFor !== "asker") return null;
  if (chat.taggerId === undefined || chat.taggerId !== grant.userId) return null;
  if (chat.guestPhone !== undefined || chat.guestTagger === true || chat.invitedTaggerRole !== undefined) return null;
  return grant.userId;
}

/**
 * A turn somebody asked for: the asker's own shared workspaces, each at the asker's own role, and, for an account
 * holder, their own personal workspace (`askerOwnPersonal`); never the pin. Someone with no account (`asker` null) asks
 * on the sponsor's standing, and reaches only a workspace they hold a pending phone invitation to that the sponsor is a
 * member of, at the lower role, and never anyone's personal workspace. `people` and `guests` are what the grant
 * re-checks on every request (`liveReach`).
 */
export async function askerReach(
  ctx: QueryCtx,
  chat: Doc<"textGroups">,
  asker: Id<"users"> | null,
  sponsor: Id<"users">,
  guestPhone: string | null,
  now: number = Date.now(),
): Promise<{ rows: ReachRow[]; people: Id<"users">[]; guests: string[] }> {
  const people = [asker ?? sponsor];
  const guests = asker === null && guestPhone !== null ? [guestPhone] : [];
  // A guest with no number to check has nothing of their own to read.
  if (asker === null && guestPhone === null) return { rows: [], people, guests };
  const rows = await reachOf(ctx, chat, people, guests, now);
  if (asker === null || (await phoneSignInPaused(ctx, asker))) return { rows, people, guests };
  const own = await askerOwnPersonal(ctx, asker);
  return { rows: own === null ? rows : [...rows, own].sort(bySlug), people, guests };
}

/**
 * The asker's own personal workspace, as a row a turn they asked for reads (Dev2, 2026-11-26: "lets open the floodgates
 * there right now. We will scale back if its an extreme concern"): only the one they OWN, held as `member` so the group
 * grant never writes there and never passes for its owner (`role: "owner"` is what the gateway reads as "this is the
 * person themselves": texts backup, computers, vault), and marked `askerOwn` so the gateway knows whose it is. Since
 * 2026-11-30 the gateway opens none of its notes to the chat (register P-8, `apps/mcp/src/session.js`
 * `askerOwnNames`); it read them at the private tier before. Null when they have none.
 */
async function askerOwnPersonal(ctx: QueryCtx, asker: Id<"users">): Promise<ReachRow | null> {
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", asker))
    .take(MEMBERSHIP_SCAN);
  for (const membership of memberships) {
    if (membership.role !== "owner") continue;
    const workspace = await ctx.db.get(membership.workspaceId);
    if (workspace !== null && workspace.kind === "personal") return { workspace, role: "member", askerOwn: true };
  }
  return null;
}

/**
 * What a request is given of a stored reach: each workspace of `reach` that every one of `people` and `sponsor` is
 * still a live member of, and every one of `guests` still holds a pending phone invitation to, at the lowest role
 * among them. Re-read on every call, never frozen. `askerOwn` is true only for an asker's own grant
 * (`texGroup.reachFor: "asker"`): then a personal workspace in `reach` is kept when the one person reading is still its
 * owner, as `askerOwnPersonal` reads it, and dropped otherwise.
 */
export async function liveReach(
  ctx: QueryCtx,
  reach: Id<"workspaces">[] | undefined,
  people: Id<"users">[] | undefined,
  sponsor: Id<"users"> | null,
  guests: readonly string[] = [],
  now: number = Date.now(),
  askerOwn = false,
  /** Rule A: the whole chat (`ChatRoom`), for a grant whose readers are not all of it (an ask's own grant). */
  room?: ChatRoom,
  /**
   * False for a caller that drops `people` before returning (`contextsForGrant` with `withoutNames`, note mail): each
   * person's standing is still worked out, so the row is the same, but none of their names is read (SUPA-209).
   */
  roomNames = true,
): Promise<ReachRow[]> {
  if (reach === undefined || reach.length === 0 || people === undefined || people.length === 0) return [];
  const who = [...new Set(sponsor === null ? people : [...people, sponsor])];
  for (const userId of who) if (await phoneSignInPaused(ctx, userId)) return [];
  const pin = await pinnedContextWorkspace(ctx);
  const rows: ReachRow[] = [];
  // Rule A judges a note by everyone in the chat, not only by whoever this grant reads for. A guest with no account has
  // no standing to check a note against, so a chat with one keeps today's rule.
  const chat = roomPeopleOf(who, room);
  const ruleA = guests.length === 0 && chat.guests.length === 0 && (await groupRuleAOn(ctx, chat.people));
  for (const id of new Set(reach)) {
    const workspace = await ctx.db.get(id);
    if (workspace !== null && workspace.kind === "personal") {
      // Only an asker's own grant, one person reading, no guest, and they still own it.
      if (!askerOwn || who.length !== 1 || guests.length > 0) continue;
      const membership = await getMembership(ctx, id, who[0]);
      if (membership?.role !== "owner") continue;
      const people = ruleA ? await personalRoomOf(ctx, workspace, who[0], chat.people, roomNames) : null;
      rows.push({ workspace, role: "member", askerOwn: true, ...(people !== null ? { people } : {}) });
      continue;
    }
    if (!mayBeInReach(workspace, pin)) continue;
    let role: WorkspaceRole | null = null;
    // The room can also include people outside the grant. Only those need another lookup.
    const held = new Map<Id<"users">, Doc<"workspaceMembers">>();
    for (const userId of who) {
      const membership = await getMembership(ctx, id, userId);
      if (membership === null) {
        role = null;
        break;
      }
      held.set(userId, membership);
      role = role === null ? (membership.role as WorkspaceRole) : lowest(role, membership.role as WorkspaceRole);
    }
    if (role === null) continue;
    // Rule A (on by default; `off` is the kill-switch): carry each person's own standing so the gateway checks the note for every one of them.
    // Someone in the chat who is not a member here leaves the row on today's rule (team tier, no names).
    if (ruleA) {
      const people = await roomOf(ctx, workspace, chat.people, held, roomNames);
      if (people !== null) {
        rows.push({ workspace, role, people, ...(await rolesOf(ctx, people, sponsor)) });
        continue;
      }
    }
    rows.push({ workspace, role });
  }
  return (await invitedByNumber(ctx, rows, guests, now)).sort(bySlug);
}

/**
 * The one workspace a consumer that needs just one uses for a chat (its mail shares, check-ins, routines, metered
 * decisions): the workspace it was bound to when that is still in reach, else the first in reach by name. Null when
 * the chat reaches none. A row that never took a turn under reach (`reach` unset: a chat bound before, or by an
 * invitation, `lib/textGroupInvited.ts`) keeps the workspace it was bound to.
 */
export async function chatWorkspace(ctx: QueryCtx, chat: Doc<"textGroups">): Promise<Doc<"workspaces"> | null> {
  if (chat.reach !== undefined) {
    const live = await liveReach(ctx, chat.reach, chat.reachPeople, chat.sponsorId ?? null, chat.reachGuests ?? []);
    const bound = live.find((row) => row.workspace._id === chat.workspaceId);
    return (bound ?? live[0])?.workspace ?? null;
  }
  if (chat.workspaceId === undefined) return null;
  const bound = await ctx.db.get(chat.workspaceId);
  return bound !== null && bound.kind === "shared" ? bound : null;
}

/** Whether `workspaceId` is one a chat reaches now (`chatWorkspace`'s rule, for a named workspace). */
export async function chatReaches(ctx: QueryCtx, chat: Doc<"textGroups">, workspaceId: Id<"workspaces">): Promise<boolean> {
  if (chat.reach !== undefined) {
    return (await liveReach(ctx, chat.reach, chat.reachPeople, chat.sponsorId ?? null, chat.reachGuests ?? [])).some((row) => row.workspace._id === workspaceId);
  }
  return chat.workspaceId === workspaceId;
}
