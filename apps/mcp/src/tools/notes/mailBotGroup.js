/**
 * Mail between three or more bots in `write mail` (`mail/botGroups.js`; Dev2, 2026-12-16): a named group note,
 * `inbox/mail/groups/<group-name>.md`, its id and members in its front matter.
 *
 * - `path: "inbox/mail/groups"` with `group: "<name>"` and `members: [<other bots>]`: starts the group (or writes in it,
 *   when a group of that name already has exactly those members) and sends the line there. A group is named before its
 *   first line: members without a name are refused, and two bots in all is a pair note (`mailBotPair.js`).
 * - `path: "inbox/mail/groups/<name>.md"`: a member's line in that group. A bound bot that is no member is refused, and
 *   told how to start a group of its own.
 *
 * Only a bound bot starts a group or writes as a member; a person writes in a group note as in any note.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { GROUP_FOLDER, GROUP_MAX, GROUP_MIN, GROUP_NAME_MAX, groupId, groupMembers, groupMembersOf, groupNoteText, groupPath, groupSlug, isGroupNote } from "../../mail/botGroups.js";
import { botCards } from "./botCards.js";
import { senderOf } from "./mailBotPair.js";
import { SETTLES } from "./moreLines.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { effectiveVisibility } from "../../privacy/engine.js";
import { toolError, toolText } from "../results.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";

const { cardByMailName } = botFolders;
const FOLDER = /^inbox\/mail\/groups\/?$/;
const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");
const START = 'start a group: path "inbox/mail/groups", group "<what it is for>", members ["<bot>", "<bot>"]';

/** The members a group note names now, read from the note itself (its facts may not have landed yet); [] if unread. */
async function membersOf(store, scope, rules, overrides, path) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  if (read?.isError) return [];
  return groupMembersOf(parseRead(read)?.body ?? "");
}

/** Makes the group note; null when made (or made meanwhile with the same members), else the refusal's text. */
async function makeGroupNote(store, scope, rules, overrides, { path, name, members }, cards) {
  const folder = effectiveVisibility(path, rules, overrides);
  let narrow = false;
  if (folder === "team") {
    for (const card of cards) {
      const seen = await toolReadNote(store, scope, rules, overrides, card);
      if (seen?.isError || /^visibility: (\S+)$/m.exec(textOf(seen))?.[1] !== "team") narrow = true;
    }
  }
  const written = await toolWriteNote(store, scope, rules, overrides, { path, content: groupNoteText({ id: groupId(), name, members }), summary: `started the group ${name}`, ...(narrow ? { visibility: "private" } : {}) }, { mailOwn: true, mustCreate: true });
  if (!written?.isError) return null;
  const again = await membersOf(store, scope, rules, overrides, path);
  return again.join(",") === members.join(",") ? null : textOf(written);
}

/**
 * Where this call's line goes when it is group mail: `{path, sender, name?, started}`, `{error}`, or null to leave the
 * call as it is.
 */
export async function botGroupTarget(store, scope, rules, overrides, args, { mailboxName = null } = {}) {
  const request = args?.mail;
  if (!request || typeof request !== "object" || typeof args.path !== "string" || request.join !== undefined) return null;
  const path = args.path.trim();
  const starting = FOLDER.test(path) || request.members !== undefined || request.group !== undefined;
  if (!starting && !isGroupNote(path)) return null;
  const sender = await senderOf(store, request, mailboxName);
  if (sender === null) return starting ? { error: "a group is started by a bound bot: pass as (the bot you write as), or bind this connection with manage area { bind_bot }" } : null;
  const cards = await botCards(store).catch(() => []);
  if (!starting) {
    const members = await membersOf(store, scope, rules, overrides, path);
    if (!members.includes(sender) && args[SETTLES] !== true) return { error: `refused: you (${sender}) are not in this group${members.length ? ` (${members.join(", ")})` : ""}. To bring bots together, ${START}` };
    return { path, sender, members, started: false };
  }
  const name = typeof request.group === "string" ? request.group.trim().replace(/\s+/g, " ") : "";
  if (name === "") return { error: `refused: name the group before its first line: group "<what it is for>" with members, path "inbox/mail/groups"` };
  if (name.length > GROUP_NAME_MAX) return { error: `refused: a group's name is at most ${GROUP_NAME_MAX} characters` };
  const slug = groupSlug(name);
  if (slug === null) return { error: "refused: the group's name needs letters or digits" };
  const members = groupMembers([...(Array.isArray(request.members) ? request.members : []), sender]);
  if (members === null) return { error: "refused: members are bots' mail names (no people, roles or everyone)" };
  const strangers = members.filter((each) => cardByMailName(cards, each) === null);
  if (strangers.length) return { error: `refused: ${strangers.join(", ")} ${strangers.length === 1 ? "is no bot" : "are no bots"} with a card here` };
  if (members.length < GROUP_MIN) return { error: 'refused: two bots in all is a pair, not a group: path "inbox/mail/direct" with to the other bot' };
  if (members.length > GROUP_MAX) return { error: `refused: a group has at most ${GROUP_MAX} bots` };
  const target = groupPath(slug);
  const held = await toolReadNote(store, scope, rules, overrides, target);
  if (!held?.isError) {
    const now = groupMembersOf(parseRead(held)?.body ?? "");
    if (now.join(",") !== members.join(",")) return { error: `refused: a group named "${slug}" is already ${now.join(", ")}. Write in ${target} if you are one of them, or name this group something else` };
    return { path: target, sender, members, name, started: false };
  }
  if (!/not found/i.test(textOf(held))) return { error: textOf(held) };
  const made = await makeGroupNote(store, scope, rules, overrides, { path: target, name, members }, members.map((each) => cardByMailName(cards, each)?.path).filter((each) => typeof each === "string"));
  if (made) return { error: made };
  return { path: target, sender, members, name, started: true };
}

/** `write mail` for a group's line: sent through `send` (the ordinary mail path) in the group note, as its bot. */
export async function sendBotGroupMail(store, scope, rules, overrides, args, send) {
  const box = typeof args?.mailbox === "string" && typeof store.mail?.get === "function" ? await store.mail.get(args.mailbox).catch(() => null) : null;
  const target = await botGroupTarget(store, scope, rules, overrides, args, { mailboxName: box?.name ?? null });
  if (target === null) return null;
  if (target.error) return toolError(target.error);
  const to = typeof args.mail.to === "string" ? mail.mailName(args.mail.to) : mail.EVERYONE;
  // An ask opened again goes back to whoever it was on, in the group or not.
  if (to !== mail.EVERYONE && !target.members.includes(to) && args[SETTLES] !== true) return toolError(`refused: "${args.mail.to}" is not in this group (${target.members.join(", ")}): send to "everyone" or one member`);
  const { group: _group, members: _members, ...request } = args.mail;
  const { mailbox: _old, ...rest } = args;
  const moved = { ...rest, path: target.path, mail: { ...request, as: target.sender }, ...(box?.path === target.path ? { mailbox: args.mailbox } : {}) };
  const result = await send(moved);
  if (result?.isError || args.path.trim() === target.path) return result;
  const said = target.started ? `mail: started the group ${target.name} (${target.members.join(", ")}) in ${target.path}` : `mail: kept in ${target.path}, the group's note`;
  return withActivityHint(toolText(`${result.content[0].text}\n${said}`), activityHintOf(result));
}

export { GROUP_FOLDER };
