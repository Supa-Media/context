/**
 * A shared workspace's members, as its owner manages them through an agent:
 * who is in it and who is invited, a member's role between editor and member,
 * removing a member, and taking back a pending invitation (Agent parity,
 * Tex Worker, 2026-12-06; `docs/decisions/gateway-protocol/workspace-setup.md`).
 *
 * Every change runs the app's own handler (`lib/workspaces/members.ts`,
 * `lib/invitations/revoke.ts`) as the person the route read off a live grant,
 * so the owner check, the co-owner rules and the audit row are the app's,
 * with the agent's client named in the row. What stays in the app: making or
 * stepping down a co-owner, and handing the workspace over. Each asks the
 * owner's email code (`lib/workspaces/coOwners.ts`), which a text can't give,
 * so the person is told so in words before anything is read or written.
 *
 * A person is named the way the app's Members list shows them: by @handle or
 * by email. An invitation is named by what it was sent to.
 *
 * The workspace's people groups ride the same two functions (`what: "groups"`
 * on list, the group ops on change; `lib/workspaces/groupOps.ts`), because
 * nothing new goes in Convex outside sign-in and the groups already live here.
 */

import { ConvexError, v } from "convex/values";
import { normalizeEmail } from "@context/shared";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { personalWorkspaceOf } from "./lib/faces/people";
import { formatInvitee, parseInvitee } from "./lib/invitees";
import { isPending } from "./lib/invitations/forCaller";
import { MAX_INVITATIONS_RETURNED } from "./lib/invitations/invite";
import { withdrawInvitation } from "./lib/invitations/revoke";
import { MAX_MEMBERS_RETURNED } from "./lib/workspaces/constants";
import { primaryOwnerOf } from "./lib/workspaces/primaryOwner";
import { removeMemberAs, setMemberRoleAs } from "./lib/workspaces/members";
import { requireWorkspaceRole } from "./lib/workspaceAuth";
import { changeGroupAsOwner, listGroupsForOwner, type GroupOp } from "./lib/workspaces/groupOps";

/** The app path for what stays a person's own step, named in each refusal that sends them there. */
export const MEMBERS_APP_PATH = "Context app → Settings → People & sharing → Members";

const OWNERS_STAY_IN_APP =
  `is an owner of this workspace. Making or stepping down a co-owner, and handing the workspace over, ask the owner's ` +
  `email code, so they stay in the ${MEMBERS_APP_PATH}.`;

type Person = { userId: Id<"users">; role: string; isOwner: boolean; handle?: string; name?: string; email?: string };

/** The workspace's members, with the handle and email each is found by; oldest first, as the app lists them. */
export async function peopleOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Person[]> {
  const workspace = await ctx.db.get(workspaceId);
  const owner = workspace === null ? null : await primaryOwnerOf(ctx, workspace);
  const rows = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(MAX_MEMBERS_RETURNED);
  const people: Person[] = [];
  for (const row of rows.sort((a, b) => a.joinedAt - b.joinedAt)) {
    const user = await ctx.db.get(row.userId);
    const handle = (await personalWorkspaceOf(ctx, row.userId))?.slug;
    people.push({
      userId: row.userId,
      role: row.role,
      isOwner: row.userId === owner,
      ...(handle === undefined ? {} : { handle }),
      ...(typeof user?.name === "string" && user.name !== "" ? { name: user.name } : {}),
      ...(typeof user?.email === "string" && user.email !== "" ? { email: user.email } : {}),
    });
  }
  return people;
}

async function pendingOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceInvitations">[]> {
  const now = Date.now();
  const rows = await ctx.db
    .query("workspaceInvitations")
    .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "pending"))
    .take(MAX_INVITATIONS_RETURNED);
  return rows.filter((row) => isPending(row, now)).sort((a, b) => a.createdAt - b.createdAt);
}

export const refuse = (code: string, message: string) => new ConvexError({ code, message });

/** `who` as an email or a @handle, normalized the way invitations are; a refusal for anything else. */
export function whoOf(raw: string): { kind: "email" | "name"; value: string } {
  const parsed = parseInvitee(raw);
  if (!parsed.ok || (parsed.invitee.kind !== "email" && parsed.invitee.kind !== "name")) {
    throw refuse("BAD_WHO", "Name them by their @handle or their email address, as the members list shows them.");
  }
  return { kind: parsed.invitee.kind, value: parsed.invitee.value };
}

export function matches(person: Person, who: { kind: "email" | "name"; value: string }): boolean {
  if (who.kind === "name") return person.handle === who.value;
  return person.email !== undefined && normalizeEmail(person.email) === who.value;
}

const shown = (who: { kind: "email" | "name"; value: string }) => formatInvitee(who);

export const owned = async (ctx: QueryCtx, workspaceId: Id<"workspaces">, actorUserId: Id<"users">) => {
  const { workspace } = await requireWorkspaceRole(ctx, workspaceId, actorUserId, "owner");
  if (workspace.kind !== "shared") throw refuse("PERSONAL", "A personal workspace has only its owner in it.");
};

const listedPerson = v.object({
  userId: v.id("users"),
  handle: v.optional(v.string()),
  name: v.optional(v.string()),
  email: v.optional(v.string()),
  role: v.string(),
  owner: v.boolean(),
  you: v.boolean(),
});

const listedGroup = v.object({
  name: v.string(),
  label: v.string(),
  members: v.array(v.object({ handle: v.optional(v.string()), name: v.optional(v.string()), live: v.boolean() })),
  shared: v.number(),
});

/**
 * Who is in the workspace and who is invited, for its owner; with `what: "groups"`, its people groups instead, who
 * each names and how many folders and notes are shared with each (no email addresses).
 */
export const list = internalQuery({
  args: { actorUserId: v.id("users"), workspaceId: v.id("workspaces"), what: v.optional(v.literal("groups")) },
  returns: v.union(
    v.object({ people: v.array(listedPerson), invitations: v.array(v.object({ invitee: v.string(), role: v.string() })) }),
    v.object({ groups: v.array(listedGroup) }),
  ),
  handler: async (ctx, { actorUserId, workspaceId, what }) => {
    await owned(ctx, workspaceId, actorUserId);
    if (what === "groups") return await listGroupsForOwner(ctx, workspaceId);
    const people = (await peopleOf(ctx, workspaceId)).map(({ userId, isOwner, ...rest }) => ({
      ...rest,
      userId,
      owner: isOwner,
      you: userId === actorUserId,
    }));
    const invitations = (await pendingOf(ctx, workspaceId)).map((row) => ({
      invitee: formatInvitee({ kind: row.inviteeKind, value: row.invitee }),
      role: row.role,
    }));
    return { people, invitations };
  },
});

/**
 * One change, as the owner: `set_role` (editor or member), `remove`, or `cancel_invite`. The answer says what is
 * true now; a refusal is a `ConvexError` with words for the person.
 */
export const change = internalMutation({
  args: {
    actorUserId: v.id("users"),
    actorClientId: v.string(),
    workspaceId: v.id("workspaces"),
    op: v.union(
      v.literal("set_role"),
      v.literal("remove"),
      v.literal("cancel_invite"),
      v.literal("make_group"),
      v.literal("group_add"),
      v.literal("group_remove"),
      v.literal("delete_group"),
    ),
    who: v.optional(v.string()),
    role: v.optional(v.union(v.literal("editor"), v.literal("member"))),
    group: v.optional(v.string()),
  },
  returns: v.object({
    done: v.string(),
    who: v.optional(v.string()),
    role: v.optional(v.string()),
    group: v.optional(v.string()),
    shared: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    const { actorUserId, actorClientId, workspaceId, op } = args;
    await owned(ctx, workspaceId, actorUserId);
    if (op === "make_group" || op === "group_add" || op === "group_remove" || op === "delete_group") {
      return await changeGroupAsOwner(ctx, { actorUserId, actorClientId, workspaceId, op: op as GroupOp, group: args.group, who: args.who });
    }
    if (args.who === undefined) throw refuse("BAD_WHO", "Say who: their @handle or email, as op list shows them.");
    const who = whoOf(args.who);

    if (op === "cancel_invite") {
      const invitation = (await pendingOf(ctx, workspaceId)).find((row) => row.inviteeKind === who.kind && row.invitee === who.value);
      if (invitation === undefined) {
        throw refuse("NO_INVITATION", `No invitation to ${shown(who)} is waiting here. op list shows the ones that are.`);
      }
      await withdrawInvitation(ctx, actorUserId, invitation, { actorClientId });
      return { done: "cancelled", who: shown(who) };
    }

    const person = (await peopleOf(ctx, workspaceId)).find((row) => matches(row, who));
    if (person === undefined) throw refuse("NOT_A_MEMBER", `${shown(who)} is not in this workspace. op list shows who is.`);
    if (person.role === "owner") throw refuse("OWNER_IN_APP", `${shown(who)} ${OWNERS_STAY_IN_APP}`);

    if (op === "remove") {
      await removeMemberAs(ctx, actorUserId, { workspaceId, userId: person.userId }, { actorClientId });
      return { done: "removed", who: shown(who) };
    }
    if (args.role === undefined) throw refuse("NO_ROLE", "Say the role: editor or member.");
    if (person.role === args.role) return { done: "unchanged", who: shown(who), role: args.role };
    await setMemberRoleAs(ctx, actorUserId, { workspaceId, userId: person.userId, role: args.role }, { actorClientId });
    return { done: "role", who: shown(who), role: args.role };
  },
});
