/**
 * The people-group ops of `manage_members` (`manage` action `members`): a shared workspace's groups, for its owner,
 * from an agent (Agent parity, Tex Worker, 2026-12-06). A group is what a folder or note rule names (`@crew-leads`), so
 * it is an access control and every op is the owner's, as in the app (`apps/convex/functions/groups.ts`).
 *
 * op `groups` lists them and who each names (no email addresses, ever); `make_group` makes one from a label;
 * `group_add` and `group_remove` name a workspace member in one or take them out; `delete_group` deletes one. The
 * control plane clears every call against the live grant and runs the app's own handlers as the person
 * (`apps/convex/functions/lib/workspaces/groupOps.ts`). `toolManageMembers` has already refused a group chat and a change on an
 * untrusted turn before any of this runs.
 *
 * **A delete is read back first**, as a member's remove is: `delete_group` without `confirm` deletes nothing and answers
 * the one line to say back to the owner (which group, how many people it names, and that every folder or note shared
 * with it goes back to its owners) and a confirm code bound to this person, this workspace, that group and the hour.
 */

import { sha256Hex } from "../controlPlane.js";
import { toolError, toolText } from "./results.js";

export const GROUP_OPS = new Set(["groups", "make_group", "group_add", "group_remove", "delete_group"]);
const MAX_GROUP = 120;

/** `{ group, confirm? }` for a group op, or `{ error }`. `who` is parsed by the caller. */
export function parseGroupArgs(op, args) {
  if (op === "groups") return {};
  const group = typeof args.group === "string" ? args.group.trim() : "";
  if (!group || group.length > MAX_GROUP) {
    return { error: op === "make_group" ? "group is required: the new group's name, like leads." : "group is required: its name, as op groups lists it." };
  }
  if (op !== "delete_group") return { group };
  if (args.confirm !== undefined && (typeof args.confirm !== "string" || !/^[0-9a-f]{10}$/.test(args.confirm))) {
    return { error: "confirm is the code the first delete_group call answered, after the owner's confirming reply." };
  }
  return { group, ...(typeof args.confirm === "string" ? { confirm: args.confirm } : {}) };
}

const bare = (name) => String(name ?? "").trim().replace(/^@/, "").toLowerCase();

function memberWords(member) {
  const name = typeof member.name === "string" && member.name !== "" ? `"${member.name}"` : null;
  const handle = member.handle ? `@${member.handle}` : null;
  const who = name && handle ? `${name} (${handle})` : (name ?? handle ?? "someone with no handle");
  return member.live === false ? `${who}, who has left the workspace and reaches nothing` : who;
}

/** "the 3 folders or notes shared with it", or "nothing shared with it yet"; null when the count is not known. */
function sharedWords(count) {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return null;
  if (count === 0) return "nothing shared with it yet";
  return count === 1 ? "the 1 folder or note shared with it" : `the ${count} folders or notes shared with it`;
}

function groupsText(groups) {
  if (groups.length === 0) return "This workspace has no people groups yet. op make_group makes one.";
  return [
    `${groups.length} ${groups.length === 1 ? "group" : "groups"} here (a folder or note shared with one reaches the people it names):`,
    ...groups.map((g) => {
      const shared = typeof g.shared === "number" ? ` (${g.shared === 1 ? "1 folder or note" : `${g.shared} folders or notes`} shared with it)` : "";
      return `- @${g.name}${shared}: ${g.members.length === 0 ? "nobody yet" : g.members.map(memberWords).join(", ")}`;
    }),
  ].join("\n");
}

async function deleteCode(session, groupName, hoursAgo = 0) {
  const hour = Math.floor(Date.now() / 3_600_000) - hoursAgo;
  const key = [session?.workspaceId ?? "", session?.actorUserId ?? "", groupName, hour].join("\n");
  return (await sha256Hex(`manage_members.delete_group\n${key}`)).slice(0, 10);
}

function changeText(answer) {
  switch (answer.done) {
    case "made":
      return `${answer.group} is made, with nobody in it yet. Add people with group_add; share a folder or note with it by its name.`;
    case "added": {
      // Billy's privacy condition (2026-12-06): an add widens access at once and a remove can't un-show what was
      // opened, so the answer names the person, the group and how much they can now open, for the owner to see.
      const shared = sharedWords(answer.shared);
      const opens = shared === null ? "what is shared with it" : shared === "nothing shared with it yet" ? "what is shared with it (nothing yet)" : shared;
      return `${answer.who} is in ${answer.group} now, and can open ${opens}. Tell the owner so, in those words; group_remove undoes it.`;
    }
    case "removed":
      return `${answer.who} is out of ${answer.group}: what is shared only with the group is closed to them now.`;
    case "deleted":
      return `${answer.group} is deleted and its name is free. Folders and notes shared with it now reach only their owners until someone shares them again.`;
    default:
      return "Done.";
  }
}

/** One group op, with `calls.members` the control plane's members route. `asked` is `{ op, group?, who?, confirm? }`. */
export async function toolManageGroups(calls, asked, session, refusedWith) {
  if (asked.op === "groups" || asked.op === "delete_group") {
    const listed = await calls.members({ op: "groups" });
    if (listed === null || listed.ok !== true) return refusedWith(listed);
    const groups = Array.isArray(listed.groups) ? listed.groups : [];
    if (asked.op === "groups") return { ...toolText(groupsText(groups)), structuredContent: { groups } };

    const wanted = bare(asked.group);
    const workspace = typeof session?.workspaceSlug === "string" ? session.workspaceSlug : null;
    const group = groups.find((g) => g.name === wanted || g.label === wanted);
    // Nothing the list shows by that name: the control plane is not asked, so no delete ever skips the read-back.
    if (group === undefined) return toolError(`There is no group called ${asked.group} here. op groups lists them.`);
    const fresh = await deleteCode(session, group.name);
    if (asked.confirm === undefined) {
      const people = group.members.length;
      const shared = sharedWords(group.shared);
      const goesBack =
        shared === null
          ? "every folder or note shared with it goes back to its owners"
          : shared === "nothing shared with it yet"
            ? "nothing is shared with it"
            : `${shared} go${group.shared === 1 ? "es" : ""} back to ${group.shared === 1 ? "its owner" : "their owners"}`;
      return {
        ...toolText(
          `Not deleted yet. Say back to the owner, in one line: delete @${group.name}${workspace ? ` from @${workspace}` : ""}? ` +
            `It names ${people} ${people === 1 ? "person" : "people"}, and ${goesBack}. ` +
            `Only after they confirm in this chat, call delete_group again with confirm: "${fresh}". If they don't confirm, delete nothing.`,
        ),
        structuredContent: { confirm: fresh, group: `@${group.name}`, people, ...(typeof group.shared === "number" ? { shared: group.shared } : {}) },
      };
    }
    if (asked.confirm !== fresh && asked.confirm !== (await deleteCode(session, group.name, 1))) {
      return toolError("That confirm code isn't for this group in this workspace, or it has expired: call delete_group without confirm, say it back to the owner, and use the new code.");
    }
    // The very group the owner confirmed, as the list showed it.
    asked = { op: "delete_group", group: group.name };
  }

  const { confirm: _confirm, ...request } = asked;
  const answer = await calls.members(request);
  if (answer === null || answer.ok !== true) return refusedWith(answer);
  return { ...toolText(changeText(answer)), ...(typeof answer.shared === "number" ? { structuredContent: { shared: answer.shared } } : {}) };
}
