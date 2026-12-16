/**
 * `manage_members` (`manage` action `members`): a shared workspace's members, for its owner, from an agent (Agent
 * parity, Tex Worker, 2026-12-06). op `list` says who is in it and who is invited; `set_role` makes a member an editor
 * or a member; `remove` takes someone out; `cancel_invite` takes a pending invitation back. Making or stepping down a
 * co-owner and handing the workspace over stay in the Context app: each asks the owner's email code.
 *
 * The gateway decides nothing about who may: the control plane clears the call against the live grant and runs the
 * app's own handlers as the person (`apps/convex/functions/gatewayMembers.ts`). What is refused here, before anything
 * is asked:
 * - **Group chats** (`context_texts_group`): who is in a workspace, with their email addresses, is the owner's to read
 *   in their own chat with Tex, and a change is theirs to ask for there.
 * - **A change on an untrusted turn**: when this turn's egress ledger is marked untrusted (it read a page or an email's
 *   words), set_role, remove and cancel_invite are refused, so injected words cannot take someone out or change what
 *   they may do; list still answers. The app is unaffected: a person's press is not a model turn.
 *
 * Billy's privacy review (2026-12-06, for Sayo) added two rules, both kept here:
 * - **A remove is read back first.** `remove` without `confirm` removes nobody: it answers the one line to say back to the
 *   owner (who, by name and @handle, and from which workspace) and a confirm code. Only a second call with that code,
 *   after the owner's confirming reply in the same chat, removes them. The code is bound to this person, this workspace,
 *   this member and the hour, so a remove cannot skip the read-back.
 * - **Email addresses stay out unless asked.** `list` shows names, @handles and roles; a member's email comes back only
 *   with `emails: true`, for an owner who asked for them, and never in a group chat, which is refused outright.
 *
 * set_role and cancel_invite run on the owner's own words with no extra yes: no email is sent, and each is undone the
 * way it was made.
 *
 * The workspace's people groups are managed here too (ops groups, make_group, group_add, group_remove, delete_group;
 * `tools/groups.js`), under the same two refusals; a delete is read back the way a remove is.
 */

import { sha256Hex } from "../controlPlane.js";
import { toolError, toolText } from "./results.js";
import { GROUP_OPS, parseGroupArgs, toolManageGroups } from "./groups.js";

const GROUP_CHAT_CLIENT = "context_texts_group";
const OPS = new Set(["list", "set_role", "remove", "cancel_invite"]);
const MAX_WHO = 320;
const UNAVAILABLE = "managing members is not available on this deployment.";
const NOT_CLEARED = "that cannot be done from this connection: it needs write access, in a shared workspace this connection reaches.";
const NOT_FROM_GROUP =
  "A workspace's members and groups are managed by its owner in their own chat with Tex, not a group chat: ask them to text Tex directly, or use the Context app → Settings → People & sharing → Members.";
const UNTRUSTED_TURN =
  "This turn read something untrusted, so it can't change who is in a workspace or its groups. Ask again in a new turn that hasn't, or use the Context app → Settings → People & sharing → Members.";

/** The arguments as `{ op, who?, role?, group? }`, or `{ error }` with a sentence saying what is wrong. */
function parseArgs(args) {
  const op = args?.op;
  if (!OPS.has(op) && !GROUP_OPS.has(op)) {
    return { error: "op must be list, set_role, remove or cancel_invite, or for people groups groups, make_group, group_add, group_remove or delete_group." };
  }
  if (op === "list") return { op, emails: args.emails === true };
  if (GROUP_OPS.has(op)) {
    const parsed = parseGroupArgs(op, args);
    if (parsed.error || (op !== "group_add" && op !== "group_remove")) return parsed.error ? parsed : { op, ...parsed };
  }
  const who = typeof args.who === "string" ? args.who.trim() : "";
  if (!who || who.length > MAX_WHO) return { error: "who is required: their @handle or email address, as op list shows them." };
  if (GROUP_OPS.has(op)) return { op, group: args.group.trim(), who };
  if (op === "remove") {
    if (args.confirm !== undefined && (typeof args.confirm !== "string" || !/^[0-9a-f]{10}$/.test(args.confirm))) {
      return { error: "confirm is the code the first remove call answered, after the owner's confirming reply." };
    }
    return { op, who, ...(typeof args.confirm === "string" ? { confirm: args.confirm } : {}) };
  }
  if (op !== "set_role") return { op, who };
  if (args.role !== "editor" && args.role !== "member") {
    return { error: "role is editor or member. Co-owners are made in the Context app → Settings → People & sharing → Members." };
  }
  return { op, who, role: args.role };
}

const roleWords = (role) => (role === "owner" ? "an owner" : role === "editor" ? "an editor" : "a member");

function personLine(person, emails) {
  const name = typeof person.name === "string" && person.name !== "" ? JSON.stringify(person.name) : null;
  const ids = [person.handle ? `@${person.handle}` : null, emails ? (person.email ?? null) : null].filter(Boolean).join(", ");
  const role = person.owner ? "the owner" : person.role === "owner" ? "a co-owner" : roleWords(person.role);
  return `- ${[name, ids].filter(Boolean).join(" ")}: ${role}${person.you ? " (this is the person)" : ""}${person.userId ? ` · account ID ${person.userId}` : ""}`;
}

function listText(people, invitations, emails) {
  const lines = [`${people.length} ${people.length === 1 ? "person is" : "people are"} in this workspace:`, ...people.map((p) => personLine(p, emails))];
  lines.push(
    invitations.length === 0
      ? "No invitations are waiting."
      : `Invited, not joined yet:\n${invitations.map((row) => `- ${row.invitee} as ${roleWords(row.role)}`).join("\n")}`,
  );
  if (!emails) lines.push("Email addresses are left out: pass emails: true only when the owner asks for them, and don't repeat them otherwise.");
  return lines.join("\n");
}

/** A person as the list shows them, without their email unless `emails`. */
const shownPerson = (person, emails) => {
  const { email, ...rest } = person ?? {};
  return emails && email !== undefined ? { ...rest, email } : rest;
};

/** `who` as an @handle or a lowercased email, for matching a list row. */
function matchesWho(person, who) {
  const wanted = who.trim().toLowerCase();
  if (wanted.includes("@") && !wanted.startsWith("@")) return typeof person.email === "string" && person.email.toLowerCase() === wanted;
  return typeof person.handle === "string" && person.handle.toLowerCase() === wanted.replace(/^@/, "");
}

/** The confirm code for removing `person` from this workspace as this person, in the hour `hoursAgo` back. */
async function confirmCode(session, person, hoursAgo = 0) {
  const hour = Math.floor(Date.now() / 3_600_000) - hoursAgo;
  const key = [session?.workspaceId ?? "", session?.actorUserId ?? "", person.handle ?? "", person.email ?? "", hour].join("\n");
  return (await sha256Hex(`manage_members.remove\n${key}`)).slice(0, 10);
}

/** "Sam Lee" (@sam), or the best name the list has for them. */
function readBackName(person) {
  const name = typeof person.name === "string" && person.name !== "" ? `"${person.name}"` : null;
  const handle = person.handle ? `@${person.handle}` : null;
  if (name && handle) return `${name} (${handle})`;
  return name ?? handle ?? person.email ?? "them";
}

function changeText(answer) {
  switch (answer.done) {
    case "role":
      return `${answer.who} is now ${roleWords(answer.role)} here.`;
    case "unchanged":
      return `${answer.who} was already ${roleWords(answer.role)} here; nothing changed.`;
    case "removed":
      return `${answer.who} is no longer in this workspace: they can't open it, and the AI clients they connected lose it now. To bring them back, invite them again.`;
    case "cancelled":
      return `The invitation to ${answer.who} is taken back: its link no longer works.`;
    default:
      return "Done.";
  }
}

/** `toolManageMembers(store, args, session)`. `session` is the routed caller's (`tools/session.js`), for the checks above. */
export async function toolManageMembers(store, args = {}, session = null) {
  const calls = store?.workspaceSetup;
  if (!calls?.members) return toolError(UNAVAILABLE);
  if (session?.actorClientId === GROUP_CHAT_CLIENT) return toolError(NOT_FROM_GROUP);
  const asked = parseArgs(args ?? {});
  if (asked.error) return toolError(asked.error);
  // Before the control plane is asked, so an injected turn changes nobody. A missing ledger is trusted.
  if (asked.op !== "list" && asked.op !== "groups" && session?.egress?.ledger?.untrusted === true) return toolError(UNTRUSTED_TURN);

  let removing = null;
  const refusedWith = (answer) => toolError(typeof answer?.message === "string" && answer.message !== "" ? answer.message : NOT_CLEARED);
  if (GROUP_OPS.has(asked.op)) return await toolManageGroups(calls, asked, session, refusedWith);

  if (asked.op === "list" || asked.op === "remove") {
    const listed = await calls.members({ op: "list" });
    if (listed === null || listed.ok !== true) return refusedWith(listed);
    const people = Array.isArray(listed.people) ? listed.people : [];
    const invitations = Array.isArray(listed.invitations) ? listed.invitations : [];
    if (asked.op === "list") {
      return {
        ...toolText(listText(people, invitations, asked.emails)),
        structuredContent: { people: people.map((p) => shownPerson(p, asked.emails)), invitations },
      };
    }
    const person = people.find((p) => matchesWho(p, asked.who));
    // Nobody the list shows by that name: nothing is asked of the control plane, so no remove ever skips the read-back.
    if (person === undefined) return toolError(`${asked.who} is not in this workspace. op list shows who is.`);
    // An owner or co-owner: the control plane refuses it in its own words, and removes nobody.
    if (person.role !== "owner") {
      const fresh = await confirmCode(session, person);
      if (asked.confirm === undefined) {
        const where = typeof session?.workspaceSlug === "string" ? `@${session.workspaceSlug}` : "this workspace";
        return {
          ...toolText(
            `Not removed yet. Say back to the owner, in one line: remove ${readBackName(person)} from ${where}? ` +
              `Only after they confirm in this chat, call remove again with confirm: "${fresh}". If they don't confirm, remove nobody.`,
          ),
          structuredContent: { confirm: fresh, who: shownPerson(person, false), workspace: where },
        };
      }
      if (asked.confirm !== fresh && asked.confirm !== (await confirmCode(session, person, 1))) {
        return toolError("That confirm code isn't for this person in this workspace, or it has expired: call remove without confirm, say it back to the owner, and use the new code.");
      }
    }
    removing = person;
  }

  const { emails: _emails, confirm: _confirm, ...request } = asked;
  // A remove names the very member the owner confirmed, as the list showed them, never the string the call carried.
  if (removing !== null) request.who = removing.handle ? `@${removing.handle}` : removing.email;
  const answer = await calls.members(request);
  if (answer === null || answer.ok !== true) return refusedWith(answer);
  return toolText(changeText(answer));
}
