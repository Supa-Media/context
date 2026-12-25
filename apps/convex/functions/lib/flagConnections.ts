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
 *  - **Only flags in the code's list**, and only their mode. Never who is on a list, never a group.
 *  - **Tex's flag path** (`tex_dev flags`): more people getting a flag needs a read, everyone needs staff to have had
 *    it two hours, `override` says who skipped that and why, and turning off or going back to the default is free.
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

/**
 * What stops this change by a connection, as one sentence, or null. `since` is when the flag's present setting was
 * saved; null (no row, so the code's default) can't say how long staff have had it.
 */
export function pathProblem(
  flagId: string,
  from: FlagSetting,
  to: FlagSetting,
  { since, now, read, override }: { since: number | null; now: number; read: string; override: string },
): string | null {
  const was = modeOf(flagId, from);
  const will = modeOf(flagId, to);
  // Back to what the code says passed review already, and fewer people is a rollback: neither waits.
  if (to === "default" || RANK[will] < RANK[was]) return null;
  // The code's staff default and a saved `people` differ by the testers on the flag's list.
  if (RANK[will] === RANK[was] && !(will === "people" && from === "default")) return null;
  if (OVERRIDE.test(override)) return null;
  if (!READ_LINK.test(read) && !READ_RUN.test(read)) {
    return 'More people getting a flag needs read: a link to a note in @supa or an Actions run that shows it works, or override: "<who>: <why>".';
  }
  if (will !== "everyone") return null;
  if (was !== "people") return `Staff first: set it to testers and leave it ${STAFF_HOURS} hours before everyone, or pass override: "<who>: <why>".`;
  if (since === null) return 'Staff have it from the code, so how long is not known here. Pass override: "<who>: <why>".';
  const minutes = Math.floor((now - since) / 60_000);
  return now - since >= STAFF_HOURS * HOUR_MS ? null : `Staff have had it for ${minutes} min; everyone may after ${STAFF_HOURS * 60} min, or pass override: "<who>: <why>".`;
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
  if (!(await userIsStaff(ctx, grant.userId))) return null;

  const allowed = grant.maySetFlags !== undefined;
  if (set === undefined) return { status: "ok", allowed, flags: await Promise.all(flagIds().map((id) => flagView(ctx, id))) };
  if (!allowed) return { status: "not_allowed" };
  if (!isFlagId(set.flagId)) return { status: "refused", message: "There is no such flag." };
  const to = SETTINGS.find((setting) => setting === set.to);
  if (to === undefined) return { status: "refused", message: "A flag is set to off, testers, everyone or default." };

  const { setting: from, at } = await settingOf(ctx, set.flagId);
  if (from === to) return { status: "unchanged", flag: await flagView(ctx, set.flagId) };
  const why = oneLine(set.why, WHY_MAX);
  if (why === "") return { status: "refused", message: "why is needed: one line on why the flag changes." };
  const read = oneLine(set.read, 500);
  const override = typeof set.override === "string" ? set.override.trim() : "";
  const problem = pathProblem(set.flagId, from, to, { since: at, now: Date.now(), read, override });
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
  await ctx.db.patch(grantId, { maySetFlags: allow ? { at: Date.now() } : undefined });
  await recordAdminAudit(ctx, actor, allow ? "flag.connection_allowed" : "flag.connection_stopped", oneLine(client?.clientName, NAME_MAX) || "an AI app", { grantId });
  return true;
}

/** Workspaces one staff member's connections are looked for in. */
const MEMBERSHIPS_MAX = 100;

/** A person's live AI apps. The index is read on either side of Context's own clients, so theirs are never met. */
async function outsideGrantsOf(ctx: QueryCtx, userId: Id<"users">): Promise<{ grant: Doc<"oauthGrants">; client: Doc<"oauthClients"> }[]> {
  const memberships = await ctx.db.query("workspaceMembers").withIndex("by_user", (q) => q.eq("userId", userId)).take(MEMBERSHIPS_MAX);
  const out = [];
  for (const { workspaceId } of memberships) {
    const mine = () => ctx.db.query("oauthGrants");
    const before = await mine().withIndex("by_workspace_user_client_status", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId).lt("clientId", OWN_PREFIX)).take(100);
    const after = await mine().withIndex("by_workspace_user_client_status", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId).gte("clientId", AFTER_OWN)).take(100);
    for (const grant of [...before, ...after]) {
      if (grant.status !== "active") continue;
      const client = await clientOf(ctx, grant.clientId);
      if (client !== null && isOutsideClient(grant.clientId, client)) out.push({ grant, client });
    }
  }
  return out;
}

/** The console's list: the caller's own AI connections, and every other staff member's that may set flags. */
export async function flagConnections(ctx: QueryCtx, actor: AdminActor) {
  const people = new Set<Id<"users">>([actor.userId]);
  for (const email of parseAdminEmails(process.env[ADMIN_EMAILS_ENV_VAR])) {
    for (const user of await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).take(5)) {
      if (user.emailVerificationTime !== undefined && isAdminEmail(user.email)) people.add(user._id);
    }
  }
  const out = [];
  for (const userId of people) {
    const mine = userId === actor.userId;
    const { name: who } = await describePerson(ctx, userId);
    for (const { grant, client } of await outsideGrantsOf(ctx, userId)) {
      const allowed = grant.maySetFlags !== undefined;
      if (!mine && !allowed) continue;
      out.push({
        grantId: grant._id,
        name: oneLine(client.clientName, NAME_MAX) || "an AI app",
        who,
        mine,
        allowed,
        connectedAt: grant.createdAt,
        lastUsedAt: grant.lastUsedAt ?? null,
      });
    }
  }
  return out.sort((a, b) => Number(b.allowed) - Number(a.allowed) || (b.lastUsedAt ?? b.connectedAt) - (a.lastUsedAt ?? a.connectedAt));
}

const TRAIL_SCAN = 300;
const CHANGES_SHOWN = 20;

/** The newest flag changes, and what each can be put back to: only a flag's newest, while the flag still reads it. */
export async function flagChanges(ctx: QueryCtx) {
  const seen = new Set<string>();
  const out = [];
  for (const row of await ctx.db.query("adminAuditEvents").withIndex("by_at").order("desc").take(TRAIL_SCAN)) {
    if (row.action !== "flag.mode_set" || row.subject === undefined) continue;
    const flagId = row.subject;
    const newest = !seen.has(flagId);
    seen.add(flagId);
    const to = SETTINGS.find((s) => s === row.details?.mode);
    const from = SETTINGS.find((s) => s === row.details?.from) ?? null;
    if (to === undefined) continue;
    const text = (key: string) => (typeof row.details?.[key] === "string" ? (row.details[key] as string) : null);
    const undoable = newest && from !== null && from !== to && isFlagId(flagId) && (await settingOf(ctx, flagId)).setting === to;
    out.push({
      id: row._id,
      at: row.at,
      flagId,
      label: FLAGS[flagId]?.label ?? flagId,
      from,
      to,
      who: (await describePerson(ctx, row.actorUserId)).name,
      connection: text("connection"),
      why: text("why"),
      override: text("override"),
      undo: undoable ? from : null,
      undoEveryone: undoable && modeOf(flagId, from) === "everyone",
    });
    if (out.length >= CHANGES_SHOWN) break;
  }
  return out;
}
