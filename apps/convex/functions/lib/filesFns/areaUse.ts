/**
 * How much of Areas a workspace uses, in numbers, asked of its object (`apps/mcp/src/workspaceStore/areaUse.js`,
 * SUPA-553), and "on" recorded where it is used, before Areas starts off for everyone nobody has chosen for (Dev2,
 * 2026-12-31). `scripts/area-use-census.mjs` is the only caller, and this goes with it.
 */

import { type Infer, v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

const COUNTS = ["areas", "owned", "measured", "routines", "due", "unread"] as const;

const areaUse = v.object({ folder: v.boolean(), areas: v.number(), owned: v.number(), measured: v.number(), routines: v.number(), due: v.number(), unread: v.number() });
export type AreaUse = Infer<typeof areaUse>;

/** Why there is no count: no way to reach an object, one that doesn't hold the notes, a call that failed, or an answer this can't read. */
const WHY = ["noDoor", "notHome", "failed", "unclear"] as const;
type Why = (typeof WHY)[number];
/** The switch as it was found: a person's own choice, nobody's, or a settings file that can't be read. */
export const switchFound = v.union(v.literal("on"), v.literal("off"), v.literal("undecided"), v.literal("unreadable"));

export const areaUseValidator = v.object({
  kind: v.literal("areaUse"),
  use: v.union(areaUse, v.null()),
  why: v.union(v.literal("noDoor"), v.literal("notHome"), v.literal("failed"), v.literal("unclear"), v.null()),
  /** With `keep`: whether it is used (`unsure` where that isn't known, kept on as well), its switch before (`failed`: its storage gave none), and what was done. */
  keep: v.union(v.object({ used: v.union(v.literal("yes"), v.literal("no"), v.literal("unsure")), was: v.union(switchFound, v.literal("failed")), recorded: v.boolean(), told: v.boolean() }), v.null()),
});
export type AreaUseAnswer = Infer<typeof areaUseValidator>;

/** What `contextAppKeep` found, and what the object is to be told (`apps/mcp/src/apps/tellOff.js`); null where the settings can't be read. */
export const contextAppKeptValidator = v.object({
  kind: v.literal("contextAppKept"),
  was: switchFound,
  states: v.union(v.object({ off: v.array(v.string()), on: v.array(v.string()) }), v.null()),
});
export type ContextAppKept = Infer<typeof contextAppKeptValidator>;

// It answers numbers and names no note, so it is asked as the workspace itself.
const AS_ITSELF = { scope: "private", groups: [], audience: "member" };

/** No number where the object can't say, with why. Never read as "uses nothing". */
async function countHere(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<{ use: AreaUse | null; why: Why | null }> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "file:areaUse" });
  if (client === null) return { use: null, why: "noDoor" };
  let answer: Record<string, unknown> | null;
  try {
    answer = (await client.facts({ ask: "areaUse", ...AS_ITSELF })) as Record<string, unknown> | null;
  } catch {
    return { use: null, why: "failed" };
  }
  if (answer?.served === false) return { use: null, why: "notHome" };
  if (answer?.served !== true || typeof answer.folder !== "boolean" || COUNTS.some((name) => typeof answer[name] !== "number")) return { use: null, why: "unclear" };
  return { use: { folder: answer.folder, ...(Object.fromEntries(COUNTS.map((name) => [name, answer[name]])) as Omit<AreaUse, "folder">) }, why: null };
}

/** An owner, a goal's metric, or a routine that came due for a bot in the last 30 days. A note that couldn't be read may say one. */
const usedIn = (use: AreaUse | null) => (use === null ? "unsure" : use.owned > 0 || use.measured > 0 || use.due > 0 ? "yes" : use.unread > 0 ? "unsure" : "no");

/**
 * The count, and with `keep` the switch beside it. `record` writes "on" where Areas is used or that isn't known, counted
 * in this same call, and never over a choice a person made. `settings` reads or writes the switch file, by the workspace's
 * own storage.
 */
export async function areaUseHere(ctx: ActionCtx, workspaceId: Id<"workspaces">, keep: "look" | "record" | undefined, settings: (dryRun: boolean) => Promise<ContextAppKept>): Promise<AreaUseAnswer> {
  const { use, why } = await countHere(ctx, workspaceId);
  if (keep === undefined) return { kind: "areaUse", use, why, keep: null };
  const used = usedIn(use);
  const record = keep === "record" && used !== "no";
  // The count still stands where the switch file can't be reached.
  const found = await settings(!record).catch(() => null);
  if (found === null) return { kind: "areaUse", use, why, keep: { used, was: "failed", recorded: false, told: false } };
  const { was, states } = found;
  return { kind: "areaUse", use, why, keep: { used, was, recorded: record && was === "undecided", told: record && states !== null && (await tell(ctx, workspaceId, states)) } };
}

/** The object that sends the routines can't read the switch file, so it is told, or Areas starting off would stop them. */
async function tell(ctx: ActionCtx, workspaceId: Id<"workspaces">, states: { off: string[]; on: string[] }): Promise<boolean> {
  try {
    return ((await consoleWorkspaceClient(ctx, workspaceId, { caller: "file:areaUse" })?.facts({ ask: "appsOff", ...states, ...AS_ITSELF })) as { served?: unknown } | undefined)?.served === true;
  } catch {
    return false;
  }
}
