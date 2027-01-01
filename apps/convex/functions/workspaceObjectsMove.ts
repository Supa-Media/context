/**
 * A new workspace opened in its workspace object (`docs/decisions/storage-and-credentials/workspace-objects.md`,
 * "Born on its object").
 *
 * `storage.applyBinding` records the home of a workspace's first storage as its object in the same transaction, so no
 * body or read of it ever belongs anywhere else. What the object itself needs before it answers is put there by
 * `advance`: the first access rules, whether there is a data key, its own word that it is the home, then who may reach
 * the workspace (`accessObjects.ts`) and a personal workspace's texting. Until that lands, a moment after the binding,
 * a read is refused and asked again. A run that fails tries again by itself, and `sweep` picks up one that gave up.
 *
 * Logs carry the workspace id and closed words, never a key, a path or a body.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { accessOntoObject } from "./accessObjects";
import { fillFirstTexts } from "./lib/scaffold/fillTexts";
import { firstAccessInObject } from "./lib/scaffold/inObject";
import { TEXTS_DONE } from "./lib/scaffold/missedTexts";
import { objectDoor } from "./lib/rowWatch/objectDoor";
import { consoleWorkspaceClient, gatewayReachable } from "./lib/workspaceObjects/door";
import { failureOf } from "./lib/workspaceObjects/failures";
import { MOVE_LEASE_MS } from "./workspaceObjectsMoveRows";

/** The waits between tries. After the last, the hourly sweep. */
const RETRY_MS = [5_000, 15_000, 60_000, 5 * 60_000, 15 * 60_000];
/** How long a layout's first access, which no sweep looks for, goes on being tried: hourly, for a day. */
const FIRST_ACCESS_TRIES = 30;
const HOUR_MS = 60 * 60_000;
/** Workspaces one sweep starts. */
const SWEEP_MAX = 10;
/** Workspaces whose old replay lines one sweep starts on (`fastSearchProvision.releaseIndex`), and the wait between them. */
const HISTORY_MAX = 40;
const HISTORY_APART_MS = 5_000;
/** Longer than a binding clear's own tries take (`workspaceObjectBinding.ts`). */
const BINDING_OWED_MS = 15 * 60_000;

async function openNotes(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "born" });
  if (client === null) throw new Error("the workspace object cannot be reached");
  // Asked of the object, not of a record here: one that is the home already has rules newer than Convex's.
  const { home } = (await client.state()) as { home: string };
  if (home === "object") return;
  // Rows it had before its storage: Tex's notes, whose text is in Tex's store. No body is ever left behind here.
  const at = Date.now();
  let after: string | undefined;
  do {
    const page: { rows: unknown[]; after: string | null } = await ctx.runQuery(internal.functions.workspaceObjectPush.page, { workspaceId, after, readAt: at });
    if (page.rows.length > 0) await client.rows.snapshot({ epoch: `born-${at}`, rows: page.rows, last: page.after === null, mode: "merge", expectedHome: home });
    after = page.after ?? undefined;
  } while (after !== undefined);
  // The rules with the settings they are drawn from: the object writes access only once it has seen the two agree.
  const { rules, access } = await ctx.runQuery(internal.functions.nodesPrivacy.accessSet, { workspaceId });
  await objectDoor(ctx, workspaceId, { caller: "born" })("ws.apply", { rows: [], removed: [], at, rules, access });
  const keyed = await ctx.runQuery(internal.functions.encryptionKeys.listDataKeyRows, { workspaceId });
  await client.setEncryption(keyed.length > 0 ? "keyed" : "none");
  // Nothing was ever kept anywhere else, so a key the object lacks is a key that does not exist.
  await client.markBackfilled(Date.now());
  await client.setHome("object", home);
}

const firstAccessValidator = v.object({
  kind: v.union(v.literal("personal"), v.literal("shared")),
  folders: v.array(v.string()),
  index: v.boolean(),
  fresh: v.boolean(),
});

async function textingOntoObject(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  return (await ctx.runAction(internal.functions.textingObjects.push, { workspaceId, switchOn: true })) === "pushed";
}

/**
 * A person whose own workspace has no storage yet: their object answers who they are and what they reach from their first
 * minute, and its notes open once there is somewhere to copy them. It takes no lease, so a run for storage that lands
 * meanwhile is never turned away; the two meet at the access push's own lease, and the later one tries again. Whether it
 * is done: the caller tries again.
 */
async function openPerson(ctx: ActionCtx, workspaceId: Id<"workspaces">, facts: { personAccess: string; texting: string }, attempt: number): Promise<boolean> {
  try {
    if (facts.personAccess !== "object") await accessOntoObject(ctx, workspaceId, { only: "person" });
    if (facts.texting !== "object") await textingOntoObject(ctx, workspaceId);
    return true;
  } catch (error) {
    console.warn(JSON.stringify({ event: "person_open_failed", workspaceId, attempt, ...failureOf(error) }));
    return false;
  }
}

/**
 * Opens one workspace as far as it is not open yet. Safe to run again, and at once with another run. `firstAccess`: the
 * access of a layout already laid, which did not go in when it was (`lib/scaffold/step.ts`). `texts`: also look for
 * first notes whose text never reached the object (`lib/scaffold/fillTexts.ts`).
 */
export const advance = internalAction({
  args: { workspaceId: v.id("workspaces"), attempt: v.optional(v.number()), firstAccess: v.optional(firstAccessValidator), texts: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, attempt = 0, firstAccess, texts }): Promise<null> => {
    const facts = await ctx.runQuery(internal.functions.workspaceObjectsMoveRows.factsFor, { workspaceId });
    if (!facts.exists) return null;
    if (facts.storage === "none") {
      if (!facts.personal || !facts.hasPerson) return null;
      const again = (await openPerson(ctx, workspaceId, facts, attempt)) ? undefined : RETRY_MS[attempt];
      if (again !== undefined) await ctx.scheduler.runAfter(again, internal.functions.workspaceObjectsMove.advance, { workspaceId, attempt: attempt + 1 });
      return null;
    }
    if (facts.notes !== "object") {
      // Made by a release from before workspaces were born on their object. Those move there with that release.
      console.warn(JSON.stringify({ event: "workspace_before_objects", workspaceId }));
      return null;
    }
    const now = Date.now();
    if (!(await ctx.runMutation(internal.functions.workspaceObjectsMoveRows.claimMove, { workspaceId, now, until: now + MOVE_LEASE_MS }))) {
      if (firstAccess !== undefined) await ctx.scheduler.runAfter(RETRY_MS[1]!, internal.functions.workspaceObjectsMove.advance, { workspaceId, attempt, firstAccess });
      return null;
    }
    let note = "done";
    let owed = firstAccess;
    try {
      await openNotes(ctx, workspaceId);
      if (owed !== undefined) await firstAccessInObject(ctx, workspaceId, owed);
      // Once only: a later try would open again a folder its owner has since closed.
      owed = undefined;
      await accessOntoObject(ctx, workspaceId);
      if (facts.personal && facts.hasPerson && facts.texting !== "object" && !(await textingOntoObject(ctx, workspaceId))) note = "texting_skipped";
      if (texts === true && facts.firstTexts) {
        await fillFirstTexts(ctx, workspaceId);
        if (note === "done") note = TEXTS_DONE;
      }
    } catch (error) {
      const failure = failureOf(error);
      note = `failed_${failure.error}`.toLowerCase();
      console.warn(JSON.stringify({ event: "workspace_open_failed", workspaceId, attempt, ...failure }));
    }
    await ctx.runMutation(internal.functions.workspaceObjectsMoveRows.releaseMove, { workspaceId, now: Date.now(), note });
    const wait = RETRY_MS[attempt] ?? (owed !== undefined && attempt < FIRST_ACCESS_TRIES ? HOUR_MS : undefined);
    if (!note.startsWith("done") && wait !== undefined) {
      await ctx.scheduler.runAfter(wait, internal.functions.workspaceObjectsMove.advance, { workspaceId, attempt: attempt + 1, ...(texts === true ? { texts } : {}), ...(owed === undefined ? {} : { firstAccess: owed }) });
    }
    return null;
  },
});

/** Hourly: a run for each workspace not wholly open in its object, and not tried within the hour, and each binding still to clear. */
export const sweep = internalAction({
  args: {},
  returns: v.object({ started: v.number(), waiting: v.number() }),
  handler: async (ctx): Promise<{ started: number; waiting: number }> => {
    // Without a gateway there are no objects to open.
    const ids: Id<"workspaces">[] = gatewayReachable() ? await ctx.runQuery(internal.functions.workspaceObjectsMoveRows.toMove, { now: Date.now() }) : [];
    const now = ids.slice(0, SWEEP_MAX);
    const owed = await ctx.runQuery(internal.functions.workspaceObjectPush.stale, { before: Date.now() - BINDING_OWED_MS });
    for (const workspaceId of owed) await ctx.scheduler.runAfter(0, internal.functions.workspaceObjectBinding.clear, { workspaceId });
    for (const workspaceId of now) await ctx.scheduler.runAfter(0, internal.functions.workspaceObjectsMove.advance, { workspaceId, texts: true });
    const history: Id<"workspaces">[] = gatewayReachable() ? await ctx.runQuery(internal.functions.workspaceObjectsMoveRows.toMove, { now: Date.now(), history: true }) : [];
    // Newest last in the table, so a few that always fail cannot hold back the rest: a different start each hour.
    const from = history.length > HISTORY_MAX ? Math.floor(Date.now() / HOUR_MS) * HISTORY_MAX % history.length : 0;
    for (const [index, workspaceId] of [...history.slice(from), ...history.slice(0, from)].slice(0, HISTORY_MAX).entries()) {
      await ctx.scheduler.runAfter(index * HISTORY_APART_MS, internal.functions.fastSearchProvision.releaseIndex, { workspaceId, history: true });
    }
    return { started: now.length, waiting: ids.length - now.length };
  },
});
