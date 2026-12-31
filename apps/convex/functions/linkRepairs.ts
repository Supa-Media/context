/**
 * Links follow a move in the background (`paths-on-read.md`, "Links follow a move in the background").
 *
 * A keyed move is a row change (`lib/nodes/rowMoveStart.ts`), and the links to what moved, and the
 * relative links inside it, used to be rewritten in the same request, a read of every note that could hold
 * one: that was most of a big move's time, and a console move did not do it at all. Now the move queues its
 * files here (`enqueue`) and answers; a pass (`repairWorkspace`) takes the workspace's entries oldest first
 * and runs each through the credential barrier as the owner (`lib/nodes/linkRepair.ts`). Meanwhile, and for
 * any entry dropped after `REPAIR_ATTEMPTS`, the forwarding ledger the move wrote sends an old link on.
 *
 * One pass at a time per workspace (`leaseAt` on the entry it holds), so two passes never rewrite one note
 * at once. A half-hourly cron (`repairDue`) starts a pass wherever entries wait with none running.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalQuery, type ActionCtx, type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { nodePaths } from "./lib/nodes/paths";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { anyPlaceMoved, placeAfter } from "./lib/placesFollow";
import { expandFolder, queueFileLinks, REPAIR_PAIRS } from "./lib/nodes/folderLinks";

export { REPAIR_PAIRS };
/** How long an entry the object would not serve is tried again without spending an attempt. */
const UNSERVED_WAIT_MS = 60 * 60 * 1000;
/** Moves members' places follow in one go, past which the rest wait for their own entry's turn. */
const PLACE_MOVES = 40;
/** Names one ask of the object may carry (`apps/mcp/src/workspaceStore/namesTaken.js`). */
const NAMES_PER_ASK = 100;
/** Passes one entry gets before it is dropped. */
export const REPAIR_ATTEMPTS = 5;
/** A pass holds its workspace's queue this long; one that stopped is taken over after it. */
export const REPAIR_LEASE_MS = 10 * 60 * 1000;
/** How soon a pass whose workspace object had not heard everything yet is run again; it uses up no attempt. */
export const BEHIND_MS = 30 * 1000;
/** How long members' places wait for a later move this control plane has not heard of, before they are left at the old name. */
const PLACES_WAIT_MS = 2 * 60 * 1000;
/** Unsaved notes one entry remembers; past this the rest are left to forwarding. */
export const REPAIR_NOTES = 1_000;
/** Entries one pass works through before it hands on to the next. */
const ENTRIES_PER_PASS = 10;
/** Entries one cron tick looks at. */
const DUE_PAGE = 200;
/** Paths one `inbound` entry is told are still queued (an array's limit is 8,192). Past them it is told none, and leaves every relative link alone. */
export const QUEUED_PATHS = 8_000;

const pair = v.object({ from: v.string(), to: v.string() });

async function queueOf(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<Doc<"linkRepairs">[]> {
  return await ctx.db
    .query("linkRepairs")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(REPAIR_ATTEMPTS + ENTRIES_PER_PASS);
}

/** Both ends of every move the workspace has queued, or `undefined` when there are more than `QUEUED_PATHS`. */
async function queuedPaths(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<string[] | undefined> {
  const paths = new Set<string>();
  for await (const { pairs, folder } of ctx.db.query("linkRepairs").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))) {
    for (const { from, to } of pairs) paths.add(from).add(to);
    if (folder !== undefined) {
      paths.add(folder.from);
      const root = await ctx.db.get(folder.rootId);
      const at = root === null ? null : await (await nodePaths(ctx.db, workspaceId)).pathOf(root);
      if (at !== null) paths.add(at);
    }
    if (paths.size > QUEUED_PATHS) return undefined;
  }
  return [...paths];
}

/**
 * Those of an entry's files that a later entry moves on, so where they went is not where this one says (`movedNames.ts`).
 * All of them, when the queue is too long to say.
 */
async function movedOnFrom(ctx: MutationCtx, entry: Doc<"linkRepairs">): Promise<string[]> {
  const ends = entry.pairs.map(({ to }) => to);
  const left = new Set<string>();
  let read = 0;
  const later = ctx.db.query("linkRepairs").withIndex("by_workspace", (q) => q.eq("workspaceId", entry.workspaceId).gt("_creationTime", entry._creationTime));
  for await (const { pairs, folder } of later) {
    read += pairs.length + 1;
    if (read > QUEUED_PATHS) return ends;
    for (const { from } of pairs) left.add(from);
    if (folder !== undefined) for (const to of ends) if (to.startsWith(`${folder.from}/`)) left.add(to);
  }
  return ends.filter((to) => left.has(to));
}

/**
 * The moves members' places are still to follow, this entry's and every later one's, in order: a place is judged where
 * the last of them left it. None when this entry carries none, for an earlier pass took them,
 * or when nobody has a place where any of them left from.
 */
async function placesToFollow(ctx: MutationCtx, entry: Doc<"linkRepairs">): Promise<{ moves: { from: string; to: string }[]; entries: Id<"linkRepairs">[] } | null> {
  if (entry.places === undefined) return null;
  const moves = [...entry.places];
  const entries = [entry._id];
  const later = ctx.db.query("linkRepairs").withIndex("by_workspace", (q) => q.eq("workspaceId", entry.workspaceId).gt("_creationTime", entry._creationTime));
  for await (const { _id, places } of later) {
    if (places === undefined) continue;
    if (moves.length + places.length > PLACE_MOVES) break;
    moves.push(...places);
    entries.push(_id);
  }
  return (await anyPlaceMoved(ctx, entry.workspaceId, moves)) ? { moves, entries } : null;
}

const leased = (entry: Doc<"linkRepairs">, now: number) => entry.leaseAt !== undefined && now - entry.leaseAt < REPAIR_LEASE_MS;

/** Queue the files a move carried, a page to an entry, and start a pass. A move of nothing queues nothing. */
export const enqueue = internalMutation({
  args: { workspaceId: v.id("workspaces"), pairs: v.array(pair), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, pairs, now }) => {
    await queueFileLinks(ctx, workspaceId, pairs, now);
    return null;
  },
});

/**
 * The oldest entry, held for this pass; `null` when the queue is empty or another pass holds it. An entry
 * that has used its attempts is dropped on the way.
 */
export const claim = internalMutation({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  returns: v.union(v.null(), v.object({ id: v.id("linkRepairs"), pairs: v.array(pair), only: v.optional(v.array(v.string())), inbound: v.optional(v.literal(true)), queued: v.optional(v.array(v.string())), movedOn: v.optional(v.array(v.string())), queuedAt: v.number(), places: v.optional(v.object({ moves: v.array(pair), entries: v.array(v.id("linkRepairs")) })) })),
  handler: async (ctx, { workspaceId, now }) => {
    // While a Mac holds the workspace the queue waits, no attempt used: nothing here can be opened, and a move still
    // bringing it back has its names before its rules, so a member's pin could be handed a name just closed to them.
    // The return starts a pass (`lib/workspaces/hostingMoves.ts`).
    if ((await ctx.db.get(workspaceId))?.localServerHash !== undefined) return null;
    const queue = await queueOf(ctx, workspaceId);
    if (queue.some((entry) => leased(entry, now))) return null;
    for (const waiting of queue) {
      // A folder moved on built paths names its row, not its files: its next page becomes the entry taken now.
      const entry = waiting.folder === undefined ? waiting : await expandFolder(ctx, waiting, now);
      if (entry === null) continue;
      if (entry.attempts >= REPAIR_ATTEMPTS) {
        console.warn(JSON.stringify({ event: "linkRepairs.dropped", workspaceId, files: entry.pairs.length, error: entry.error ?? null }));
        await ctx.db.delete(entry._id);
        // Whatever this entry's links still wait for, nobody is coming back to: the object's log of moves is emptied without
        // it, and those links are left alone (`apps/mcp/src/workspaceStore/linkSweep.js`).
        await ctx.scheduler.runAfter(0, internal.functions.linkRepairs.repairWorkspace, { workspaceId, expire: true });
        continue;
      }
      await ctx.db.patch(entry._id, { leaseAt: now, attempts: entry.attempts + 1 });
      const queued = entry.inbound === undefined ? undefined : await queuedPaths(ctx, workspaceId);
      const movedOn = await movedOnFrom(ctx, entry);
      const places = await placesToFollow(ctx, entry);
      return {
        id: entry._id,
        pairs: entry.pairs,
        queuedAt: entry.createdAt,
        ...(movedOn.length === 0 ? {} : { movedOn }),
        ...(places === null ? {} : { places }),
        ...(entry.only === undefined ? {} : { only: entry.only }),
        ...(entry.inbound === undefined ? {} : { inbound: entry.inbound }),
        ...(queued === undefined ? {} : { queued }),
      };
    }
    return null;
  },
});

export const finish = internalMutation({
  args: { id: v.id("linkRepairs") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if ((await ctx.db.get(id)) !== null) await ctx.db.delete(id);
    return null;
  },
});

/**
 * A pass that failed: the entry stays for the next, and the label says why. `only` names the notes still to do, where the
 * rest are done. `behind`: the workspace's object was waiting for a change, so nothing was tried, and it is tried soon.
 */
export const fail = internalMutation({
  args: { id: v.id("linkRepairs"), error: v.string(), only: v.optional(v.array(v.string())), behind: v.optional(v.literal(true)) },
  returns: v.null(),
  handler: async (ctx, { id, error, only, behind }) => {
    const entry = await ctx.db.get(id);
    if (entry === null) return null;
    await ctx.db.patch(id, { error, leaseAt: undefined, ...(only === undefined ? {} : { only }), ...(behind === true ? { attempts: Math.max(0, entry.attempts - 1) } : {}) });
    if (behind === true) await ctx.scheduler.runAfter(BEHIND_MS, internal.functions.linkRepairs.repairWorkspace, { workspaceId: entry.workspaceId });
    return null;
  },
});

function codeOf(error: unknown): string {
  const data = error && typeof error === "object" && "data" in error ? (error as { data?: { code?: unknown } }).data : undefined;
  const code = data?.code ?? (error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : undefined);
  return typeof code === "string" && /^[A-Z_]{1,40}$/.test(code) ? code : "REPAIR_FAILED";
}

/**
 * Members' pins, opens and recents after moves made in the object, for whoever may see where each ended by its rules now.
 * The rules are read before the names: a move this control plane has not heard of yet leaves its place empty, and a name
 * nothing stands at is followed by nobody, for the rules no longer speak of what stood there. Such a move is waited for
 * (`wait`): the answer is true, and nothing was followed. A miss leaves a place at the old name, not shown.
 */
async function followPlaces(ctx: ActionCtx, workspaceId: Id<"workspaces">, { moves, entries }: { moves: { from: string; to: string }[]; entries: Id<"linkRepairs">[] }, wait: boolean): Promise<boolean> {
  type Held = { folders: { prefix: string; visibility: string }[]; notes: { path: string; visibility: string }[] };
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "followPlaces" });
  if (client === null) return wait;
  const { rules } = (await client.rules.get("member")) as { rules: Held | null };
  if (rules === null) return wait;
  const ends = [...new Set(moves.map(({ to }, at) => placeAfter(to, moves.slice(at + 1))))];
  const standing: string[] = [];
  for (let at = 0; at < ends.length; at += NAMES_PER_ASK) {
    const names = (await client.rows.names({ paths: ends.slice(at, at + NAMES_PER_ASK), canWrite: true })) as { served: boolean; behind?: boolean; files?: string[]; folders?: string[] };
    // No answer about the names is not an answer that nothing stands there.
    if (names.served !== true || names.behind === true) throw new Error("the object did not answer");
    standing.push(...(names.files ?? []), ...(names.folders ?? []));
  }
  const gone = ends.filter((path) => !standing.includes(path));
  if (wait && gone.length > 0) return true;
  await ctx.runMutation(internal.functions.places.followMoves, { workspaceId, moves, rules: { invalid: false, folders: rules.folders, notes: rules.notes }, gone, entries });
  return false;
}

/** Work through a workspace's queue, an entry at a time, handing on to another pass when this one has done its share. */
export const repairWorkspace = internalAction({
  args: { workspaceId: v.id("workspaces"), expire: v.optional(v.literal(true)) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, expire }) => {
    if (expire === true) {
      // A miss is the object's own to make up: it empties a log a week old on its alarm.
      await ctx
        .runAction(internal.functions.files.runFileOperation, { workspaceId, scope: "private", operation: { kind: "repairLinks", pairs: [], expire: true } })
        .catch(() => console.warn(JSON.stringify({ event: "linkRepairs.expire_failed", workspaceId })));
    }
    for (let entries = 0; entries < ENTRIES_PER_PASS; entries += 1) {
      const entry = await ctx.runMutation(internal.functions.linkRepairs.claim, { workspaceId, now: Date.now() });
      if (entry === null) return null;
      if (entry.places !== undefined) {
        const wait = Date.now() - entry.queuedAt < PLACES_WAIT_MS;
        const waits = await followPlaces(ctx, workspaceId, entry.places, wait).catch(() => {
          console.warn(JSON.stringify({ event: "places.follow_failed", workspaceId }));
          return wait;
        });
        if (waits) {
          await ctx.runMutation(internal.functions.linkRepairs.fail, { id: entry.id, error: "OBJECT_AHEAD", behind: true });
          return null;
        }
      }
      try {
        const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
          workspaceId,
          scope: "private",
          operation: {
            kind: "repairLinks",
            pairs: entry.pairs,
            ...(entry.only === undefined ? {} : { only: entry.only }),
            ...(entry.inbound === undefined ? {} : { inbound: entry.inbound }),
            ...(entry.queued === undefined ? {} : { queued: entry.queued }),
            ...(entry.movedOn === undefined ? {} : { movedOn: entry.movedOn }),
            queuedAt: entry.queuedAt,
          },
        })) as { kind: string; notes?: number; links?: number; capped?: boolean; failed?: string[]; waiting?: number; behind?: true };
        if (result.kind !== "linksRepaired" || result.capped === true) {
          await ctx.runMutation(internal.functions.linkRepairs.fail, { id: entry.id, error: "REWRITE_CAPPED" });
          return null;
        }
        if (result.behind === true) {
          await ctx.runMutation(internal.functions.linkRepairs.fail, { id: entry.id, error: "OBJECT_BEHIND", behind: true });
          return null;
        }
        const failed = result.failed ?? [];
        if (failed.length > 0 || (result.waiting ?? 0) > 0) {
          // Counts only, never a path.
          console.warn(JSON.stringify({ event: "linkRepairs.notes_failed", workspaceId, failed: failed.length + (result.waiting ?? 0), notes: result.notes ?? 0, links: result.links ?? 0 }));
          await ctx.runMutation(internal.functions.linkRepairs.fail, { id: entry.id, error: "NOTES_FAILED", only: failed.slice(0, REPAIR_NOTES) });
          return null;
        }
        await ctx.runMutation(internal.functions.linkRepairs.finish, { id: entry.id });
        // Counts only, never a path.
        console.log(JSON.stringify({ event: "linkRepairs.repaired", workspaceId, files: entry.pairs.length, notes: result.notes ?? 0, links: result.links ?? 0 }));
      } catch (error) {
        const code = codeOf(error);
        // Refused while a change is on its way to the object: nothing was tried, so it is tried soon, for a while.
        const behind = code === "NOT_SERVED" && Date.now() - entry.queuedAt < UNSERVED_WAIT_MS;
        await ctx.runMutation(internal.functions.linkRepairs.fail, { id: entry.id, error: code, ...(behind ? { behind: true as const } : {}) });
        return null;
      }
    }
    await ctx.scheduler.runAfter(0, internal.functions.linkRepairs.repairWorkspace, { workspaceId });
    return null;
  },
});

/** Every workspace with entries waiting and no pass holding them gets one: a pass that stopped is picked up here. */
export const repairDue = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const now = Date.now();
    const page = await ctx.db.query("linkRepairs").paginate({ cursor: cursor ?? null, numItems: DUE_PAGE });
    const started = new Set<Id<"workspaces">>();
    for (const entry of page.page) {
      if (started.has(entry.workspaceId) || leased(entry, now)) continue;
      started.add(entry.workspaceId);
      await ctx.scheduler.runAfter(0, internal.functions.linkRepairs.repairWorkspace, { workspaceId: entry.workspaceId });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.functions.linkRepairs.repairDue, { cursor: page.continueCursor });
    return null;
  },
});

/** What waits, as counts and fixed labels: never a workspace or a path. */
export const report = internalQuery({
  args: {},
  returns: v.object({ entries: v.number(), files: v.number(), workspaces: v.number(), failing: v.record(v.string(), v.number()) }),
  handler: async (ctx) => {
    const answer = { entries: 0, files: 0, workspaces: 0, failing: {} as Record<string, number> };
    const workspaces = new Set<string>();
    for await (const entry of ctx.db.query("linkRepairs")) {
      answer.entries += 1;
      answer.files += entry.pairs.length;
      workspaces.add(entry.workspaceId);
      if (entry.error !== undefined) answer.failing[entry.error] = (answer.failing[entry.error] ?? 0) + 1;
    }
    answer.workspaces = workspaces.size;
    return answer;
  },
});
