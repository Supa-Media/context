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
 * Nothing here is held for a yes: no email is sent, and each change is undone the way it was made (a role set back, a
 * person invited again), like a move or a visibility change.
 */

import { toolError, toolText } from "./results.js";

const GROUP_CHAT_CLIENT = "context_texts_group";
const OPS = new Set(["list", "set_role", "remove", "cancel_invite"]);
const MAX_WHO = 320;
const UNAVAILABLE = "managing members is not available on this deployment.";
const NOT_CLEARED = "that cannot be done from this connection: it needs write access, in a shared workspace this connection reaches.";
const NOT_FROM_GROUP =
  "A workspace's members are managed by its owner in their own chat with Tex, not a group chat: ask them to text Tex directly, or use the Context app → Settings → People & sharing → Members.";
const UNTRUSTED_TURN =
  "This turn read something untrusted, so it can't change who is in a workspace. Ask again in a new turn that hasn't, or use the Context app → Settings → People & sharing → Members.";

/** The arguments as `{ op, who?, role? }`, or `{ error }` with a sentence saying what is wrong. */
function parseArgs(args) {
  const op = args?.op;
  if (!OPS.has(op)) return { error: "op must be list, set_role, remove or cancel_invite." };
  if (op === "list") return { op };
  const who = typeof args.who === "string" ? args.who.trim() : "";
  if (!who || who.length > MAX_WHO) return { error: "who is required: their @handle or email address, as op list shows them." };
  if (op !== "set_role") return { op, who };
  if (args.role !== "editor" && args.role !== "member") {
    return { error: "role is editor or member. Co-owners are made in the Context app → Settings → People & sharing → Members." };
  }
  return { op, who, role: args.role };
}

const roleWords = (role) => (role === "owner" ? "an owner" : role === "editor" ? "an editor" : "a member");

function personLine(person) {
  const name = typeof person.name === "string" && person.name !== "" ? JSON.stringify(person.name) : null;
  const ids = [person.handle ? `@${person.handle}` : null, person.email ?? null].filter(Boolean).join(", ");
  const role = person.owner ? "the owner" : person.role === "owner" ? "a co-owner" : roleWords(person.role);
  return `- ${[name, ids].filter(Boolean).join(" ")}: ${role}${person.you ? " (this is the person)" : ""}`;
}

function listText(answer) {
  const people = Array.isArray(answer.people) ? answer.people : [];
  const invitations = Array.isArray(answer.invitations) ? answer.invitations : [];
  const lines = [`${people.length} ${people.length === 1 ? "person is" : "people are"} in this workspace:`, ...people.map(personLine)];
  lines.push(
    invitations.length === 0
      ? "No invitations are waiting."
      : `Invited, not joined yet:\n${invitations.map((row) => `- ${row.invitee} as ${roleWords(row.role)}`).join("\n")}`,
  );
  return lines.join("\n");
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
  if (asked.op !== "list" && session?.egress?.ledger?.untrusted === true) return toolError(UNTRUSTED_TURN);

  const answer = await calls.members(asked);
  if (answer === null || answer.ok !== true) {
    return toolError(typeof answer?.message === "string" && answer.message !== "" ? answer.message : NOT_CLEARED);
  }
  if (asked.op === "list") return { ...toolText(listText(answer)), structuredContent: { people: answer.people, invitations: answer.invitations } };
  return toolText(changeText(answer));
}
