/**
 * Direct staff AI connections use the same flag modes as the console. Recheck the verified account,
 * live OAuth grant and effective scopes on each call. Never accept a run or helper pass as the owner.
 * The staff console can still stop a connection and undo its latest change.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { FLAGS, isFlagId } from "@context/shared/src/flags.cjs";
import { userIsStaff, type AdminActor } from "./admin";
import { recordAdminAudit } from "./adminFns/audit";
import { clampScopes, SCOPE_READ, SCOPE_WRITE } from "./consentScopes";
import { getMembership } from "./workspaceAuth";
import { resolveLiveGrant } from "./controlPlane/liveGrants";
import { describePerson } from "./featureFlagPeople";
import { applyFlagSetting, modeOf, settingOf, type FlagSetting } from "./featureFlagModes";
import { flagIds } from "./featureFlags";
import { AFTER_OWN, isOutsideClient, OWN_PREFIX } from "./outsideGrants";

const WHY_MAX = 300;
const NAME_MAX = 80;
export const SETTINGS: readonly FlagSetting[] = ["off", "people", "everyone", "default"];

const oneLine = (value: unknown, max: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export interface FlagAsk {
  flagId: string;
  to: string;
  why?: string;
  read?: string;
  override?: string;
}

type Grant = Doc<"oauthGrants">;

function writable(grant: Grant, role: string) {
  const scopes = clampScopes(grant.scopes, role);
  return scopes.includes(SCOPE_READ) && scopes.includes(SCOPE_WRITE);
}

/**
 * The original Stop cleared maySetFlags, so an unmarked old connection may have been explicitly stopped.
 * Read those events once for the whole list, including Stops by other staff outside the recent undo window.
 * New grants and new decisions carry the answer directly. Never infer permission from an incomplete history.
 */
async function legacyStops(ctx: QueryCtx, grants: Grant[]) {
  const old = grants.filter((g) => g.flagChangesStopped === undefined && g.maySetFlags === undefined);
  const stopped = new Set<string>();
  if (old.length === 0) return stopped;
  const unmarked = new Set<string>(old.map((g) => g._id));
  const since = Math.min(...old.map((g) => g.createdAt));
  // Bound the actual rows read, including unrelated actions. The extra row dates the first gap.
  // Decide coverage per grant so checking one grant and checking a page give the same answer.
  const events = await ctx.db.query("adminAuditEvents")
    .withIndex("by_at", (q) => q.gte("at", since))
    .order("desc")
    .take(1001);
  const gap = events[1000];
  if (gap) {
    for (const grant of old) if (grant.createdAt <= gap.at) stopped.add(grant._id);
  }
  for (const event of events) {
    if (event.action !== "flag.connection_stopped") continue;
    const id = event.details?.grantId;
    if (typeof id === "string" && unmarked.has(id)) stopped.add(id);
  }
  return stopped;
}

async function stoppedFor(ctx: MutationCtx, grant: Grant): Promise<boolean> {
  if (grant.flagChangesStopped !== undefined) return grant.flagChangesStopped;
  const stopped = (await legacyStops(ctx, [grant])).has(grant._id);
  await ctx.db.patch(grant._id, { flagChangesStopped: stopped });
  return stopped;
}

async function clientOf(ctx: QueryCtx, clientId: string): Promise<Doc<"oauthClients"> | null> {
  return await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).first();
}

/** One flag as a connection sees it, without tester identities. */
async function flagView(ctx: QueryCtx, flagId: string) {
  const { setting, at } = await settingOf(ctx, flagId);
  const flag = FLAGS[flagId]!;
  return {
    id: flagId,
    label: flag.label,
    set: setting,
    onFor: modeOf(flagId, setting),
    default: modeOf(flagId, "default"),
    expires: flag.expires,
    guarded: flag.guarded === true,
    changedAt: at,
  };
}

export type FlagAnswer =
  | { status: "ok"; allowed: boolean; flags: Awaited<ReturnType<typeof flagView>>[] }
  | { status: "set" | "unchanged"; flag: Awaited<ReturnType<typeof flagView>>; was?: FlagSetting }
  | { status: "not_allowed" }
  | { status: "refused"; message: string };

/**
 * One call from the gateway, on the connection's own token: the list, or one change. `null` for every caller who may
 * not even ask, one answer for every reason.
 */
export async function flagsFromConnectionHandler(
  ctx: MutationCtx,
  { hashedAccessToken, set }: { hashedAccessToken: string; set?: FlagAsk },
): Promise<FlagAnswer | null> {
  const live = await resolveLiveGrant(ctx, hashedAccessToken);
  if (live === null) return null;
  const { grant } = live;
  const client = await clientOf(ctx, grant.clientId);
  if (client === null || !isOutsideClient(grant.clientId, client)) return null;
  if (!(await userIsStaff(ctx, grant.userId)) || !grant.scopes.includes(SCOPE_READ)) return null;
  // A connection must have a Stop control on its owner's page, even if their list hits the display cap.
  const allowed = writable(grant, live.role) && (await ownConnections(ctx, grant.userId)).some((g) => g._id === grant._id) && !(await stoppedFor(ctx, grant));
  if (set === undefined) return { status: "ok", allowed, flags: await Promise.all(flagIds().map((id) => flagView(ctx, id))) };
  if (!allowed) return { status: "not_allowed" };
  if (!isFlagId(set.flagId)) return { status: "refused", message: "There is no such flag." };
  const to = SETTINGS.find((setting) => setting === set.to);
  if (to === undefined) return { status: "refused", message: "A flag is set to off, testers, everyone or default." };

  const { setting: from } = await settingOf(ctx, set.flagId);
  if (from === to) return { status: "unchanged", flag: await flagView(ctx, set.flagId) };
  const why = oneLine(set.why, WHY_MAX);
  // Older callers still send evidence and overrides. They are optional audit context.
  const read = oneLine(set.read, 500);
  const override = oneLine(set.override, 400);

  const user = await ctx.db.get(grant.userId);
  const actor: AdminActor = { userId: grant.userId, email: user!.email!.trim().toLowerCase() };
  await applyFlagSetting(ctx, actor, set.flagId, to, {
    connection: oneLine(client.clientName, NAME_MAX) || "an AI app",
    grantId: grant._id,
    ...(why === "" ? {} : { why }),
    ...(read === "" ? {} : { read }),
    ...(override === "" ? {} : { override }),
  });
  return { status: "set", was: from, flag: await flagView(ctx, set.flagId) };
}

/** Let one of the caller's own connections set flags, or stop it. False when it is not a live AI app of theirs. */
export async function markConnection(ctx: MutationCtx, actor: AdminActor, grantId: Id<"oauthGrants">, allow: boolean): Promise<boolean> {
  const grant = await ctx.db.get(grantId);
  if (grant === null || grant.status !== "active") return false;
  // Only the owner can restore access. Staff can still stop a connection on sight.
  if (allow && grant.userId !== actor.userId) return false;
  const client = await clientOf(ctx, grant.clientId);
  if (client === null || !isOutsideClient(grant.clientId, client)) return false;
  if (allow) {
    const member = await getMembership(ctx, grant.workspaceId, actor.userId);
    if (!member || !writable(grant, member.role)) return false;
  }
  if (allow === !(await stoppedFor(ctx, grant))) return true;
  await ctx.db.patch(grantId, { flagChangesStopped: !allow, maySetFlags: allow ? { at: Date.now() } : undefined });
  await recordAdminAudit(ctx, actor, allow ? "flag.connection_allowed" : "flag.connection_stopped", oneLine(client?.clientName, NAME_MAX) || "an AI app", { grantId });
  return true;
}

/** Use the same bounded list for the owner's Stop controls and the gateway. Skip internal runs in the index. */
async function ownConnections(ctx: QueryCtx, userId: Id<"users">) {
  const before = await ctx.db.query("oauthGrants")
    .withIndex("by_user_status_client", (q) => q.eq("userId", userId).eq("status", "active").lt("clientId", OWN_PREFIX))
    .take(200);
  const after = await ctx.db.query("oauthGrants")
    .withIndex("by_user_status_client", (q) => q.eq("userId", userId).eq("status", "active").gte("clientId", AFTER_OWN))
    .take(200);
  return [...before, ...after];
}

/** The owner's direct connections, plus other staff's explicitly approved connections for emergency Stop. */
export async function flagConnections(ctx: QueryCtx, actor: AdminActor) {
  const marked = await ctx.db.query("oauthGrants").withIndex("by_may_set_flags", (q) => q.gt("maySetFlags.at", 0))
    .filter((q) => q.and(q.eq(q.field("status"), "active"), q.neq(q.field("userId"), actor.userId))).take(200);
  const grants = [...(await ownConnections(ctx, actor.userId)), ...marked];
  const legacy = await legacyStops(ctx, grants);
  const out = [];
  for (const grant of grants) {
    const mine = grant.userId === actor.userId;
    if (!mine && !(await userIsStaff(ctx, grant.userId))) continue;
    const member = await getMembership(ctx, grant.workspaceId, grant.userId);
    if (!member || !writable(grant, member.role)) continue;
    const client = await clientOf(ctx, grant.clientId);
    if (!client || !isOutsideClient(grant.clientId, client)) continue;
    out.push({
      grantId: grant._id,
      name: oneLine(client.clientName, NAME_MAX) || "an AI app",
      who: (await describePerson(ctx, grant.userId)).name,
      mine,
      allowed: !(grant.flagChangesStopped ?? legacy.has(grant._id)),
      connectedAt: grant.createdAt,
      lastUsedAt: grant.lastUsedAt ?? null,
    });
  }
  return out.sort((a, b) => Number(b.allowed) - Number(a.allowed) || (b.lastUsedAt ?? b.connectedAt) - (a.lastUsedAt ?? a.connectedAt));
}

const TRAIL_SCAN = 300;
const CHANGES_SHOWN = 20;

const settingIn = (value: unknown): FlagSetting | null => SETTINGS.find((s) => s === value) ?? null;

/**
 * What one change can be put back to, or null: only while it is its flag's newest change and the flag still reads it.
 * Asked again in the mutation that undoes it, so a page that is behind never overwrites somebody else's newer change.
 */
export async function undoOf(ctx: QueryCtx, changeId: Id<"adminAuditEvents">, trail?: Doc<"adminAuditEvents">[]): Promise<{ flagId: string; to: FlagSetting } | null> {
  const newest = trail ?? (await newestTrail(ctx));
  const change = newest.find((row) => row._id === changeId);
  if (change === undefined || change.action !== "flag.mode_set" || change.subject === undefined || !isFlagId(change.subject)) return null;
  const from = settingIn(change.details?.from);
  const to = settingIn(change.details?.mode);
  if (from === null || to === null || from === to) return null;
  if (newest.find((row) => row.action === "flag.mode_set" && row.subject === change.subject) !== change) return null;
  return (await settingOf(ctx, change.subject)).setting === to ? { flagId: change.subject, to: from } : null;
}

async function newestTrail(ctx: QueryCtx): Promise<Doc<"adminAuditEvents">[]> {
  return await ctx.db.query("adminAuditEvents").withIndex("by_at").order("desc").take(TRAIL_SCAN);
}

/** The newest flag changes, and what each can be put back to. */
export async function flagChanges(ctx: QueryCtx) {
  const seen = new Set<string>();
  const out = [];
  const trail = await newestTrail(ctx);
  for (const row of trail) {
    if (row.action !== "flag.mode_set" || row.subject === undefined) continue;
    const flagId = row.subject;
    const to = settingIn(row.details?.mode);
    if (to === null) continue;
    const undo = seen.has(flagId) ? null : await undoOf(ctx, row._id, trail);
    seen.add(flagId);
    const text = (key: string) => (typeof row.details?.[key] === "string" ? (row.details[key] as string) : null);
    out.push({
      id: row._id,
      at: row.at,
      flagId,
      label: FLAGS[flagId]?.label ?? flagId,
      from: settingIn(row.details?.from),
      to,
      who: (await describePerson(ctx, row.actorUserId)).name,
      connection: text("connection"),
      why: text("why"),
      override: text("override"),
      undo: undo?.to ?? null,
      undoEveryone: undo !== null && modeOf(flagId, undo.to) === "everyone",
    });
    if (out.length >= CHANGES_SHOWN) break;
  }
  return out;
}
