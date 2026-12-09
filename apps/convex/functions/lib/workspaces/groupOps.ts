/**
 * A shared workspace's people groups, as its owner manages them through an agent: which groups there are and who is
 * in each, making one, naming a member in one or taking them out, and deleting one (Agent parity, Tex Worker,
 * 2026-12-06; `docs/decisions/gateway-protocol/workspace-setup.md`). The groups a folder or note rule points at
 * (`groups.ts`): a group is an access control, so every op here is the owner's, as it is in the app.
 *
 * Every change runs the app's own handler (`createGroupAs`, `addGroupMemberAs`, `removeGroupMemberAs`,
 * `deleteGroupAs`) as the person the route read off a live grant, so the owner check, the name rules, the hand-off to
 * a workspace object and the audit row are the app's, with the agent's client named in the row. A group is named the
 * way the app shows it, `@<slug>-<label>`, or by its label alone; a person by @handle or email, as the members list
 * shows them. Email addresses never come back from here.
 *
 * Not Convex functions of their own: nothing new goes in Convex outside sign-in
 * (`apps/convex/scope.json`), so the ops ride the members route's existing `gatewayMembers.list` and
 * `gatewayMembers.change`, over rows Convex already holds. The caller has already checked the owner (`owned`).
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { groupLabelOf } from "../names";
import {
  MAX_GROUPS_PER_WORKSPACE,
  MAX_MEMBERS_PER_GROUP,
  addGroupMemberAs,
  createGroupAs,
  deleteGroupAs,
  removeGroupMemberAs,
  resolveGroupMembers,
} from "../../groups";
import { matches, peopleOf, refuse, whoOf } from "../../gatewayMembers";

/** Words for the app handlers' bare codes, so a refusal reads as a sentence. */
const CODE_WORDS: Record<string, string> = {
  NAME_TAKEN: "That group name is already taken. Pick another.",
  TOO_MANY_GROUPS: `This workspace already has ${MAX_GROUPS_PER_WORKSPACE} groups, the most it can hold.`,
  TOO_MANY_GROUP_MEMBERS: `That group already names ${MAX_MEMBERS_PER_GROUP} people, the most one can.`,
  NOT_A_MEMBER: "Only someone already in this workspace can be put in one of its groups: invite them first.",
  GROUP_NOT_FOUND: "There is no group by that name here. op groups lists them.",
};

/** An app handler's plain `Error`, as a refusal with words; anything else as it was. */
function worded(error: unknown): unknown {
  if (error instanceof Error && Object.prototype.hasOwnProperty.call(CODE_WORDS, error.message)) {
    return refuse(error.message, CODE_WORDS[error.message]);
  }
  // The name rules (`describeRejection`) already answer in a sentence.
  if (error instanceof Error && /^Names |^That name /.test(error.message)) return refuse("BAD_NAME", error.message);
  return error;
}

async function groupsOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceGroups">[]> {
  const rows = await ctx.db
    .query("workspaceGroups")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(MAX_GROUPS_PER_WORKSPACE);
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/** The group `raw` names, by its full name (with or without the @) or its label; a refusal for none. */
async function groupNamed(ctx: QueryCtx, workspaceId: Id<"workspaces">, raw: string): Promise<Doc<"workspaceGroups">> {
  const workspace = await ctx.db.get(workspaceId);
  const wanted = raw.trim().replace(/^@/, "").toLowerCase();
  const found = (await groupsOf(ctx, workspaceId)).find(
    (group) => group.name === wanted || (workspace !== null && groupLabelOf(workspace.slug, group.name) === wanted),
  );
  if (found === undefined) throw refuse("GROUP_NOT_FOUND", `There is no group called ${raw.trim()} here. op groups lists them.`);
  return found;
}

/** The most share rows counted for one group; past it the count reads as at least this many. */
export const MAX_SHARED_COUNTED = 1000;

/** How many folders and notes are shared with the group by name (a folder counts once, with what is under it). */
async function sharedWith(ctx: QueryCtx, workspaceId: Id<"workspaces">, groupId: Id<"workspaceGroups">): Promise<number> {
  const rows = await ctx.db
    .query("nodeAccess")
    .withIndex("by_workspace_group", (q) => q.eq("workspaceId", workspaceId).eq("granteeGroupId", groupId))
    .take(MAX_SHARED_COUNTED);
  return new Set(rows.map((row) => String(row.nodeId))).size;
}

/** The workspace's groups, who each names and how much is shared with each, for its owner. No email addresses. */
export async function listGroupsForOwner(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const workspace = await ctx.db.get(workspaceId);
  const people = new Map((await peopleOf(ctx, workspaceId)).map((person) => [String(person.userId), person]));
  const groups = [];
  for (const group of await groupsOf(ctx, workspaceId)) {
    const live = new Set((await resolveGroupMembers(ctx, workspaceId, group._id)).map(String));
    const named = await ctx.db
      .query("workspaceGroupMembers")
      .withIndex("by_group", (q) => q.eq("groupId", group._id))
      .take(MAX_MEMBERS_PER_GROUP);
    const members = [];
    for (const row of named) {
      const person = people.get(String(row.userId));
      const user = person === undefined ? await ctx.db.get(row.userId) : null;
      const name = person?.name ?? (typeof user?.name === "string" && user.name !== "" ? user.name : undefined);
      members.push({
        ...(person?.handle === undefined ? {} : { handle: person.handle }),
        ...(name === undefined ? {} : { name }),
        live: live.has(String(row.userId)),
      });
    }
    groups.push({
      name: group.name,
      label: workspace === null ? group.name : groupLabelOf(workspace.slug, group.name),
      members,
      shared: await sharedWith(ctx, workspaceId, group._id),
    });
  }
  return { groups };
}

export type GroupOp = "make_group" | "group_add" | "group_remove" | "delete_group";
export const GROUP_CHANGE_OPS: ReadonlySet<string> = new Set(["make_group", "group_add", "group_remove", "delete_group"]);

/**
 * One change, as the owner: `make_group` (group is the label), `group_add` and `group_remove` (group, who), or
 * `delete_group` (group). The gateway reads a delete back to the owner before it calls this (`tools/groups.js`).
 * An add answers how many folders and notes the person can now open through the group (`shared`), so the owner sees
 * the widening at once (Billy's privacy condition, 2026-12-06).
 */
export async function changeGroupAsOwner(
  ctx: MutationCtx,
  args: { actorUserId: Id<"users">; actorClientId: string; workspaceId: Id<"workspaces">; op: GroupOp; group?: string; who?: string },
): Promise<{ done: string; group: string; who?: string; shared?: number }> {
  const { actorUserId, actorClientId, workspaceId, op } = args;
  const acting = { actorClientId };
  const asked = (args.group ?? "").trim();
  if (asked === "") throw refuse("BAD_GROUP", "Say which group: its name, as op groups lists it.");
  try {
    if (op === "make_group") {
      const made = await createGroupAs(ctx, actorUserId, { workspaceId, label: asked.replace(/^@/, "") }, acting);
      return { done: "made", group: `@${made.name}` };
    }
    const group = await groupNamed(ctx, workspaceId, asked);
    if (op === "delete_group") {
      await deleteGroupAs(ctx, actorUserId, { workspaceId, groupId: group._id }, acting);
      return { done: "deleted", group: `@${group.name}` };
    }
    if (args.who === undefined) throw refuse("BAD_WHO", "Say who: their @handle or email, as the members list shows them.");
    const who = whoOf(args.who);
    const person = (await peopleOf(ctx, workspaceId)).find((row) => matches(row, who));
    const shownWho = person?.handle !== undefined ? `@${person.handle}` : args.who.trim();
    if (op === "group_add") {
      if (person === undefined) throw refuse("NOT_A_MEMBER", CODE_WORDS.NOT_A_MEMBER);
      await addGroupMemberAs(ctx, actorUserId, { workspaceId, groupId: group._id, userId: person.userId }, acting);
      return { done: "added", group: `@${group.name}`, who: shownWho, shared: await sharedWith(ctx, workspaceId, group._id) };
    }
    // Someone who left the workspace may still be named: their row reaches nothing, and is taken out all the same.
    const userId = person?.userId ?? (await namedNonMember(ctx, group._id, who));
    const row =
      userId === null
        ? null
        : await ctx.db
            .query("workspaceGroupMembers")
            .withIndex("by_group_user", (q) => q.eq("groupId", group._id).eq("userId", userId))
            .unique();
    if (userId === null || row === null) throw refuse("NOT_IN_GROUP", `${shownWho} is not in @${group.name}. op groups shows who is.`);
    await removeGroupMemberAs(ctx, actorUserId, { workspaceId, groupId: group._id, userId }, acting);
    return { done: "removed", group: `@${group.name}`, who: shownWho };
  } catch (error) {
    throw worded(error);
  }
}

/** A person the group still names who has left the workspace, by email; null for none. */
async function namedNonMember(ctx: QueryCtx, groupId: Id<"workspaceGroups">, who: { kind: "email" | "name"; value: string }): Promise<Id<"users"> | null> {
  if (who.kind !== "email") return null;
  const named = await ctx.db
    .query("workspaceGroupMembers")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .take(MAX_MEMBERS_PER_GROUP);
  for (const row of named) {
    const user = await ctx.db.get(row.userId);
    if (typeof user?.email === "string" && user.email.toLowerCase() === who.value) return row.userId;
  }
  return null;
}
