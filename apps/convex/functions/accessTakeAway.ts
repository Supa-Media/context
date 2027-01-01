/**
 * Deletions, dropped-domain leaves, folds and owner-role changes run objects first (`lib/accessHandOff/takeAway.ts` and `fold.ts` have the why).
 * `run` takes one queued deletion: it removes the members and invites and
 * revokes the connections in each object the deletion touches, then deletes
 * Convex's rows behind them in one transaction (`finish`). An object that does
 * not answer is retried with backoff; the deletion stays queued, and is never
 * finished in Convex before the objects took it. `retried` books each next try,
 * also for a try that threw or never ran (`lib/accessHandOff/tries.ts`).
 */

import type { ObjectIdentity } from "./lib/workspaces/aliases";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutationAfterTakeAway } from "./lib/rowWatch/mutations";
import { takeAwaySteps, type TakeAwayStep, type TakeAwayTarget } from "./lib/accessHandOff/takeAway";
import { boundId } from "./lib/accessHandOff/boundMint";
import { chatHeld, chatRow, type ChatToken } from "./lib/accessHandOff/chatRows";
import { tellHeld } from "./lib/accessHandOff/chatTell";
import { finishHome, homePlan, homePlanOf, tellHomeObject, type HomePlan } from "./lib/chatHomes/tell";
import { foldSteps } from "./lib/accessHandOff/fold";
import { finishUngroup, ungroupSteps } from "./lib/accessHandOff/ungroup";
import { renameSteps } from "./lib/accessHandOff/rename";
import { connectionSteps, finishConnection } from "./lib/accessHandOff/connection";
import { finishSignedOut, signedOutSteps } from "./lib/accessHandOff/signedOut";
import { backoffMs, bookTry, MAX_ATTEMPTS } from "./lib/accessHandOff/tries";
import { finishRole, roleSteps } from "./lib/workspaces/coOwners";
import { leaveDroppedDomains } from "./lib/domainMembership";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { deleteAccountFor, deleteWorkspaceCascade } from "./account";

/** Keys per object call, under the contract's `MAX_ROWS_PER_CALL`. */
const PER_CALL = 1000;

/** The calls a take-away makes on one object: the gateway's own client (`apps/mcp/src/workspaceStore/api.js`). */
export interface TakeAwayObject {
  members: { remove(userIds: string[], at: number): Promise<unknown>; put(rows: unknown[], extra: { workspace: ObjectIdentity }): Promise<unknown> };
  invites: { remove(ids: string[], at: number): Promise<unknown> };
  access: { connections: { put(rows: unknown[]): Promise<unknown>; revoke(grantId: string, at: number): Promise<unknown> }; phones: { signedOut(which: { signIn: string } | { all: true }): Promise<unknown> } };
}
export type OpenObject = (workspaceId: Id<"workspaces">) => TakeAwayObject | null;

/**
 * The queued deletion and the object steps it needs now, or `null` once it is gone. A chat's telling has its tokens in
 * place of steps, and each is asked for by `token`: its connection as it reads now, or null, and when that was read.
 * `homeOf`: what the home of the chat with that key is to name, with nothing queued asked for.
 */
export const planOf = internalQuery({
  args: { id: v.optional(v.id("accessTakeAways")), token: v.optional(v.object({ hash: v.string(), expiresAt: v.number() })), homeOf: v.optional(v.string()) },
  returns: v.any(),
  handler: async (ctx, { id, token, homeOf }) => {
    if (homeOf !== undefined) return await homePlanOf(ctx, homeOf);
    if (token !== undefined) return { at: Date.now(), row: await chatRow(ctx, token.hash, token.expiresAt) };
    const job = id === undefined ? null : await ctx.db.get(id);
    if (job === null) return null;
    if (job.kind === "fold") return { at: job.at, attempt: job.attempt, steps: await foldSteps(ctx, job) };
    if (job.kind === "ungroup") return { at: job.at, attempt: job.attempt, steps: await ungroupSteps(ctx, job) };
    if (job.kind === "rename") return { at: job.at, attempt: job.attempt, steps: await renameSteps(ctx, job) };
    if (job.kind === "signout") return { at: job.at, attempt: job.attempt, steps: await signedOutSteps(ctx, job) };
    if (job.kind === "connection") return { at: job.at, attempt: job.attempt, steps: await connectionSteps(ctx, job) };
    if (job.kind === "bound") {
      // `mustHold`: the object says it ended each, held or not, so an answer of anything less is asked again.
      const told = job.workspaceId !== undefined && (await ctx.db.get(job.workspaceId)) !== null;
      return { at: job.at, attempt: job.attempt, steps: told ? [{ scope: "person", workspaceId: job.workspaceId, home: "object", grantIds: (job.tokenHashes ?? []).map(boundId), mustHold: true }] : [] };
    }
    if (job.kind === "chat") return { at: job.at, attempt: job.attempt, steps: [], tokens: await chatHeld(ctx, job) };
    if (job.kind === "home") return { at: job.at, attempt: job.attempt, steps: [], home: await homePlan(ctx, job) };
    if (job.kind === "role") return { at: job.at, attempt: job.attempt, steps: await roleSteps(ctx, job) };
    const target: TakeAwayTarget =
      job.kind === "account"
        ? { kind: "account", userId: job.userId! }
        : job.kind === "leave"
          ? { kind: "leave", userId: job.userId!, workspaceIds: job.workspaceIds ?? [] }
          : { kind: "workspace", workspaceId: job.workspaceId! };
    return { at: job.at, attempt: job.attempt, steps: await takeAwaySteps(ctx, target) };
  },
});

type Plan = { at: number; attempt: number; steps: TakeAwayStep[]; tokens?: ChatToken[]; home?: HomePlan | null };

const failed = (answer: unknown) => answer === null || typeof answer !== "object" || typeof (answer as { error?: unknown }).error === "string";

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += PER_CALL) out.push(items.slice(i, i + PER_CALL));
  return out;
}

async function applyStep(open: OpenObject, step: TakeAwayStep, at: number): Promise<void> {
  const object = open(step.workspaceId);
  if (object === null) throw new Error("take-away: object unreachable");
  if (step.scope === "workspace") {
    // A fold puts the account it moved into, a group change its members' new groups; with the workspace's name, as a first put needs.
    if (step.puts !== undefined && failed(await object.members.put(step.puts.rows, { workspace: step.puts.workspace }))) throw new Error("take-away: member put refused");
    for (const userIds of chunks(step.userIds)) if (failed(await object.members.remove(userIds, at))) throw new Error("take-away: members refused");
    for (const ids of chunks(step.inviteIds)) if (failed(await object.invites.remove(ids, at))) throw new Error("take-away: invites refused");
    return;
  }
  // Both halves are tried before either's failure is told: a token the object never held must not keep a phone on.
  const problems: unknown[] = [];
  try {
    for (const grantId of step.grantIds) {
      const answer = await object.access.connections.revoke(grantId, at);
      if (failed(answer) || (step.mustHold === true && (answer as { revoked?: unknown }).revoked !== true)) throw new Error("take-away: revoke refused");
    }
  } catch (error) {
    problems.push(error);
  }
  if (step.phones !== undefined) {
    try {
      if (failed(await object.access.phones.signedOut(step.phones))) throw new Error("take-away: phones refused");
    } catch (error) {
      problems.push(error);
    }
  }
  if (problems.length > 0) throw problems[0];
}

/**
 * One pass over a queued deletion: `"done"`, `"gone"` (nothing queued, or `attempt` is not the one it is on: a try
 * something newer replaced) or `"failed"` (left queued).
 */
export async function runTakeAway(ctx: ActionCtx, id: Id<"accessTakeAways">, open: OpenObject, passes = 3, attempt?: number): Promise<"done" | "gone" | "failed"> {
  let plan: Plan | null;
  try {
    plan = (await ctx.runQuery(internal.functions.accessTakeAway.planOf, { id })) as Plan | null;
  } catch {
    console.error(JSON.stringify({ event: "access_take_away_plan_failed", takeAwayId: id }));
    return "failed";
  }
  if (plan === null || (attempt !== undefined && plan.attempt !== attempt)) return "gone";
  try {
    for (const step of plan.steps) await applyStep(open, step, plan.at);
    const rowOf = async ({ hash, expiresAt }: ChatToken) => (await ctx.runQuery(internal.functions.accessTakeAway.planOf, { id, token: { hash, expiresAt } })) as { at: number; row: unknown };
    if (plan.tokens !== undefined && !(await tellHeld(plan.tokens, rowOf, (personal) => open(personal)?.access.connections ?? null))) return "failed";
  } catch {
    return "failed";
  }
  let homeNote: string | null = null;
  if (plan.home !== undefined && plan.home !== null) {
    const told = await tellHomeObject(ctx, plan.home);
    if (!told.ok) return "failed";
    homeNote = told.noteId;
  }
  let finished: boolean;
  try {
    const signOut = plan.steps.find((step) => step.scope === "person" && step.phones && "signIn" in step.phones);
    finished = await ctx.runMutation(internal.functions.accessTakeAway.finish, {
      id,
      ...(homeNote === null ? {} : { homeNote }),
      ...(signOut?.scope === "person" ? { signedOutIds: signOut.grantIds as Id<"oauthGrants">[] } : {}),
    });
  } catch {
    // The objects took it and Convex did not: tried again like any other failure, or the entry would wait for ever.
    console.error(JSON.stringify({ event: "access_take_away_finish_failed", takeAwayId: id }));
    return "failed";
  }
  // A whole group that gained a member meanwhile is planned again and run again (`ungroup.ts`).
  if (!finished) return passes > 1 ? await runTakeAway(ctx, id, open, passes - 1) : "failed";
  return "done";
}

export const run = internalAction({
  args: { id: v.id("accessTakeAways"), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { id, attempt: on }) => {
    const open: OpenObject = (workspaceId) => consoleWorkspaceClient(ctx, workspaceId, { caller: "accessTakeAway" }) as unknown as TakeAwayObject | null;
    // Should this write fail too, the look back booked with this try makes it later.
    if ((await runTakeAway(ctx, id, open, 3, on)) === "failed") await ctx.runMutation(internal.functions.accessTakeAway.retried, { id, attempt: on });
    return null;
  },
});

/** The try for `attempt` failed, or was never heard from: count it and book the next. Nothing when the entry is gone or past it. */
export const retried = internalMutationAfterTakeAway({
  args: { id: v.id("accessTakeAways"), attempt: v.optional(v.number()) },
  returns: v.union(v.null(), v.number()),
  handler: async (ctx, { id, attempt: on }) => {
    const job = await ctx.db.get(id);
    if (job === null || (on !== undefined && job.attempt !== on)) return null;
    const attempt = job.attempt + 1;
    await ctx.db.patch(id, { attempt });
    if (attempt < MAX_ATTEMPTS) await bookTry(ctx, id, job.kind, attempt, backoffMs(attempt));
    // Ids and counts only. The deletion stays queued and is named here for someone to look at.
    else console.error(JSON.stringify({ event: "access_take_away_stuck", takeAwayId: id, attempts: attempt }));
    return attempt;
  },
});

/**
 * Convex's rows, deleted behind the objects that already took the deletion.
 * Writes to a switched scope's members, invites and connections are written
 * behind; every other access change (the copies in other people's objects) is
 * pushed as usual (`internalMutationAfterTakeAway`).
 */
export const finish = internalMutationAfterTakeAway({
  args: { id: v.id("accessTakeAways"), signedOutIds: v.optional(v.array(v.id("oauthGrants"))), homeNote: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { id, signedOutIds, homeNote }) => {
    const job = await ctx.db.get(id);
    if (job === null) return true;
    if (job.kind === "ungroup") {
      if (!(await finishUngroup(ctx, job))) return false;
      await ctx.db.delete(id);
      return true;
    }
    await ctx.db.delete(id);
    // A fold or a rename is already in Convex: the objects were all that was owed.
    if (job.kind === "fold" || job.kind === "rename" || job.kind === "chat" || job.kind === "bound") return true;
    if (job.kind === "home") {
      await finishHome(ctx, job, homeNote);
      return true;
    }
    if (job.kind === "signout") {
      await finishSignedOut(ctx, job, signedOutIds);
      return true;
    }
    if (job.kind === "connection") {
      await finishConnection(ctx, job);
      return true;
    }
    // A role change touching the owner role: the object took it, Convex follows (`lib/workspaces/coOwners.ts`).
    if (job.kind === "role") {
      await finishRole(ctx, job);
      return true;
    }
    if (job.kind === "leave" && job.userId !== undefined) {
      await leaveDroppedDomains(ctx, job.userId, job.workspaceIds ?? []);
    } else if (job.kind === "account" && job.userId !== undefined) {
      if ((await ctx.db.get(job.userId)) !== null) await deleteAccountFor(ctx, job.userId);
    } else if (job.workspaceId !== undefined && (await ctx.db.get(job.workspaceId)) !== null) {
      await deleteWorkspaceCascade(ctx, job.workspaceId);
    }
    return true;
  },
});
