/**
 * Setting a feature flag from a staff member's own AI connection (Dev2, 2026-12-25;
 * `docs/decisions/app-and-console/feature-flags.md`, "An AI connection staff allowed can set a flag").
 *
 * A connected AI also reads mail and web pages, so words it reads can try to make it change a flag. What holds:
 *
 *  - **The person allows the connection first**, in the staff console, behind its second factor. The yes is a mark on
 *    that one connection (`oauthGrants.maySetFlags`), so it ends when the connection does and no other one has it.
 *  - **Staff is asked again on every call** (`userIsStaff`), of the connection's own person.
 *  - **Only a person's own AI app counts.** The token must be the connection's own (`resolveLiveGrant`): a helper's or
 *    a computer run's pass is refused though it acts for the same grant, and so is every client of Context's own: Tex,
 *    a bot's run, that run's helpers, the app.
 *  - **Only flags in the code's list**, and only their mode. Never who is on a list, never a group, and never a flag
 *    marked `guarded` there: one that changes who can reach something is a person's to set, in the console.
 *  - **Tex's flag path** (`tex_dev flags`): more people getting a flag needs a read, everyone needs a staff member to
 *    have had it two hours, `override` says who skipped that and why, and fewer people is free.
 *  - **Every change is in the staff trail** with the person, the connection and the reason, and the console undoes it.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { FLAGS, isFlagId, type FlagMode } from "@context/shared/src/flags.cjs";
import { isAdminEmail, parseAdminEmails, userIsStaff, ADMIN_EMAILS_ENV_VAR, type AdminActor } from "./admin";
import { recordAdminAudit } from "./adminFns/audit";
import { resolveLiveGrant } from "./controlPlane/liveGrants";
import { describePerson } from "./featureFlagPeople";
import { applyFlagSetting, modeOf, settingOf, type FlagSetting } from "./featureFlagModes";
import { flagIds, switchedOff } from "./featureFlags";
import { AFTER_OWN, isOutsideClient, OWN_PREFIX } from "./outsideGrants";

const HOUR_MS = 60 * 60 * 1000;
/** How long staff must have had a flag before everyone may, as Tex's flags ask. */
export const STAFF_HOURS = 2;
const WHY_MAX = 300;
const NAME_MAX = 80;
const READ_LINK = /^https:\/\/context\.lc\/note\/@supa\/\S{1,300}$/;
const READ_RUN = /^https:\/\/github\.com\/supa-media\/(?:tex|context)\/actions\/runs\/\d+\S{0,100}$/i;
const OVERRIDE = /^[^:\n]{1,60}:\s*\S[^\n]{0,300}$/;

const RANK: Record<FlagMode, number> = { off: 0, people: 1, everyone: 2 };
export const SETTINGS: readonly FlagSetting[] = ["off", "people", "everyone", "default"];

const oneLine = (value: unknown, max: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export interface FlagAsk {
  flagId: string;
  to: string;
  why?: string;
  read?: string;
  override?: string;
}

/** What stops this change by a connection, as one sentence, or null. `since` is `staffSince`'s answer. */
export function pathProblem(
  flagId: string,
  from: FlagSetting,
  to: FlagSetting,
  { since, now, read, override }: { since: number | null; now: number; read: string; override: string },
): string | null {
  const was = modeOf(flagId, from);
  const will = modeOf(flagId, to);
  // Fewer people is a rollback and never waits.
  if (RANK[will] < RANK[was]) return null;
  // The code's staff default and a saved `people` differ by the testers on the flag's list.
  if (RANK[will] === RANK[was] && !(to === "people" && from === "default")) return null;
  if (OVERRIDE.test(override)) return null;
  if (!READ_LINK.test(read) && !READ_RUN.test(read)) {
    return 'More people getting a flag needs read: a link to a note in @supa or an Actions run that shows it works, or override: "<who>: <why>".';
  }
  // The code's own default passed review, so it needs no hours; the read is for whoever turned the flag down.
  if (will !== "everyone" || to === "default") return null;
  if (was !== "people") return `Staff first: set it to testers and leave it ${STAFF_HOURS} hours before everyone, or pass override: "<who>: <why>".`;
  if (from === "default") return 'Staff have it from the code, so how long is not known here. Pass override: "<who>: <why>".';
  if (since === null) return 'No staff member is known to have had it on: add one to its testers in the console, or pass override: "<who>: <why>".';
  const minutes = Math.floor((now - since) / 60_000);
  return now - since >= STAFF_HOURS * HOUR_MS ? null : `Staff have had it for ${minutes} min; everyone may after ${STAFF_HOURS * 60} min, or pass override: "<who>: <why>".`;
}

/**
 * Since when some staff member has had a flag that is saved as `people`, or null: from the save, for a flag staff have
 * in code, and otherwise from when they were listed too, by name or through a group.
 */
async function staffSince(ctx: QueryCtx, flagId: string, savedAt: number | null): Promise<number | null> {
  if (savedAt === null || switchedOff(flagId)) return null;
  if (FLAGS[flagId]?.staff === true) return savedAt;
  const listed: number[] = [];
  for (const userId of await staffIds(ctx)) {
    const named = await ctx.db.query("featureFlagPeople").withIndex("by_flag_user", (q) => q.eq("flagId", flagId).eq("userId", userId)).first();
    if (named !== null) listed.push(named.addedAt);
    for (const member of await ctx.db.query("testerGroupPeople").withIndex("by_user", (q) => q.eq("userId", userId)).take(GROUPS_MAX)) {
      const link = await ctx.db.query("featureFlagGroups").withIndex("by_flag_group", (q) => q.eq("flagId", flagId).eq("groupId", member.groupId)).first();
      if (link !== null) listed.push(Math.max(link.addedAt, member.addedAt));
    }
  }
  return listed.length === 0 ? null : Math.max(savedAt, Math.min(...listed));
}

const GROUPS_MAX = 100;

/** Everyone who is staff now. */
async function staffIds(ctx: QueryCtx): Promise<Set<Id<"users">>> {
  const ids = new Set<Id<"users">>();
  for (const email of parseAdminEmails(process.env[ADMIN_EMAILS_ENV_VAR])) {
    for (const user of await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).take(5)) {
      if (user.emailVerificationTime !== undefined && isAdminEmail(user.email)) ids.add(user._id);
    }
  }
  return ids;
}

async function clientOf(ctx: QueryCtx, clientId: string): Promise<Doc<"oauthClients"> | null> {
  return await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).first();
}

/** One flag as a connection sees it: never who is on its list, only how many. */
async function flagView(ctx: QueryCtx, flagId: string) {
  const { setting, at } = await settingOf(ctx, flagId);
  const flag = FLAGS[flagId]!;
  return {
    id: flagId,
    label: flag.label,
    set: setting,
    onFor: switchedOff(flagId) ? ("off" as const) : modeOf(flagId, setting),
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
  | { status: "guarded" }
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
  if (!(await userIsStaff(ctx, grant.userId))) {
    // Somebody who left staff and comes back allows it again.
    if (grant.maySetFlags !== undefined) await ctx.db.patch(grant._id, { maySetFlags: undefined });
    return null;
  }

  const allowed = grant.maySetFlags !== undefined;
  if (set === undefined) return { status: "ok", allowed, flags: await Promise.all(flagIds().map((id) => flagView(ctx, id))) };
  if (!allowed) return { status: "not_allowed" };
  if (!isFlagId(set.flagId)) return { status: "refused", message: "There is no such flag." };
  if (FLAGS[set.flagId]?.guarded === true) return { status: "guarded" };
  const to = SETTINGS.find((setting) => setting === set.to);
  if (to === undefined) return { status: "refused", message: "A flag is set to off, testers, everyone or default." };

  const { setting: from, at } = await settingOf(ctx, set.flagId);
  if (from === to) return { status: "unchanged", flag: await flagView(ctx, set.flagId) };
  const why = oneLine(set.why, WHY_MAX);
  if (why === "") return { status: "refused", message: "why is needed: one line on why the flag changes." };
  const read = oneLine(set.read, 500);
  const override = typeof set.override === "string" ? set.override.trim() : "";
  const problem = pathProblem(set.flagId, from, to, { since: await staffSince(ctx, set.flagId, at), now: Date.now(), read, override });
  if (problem !== null) return { status: "refused", message: problem };

  const user = await ctx.db.get(grant.userId);
  const actor: AdminActor = { userId: grant.userId, email: user!.email!.trim().toLowerCase() };
  await applyFlagSetting(ctx, actor, set.flagId, to, {
    connection: oneLine(client.clientName, NAME_MAX) || "an AI app",
    grantId: grant._id,
    why,
    ...(read === "" ? {} : { read }),
    ...(OVERRIDE.test(override) ? { override } : {}),
  });
  return { status: "set", was: from, flag: await flagView(ctx, set.flagId) };
}

/** Let one of the caller's own connections set flags, or stop it. False when it is not a live AI app of theirs. */
export async function markConnection(ctx: MutationCtx, actor: AdminActor, grantId: Id<"oauthGrants">, allow: boolean): Promise<boolean> {
  const grant = await ctx.db.get(grantId);
  if (grant === null || grant.status !== "active") return false;
  // Allowing is the person's own yes. Any staff member may stop any connection.
  if (allow && grant.userId !== actor.userId) return false;
  const client = await clientOf(ctx, grant.clientId);
  if (allow && (client === null || !isOutsideClient(grant.clientId, client))) return false;
  if (allow === (grant.maySetFlags !== undefined)) return true;
  if (allow && (await allowedGrants(ctx)).length >= ALLOWED_MAX) return false;
  await ctx.db.patch(grantId, { maySetFlags: allow ? { at: Date.now() } : undefined });
  await recordAdminAudit(ctx, actor, allow ? "flag.connection_allowed" : "flag.connection_stopped", oneLine(client?.clientName, NAME_MAX) || "an AI app", { grantId });
  return true;
}

/** Workspaces one staff member's connections are looked for in. */
const MEMBERSHIPS_MAX = 100;

type Connected = { grant: Doc<"oauthGrants">; client: Doc<"oauthClients"> };

/** One person's live AI apps. The index is read on either side of Context's own clients, so theirs are never met. */
async function outsideGrantsOf(ctx: QueryCtx, userId: Id<"users">): Promise<Connected[]> {
  const memberships = await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", userId)).take(MEMBERSHIPS_MAX);
  const out = [];
  for (const { workspaceId } of memberships) {
    const mine = () => ctx.db.query("oauthGrants");
    // Live ones only are counted, so old disconnected ones never crowd one out.
    const before = await mine()
      .withIndex("by_workspace_user_client_status", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId).lt("clientId", OWN_PREFIX))
      .filter((q) => q.eq(q.field("status"), "active"))
      .take(LIVE_MAX);
    const after = await mine()
      .withIndex("by_workspace_user_client_status", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId).gte("clientId", AFTER_OWN))
      .filter((q) => q.eq(q.field("status"), "active"))
      .take(LIVE_MAX);
    for (const grant of [...before, ...after]) {
      const client = await clientOf(ctx, grant.clientId);
      if (client !== null && isOutsideClient(grant.clientId, client)) out.push({ grant, client });
    }
  }
  return out;
}
const LIVE_MAX = 100;

/** Every live connection that may set flags, whoever's it is: read by the yes itself, so none can be missing. */
async function allowedGrants(ctx: QueryCtx): Promise<Doc<"oauthGrants">[]> {
  const marked = ctx.db.query("oauthGrants").withIndex("by_may_set_flags", (q) => q.gt("maySetFlags.at", 0));
  return await marked.filter((q) => q.eq(q.field("status"), "active")).take(ALLOWED_MAX);
}
/** Far more than staff could press Allow for; `markConnection` refuses the next one. */
export const ALLOWED_MAX = 200;

/** The console's list: every connection that may set flags, and the caller's own that may not yet. */
export async function flagConnections(ctx: QueryCtx, actor: AdminActor) {
  const shown = new Map<Id<"oauthGrants">, { grant: Doc<"oauthGrants">; name: string }>();
  for (const grant of await allowedGrants(ctx)) shown.set(grant._id, { grant, name: (await clientOf(ctx, grant.clientId))?.clientName ?? "" });
  for (const { grant, client } of await outsideGrantsOf(ctx, actor.userId)) shown.set(grant._id, { grant, name: client.clientName });
  const out = [];
  for (const { grant, name } of shown.values()) {
    out.push({
      grantId: grant._id,
      name: oneLine(name, NAME_MAX) || "an AI app",
      who: (await describePerson(ctx, grant.userId)).name,
      mine: grant.userId === actor.userId,
      allowed: grant.maySetFlags !== undefined,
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
