/**
 * `POST /gateway/workspaces/*`: setting a workspace up through an agent — a
 * new shared workspace, its starting layout or one built-in folder, the page
 * where the person connects Google (decided by Dev2, 2026-10-17), and
 * inviting people into a shared one (the owner, 2026-10-20;
 * `docs/decisions/gateway-protocol/workspace-setup.md`).
 *
 * The two proofs every gateway route spends: the gateway secret (checked by
 * `gatewayRoute`) and the person's own access token, resolved here to a live
 * grant. The workspace a call acts on is one that grant reaches, never one the
 * gateway names alone, and the person is the grant's. Every route needs the
 * grant's `context:write`: a connection somebody made read-only sets nothing
 * up. What each one needs beyond that is the role the app asks for the same
 * thing, and the handler it calls asks again.
 *
 * Always 200. `{ <key>: null }` is the one answer for a token, a workspace or
 * a scope that does not clear; `{ <key>: { ok: false, message } }` is a
 * refusal to tell the person, given only after the caller cleared.
 */

import { ConvexError, type Infer } from "convex/values";
import { integrationsSettingsPath } from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { calendarConnectEnabled } from "../../calendarConnect";
import { mailConnectEnabled } from "../googleConnect/config";
import { agentClientConfigured } from "../googleConnect/clients";
import { hashToken } from "../crypto";
import { httpsAppOrigin, json, stringField } from "../gatewayAuth";
// Members' display profiles for a workspace object, registered beside these (`./accessProfiles.ts`).
export { gatewayAccessProfilesHandler } from "./accessProfiles";
export { gatewayAccessMirrorHandler } from "./accessMirror";
export { gatewayRowsMirrorHandler } from "./rowsMirror";
import { isLayoutName, layoutStructure } from "../workspaces/layouts";
import { clearanceOf } from "../clearance";
import { readsAsChat } from "../nodes/chatFolders";
import { audienceOfNames } from "../pinnedReaders";
import { toConvexError } from "../filesFns/operationErrors";
import { giveJob, jobFolderPath } from "../../builtInFolders";
import type { namedValidator } from "../accessObjects/grantFacts";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

const SCOPE_WRITE = "context:write";
const SCOPE_PRIVATE = "context:private";

/** The longest display name the route forwards; the handler applies the real rule. */
const MAX_NAME_FIELD = 200;
/** The longest invitee string the route forwards; `parseInvitee` applies the real rule. */
const MAX_INVITEE_FIELD = 320;

type Invitation = { invitee: string; role: "editor" | "member" };

/**
 * `invitations` as the body carries it, or null when it is not a list of
 * `{ invitee, role }` with an editor or member role. Absent is an empty list.
 * The count is the mutation's to refuse, in words.
 */
function invitationsField(body: Record<string, unknown>): Invitation[] | null {
  const raw = body.invitations;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 50) return null;
  const out: Invitation[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const { invitee, role } = entry as Record<string, unknown>;
    if (typeof invitee !== "string" || invitee.trim() === "" || invitee.length > MAX_INVITEE_FIELD) return null;
    if (role !== "editor" && role !== "member") return null;
    out.push({ invitee: invitee.trim(), role });
  }
  return out;
}

type Covered = {
  workspaceId: string;
  slug: string;
  role: string;
  kind: "personal" | "shared";
  grantedNames?: string[];
};

/**
 * The grant behind `accessToken`, the workspace `expected` names in its reach,
 * and the person — or `null` for any token, workspace or scope that does not
 * clear. One predicate for the three routes, so none of them is laxer.
 */
async function clear(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<{ entry: Covered; actorUserId: Id<"users">; clientId: string; tokenHash: string; readsPrivate: boolean } | null> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expected === null) return null;
  const tokenHash = await hashToken(accessToken);
  const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken: tokenHash,
    places: [expected],
  });
  if (session === null) return null;
  const entry = session.workspaces.find((workspace) => workspace.workspaceId === expected);
  if (entry === undefined) return null;
  const scopes = new Set(session.scopes);
  if (!scopes.has(SCOPE_WRITE)) return null;
  return {
    entry,
    tokenHash,
    actorUserId: session.actorUserId,
    clientId: session.clientId,
    // The grant's tier, clamped by the role, as the gateway reads it.
    readsPrivate: entry.role === "owner" && scopes.has(SCOPE_PRIVATE),
  };
}

/** A refusal written for a person, or a rethrow for anything that is not one. */
function refusal(error: unknown): { ok: false; message: string } {
  if (error instanceof ConvexError) {
    const message = (error.data as { message?: unknown } | null)?.message;
    if (typeof message === "string" && message !== "") return { ok: false, message };
  }
  throw error;
}

/**
 * `/gateway/workspaces/create` — a shared workspace owned by the person, or,
 * with `dryRun`, whether the name is free. Any member of any workspace the
 * grant reaches may ask: the person can make a workspace in the app whatever
 * their role elsewhere, and the new one is theirs alone.
 */
export async function gatewayWorkspacesCreateHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const slug = stringField(body, "slug");
  const name = stringField(body, "name");
  if (slug === null) return json({ workspace: null });
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ workspace: null });

  if (body.dryRun === true) {
    const answer = await ctx.runQuery(internal.functions.gatewayWorkspaces.checkName, { name: slug });
    return json({ workspace: { ok: true, dryRun: true, ...answer } });
  }
  if (name === null || name.length > MAX_NAME_FIELD) {
    return json({ workspace: { ok: false, message: "Give the workspace a name to show, as well as its handle." } });
  }
  const invitations = invitationsField(body);
  if (invitations === null) return json({ workspace: null });
  try {
    const created = await ctx.runMutation(internal.functions.gatewayWorkspaces.createShared, {
      actorUserId: cleared.actorUserId,
      actorClientId: cleared.clientId,
      slug,
      displayName: name,
      ...(invitations.length > 0 ? { invitations } : {}),
    });
    return json({
      workspace: { ok: true, slug: created.slug, storage: created.storage, ...(invitations.length > 0 ? { invited: invitations.length } : {}) },
    });
  } catch (error) {
    return json({ workspace: refusal(error) });
  }
}

/**
 * `/gateway/workspaces/layout` — a starting layout (`template`, owner-only as
 * `applyStructure` is) or one built-in folder (`role`, owner or editor as the
 * app's "Add a folder" is). A local host is selected separately, before any layout is written.
 */
export async function gatewayWorkspacesLayoutHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  if (body.hosting !== undefined) {
    const { hosting, approval, serverId, move, notes, start } = body;
    const spends = hosting === "local" || hosting === "cloud" || hosting === "room";
    if ((hosting !== "approve" && hosting !== "check" && !spends) || body.job !== undefined || body.role !== undefined ||
        (move !== undefined && move !== "mac" && move !== "cloud") ||
        (notes !== undefined && (!Number.isSafeInteger(notes) || (notes as number) < 0)) || (start !== undefined && typeof start !== "boolean") ||
        body.template !== undefined || typeof approval !== "string" || !/^[a-f0-9]{64}$/.test(approval) ||
        (spends && (typeof serverId !== "string" ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(serverId)))) {
      return json({ layout: null });
    }
    const cleared = await clear(ctx, body);
    if (!cleared || cleared.entry.role !== "owner") return json({ layout: null });
    try {
      const result = await ctx.runMutation(internal.functions.gatewayWorkspaces.applyLayout, {
        workspaceId: cleared.entry.workspaceId as Id<"workspaces">,
        actorUserId: cleared.actorUserId,
        template: {
          hosting, tokenHash: cleared.tokenHash, approvalHash: await hashToken(approval),
          ...(move === undefined ? {} : { move }),
          ...(notes === undefined ? {} : { notes: notes as number }),
          ...(start === undefined ? {} : { start }),
          ...(typeof serverId === "string" && spends ? { serverHash: await hashToken(serverId) } : {}),
        },
      });
      if (result && "refused" in result) return json({ layout: { ok: false, message: result.refused } });
      return json({ layout: result && "workspaceId" in result ? { ok: true, ...result } : null });
    } catch (error) {
      return json({ layout: refusal(error) });
    }
  }
  if (body.job !== undefined) return await giveJobHandler(ctx, body);
  const template = body.template;
  const role = stringField(body, "role");
  if ((template === undefined) === (role === null)) return json({ layout: null });
  if (template !== undefined && !isLayoutName(template)) return json({ layout: null });
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ layout: null });
  const { entry } = cleared;
  const workspaceId = entry.workspaceId as Id<"workspaces">;

  if (role !== null) {
    if (entry.role !== "owner" && entry.role !== "editor") {
      return json({ layout: { ok: false, message: "Adding a folder needs an owner or an editor of this workspace." } });
    }
    try {
      const result = await ctx.runAction(internal.functions.files.runFileOperation, {
        workspaceId,
        scope: cleared.readsPrivate ? "private" : "team",
        grantedNames: entry.grantedNames ?? [],
        operation: { kind: "addBuiltInFolder", role },
      });
      if (result.kind !== "folderCreated") return json({ layout: null });
      return json({ layout: { ok: true, folders: [result.path] } });
    } catch (error) {
      return json({ layout: refusal(error) });
    }
  }

  if (entry.role !== "owner") {
    return json({ layout: { ok: false, message: "Only an owner of this workspace can choose its layout." } });
  }
  try {
    const applied = await ctx.runMutation(internal.functions.gatewayWorkspaces.applyLayout, {
      actorUserId: cleared.actorUserId,
      workspaceId,
      ...layoutStructure(template as Parameters<typeof layoutStructure>[0]),
    });
    if (!applied || !("queued" in applied)) return json({ layout: null });
    return json({ layout: { ok: true, queued: applied.queued, folders: applied.folders } });
  } catch (error) {
    return json({ layout: refusal(error) });
  }
}

/**
 * `/gateway/workspaces/layout` with `job`: give a built-in folder's job to the
 * folder at `path`, or take an optional one away (`path` null). Owner only,
 * as Settings › Built-in folders is (`builtInFolders.setJob`), at the grant's
 * own tier: a folder the connection cannot see is not found.
 */
async function giveJobHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const job = stringField(body, "job");
  const path = body.path === null ? null : stringField(body, "path");
  if (job === null || (path === null && body.path !== null)) return json({ layout: null });
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ layout: null });
  const { entry } = cleared;
  if (entry.role !== "owner") {
    return json({ layout: { ok: false, message: "Only an owner of this workspace can choose which folder does a job." } });
  }
  try {
    const clearance = clearanceOf(cleared.readsPrivate ? "private" : "team", entry.grantedNames ?? []);
    await giveJob(ctx, entry.workspaceId as Id<"workspaces">, clearance, job, jobFolderPath(path), cleared.actorUserId);
    return json({ layout: { ok: true, job, folders: path === null ? [] : [path] } });
  } catch (error) {
    return json({ layout: refusal(toConvexError(error)) });
  }
}

const MEMBER_OPS = new Set(["list", "set_role", "remove", "cancel_invite"]);
/** The people-group ops on the same route (`lib/workspaces/groupOps.ts`): `group` names the group, or its label to make. */
const GROUP_OPS = new Set(["groups", "make_group", "group_add", "group_remove", "delete_group"]);
/** The longest group name or label the route forwards; `buildGroupName` applies the real rule. */
const MAX_GROUP_FIELD = 120;

/**
 * `/gateway/workspaces/members` — a shared workspace's members, managed by its
 * owner through an agent (`functions/gatewayMembers.ts`): `op` list, or
 * set_role, remove or cancel_invite with `who` (an @handle or an email) and,
 * for set_role, `role` editor or member. A personal workspace and anyone but
 * an owner are refused in words, as an invite is.
 */
export async function gatewayWorkspacesMembersHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const op = stringField(body, "op");
  if (op !== null && GROUP_OPS.has(op)) return await groupsHandler(ctx, body, op);
  if (op === null || !MEMBER_OPS.has(op)) return json({ members: null });
  const who = stringField(body, "who");
  const role = body.role;
  if (op !== "list" && (who === null || who.trim() === "" || who.length > MAX_INVITEE_FIELD)) return json({ members: null });
  if (role !== undefined && role !== "editor" && role !== "member") return json({ members: null });
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ members: null });
  const { entry } = cleared;
  if (entry.kind !== "shared") {
    return json({ members: { ok: false, message: "A personal workspace has only its owner in it; members are in shared workspaces." } });
  }
  if (entry.role !== "owner") {
    return json({ members: { ok: false, message: "Only an owner of this workspace can change who is in it." } });
  }
  const workspaceId = entry.workspaceId as Id<"workspaces">;
  try {
    if (op === "list") {
      const listed = await ctx.runQuery(internal.functions.gatewayMembers.list, { actorUserId: cleared.actorUserId, workspaceId });
      return json({ members: { ok: true, ...listed } });
    }
    const done = await ctx.runMutation(internal.functions.gatewayMembers.change, {
      actorUserId: cleared.actorUserId,
      actorClientId: cleared.clientId,
      workspaceId,
      op: op as "set_role" | "remove" | "cancel_invite",
      who: (who as string).trim(),
      ...(role === undefined ? {} : { role }),
    });
    return json({ members: { ok: true, ...done } });
  } catch (error) {
    return json({ members: refusal(toConvexError(error)) });
  }
}

/** How many folders and notes are shared with a group by name, as the workspace's object counts them; nothing where it can't say. */
async function sharedWithGroups(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<(groupId: string) => { shared?: number }> {
  try {
    const named = (await consoleWorkspaceClient(ctx, workspaceId, { caller: "groups" })?.grantFacts.named()) as Infer<typeof namedValidator> | undefined;
    if (!Array.isArray(named?.groups)) return () => ({});
    const counts = new Map(named.groups.map(({ id, rows }) => [id, rows]));
    return (groupId) => ({ shared: counts.get(groupId) ?? 0 });
  } catch {
    return () => ({});
  }
}

/** The group ops of `/gateway/workspaces/members`, cleared the same way: a shared workspace, by its owner. */
async function groupsHandler(ctx: ActionCtx, body: Record<string, unknown>, op: string): Promise<Response> {
  const group = stringField(body, "group");
  const who = stringField(body, "who");
  if (op !== "groups" && (group === null || group.trim() === "" || group.length > MAX_GROUP_FIELD)) return json({ members: null });
  if ((op === "group_add" || op === "group_remove") && (who === null || who.trim() === "" || who.length > MAX_INVITEE_FIELD)) {
    return json({ members: null });
  }
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ members: null });
  const { entry } = cleared;
  if (entry.kind !== "shared") {
    return json({ members: { ok: false, message: "People groups are for shared workspaces, where there is more than one person to group." } });
  }
  if (entry.role !== "owner") return json({ members: { ok: false, message: "Only an owner of this workspace can see or change its groups." } });
  const workspaceId = entry.workspaceId as Id<"workspaces">;
  try {
    if (op === "groups") {
      const [listed, shared] = await Promise.all([
        ctx.runQuery(internal.functions.gatewayMembers.list, { actorUserId: cleared.actorUserId, workspaceId, what: "groups" }),
        sharedWithGroups(ctx, workspaceId),
      ]);
      const groups = "groups" in listed ? listed.groups.map(({ groupId, ...rest }: { groupId: Id<"workspaceGroups"> }) => ({ ...rest, ...shared(groupId) })) : [];
      return json({ members: { ok: true, groups } });
    }
    const { groupId, ...done } = await ctx.runMutation(internal.functions.gatewayMembers.change, {
      actorUserId: cleared.actorUserId,
      actorClientId: cleared.clientId,
      workspaceId,
      op: op as "make_group" | "group_add" | "group_remove" | "delete_group",
      group: (group as string).trim(),
      ...(who === null || op === "make_group" || op === "delete_group" ? {} : { who: who.trim() }),
    });
    return json({ members: { ok: true, ...done, ...(groupId === undefined ? {} : (await sharedWithGroups(ctx, workspaceId))(groupId)) } });
  } catch (error) {
    return json({ members: refusal(toConvexError(error)) });
  }
}

/**
 * `/gateway/workspaces/invite` — invite people into the shared workspace the
 * call addressed, as its owner, through the app's own handler. A personal
 * workspace is refused: it is one person's, and an agent never opens it to
 * somebody else. The answer is the same `{ ok: true, invited }` whoever the
 * strings name, as `inviteMember` returns `null` for all of them.
 */
export async function gatewayWorkspacesInviteHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const invitations = invitationsField(body);
  if (invitations === null || invitations.length === 0) return json({ invite: null });
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ invite: null });
  const { entry } = cleared;
  if (entry.kind !== "shared") {
    return json({ invite: { ok: false, message: "People are invited into a shared workspace; a personal one stays yours." } });
  }
  if (entry.role !== "owner") {
    return json({ invite: { ok: false, message: "Only an owner of this workspace can invite people into it." } });
  }
  try {
    await ctx.runMutation(internal.functions.gatewayWorkspaces.invite, {
      actorUserId: cleared.actorUserId,
      actorClientId: cleared.clientId,
      workspaceId: entry.workspaceId as Id<"workspaces">,
      invitations,
    });
    return json({ invite: { ok: true, invited: invitations.length } });
  } catch (error) {
    return json({ invite: refusal(error) });
  }
}

/**
 * `/gateway/workspaces/connect-google` — the page where the person connects
 * Gmail or Calendar themselves.
 *
 * A page, not Google's authorize URL. The connect is bound to the browser that
 * starts it: `startGoogleConnect` hands that browser a completion secret that
 * never travels through Google, and the callback refuses without it
 * (`docs/decisions/identity-and-access/grants-and-reach.md`, "A third-party
 * OAuth callback carries a secret the browser kept"). An authorize URL minted
 * here would be one nobody's browser holds the secret for, so it could never
 * complete — and handing the secret to an agent instead would undo the very
 * binding that stops a connect built by one person being finished by another.
 * The person opens Connected apps signed in, presses Connect, and signs in to
 * Google; that third party's sign-in is the one step that needs a browser.
 *
 * Owner of a personal workspace only, as `startGoogleConnect` requires.
 */
/** The app's page for connecting a Gmail (`apps/mobile/app/(app)/add-gmail.tsx`). */
export const ADD_GMAIL_ROUTE = "/add-gmail";

export async function gatewayWorkspacesConnectGoogleHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const kind = body.kind === "gmail" || body.kind === "calendar" || body.kind === "ai" ? body.kind : null;
  if (kind === null) return json({ google: null });
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ google: null });
  const { entry } = cleared;
  if (entry.kind !== "personal" || entry.role !== "owner") {
    return json({
      google: { ok: false, message: "Google connects only to your own personal workspace, by its owner." },
    });
  }
  // Allow AI access is on each listed account in Connected apps
  // (`GoogleConnectionsCard`), once the agent client is set up.
  if (kind === "ai") {
    if (!agentClientConfigured()) return json({ google: { ok: false, message: "Allowing AI access is not set up on this deployment." } });
    const origin = httpsAppOrigin();
    if (origin === null) return json({ google: null });
    return json({ google: { ok: true, url: `${origin}${integrationsSettingsPath(entry.slug)}` } });
  }
  const enabled = kind === "gmail" ? mailConnectEnabled() : calendarConnectEnabled();
  if (!enabled) {
    return json({
      google: {
        ok: false,
        message: `Connecting ${kind === "gmail" ? "Gmail" : "Google Calendar"} is not switched on for this deployment.`,
      },
    });
  }
  const origin = httpsAppOrigin();
  if (origin === null) return json({ google: null });
  // Gmail has its own one-button page, worded for a person's next Gmail
  // (Dev2, 2026-10-20); Calendar keeps Connected apps.
  const path = kind === "gmail" ? ADD_GMAIL_ROUTE : integrationsSettingsPath(entry.slug);
  return json({ google: { ok: true, url: `${origin}${path}` } });
}

/**
 * `/gateway/workspaces/invitations` — the person's own pending invitations
 * (t116: an agent offers "you've been invited to @acme, want to join?"), and,
 * with `slug` and `answer` (`join` | `decline`), their answer to one.
 *
 * Only through the person's own personal workspace, as its owner: an invitation
 * is theirs to answer, never a shared workspace's or a group chat's. The list
 * names workspaces by handle, name, role and who invited them (as the
 * invitation email does; SUPA-202), never anybody else in them. A slug they hold no invitation to is `{ ok: false }` in one set of
 * words whether or not it exists.
 */
export async function gatewayWorkspacesInvitationsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const slug = body.slug === undefined ? null : stringField(body, "slug");
  const answer = body.answer === undefined ? null : body.answer === "join" || body.answer === "decline" ? body.answer : undefined;
  if (answer === undefined || (slug === null) !== (answer === null) || (slug !== null && slug.length > MAX_NAME_FIELD)) {
    return json({ invitations: null });
  }
  const cleared = await clear(ctx, body);
  if (cleared === null) return json({ invitations: null });
  const { entry } = cleared;
  if (entry.kind !== "personal" || entry.role !== "owner" || readsAsChat(entry.grantedNames) || audienceOfNames(entry.grantedNames) === "guest") {
    return json({ invitations: { ok: false, message: "Invitations are answered from the person's own workspace, by them." } });
  }
  if (slug === null) {
    const list = await ctx.runQuery(internal.functions.gatewayWorkspaces.myInvitations, { actorUserId: cleared.actorUserId });
    return json({ invitations: { ok: true, list } });
  }
  const answered = await ctx.runMutation(internal.functions.gatewayWorkspaces.answerInvitation, {
    actorUserId: cleared.actorUserId,
    actorClientId: cleared.clientId,
    slug,
    join: answer === "join",
  });
  if (answered === null) {
    return json({ invitations: { ok: false, message: "There is no invitation waiting for this person to that workspace." } });
  }
  return json({ invitations: { ok: true, answered: answer, workspace: answered } });
}
