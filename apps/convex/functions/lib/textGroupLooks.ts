/**
 * A group chat's own check-in (decided by the owner, 2026-10-27: "shouldnt it
 * monitor the inbox I share, and heartbeats and stuff just as dm Tex would do,
 * I dont want to have to setup anything special for the group, it should just
 * work, and know when an email needs to go to the group vs me personally";
 * `docs/decisions/texting-assistant.md`).
 *
 * Every chat looks on its own (in its home, or in the workspace it reaches), as a person's own
 * check-in did (now on Tex's own schedule): at the same daily slots in its binder's
 * time zone, and about a minute after new mail reaches a mailbox shared there,
 * never sooner than five minutes after its last look. Nothing is set up: a
 * chat is armed by its next turn, and the daily arming catches the rest.
 *
 * One look per chat, kept on its own row and run as its binder tagging Tex in
 * the chat (or, failing them, the earliest person sharing mail there), so it
 * is the ordinary chat turn with every check it has (who is in the chat now,
 * the workspace it is bound to, the shares still live). The turn posts what
 * the chat needs and stays quiet otherwise; mail that needs only the
 * mailbox's person is left to their own check-ins, which are told which of
 * their mail a chat watches (`claimPersonMailRead`).
 *
 * A chat that chose to be quiet, or where nobody has talked to Tex for
 * `DORMANT_MS` (a look's own turn does not count: `applyGroupTurn` with
 * `routine`), looks only for mail shared with it: a chat nobody reads is not
 * worth a model's look three times a day. Its next turn arms it again.
 *
 * The cron hands these out beside routines (`routines/runs.ts`): a look is a
 * chat routine's run with no note behind it.
 */

import { chatWorkspace } from "./textGroupReach";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { recordAudit } from "./audit";
import { accountTimeZone, routineRecipients, writerPhones } from "./routines/access";
import { ROUTINE_LEASE_MS, effectiveTimeZone, nextRunFor } from "./routines/model";
import { routineChat } from "./routines/chats";
import { liveMailShares } from "./textGroupMail";
import { speaksUpOf } from "./texChatRules";
import { sealedPin } from "./textGroupHome";

/**
 * When in the day a chat looks, in the zone of the person it looks as: the
 * slots a person's own check-in used before it moved onto Tex's schedule.
 * Waking hours only, three times at most.
 */
const LOOK_TIMES = [
  { hour: 10, minute: 0 },
  { hour: 14, minute: 0 },
  { hour: 18, minute: 0 },
] as const;

/** The next look slot in `timeZone` after `afterMs`. */
function nextBeatAfter(timeZone: string, afterMs: number): number | null {
  let soonest: number | null = null;
  for (const at of LOOK_TIMES) {
    const next = nextRunFor({ cadence: { unit: "day", every: 1 }, at, paused: false }, timeZone, afterMs);
    if (next !== null && (soonest === null || next < soonest)) soonest = next;
  }
  return soonest;
}

/** How long after a notification the look starts, so the mail that came with it has landed. */
export const LOOK_DELAY_MS = 60_000;
/** The least time between two looks brought forward by mail. */
export const LOOK_GAP_MS = 5 * 60_000;
/** A chat where nobody has talked to Tex for this long looks only for shared mail. */
export const DORMANT_MS = 14 * 24 * 60 * 60_000;
/** A first look goes back this far. */
export const FIRST_LOOK_MS = 24 * 60 * 60_000;
/** The path a look is handed out under: no note, the texting Worker asks the check-in question (`groupRoutines.ts`). */
export const CHAT_LOOK_PATH = "(check-in)";
const LOOKS_CLIENT_ID = "context_texts_group";
/** Most chats one daily arming reads. */
const ARM_BATCH = 2000;

export type ClaimedLook = {
  runId: string;
  path: string;
  timeZone: string;
  send: "text";
  phones: string[];
  chat: string;
  since: number;
  /** Whether any mail is shared with the chat now: its check-in asks for a mail search only then (`groupRunQuestions.cjs`). */
  mail: boolean;
  /**
   * Replies on notes this chat's Tex mailed from, `@slug` and path, since its last look: the check-in reads their mail
   * and decides whether the chat hears (`askChatMail`; the owner, 2026-11-29).
   */
  replies?: Array<{ context: string; path: string }>;
};

/** Who a chat's look runs as: whoever bound it, else the earliest person sharing mail there. */
async function lookerOf(ctx: QueryCtx, group: Doc<"textGroups">): Promise<Id<"users"> | null> {
  if (group.boundBy !== undefined) return group.boundBy;
  const shares = await ctx.db
    .query("chatMailShares")
    .withIndex("by_group", (q) => q.eq("groupKey", group.groupKey))
    .take(40);
  const first = shares.reduce<Doc<"chatMailShares"> | null>((soonest, share) => (soonest === null || share.createdAt < soonest.createdAt ? share : soonest), null);
  return first?.userId ?? null;
}

async function zoneOf(ctx: QueryCtx, userId: Id<"users"> | null): Promise<string> {
  return effectiveTimeZone(undefined, userId === null ? null : await accountTimeZone(ctx, userId));
}

/**
 * A chat with no look coming gets its next daily one. Never moves one already due. Every chat with a home looks, with
 * or without a workspace in reach (`lib/textGroupReach.ts` `chatWorkspace`): one rule for every chat (the owner,
 * 2026-11-12: "all group chats should be the same").
 */
export async function armChatLook(ctx: MutationCtx, group: Doc<"textGroups">, now: number): Promise<boolean> {
  if (group.nextLookAt !== undefined || speaksUpOf(group) === "off" || group.guestGroupId !== undefined) return false;
  const reached = await chatWorkspace(ctx, group);
  if (reached === null && group.homeWords === undefined) return false;
  const looker = reached === null ? homeLooker(group) : await lookerOf(ctx, group);
  const next = nextBeatAfter(await zoneOf(ctx, looker), now);
  if (next === null) return false;
  await ctx.db.patch(group._id, { nextLookAt: next });
  return true;
}

/** Daily (`crons.ts`, beside the people's own): every bound chat with no look coming is armed. */
export async function armChatLooksHandler(ctx: MutationCtx, now: number): Promise<number> {
  let armed = 0;
  for (const group of await ctx.db.query("textGroups").take(ARM_BATCH)) {
    if (await armChatLook(ctx, group, now)) armed += 1;
  }
  return armed;
}

/** New mail reached `address` of `userId`: each chat it is shared with looks soon. */
export async function wakeChatMailLooks(ctx: MutationCtx, userId: Id<"users">, address: string, now: number): Promise<number> {
  const shares = (await ctx.db.query("chatMailShares").withIndex("by_user", (q) => q.eq("userId", userId)).take(50)).filter(
    (share) => share.address === address,
  );
  let woken = 0;
  for (const groupKey of new Set(shares.map((share) => share.groupKey))) {
    const group = await ctx.db
      .query("textGroups")
      .withIndex("by_key", (q) => q.eq("groupKey", groupKey))
      .first();
    if (group === null) continue;
    if (await bringLookForward(ctx, group, now)) woken += 1;
  }
  return woken;
}

/**
 * The chat's look moved to about a minute from now, never sooner than the gap after its last; false if one is due sooner.
 * What it also carries (`mailAt`, `mailReplies`) is always written, even when the look stays where it is: the check-in
 * then reads it when it runs.
 */
async function bringLookForward(
  ctx: MutationCtx,
  group: Doc<"textGroups">,
  now: number,
  also: { mailAt?: number; mailReplies?: NonNullable<Doc<"textGroups">["mailReplies"]> } = {},
): Promise<boolean> {
  const due = Math.max(now + LOOK_DELAY_MS, (group.lastLookAt ?? 0) + LOOK_GAP_MS);
  const sooner = group.nextLookAt !== undefined && group.nextLookAt <= due;
  const carries = Object.keys(also).length > 0;
  if (sooner && !carries) return false;
  await ctx.db.patch(group._id, { ...also, ...(sooner ? {} : { nextLookAt: due }) });
  return !sooner;
}

/**
 * Mail reached the chat's own address (`groupMailIngest.ts`, the owner, 2026-11-08): it is marked, and the chat looks
 * soon, as for mail shared with it. A chat with Tex turned off is marked and not woken; its mail waits to be asked about.
 */
export async function wakeChatAddressLook(ctx: MutationCtx, chatId: Id<"textGroups">, now: number): Promise<boolean> {
  const group = await ctx.db.get(chatId);
  if (group === null) return false;
  if (speaksUpOf(group) === "off" || group.mutedAt !== undefined || group.guestGroupId !== undefined) {
    await ctx.db.patch(group._id, { mailAt: now });
    return false;
  }
  return await bringLookForward(ctx, group, now, { mailAt: now });
}

/** How many replies a chat keeps from its last look: the newest, the rest are read from their notes at the look. */
const MAX_MAIL_REPLIES = 5;

/**
 * Someone else replied on a note this chat's Tex mailed from (`askChatMail`, the owner, 2026-11-29: mail replies go
 * through the chat's check-in, so people are not pulled into every AI thread). The reply is marked on the chat, and the
 * chat looks soon, as for new mail. A chat with Tex turned off, muted or a guest chat is marked and not woken.
 */
export async function wakeChatReplyLook(
  ctx: MutationCtx,
  chatId: Id<"textGroups">,
  reply: { workspaceId: Id<"workspaces">; path: string },
  now: number,
): Promise<boolean> {
  const group = await ctx.db.get(chatId);
  if (group === null) return false;
  const mailReplies = [
    ...(group.mailReplies ?? []).filter((entry) => !(entry.workspaceId === reply.workspaceId && entry.path === reply.path)),
    { workspaceId: reply.workspaceId, path: reply.path, at: now },
  ].slice(-MAX_MAIL_REPLIES);
  if (speaksUpOf(group) === "off" || group.mutedAt !== undefined || group.guestGroupId !== undefined) {
    await ctx.db.patch(group._id, { mailReplies });
    return false;
  }
  return await bringLookForward(ctx, group, now, { mailReplies });
}

/** Who a home's look runs as: whoever bound the chat if still among its people, else the first of them. */
function homeLooker(group: Doc<"textGroups">): Id<"users"> | null {
  const people = group.homeUsers ?? [];
  if (people.length === 0) return null;
  return group.boundBy !== undefined && people.includes(group.boundBy) ? group.boundBy : people[0]!;
}

/**
 * A look for a chat that reaches no workspace: in its home, run as `homeLooker`, as a home routine's writer is
 * (`routines/homes.ts`). It reads what any chat's look reads: mail shared with the chat, mail at its own address and
 * what it was asked to follow up on.
 */
async function homeLook(
  ctx: QueryCtx,
  group: Doc<"textGroups">,
): Promise<{ workspaceId: Id<"workspaces">; looker: Id<"users">; phones: string[] } | null> {
  const people = group.homeUsers ?? [];
  if (group.homeWords === undefined || people.length === 0 || group.mutedAt !== undefined || group.guestGroupId !== undefined) return null;
  const workspaceId = await sealedPin(ctx);
  if (workspaceId === null) return null;
  const looker = homeLooker(group)!;
  return { workspaceId, looker, phones: await writerPhones(ctx.db, looker) };
}

/**
 * The replies marked on a chat since its last look, as `@slug` and path. A reply whose workspace is gone, or has no
 * slug, is left out: nothing to point the check-in at.
 */
async function repliesSince(ctx: MutationCtx, group: Doc<"textGroups">): Promise<Array<{ context: string; path: string }>> {
  const since = group.lastLookAt ?? 0;
  const fresh = (group.mailReplies ?? []).filter((entry) => entry.at > since);
  const out: Array<{ context: string; path: string }> = [];
  for (const entry of fresh) {
    const workspace = await ctx.db.get(entry.workspaceId);
    if (workspace === null || !workspace.slug) continue;
    out.push({ context: `@${workspace.slug}`, path: entry.path });
  }
  return out;
}

/**
 * Hand out up to `runIds.length` due looks. A look whose chat can no longer
 * hear one (unbound, muted, a guest chat, its looker without a phone or no
 * longer a writer there) is dropped, not retried: its next turn arms it
 * again. Handing one out sets the next daily slot at once, so a look whose
 * result never comes back is simply followed by the next.
 */
export async function claimChatLooks(ctx: MutationCtx, runIds: string[], now: number): Promise<ClaimedLook[]> {
  if (runIds.length === 0) return [];
  const due = await ctx.db
    .query("textGroups")
    .withIndex("by_nextLookAt", (q) => q.gte("nextLookAt", 0).lte("nextLookAt", now))
    .take(runIds.length * 3);
  const looks: ClaimedLook[] = [];
  for (const group of due) {
    if (looks.length >= runIds.length) break;
    if (group.lookClaimedAt !== undefined && group.lookClaimedAt + ROUTINE_LEASE_MS > now) continue;
    const addressMail = (group.mailAt ?? 0) > (group.lastLookAt ?? 0);
    const reached = (await chatWorkspace(ctx, group))?._id;
    // A chat that reaches no workspace looks in its home, by the same rule as any chat (the owner, 2026-11-12).
    const home = reached === undefined ? await homeLook(ctx, group) : null;
    const workspaceId = reached ?? home?.workspaceId;
    const chat = home !== null ? group : reached === undefined ? null : await routineChat(ctx, reached, group.groupKey.slice(0, 16));
    const looker = home !== null ? home.looker : await lookerOf(ctx, group);
    const phones =
      home !== null ? home.phones : reached === undefined || looker === null ? [] : await routineRecipients(ctx, { workspaceId: reached, writerUserId: looker, send: "text" });
    const mail = chat === null ? [] : await liveMailShares(ctx, chat);
    const replies = await repliesSince(ctx, group);
    const listening = mail.length > 0 || addressMail || replies.length > 0 || (speaksUpOf(group) !== "quiet" && group.lastSeenAt + DORMANT_MS > now);
    if (chat === null || chat._id !== group._id || workspaceId === undefined || looker === null || phones.length === 0 || !listening) {
      await ctx.db.patch(group._id, { nextLookAt: undefined });
      continue;
    }
    const runId = runIds[looks.length]!;
    const timeZone = await zoneOf(ctx, looker);
    const since = group.lastLookAt ?? now - FIRST_LOOK_MS;
    await ctx.db.patch(group._id, {
      nextLookAt: nextBeatAfter(timeZone, now) ?? undefined,
      lastLookAt: now,
      lookRunId: runId,
      lookClaimedAt: now,
      mailReplies: undefined,
    });
    await recordAudit(ctx, { workspaceId, actorUserId: looker, actorClientId: LOOKS_CLIENT_ID, action: "chat.look", details: {} });
    looks.push({
      runId,
      path: CHAT_LOOK_PATH,
      timeZone,
      send: "text",
      phones,
      chat: group.groupKey,
      since,
      mail: mail.length > 0,
      ...(replies.length > 0 ? { replies } : {}),
    });
  }
  return looks;
}

/** A look's outcome came back: its lease ends. False when no look has this id. */
export async function finishChatLook(ctx: MutationCtx, runId: string): Promise<boolean> {
  const group = await ctx.db
    .query("textGroups")
    .withIndex("by_look_run", (q) => q.eq("lookRunId", runId))
    .unique();
  if (group === null) return false;
  await ctx.db.patch(group._id, { lookRunId: undefined, lookClaimedAt: undefined });
  return true;
}
