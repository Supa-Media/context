/**
 * A token bounded to one piece of work (a seat run, one part of a job on a computer, a bot's helper), kept by the object
 * of the person it acts for (`apps/mcp/src/workspaceStore/personBound.js`), which answers its session from the one list
 * of workspaces that object holds.
 *
 * Convex decides who gets one and keeps its hash for the routes it still answers by token. The mutation that decides
 * makes the hash (`boundKey`) and hands back the row (`keptBound`), and the action gives it to the object before anybody
 * holds the token (`boundMint`). Its end is queued with the rows that go (`endBound`) and tried until the object has it.
 */

import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../../_generated/server";
import { objectToken } from "../../../../mcp/src/workspaceStore/access.js";
import { BOUND_PREFIX } from "../../../../mcp/src/workspaceStore/personBound.js";
import { hashToken } from "../crypto";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { type ChatKey, chatKey, heldBy } from "./chatConnection";
import { personHome } from "./heldGrants";
import { objectSecret } from "./objectMint";
import { bookTry } from "./tries";

/** How long the object may take, and how often it is asked. */
const KEEP_TIMEOUT_MS = 4_000;
const KEEP_TRIES = 2;
/** More runs than one computer starts in the half hour a run's token lives; the older rows are swept. */
const MOST_RUNS = 1000;

export const keptBoundValidator = v.object({ personal: v.id("workspaces"), row: v.any() });
export type KeptBound = Infer<typeof keptBoundValidator>;

/** What a mint is made of before its person is known. The secret is never stored. */
export const boundSecretFields = { secret: v.string(), hashedAccessToken: v.string() };
export type BoundSecret = { secret: string; hashedAccessToken: string };

export async function boundSecret(prefix: string): Promise<BoundSecret> {
  const secret = objectSecret();
  return { secret, hashedAccessToken: await hashToken(`${prefix}${secret}`) };
}

/** The token's hash, naming `userId`'s object in it when their connections are decided there. */
export async function boundKey(ctx: QueryCtx, userId: Id<"users">, mint: BoundSecret): Promise<ChatKey> {
  const key = chatKey(mint);
  await heldBy(ctx, key, userId);
  return key;
}

/** The row for the object of `key`'s person, or nothing where Convex still answers the token. */
export function keptBound(key: ChatKey, row: Record<string, unknown> & { kind: "seat" | "run" | "helper"; grantId: Id<"oauthGrants">; expiresAt: number }, now = Date.now()): { kept?: KeptBound } {
  return key.personal === null ? {} : { kept: { personal: key.personal, row: { ...row, tokenHash: key.hashedAccessToken, at: now } } };
}

type Bound = { keep?: (row: unknown) => Promise<{ kept?: unknown } | null> };

/** The token, once its object has it; null when the object did not take it, and nobody is to be given it. */
export async function boundToken(ctx: ActionCtx, prefix: string, secret: string, kept: KeptBound | undefined): Promise<string | null> {
  if (kept === undefined) return `${prefix}${secret}`;
  for (let tried = 0; tried < KEEP_TRIES; tried += 1) {
    const client = consoleWorkspaceClient(ctx, kept.personal, { caller: "boundMint", timeoutMs: KEEP_TIMEOUT_MS }) as unknown as { access?: { bound?: Bound } } | null;
    const answer = await client?.access?.bound?.keep?.(kept.row).catch(() => null);
    if (answer?.kept === true) return objectToken("access", kept.personal, secret);
  }
  console.error(JSON.stringify({ event: "bound_token_not_kept", kind: (kept.row as { kind?: unknown }).kind }));
  return null;
}

/** Tell the object that answers these tokens that they have ended (`accessTakeAway.ts`, kind `bound`). */
export async function endBound(ctx: MutationCtx, parentGrantId: Id<"oauthGrants">, hashes: ReadonlyArray<string | undefined>): Promise<void> {
  const tokenHashes = hashes.filter((hash): hash is string => hash !== undefined);
  const parent = tokenHashes.length === 0 ? null : await ctx.db.get(parentGrantId);
  const home = parent === null ? null : await personHome(ctx, parent.userId);
  if (home === null || home.access !== "object") return;
  const id = await ctx.db.insert("accessTakeAways", { kind: "bound", workspaceId: home.personalWorkspaceId, tokenHashes, at: Date.now(), attempt: 0 });
  await bookTry(ctx, id, "bound");
}

/** Every run on a computer that goes: its rows, and the object that answers each. */
export async function endRunsOn(ctx: MutationCtx, machineId: Id<"texMachines">): Promise<void> {
  const runs = await ctx.db.query("texMachineRunGrants").withIndex("by_machine", (q) => q.eq("machineId", machineId)).take(MOST_RUNS);
  for (const run of runs) await endRun(ctx, run);
}

/** A run's token ends: its row goes, and the object that answers it is told. */
export async function endRun(ctx: MutationCtx, run: Doc<"texMachineRunGrants">): Promise<void> {
  await ctx.db.delete(run._id);
  await endBound(ctx, run.parentGrantId, [run.hashedAccessToken]);
}

/** The id a bounded token's end is told by. */
export const boundId = (tokenHash: string): string => `${BOUND_PREFIX}${tokenHash}`;
