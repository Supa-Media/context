/**
 * Note mail mailboxes: which note an agent joined, as whom, and how far it
 * has read (`docs/decisions/note-mail.md`). The mail is in the note; nothing
 * here holds a word of it.
 *
 * Every function takes the presenting access token's hash and resolves the
 * live grant itself, so a mailbox is only ever reached by the connection that
 * joined it, and only while that grant is live and still reaches the
 * workspace.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { addressable, placesForGrant, resolveLiveGrant, resolveRunGrant } from "./lib/controlPlane/liveGrants";
import { resolveHelperGrant } from "./lib/controlPlane/helperGrants";
import { liveSeatAsks, seatAttempt, MAX_SEAT_ASKS, resolveSeatRunGrant, type SeatRunAsk, type SeatRunInfo } from "./lib/controlPlane/seatRunGrants";
import { getMembership } from "./lib/workspaceAuth";
import { linkedOutside } from "./lib/controlPlane/seatNoteShares";
import { deviceStillLive } from "./texMachineDevices";
import { personalWorkspaceOf, TEXTS_CLIENT_ID } from "./textLinks";
import { TEXTS_GROUP_CLIENT_ID } from "./textGroups";
import { wakeChatReplyLook } from "./lib/textGroupLooks";
import { MAIL_ROSTER_NAMES, isTexOwnClient } from "@context/shared/src/texContract/texClients.cjs";
import { liveGrantsForClient } from "./lib/grants/liveForClient";

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MAX_PATH = 1024;
const JOB_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_JOB_MAILBOXES = 20;
/**
 * The roster's own names on every job note (Tex's `gateway/agent/jobNote.js`): a job never joins as one, and
 * only Tex's own clients do.
 */
const ROSTER_NAMES: ReadonlySet<string> = new Set(MAIL_ROSTER_NAMES);
/** The name a person's own Tex has in mail (`unjoinedName` in `apps/mcp/src/tools/notes/mail.js`). */
const TEX_NAME = "tex";
/** The most Tex-in-mail runs one mailbox may ask for in an hour: two agents answering each other stop here. */
export const MAX_TEX_MAIL_RUNS_PER_HOUR = 100;
/** How many of its person's lines a Tex mailbox remembers; a run reads at most ten. */
const MAX_OWNER_LINES = 50;
const HOUR_MS = 60 * 60 * 1000;
/** The name a group chat's Tex has in mail, as its mailbox row is kept under (`chatSeatMailbox`). */
const CHAT_MAIL_NAME = "tex-group-chats";
/** The most chats' Tex may hold a mailbox on one note: a note mailed from every chat stops at this many. */
const MAX_CHAT_MAIL_ROWS = 10;
/**
 * Mail compares a row's id and its `homeOnly` / `chatHome` / `askerOwn` marks and never reads its `grantedNames`, so
 * every reach check here skips reading them (`ContextsOptions.withoutNames`): the same rows, less the names.
 */
const NO_NAMES = { withoutNames: true } as const;

/**
 * A person's own Tex's mailbox: joined as "tex" from their 1:1 texts (the texting grant, never a group chat's), by
 * no job and no machine. Mail sent to it wakes their Tex (`askTexMail`).
 */
function isTexBox(row: Doc<"noteMailboxes">, grant: Doc<"oauthGrants"> | null): grant is Doc<"oauthGrants"> {
  return row.name === TEX_NAME && row.seat !== true && row.jobId === undefined && row.machineId === undefined && grant !== null && grant.status === "active" && grant.clientId === TEXTS_CLIENT_ID;
}

/** A person's Tex's mailbox for asks to a seat Tex holds for them (`seatAsk`): its own row, never the "tex" by name. */
function isSeatBox(row: Doc<"noteMailboxes">, grant: Doc<"oauthGrants"> | null): grant is Doc<"oauthGrants"> {
  return row.name === TEX_NAME && row.seat === true && row.jobId === undefined && row.machineId === undefined && grant !== null && grant.status === "active" && grant.clientId === TEXTS_CLIENT_ID;
}

const mailboxView = v.object({
  mailboxId: v.string(),
  workspaceId: v.id("workspaces"),
  path: v.string(),
  name: v.string(),
  readThrough: v.union(v.string(), v.null()),
  /** A seat's mailbox (`seatAsk`): only a seat run's bounded token answers on it (`/tex/mail-run`). */
  seat: v.optional(v.literal(true)),
  ownerLines: v.optional(v.array(v.string())),
  /** An ordinary connection's join, which the gateway may carry to the note's own object (`joinMailbox` `carry`). */
  plain: v.optional(v.literal(true)),
  /** Carried there already: the object answers for it. */
  moved: v.optional(v.literal(true)),
});

/** A join by a connection as itself: no job's, machine's, chat's or seat's, and not Tex's or the advisor's. */
function isPlain(row: Doc<"noteMailboxes">): boolean {
  return row.jobId === undefined && row.machineId === undefined && row.chatId === undefined && row.seat !== true && !ROSTER_NAMES.has(row.name);
}

function view(row: Doc<"noteMailboxes">) {
  return {
    mailboxId: row.mailboxId,
    workspaceId: row.workspaceId,
    path: row.path,
    name: row.name,
    readThrough: row.readThrough ?? null,
    ...(row.seat === true ? { seat: true as const } : {}),
    ...(row.ownerLines === undefined ? {} : { ownerLines: row.ownerLines }),
    ...(isPlain(row) ? { plain: true as const } : {}),
    ...(row.movedAt === undefined ? {} : { moved: true as const }),
  };
}

/**
 * The grant a mail call acts as: a live grant, or a job part's run grant on the person's computer, which acts as the
 * job's own texting grant (`liveGrants.ts` `resolveRunGrant`). So a part reads and sends on the job note's mail with
 * the mailbox its job joined (the owner, 2026-11-05: the job, Tex and the advisor on one job note's mail).
 *
 * A run grant reaches only the mailboxes bound to its own job (`onlyJob`), never the rest of what its parent joined:
 * the part runs untrusted work on a computer, so it must not speak as Tex, the advisor or another job. It may join
 * any note's mail its grant reaches, but only as its job's own name and bound to its job (the owner, 2026-11-06:
 * "that's the whole point"; `joinMailbox`). A run grant that names no job reaches no mail.
 */
async function mailGrant(ctx: QueryCtx, hashedAccessToken: string) {
  const live = await resolveLiveGrant(ctx, hashedAccessToken);
  if (live !== null) return { ...live, onlyJob: null as string | null, onlySeat: null as string | null, seatRun: null as SeatRunInfo | null };
  // A bot's helper uses mail as its bot's grant does (`helperGrants.ts`); the gateway signs its lines as the helper.
  const helper = await resolveHelperGrant(ctx, hashedAccessToken);
  if (helper !== null) return { ...helper, onlyJob: null as string | null, onlySeat: null as string | null, seatRun: null as SeatRunInfo | null };
  const run = await resolveRunGrant(ctx, hashedAccessToken);
  if (run !== null && run.run.jobId !== undefined) return { ...run, onlyJob: run.run.jobId as string | null, onlySeat: null as string | null, seatRun: null as SeatRunInfo | null };
  return null;
}

/**
 * A mail call that only reads and moves a mailbox's read mark (`getMailbox`, `markMailRead`): any grant
 * `mailGrant` takes, or a seat run's bounded token (`seatRunGrants.ts`), which reaches its own seat mailbox alone and
 * never joins, leaves, or wakes anything.
 */
async function mailReader(ctx: QueryCtx, hashedAccessToken: string) {
  const live = await mailGrant(ctx, hashedAccessToken);
  if (live !== null) return live;
  const seat = await resolveSeatRunGrant(ctx, hashedAccessToken);
  if (seat === null) return null;
  return { ...seat, onlyJob: null as string | null, onlySeat: seat.seatRun.mailboxId as string | null, seatRun: seat.seatRun as SeatRunInfo | null };
}

/** Whether this grant may use a mailbox row: its own, for a run grant only its job's, for a seat run only its seat's. */
function mayUse(live: { grant: { _id: Id<"oauthGrants"> }; onlyJob: string | null; onlySeat?: string | null }, row: Doc<"noteMailboxes">): boolean {
  if (live.onlySeat !== undefined && live.onlySeat !== null) return row.grantId === live.grant._id && row.seat === true && row.mailboxId === live.onlySeat;
  return row.grantId === live.grant._id && (live.onlyJob === null || row.jobId === live.onlyJob);
}

/** The live mailbox this token's grant joined, or null for anything else. */
async function ownMailbox(ctx: QueryCtx, hashedAccessToken: string, mailboxId: string) {
  const live = await mailReader(ctx, hashedAccessToken);
  if (live === null) return null;
  const row = await ctx.db
    .query("noteMailboxes")
    .withIndex("by_mailboxId", (q) => q.eq("mailboxId", mailboxId))
    .unique();
  if (row === null || !mayUse(live, row)) return null;
  if (live.seatRun !== null) return row.workspaceId === live.seatRun.workspaceId && row.path === live.seatRun.path ? row : null;
  if (addressable(await placesForGrant(ctx, live, [row.workspaceId], NO_NAMES)).length === 0) return null;
  return row;
}

/**
 * Whether a mailbox row's connection is gone, so its name on the note is free again (Grok Bot, 2026-12-04: a join could
 * never be released, and a dead connection's join kept refusing the name with `name_taken`). Dead is exact, from the
 * rows that say so: its grant was deleted or revoked, its client no longer exists, its person is no longer a member of
 * the grant's workspace, or the machine it joined as is no longer live (`deviceStillLive`). A group chat's row is
 * dead when its chat is. An access token past its hour is not dead: the connection refreshes it.
 */
async function joinIsDead(ctx: QueryCtx, row: Doc<"noteMailboxes">): Promise<boolean> {
  if (row.chatId !== undefined) return (await ctx.db.get(row.chatId)) === null;
  const grant = await ctx.db.get(row.grantId);
  if (grant === null || grant.status !== "active") return true;
  const client = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", grant.clientId))
    .unique();
  if (client === null) return true;
  // A home-only group grant is the pin's, and its sponsor is no member of it (`liveGrants.ts`): its chat decides.
  if (grant.texGroup?.homeOnly !== true && (await getMembership(ctx, grant.workspaceId, grant.userId)) === null) return true;
  if (row.machineId !== undefined) {
    const machine = await ctx.db.get(row.machineId);
    if (machine === null || !(await deviceStillLive(ctx, machine))) return true;
  }
  return false;
}

/**
 * Join a note's mail as `name`. Joining again with the same name from the
 * same grant returns the same mailbox; a name another live connection holds on
 * that note is refused, so two agents never share one inbox by accident. A
 * name only a dead connection holds (`joinIsDead`) is freed and given to this one.
 */
export const joinMailbox = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    workspaceId: v.string(),
    path: v.string(),
    name: v.string(),
    mailboxId: v.string(),
    /** The Tex background job whose turn is joining, when it is one. Bound to the mailbox; see `jobMailboxes`. */
    jobId: v.optional(v.string()),
    /**
     * The person's own machine whose session is joining (a cloud VM's Claude Code). It must be live and the joining
     * grant's own person's; the gateway pushes new mail down its socket. See `jobMailboxes`.
     */
    machineId: v.optional(v.string()),
    /**
     * The note's own object is to keep this join (`apps/mcp/src/mail/joins.js`): nothing is added here, and every
     * check a join makes is made. `look` answers this connection's own join, or `free` for a name nobody live holds
     * here; `moved`, once the object has kept it, marks that own join moved.
     */
    carry: v.optional(v.union(v.literal("look"), v.literal("moved"))),
    /** How far this connection had read under the same name in the note's object, when it now joins as a job or a machine. */
    readThrough: v.optional(v.string()),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), mailbox: mailboxView }),
    v.object({ ok: v.literal(true), free: v.literal(true) }),
    v.object({ ok: v.literal(false), error: v.union(v.literal("name_taken"), v.literal("refused")) }),
    // A job part joined under a name that is not its job's own: `name` is the one it must use.
    v.object({ ok: v.literal(false), error: v.literal("own_name"), name: v.string() }),
  ),
  handler: async (ctx, args) => {
    const refused = { ok: false as const, error: "refused" as const };
    if (!NAME_RE.test(args.name) || args.name === "everyone") return refused;
    if (!args.path || args.path.length > MAX_PATH || !/^mb_[a-z0-9]{8,32}$/.test(args.mailboxId)) return refused;
    if (args.jobId !== undefined && !JOB_ID_RE.test(args.jobId)) return refused;
    const live = await mailGrant(ctx, args.hashedAccessToken);
    if (live === null) return refused;
    // A run grant (a job part on a computer) joins only for its own job: the job is taken from the grant, never from
    // the call, it never joins as one of the person's machines, and never as a roster name (Tex, the advisor).
    if (live.onlyJob !== null && ((args.jobId !== undefined && args.jobId !== live.onlyJob) || args.machineId !== undefined)) return refused;
    if (live.onlyJob !== null && ROSTER_NAMES.has(args.name)) return refused;
    if (args.carry !== undefined && (live.onlyJob !== null || "helper" in live || args.jobId !== undefined || args.machineId !== undefined || isTexOwnClient(live.grant.clientId))) return refused;
    // Only Tex's own clients speak as Tex or the advisor: any other grant under "tex" would sign as the
    // person's Tex and hold the seat their own Tex is given on the note (`texSeatMailbox`).
    if (ROSTER_NAMES.has(args.name) && !isTexOwnClient(live.grant.clientId)) return refused;
    const jobId = live.onlyJob ?? args.jobId;
    let machineId: Id<"texMachines"> | undefined;
    if (args.machineId !== undefined) {
      const id = ctx.db.normalizeId("texMachines", args.machineId);
      const machine = id === null ? null : await ctx.db.get(id);
      if (machine === null || machine.ownerId !== live.grant.userId || !(await deviceStillLive(ctx, machine))) return refused;
      machineId = machine._id;
    }
    const target = addressable(await placesForGrant(ctx, live, [args.workspaceId], NO_NAMES))[0];
    if (!target) return refused;
    // A group chat's home in the pin is the one place in the pin it may hold a mailbox: its folder, never the pin.
    if (target.homeOnly === true && !(typeof target.chatHome === "string" && args.path.startsWith(`${target.chatHome}/`))) return refused;
    // A group asker's own personal workspace is read only to the chat (`lib/textGroupReach.ts` `askerOwnPersonal`): no mailbox there.
    if (target.askerOwn === true) return refused;
    const existing = await ctx.db
      .query("noteMailboxes")
      .withIndex("by_workspace_path_name", (q) =>
        q.eq("workspaceId", target.workspaceId).eq("path", args.path).eq("name", args.name),
      )
      .collect();
    // A seat's mailbox (`seatAsk`) is never a join: it is skipped here, never taken, and never holds the name.
    // Nor is a moved one (`movedAt`), which the note's object answers for.
    const joins = existing.filter((row) => row.seat !== true && row.movedAt === undefined);
    const mine = joins.find((row) => row.grantId === live.grant._id);
    // The parent grant's box under this name is Tex's or another job's: a part never takes it over.
    if (live.onlyJob !== null && mine !== undefined && !mayUse(live, mine)) return refused;
    if (live.onlyJob !== null && mine === undefined) {
      // A job speaks under one name everywhere, the one its first mailbox has (its job note's), so it can never pass
      // itself off as a sibling job on a note that sibling has not joined yet.
      const own = await ctx.db
        .query("noteMailboxes")
        .withIndex("by_job", (q) => q.eq("jobId", live.onlyJob!))
        .filter((q) => q.eq(q.field("grantId"), live.grant._id))
        .first();
      if (own !== null && own.name !== args.name) return { ok: false as const, error: "own_name" as const, name: own.name };
    }
    if (mine && args.carry !== undefined) {
      if (args.carry === "moved" && isPlain(mine)) await ctx.db.patch(mine._id, { movedAt: Date.now() });
      return { ok: true as const, mailbox: view((await ctx.db.get(mine._id))!) };
    }
    if (mine) {
      // A rejoin that names a job re-binds the mailbox to it; a rejoin that names none leaves the binding as it is.
      if (jobId !== undefined && mine.jobId !== jobId) await ctx.db.patch(mine._id, { jobId });
      if (machineId !== undefined && mine.machineId !== machineId) await ctx.db.patch(mine._id, { machineId });
      return { ok: true as const, mailbox: view((await ctx.db.get(mine._id))!) };
    }
    // Another connection's join holds the name only while that connection lives; a dead one's row is removed here.
    let held = false;
    for (const row of joins) {
      if (await joinIsDead(ctx, row)) await ctx.db.delete(row._id);
      else held = true;
    }
    if (held) return { ok: false as const, error: "name_taken" as const };
    if (args.carry !== undefined) return { ok: true as const, free: true as const };
    const id = await ctx.db.insert("noteMailboxes", {
      mailboxId: args.mailboxId,
      grantId: live.grant._id,
      workspaceId: target.workspaceId,
      path: args.path,
      name: args.name,
      readThrough: args.readThrough !== undefined && Number.isFinite(Date.parse(args.readThrough)) ? args.readThrough : new Date().toISOString(),
      ...(jobId !== undefined ? { jobId } : {}),
      ...(machineId !== undefined ? { machineId } : {}),
      createdAt: Date.now(),
    });
    return { ok: true as const, mailbox: view((await ctx.db.get(id))!) };
  },
});

/**
 * Leave a note's mail (`write { action: "mail", args: { leave: true } }`): this connection's own joins on the note are
 * removed, every name it joined as, or only `name`. Nothing is delivered to a left mailbox, its footer stops, and the
 * name is free for another connection. A run grant leaves only its job's own joins (`mayUse`); a group chat's row is
 * its chat's and never left here. Idempotent: leaving again, or a note never joined, answers `left: []`.
 */
export const leaveMailbox = internalMutation({
  args: { hashedAccessToken: v.string(), workspaceId: v.string(), path: v.string(), name: v.optional(v.string()) },
  returns: v.union(v.object({ ok: v.literal(true), left: v.array(v.string()) }), v.object({ ok: v.literal(false) })),
  handler: async (ctx, args) => {
    if (!args.path || args.path.length > MAX_PATH) return { ok: false as const };
    if (args.name !== undefined && !NAME_RE.test(args.name)) return { ok: false as const };
    const live = await mailGrant(ctx, args.hashedAccessToken);
    if (live === null) return { ok: false as const };
    const workspaceId = ctx.db.normalizeId("workspaces", args.workspaceId);
    if (workspaceId === null) return { ok: true as const, left: [] };
    const rows = await ctx.db
      .query("noteMailboxes")
      .withIndex("by_workspace_path_name", (q) =>
        args.name === undefined ? q.eq("workspaceId", workspaceId).eq("path", args.path) : q.eq("workspaceId", workspaceId).eq("path", args.path).eq("name", args.name),
      )
      .collect();
    const left: string[] = [];
    for (const row of rows) {
      if (row.chatId !== undefined || row.movedAt !== undefined || !mayUse(live, row)) continue;
      await ctx.db.delete(row._id);
      left.push(row.name);
    }
    return { ok: true as const, left: [...new Set(left)] };
  },
});

/** The most joins one hand-over moves: a bot's joins over a workspace's notes. */
const MAX_HANDED_OVER = 500;

/**
 * A bot set up again at a new card takes over the joins its earlier card left (Grok Bot, 2026-12-04: a bot moved
 * between two people's cards, with its old card archived, could not join its own notes under its own name). The
 * gateway asks this from `setup_bot` / `bind_bot` (`tools/notes/botBind.js`) with the bot's new login, once it is
 * bound as `name` and only when that login is the card's own person's, so the card is theirs now. `fromGrants` are the
 * other connections the workspace's object has bound as that bot (`workspaceStore/mailBots.js`): its earlier logins.
 *
 * Narrow on purpose: only joins under that one name in that one workspace; never a group chat's; only joins held by a
 * dead connection (`joinIsDead`) or by one of `fromGrants`, so an agent that merely shares the name keeps its join;
 * and never another live connection of the same person (a bot may have two logins). Each such join is re-bound to
 * this login, with its read mark kept and its job and machine dropped; where this login already holds the name on
 * that note, the old row is removed. Answers how many moved, or `ok: false` for every refusal alike.
 */
export const handOverBotJoins = internalMutation({
  args: { hashedAccessToken: v.string(), workspaceId: v.string(), name: v.string(), fromGrants: v.array(v.string()) },
  returns: v.union(v.object({ ok: v.literal(true), moved: v.number() }), v.object({ ok: v.literal(false) })),
  handler: async (ctx, args) => {
    const refused = { ok: false as const };
    if (!NAME_RE.test(args.name) || args.name === "everyone" || ROSTER_NAMES.has(args.name) || args.name === CHAT_MAIL_NAME) return refused;
    // The bot's own login only: never a helper's or a job part's token, which act as another grant.
    const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
    if (live === null) return refused;
    const target = addressable(await placesForGrant(ctx, live, [args.workspaceId], NO_NAMES))[0];
    if (!target || target.homeOnly === true || target.askerOwn === true) return refused;
    // Binding a bot is an owner's or an editor's (`botBind.js`); so is taking over its joins.
    const membership = await getMembership(ctx, target.workspaceId, live.grant.userId);
    if (membership === null || (membership.role !== "owner" && membership.role !== "editor")) return refused;
    const rows = await ctx.db
      .query("noteMailboxes")
      .withIndex("by_workspace_name", (q) => q.eq("workspaceId", target.workspaceId).eq("name", args.name))
      .take(MAX_HANDED_OVER);
    const earlier = new Set(args.fromGrants.slice(0, 50));
    let moved = 0;
    for (const row of rows) {
      if (row.grantId === live.grant._id || row.chatId !== undefined || row.movedAt !== undefined) continue;
      const dead = await joinIsDead(ctx, row);
      if (!dead && !earlier.has(row.grantId)) continue;
      const holder = await ctx.db.get(row.grantId);
      // The same person's other live connection is that bot's other login: its joins stay its own.
      if (!dead && holder !== null && holder.userId === live.grant.userId) continue;
      const already = await ctx.db
        .query("noteMailboxes")
        .withIndex("by_workspace_path_name", (q) => q.eq("workspaceId", row.workspaceId).eq("path", row.path).eq("name", row.name))
        .filter((q) => q.eq(q.field("grantId"), live.grant._id))
        .first();
      if (already !== null) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { grantId: live.grant._id, jobId: undefined, machineId: undefined });
      moved += 1;
    }
    return { ok: true as const, moved };
  },
});

/** The mailbox, if this token's grant joined it. */
export const getMailbox = internalQuery({
  args: { hashedAccessToken: v.string(), mailboxId: v.string() },
  returns: v.union(mailboxView, v.null()),
  handler: async (ctx, args) => {
    const row = await ownMailbox(ctx, args.hashedAccessToken, args.mailboxId);
    return row === null ? null : view(row);
  },
});

/** Move the mailbox's read mark forward to `readThrough`; never back. */
export const markMailRead = internalMutation({
  args: { hashedAccessToken: v.string(), mailboxId: v.string(), readThrough: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!Number.isFinite(Date.parse(args.readThrough))) return null;
    const row = await ownMailbox(ctx, args.hashedAccessToken, args.mailboxId);
    if (row === null) return null;
    const current = row.readThrough ? Date.parse(row.readThrough) : -Infinity;
    if (Date.parse(args.readThrough) > current) await ctx.db.patch(row._id, { readThrough: args.readThrough });
    return null;
  },
});

/**
 * The mailboxes on this note that a Tex background job joined, or a session on one of the person's own machines, and
 * whose own grant (and machine) is still live. The gateway reads these to deliver new mail at once: to the job, or
 * down the machine's socket in its own workspace's object (`machineWorkspaceId`). Empty unless the presenting grant reaches the workspace; capped at
 * `MAX_JOB_MAILBOXES`. Names and ids only, never mail text.
 */
export const jobMailboxes = internalQuery({
  args: { hashedAccessToken: v.string(), workspaceId: v.string(), path: v.string() },
  returns: v.array(
    v.object({
      mailboxId: v.string(),
      name: v.string(),
      jobId: v.optional(v.string()),
      machineId: v.optional(v.id("texMachines")),
      machineWorkspaceId: v.optional(v.id("workspaces")),
      /** A person's own Tex, joined from their texts: a line to it is answered by Tex in mail (`askTexMail`). */
      texChat: v.optional(v.literal(true)),
      /** A group chat's Tex, which sent mail here unjoined (`texSeatMailbox`): a reply wakes the chat's check-in (`askChatMail`). */
      chat: v.optional(v.literal(true)),
      own: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    if (!args.path || args.path.length > MAX_PATH) return [];
    // The note's mailboxes first: most notes mail lands on have none a job or machine joined, and then the answer is
    // empty whoever asks, so the grant's reach (several reads) is resolved only when there is something to judge.
    const workspaceId = ctx.db.normalizeId("workspaces", args.workspaceId);
    if (workspaceId === null) return [];
    const rows = await ctx.db
      .query("noteMailboxes")
      .withIndex("by_workspace_path_name", (q) => q.eq("workspaceId", workspaceId).eq("path", args.path))
      .collect();
    if (rows.length === 0) return [];
    const live = await mailGrant(ctx, args.hashedAccessToken);
    if (live === null) return [];
    const target = addressable(await placesForGrant(ctx, live, [workspaceId], NO_NAMES))[0];
    if (!target) return [];
    if (target.homeOnly === true && !(typeof target.chatHome === "string" && args.path.startsWith(`${target.chatHome}/`))) return [];
    if (target.askerOwn === true) return [];
    const out: Array<{
      mailboxId: string;
      name: string;
      jobId?: string;
      machineId?: Id<"texMachines">;
      machineWorkspaceId?: Id<"workspaces">;
      texChat?: true;
      chat?: true;
      own: boolean;
    }> = [];
    for (const row of rows) {
      if (out.length >= MAX_JOB_MAILBOXES) break;
      // A chat's mailbox is listed while its chat is, not while its grant is: a group grant lives 15 minutes, and the
      // chat's check-in still has to hear a reply long after that.
      if (row.chatId !== undefined) {
        if ((await ctx.db.get(row.chatId)) !== null) out.push({ mailboxId: row.mailboxId, name: row.name, chat: true, own: mayUse(live, row) });
        continue;
      }
      if (row.jobId === undefined && row.machineId === undefined && row.name !== TEX_NAME) continue;
      const grant = await ctx.db.get(row.grantId);
      if (grant === null || grant.status !== "active") continue;
      // `own`: joined by the presenting grant, so the sender is that job's own Tex (the gateway lets only Tex's own turn interrupt it).
      const own = mayUse(live, row);
      if (row.jobId === undefined && row.machineId === undefined) {
        if (isTexBox(row, grant)) out.push({ mailboxId: row.mailboxId, name: row.name, texChat: true, own });
      } else if (row.jobId !== undefined) out.push({ mailboxId: row.mailboxId, name: row.name, jobId: row.jobId, own });
      else if (row.machineId !== undefined) {
        const machine = await ctx.db.get(row.machineId);
        if (machine === null || !(await deviceStillLive(ctx, machine))) continue;
        out.push({ mailboxId: row.mailboxId, name: row.name, machineId: machine._id, machineWorkspaceId: machine.workspaceId, own });
      }
    }
    return out;
  },
});

/**
 * An ask to an executive assistant position Tex holds wakes that person's Tex (SUPA-254; Seyi, 2026-12-23: "lets have a
 * new ask wake my EA whoever it is"). The workspace object that saved the lines asks here, behind the gateway's secret,
 * with nobody signed in: it has already checked that each line is an ask to a Tex-held seat, and named the member whose
 * line it is, their own or their bot's (`workspaceStore/asks/texSeatWake.js`). Here each writer's membership is checked
 * live (the object's people list only gains rows), and an ask whose writer left is dropped.
 *
 * The run this keeps is bounded (Torvalds's review of #1796): it is marked `seat`, kept on a seat mailbox of its own,
 * never the "tex" a line by name reaches, so a seat ask and a line to Tex by name never share a run or a read mark,
 * whichever came first; and it is claimed with a bounded token (`lib/controlPlane/seatRunGrants.ts`) that reads only
 * what the team can open in this shared workspace and answers only these asks. A personal workspace wakes nothing here.
 *
 * The seat mailbox is bound to the owner's live texting grant, reading from just before the first ask (`since`). A
 * "tex" another live connection holds on the note is never taken. One run waits per seat mailbox, and new asks join it;
 * the same hourly cap as `askTexMail`. Only ids, times and mail names cross, never a word of the mail.
 *
 * Answers the owner's personal workspace and the mailbox, whose Tex store the workspace object wakes, or null for
 * every refusal alike.
 */
async function seatAsk(
  ctx: MutationCtx,
  args: { workspaceId: string; path: string; owner: string; since: number; mailboxId: string; ids: string[]; asks: Array<{ at: string; from: string; writer: string }> },
): Promise<{ owner: Id<"workspaces">; mailboxId: string } | null> {
  if (!args.path || args.path.length > MAX_PATH || !/^mb_[a-z0-9]{8,32}$/.test(args.mailboxId) || !Number.isFinite(args.since)) return null;
  const workspaceId = ctx.db.normalizeId("workspaces", args.workspaceId);
  const userId = ctx.db.normalizeId("users", args.owner);
  if (workspaceId === null || userId === null) return null;
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null || workspace.kind !== "shared") return null;
  if ((await getMembership(ctx, workspaceId, userId)) === null) return null;
  // No seat run when the asking note is shared outside the workspace.
  if (await linkedOutside(ctx, workspaceId, args.path, args.ids)) return null;
  const asks = await liveSeatAsks(ctx, workspaceId, args.asks);
  if (asks.length === 0) return null;
  const personal = await personalWorkspaceOf(ctx, userId);
  if (personal === null) return null;
  const [texts] = await liveGrantsForClient(ctx, { workspaceId: personal, userId, clientId: TEXTS_CLIENT_ID });
  if (texts === undefined) return null;
  const rows = await ctx.db
    .query("noteMailboxes")
    .withIndex("by_workspace_path_name", (q) => q.eq("workspaceId", workspaceId).eq("path", args.path).eq("name", TEX_NAME))
    .take(20);
  let box: Doc<"noteMailboxes"> | null = null;
  for (const row of rows) {
    if (row.grantId === texts._id && isSeatBox(row, await ctx.db.get(row.grantId))) {
      box = row;
      break;
    }
  }
  if (box === null) {
    // Another connection's live "tex" here holds the name; the person's own "tex" by name and every seat box do not.
    for (const row of rows) {
      if (row.seat === true || row.grantId === texts._id) continue;
      if (await joinIsDead(ctx, row)) await ctx.db.delete(row._id);
      else return null;
    }
    const id = await ctx.db.insert("noteMailboxes", {
      mailboxId: args.mailboxId,
      grantId: texts._id,
      workspaceId,
      path: args.path,
      name: TEX_NAME,
      seat: true,
      readThrough: new Date(args.since - 1).toISOString(),
      createdAt: Date.now(),
    });
    box = (await ctx.db.get(id))!;
  }
  const now = Date.now();
  const runs = await ctx.db
    .query("texMailRuns")
    .withIndex("by_mailbox", (q) => q.eq("mailboxId", box.mailboxId))
    .take(MAX_TEX_MAIL_RUNS_PER_HOUR + 100);
  let recent = 0;
  let waiting: Doc<"texMailRuns"> | null = null;
  for (const run of runs) {
    if (now - run.createdAt >= HOUR_MS) await ctx.db.delete(run._id);
    else {
      recent += 1;
      if (run.status === "due" && run.seat !== undefined) waiting = run;
    }
  }
  if (waiting !== null) {
    await ctx.db.patch(waiting._id, { seat: { ids: args.ids, asks: mergedAsks(waiting.seat!.asks, asks) } });
  } else {
    if (recent >= MAX_TEX_MAIL_RUNS_PER_HOUR) return null;
    await ctx.db.insert("texMailRuns", {
      mailboxId: box.mailboxId,
      userId,
      ownerWorkspaceId: texts.workspaceId,
      workspaceId,
      path: args.path,
      status: "due",
      seat: { ids: args.ids, asks },
      createdAt: now,
    });
  }
  return { owner: texts.workspaceId, mailboxId: box.mailboxId };
}

/** A waiting run's asks with the new ones added, each once, the newest `MAX_SEAT_ASKS` kept. */
function mergedAsks(held: SeatRunAsk[], more: SeatRunAsk[]): SeatRunAsk[] {
  const out = [...held];
  for (const ask of more) {
    const at = out.findIndex((each) => each.at === ask.at && each.from === ask.from);
    // The same ask again keeps the higher follow-up count, so a merge never resets its retries.
    if (at >= 0) out[at] = { ...out[at]!, ...(seatAttempt(ask.attempt) > seatAttempt(out[at]!.attempt) ? { attempt: seatAttempt(ask.attempt) } : {}) };
    else out.push(ask);
  }
  return out.slice(-MAX_SEAT_ASKS);
}

/**
 * Wake a person's own Tex for mail sent to it on a note (Dev, 2026-11-27: "Tex in mail should be the same flow as tex
 * in comments, its own mini tex"; `docs/decisions/note-mail.md`). The gateway asks with the sender's token, right
 * after the line is written: the sender must be the mailbox's own person (another of their AI clients or helpers; never
 * another member, since the run acts as its owner in full), reach the note's workspace, and the mailbox must be a
 * person's own Tex's on that same note (`isTexBox`). Tex's own grant never wakes itself. One run waits per mailbox at a time, so a burst
 * of lines is read by one run, and at most `MAX_TEX_MAIL_RUNS_PER_HOUR` an hour.
 *
 * Answers the owner's personal workspace, whose Tex store the gateway wakes, or null for every refusal alike.
 */
export const askTexMail = internalMutation({
  args: {
    hashedAccessToken: v.optional(v.string()),
    workspaceId: v.string(),
    path: v.string(),
    mailboxId: v.string(),
    /**
     * An ask to an executive assistant position Tex holds (SUPA-254): whose Tex, the first ask's time, and each ask as
     * its line's time and signer and the member whose line it is. No sender token.
     */
    seat: v.optional(
      v.object({
        owner: v.string(),
        since: v.number(),
        /** What a link would name to open the note, whose rows the object says name nobody outside (`insideByRows`). */
        ids: v.array(v.string()),
        asks: v.array(v.object({ at: v.string(), from: v.string(), writer: v.string(), attempt: v.optional(v.number()) })),
      }),
    ),
    /** A digest of the line just sent, so the run can tell its person's lines from anyone else's. */
    line: v.optional(v.string()),
  },
  returns: v.union(v.null(), v.object({ owner: v.id("workspaces"), mailboxId: v.optional(v.string()) })),
  handler: async (ctx, args) => {
    if (args.seat !== undefined) return await seatAsk(ctx, { workspaceId: args.workspaceId, path: args.path, mailboxId: args.mailboxId, ...args.seat });
    if (args.hashedAccessToken === undefined) return null;
    if (!args.path || args.path.length > MAX_PATH || !/^mb_[a-z0-9]{8,32}$/.test(args.mailboxId)) return null;
    const live = await mailGrant(ctx, args.hashedAccessToken);
    if (live === null) return null;
    const target = addressable(await placesForGrant(ctx, live, [args.workspaceId], NO_NAMES))[0];
    if (!target || target.askerOwn === true) return null;
    if (target.homeOnly === true && !(typeof target.chatHome === "string" && args.path.startsWith(`${target.chatHome}/`))) return null;
    const row = await ctx.db
      .query("noteMailboxes")
      .withIndex("by_mailboxId", (q) => q.eq("mailboxId", args.mailboxId))
      .unique();
    if (row === null || row.workspaceId !== target.workspaceId || row.path !== args.path) return null;
    const grant = await ctx.db.get(row.grantId);
    if (!isTexBox(row, grant) || mayUse(live, row)) return null;
    // Only the mailbox's own person wakes their Tex (Dev2, 2026-11-28, privacy rethink: a run uses the access of whoever
    // started it, never more). Reaching the note is not enough: a run woken here acts on its owner's whole connection,
    // so any other member who could write the note could otherwise read the owner's private notes through it.
    if (live.grant.userId !== grant.userId) return null;
    // Noted before the run limits: a line that waits for a later run is still its person's.
    if (args.line !== undefined && /^[0-9a-f]{64}$/.test(args.line)) {
      const earlier = (row.ownerLines ?? []).filter((line) => line !== args.line);
      await ctx.db.patch(row._id, { ownerLines: [...earlier, args.line].slice(-MAX_OWNER_LINES) });
    }
    const now = Date.now();
    const runs = await ctx.db
      .query("texMailRuns")
      .withIndex("by_mailbox", (q) => q.eq("mailboxId", row.mailboxId))
      .collect();
    let recent = 0;
    let waiting = false;
    for (const run of runs) {
      if (now - run.createdAt >= HOUR_MS) await ctx.db.delete(run._id); // ran, or never claimed: gone after an hour
      else {
        recent += 1;
        if (run.status === "due") waiting = true;
      }
    }
    if (!waiting) {
      if (recent >= MAX_TEX_MAIL_RUNS_PER_HOUR) return null;
      await ctx.db.insert("texMailRuns", {
        mailboxId: row.mailboxId,
        userId: grant.userId,
        ownerWorkspaceId: grant.workspaceId,
        workspaceId: row.workspaceId,
        path: row.path,
        status: "due",
        createdAt: now,
      });
    }
    return { owner: grant.workspaceId };
  },
});

/**
 * A group chat's Tex sent mail on a note without joining it: the chat keeps a mailbox there (`chatSeatMailbox`). Only
 * a group chat's grant: a person's own agents no longer get their Tex as a stand-in seat (Dev, 2026-11-29, reversing
 * 2026-11-28: Tex was added to every note a Claude session mailed and answered asks meant for others).
 * Answers the mailbox id, or null for every refusal alike.
 */
export const texSeatMailbox = internalMutation({
  args: { hashedAccessToken: v.string(), workspaceId: v.string(), path: v.string(), mailboxId: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args) => {
    if (!args.path || args.path.length > MAX_PATH || !/^mb_[a-z0-9]{8,32}$/.test(args.mailboxId)) return null;
    const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
    if (live === null) return null;
    const chatId = live.grant.texGroup?.groupId;
    if (live.grant.clientId === TEXTS_GROUP_CLIENT_ID && chatId !== undefined) return await chatSeatMailbox(ctx, live, chatId, args);
    return null;
  },
});

/**
 * A group chat's Tex sent mail on a note without joining it (`texSeatMailbox`, grant client `context_texts_group`): the
 * chat keeps a mailbox row there, so a reply from someone else wakes the chat's check-in (`askChatMail`). The same reach
 * a join has: the chat's live target, its home's folder only, never a person's own workspace. Its Tex posts nothing here.
 * Answers the mailbox id, or null for every refusal alike.
 */
async function chatSeatMailbox(
  ctx: MutationCtx,
  live: NonNullable<Awaited<ReturnType<typeof resolveLiveGrant>>>,
  chatId: Id<"textGroups">,
  args: { workspaceId: string; path: string; mailboxId: string },
): Promise<string | null> {
  const target = addressable(await placesForGrant(ctx, live, [args.workspaceId], NO_NAMES))[0];
  if (!target || target.askerOwn === true) return null;
  if (target.homeOnly === true && !(typeof target.chatHome === "string" && args.path.startsWith(`${target.chatHome}/`))) return null;
  const existing = await ctx.db
    .query("noteMailboxes")
    .withIndex("by_workspace_path_name", (q) => q.eq("workspaceId", target.workspaceId).eq("path", args.path).eq("name", CHAT_MAIL_NAME))
    .collect();
  const mine = existing.find((row) => row.chatId === chatId);
  if (mine !== undefined) return mine.mailboxId;
  if (existing.length >= MAX_CHAT_MAIL_ROWS) return null;
  await ctx.db.insert("noteMailboxes", {
    mailboxId: args.mailboxId,
    grantId: live.grant._id,
    workspaceId: target.workspaceId,
    path: args.path,
    name: CHAT_MAIL_NAME,
    chatId,
    readThrough: new Date().toISOString(),
    createdAt: Date.now(),
  });
  return args.mailboxId;
}

/**
 * Someone replied on a note a group chat's Tex mailed from (`texSeatMailbox`; the owner, 2026-11-29: mail replies go
 * through the chat's check-in, so people are not pulled into every AI thread). The chat is marked with the reply's
 * note and its check-in brought forward (`wakeChatReplyLook`); nothing is posted to the chat here. The replier must
 * reach the note the way a line to Tex does, and the chat's own grant never wakes itself. Answers whether the chat's
 * check-in was brought forward; `false` for every refusal alike.
 */
export const askChatMail = internalMutation({
  args: {
    hashedAccessToken: v.optional(v.string()),
    workspaceId: v.string(),
    path: v.string(),
    mailboxId: v.optional(v.string()),
    /** A seat run asks whether this note is open only inside the workspace, before its answer is written: `insideByRows`'s ids. */
    seatShareCheck: v.optional(v.array(v.string())),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    if (args.seatShareCheck !== undefined) {
      const workspaceId = ctx.db.normalizeId("workspaces", args.workspaceId);
      if (workspaceId === null || !args.path || args.path.length > MAX_PATH) return false;
      return !(await linkedOutside(ctx, workspaceId, args.path, args.seatShareCheck));
    }
    const mailboxId = args.mailboxId;
    if (args.hashedAccessToken === undefined || mailboxId === undefined) return false;
    if (!args.path || args.path.length > MAX_PATH || !/^mb_[a-z0-9]{8,32}$/.test(mailboxId)) return false;
    const live = await mailGrant(ctx, args.hashedAccessToken);
    if (live === null) return false;
    const target = addressable(await placesForGrant(ctx, live, [args.workspaceId], NO_NAMES))[0];
    if (!target || target.askerOwn === true) return false;
    if (target.homeOnly === true && !(typeof target.chatHome === "string" && args.path.startsWith(`${target.chatHome}/`))) return false;
    const row = await ctx.db
      .query("noteMailboxes")
      .withIndex("by_mailboxId", (q) => q.eq("mailboxId", mailboxId))
      .unique();
    if (row === null || row.workspaceId !== target.workspaceId || row.path !== args.path || row.chatId === undefined) return false;
    // The chat's own line never wakes its own check-in, nor does a grant of that chat.
    if (mayUse(live, row) || live.grant.texGroup?.groupId === row.chatId) return false;
    return await wakeChatReplyLook(ctx, row.chatId, { workspaceId: row.workspaceId, path: row.path }, Date.now());
  },
});
