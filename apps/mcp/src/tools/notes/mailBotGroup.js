/**
 * Mail between three or more in `write mail` (`mail/botGroups.js`; Dev2, 2026-12-16): a named group note,
 * `inbox/mail/groups/<group-name>.md`, its id and members in its front matter.
 *
 * - `path: "inbox/mail/groups"` with `group: "<name>"` and `members: [<everyone else>]`: starts the group (or writes in
 *   it, when a group of that name already has exactly those members) and sends the line there. A bot names a group
 *   before its first line; two in all is a pair note (`mailBotPair.js`).
 * - `path: "inbox/mail/groups/<name>.md"`: a member's line in that group. A bound bot that is no member is refused, and
 *   told how to start a group of its own.
 * - The same path with `group`, `add` or `remove` and no text: its name or members changed (`mailGroupMembers.js`).
 *
 * People are members too, by their `@handle`, and start one (Seyi, 2026-12-24: "easily create groups"). A group a
 * person starts is open to the whole team, as they chose, and one nobody named is called by who is in it. A group a bot
 * starts keeps the tier its members' cards give it. A person writes in a group note as in any note.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { GROUP_FOLDER, GROUP_MAX, GROUP_MIN, GROUP_NAME_MAX, groupId, groupMember, groupMembers, groupMembersOf, groupNameFrom, groupNameOf, groupNoteText, groupPath, groupSlug, losesLetters, sameGroupName, isGroupNote, isPersonMember } from "../../mail/botGroups.js";
import { addressable } from "../../mail/addressable.js";
import { boundBotsOf } from "../../mail/boundBot.js";
import { mailRowsOn } from "../../workspaceStore/mailRows/switch.js";
import { botCards, speakerOf, speakersOf } from "./botCards.js";
import { senderOf } from "./mailBotPair.js";
import { changeGroup, groupCalled, isGroupChange, membersAsked, nameTaken, strangersIn } from "./mailGroupMembers.js";
import { isPersonConnection } from "./mailPerson.js";
import { listed } from "./mailRoleTo.js";
import { SETTLES } from "./moreLines.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { effectiveVisibility } from "../../privacy/engine.js";
import { ASKS_PERSON, fourMessagesOn } from "./fourMessages.js";
import { toolError, toolText } from "../results.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";

const { cardByMailName } = botFolders;
const FOLDER = /^inbox\/mail\/groups\/?$/;
const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");
const START = 'start a group: path "inbox/mail/groups", group "<what it is for>", members ["<bot>", "<bot>"]';
/** How many notes of one name are looked at for a free one. */
const SAME_NAME = 20;

/** The text of a group note as it is now (its facts may not have landed yet), or null if unread. */
async function textAt(store, scope, rules, overrides, path) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  return read?.isError ? null : (parseRead(read)?.body ?? "");
}

/** The person this connection speaks for, by their handle, or null: a bot, a helper, a job or Tex. */
async function personOf(store) {
  if (!mailRowsOn(store.env) || store.actor?.helper || !isPersonConnection(store, { bots: await boundBotsOf(store), helper: null })) return null;
  const handle = speakerOf(store).toLowerCase();
  return isPersonMember(handle) ? handle : null;
}

/** Makes the group note; null when made (or made meanwhile with the same members), else the refusal's text. */
async function makeGroupNote(store, scope, rules, overrides, { path, name, members, open }, cards) {
  let access = {};
  if (open) access = scope === "private" ? { visibility: "team", confirm_team_publish: true } : {};
  else if (effectiveVisibility(path, rules, overrides) === "team") {
    for (const card of cards) {
      const seen = await toolReadNote(store, scope, rules, overrides, card);
      if (seen?.isError || /^visibility: (\S+)$/m.exec(textOf(seen))?.[1] !== "team") access = { visibility: "private" };
    }
  }
  const written = await toolWriteNote(store, scope, rules, overrides, { path, content: groupNoteText({ id: groupId(), name, members }), summary: `started the group ${name}`, ...access }, { mailOwn: true, mustCreate: true });
  if (!written?.isError) return null;
  const again = await textAt(store, scope, rules, overrides, path);
  return again !== null && groupMembersOf(again).join(",") === members.join(",") ? null : textOf(written);
}

/** The new group `args` asks for, made or found: `{path, sender, members, name, started}` or `{error}`. */
async function startGroup(store, scope, rules, overrides, request, { sender, person }) {
  const said = typeof request.group === "string" ? request.group.trim().replace(/\s+/g, " ") : "";
  // Only a person's group may go unnamed: a bot says what one is for (Dev2, 2026-12-16).
  if (said === "" && person === null) return { error: `refused: name the group before its first line: group "<what it is for>" with members, path "inbox/mail/groups"` };
  if (said.length > GROUP_NAME_MAX) return { error: `refused: a group's name is at most ${GROUP_NAME_MAX} characters` };
  // A bot reads a group by its note's name; a person's may be all in another alphabet, and its note is then plain "group".
  if (said !== "" && person === null && groupSlug(said) === null) return { error: "refused: the group's name needs letters or digits" };
  const others = (Array.isArray(request.members) ? request.members : []).filter((each) => groupMember(each) !== sender);
  if (others.length > GROUP_MAX) return { error: `refused: a group has at most ${GROUP_MAX} members` };
  let cards = null;
  const cardsHere = async () => (cards ??= await botCards(listed(store)).catch(() => []));
  const who = others.length === 0 ? [] : await membersAsked(store, others, cardsHere);
  const strangers = strangersIn(who);
  if (strangers !== null) return { error: strangers };
  const members = groupMembers([...who.map((each) => each.member), sender]);
  if (members.length < GROUP_MIN) return { error: 'refused: two in all is a pair, not a group: path "inbox/mail/direct" with to the other bot' };
  if (members.length > GROUP_MAX) return { error: `refused: a group has at most ${GROUP_MAX} members` };
  const name = said !== "" ? said : groupNameFrom([...new Map(who.filter((each) => each.member !== sender).map((each) => [each.member, each.shown])).values()]);
  // A renamed group keeps its note, so the name is looked for among what groups are called now, and then among notes.
  const other = said === "" ? null : await groupCalled(store, said);
  if (other !== null) return other.members.join(",") === members.join(",") ? { path: other.path, sender, members, name, started: false } : { error: nameTaken(said, other) };
  const slug = groupSlug(name) ?? "group";
  for (let nth = 1; nth <= SAME_NAME; nth += 1) {
    const path = groupPath(nth === 1 ? slug : `${slug}-${nth}`);
    const held = await toolReadNote(store, scope, rules, overrides, path);
    if (!held?.isError) {
      const text = parseRead(held)?.body ?? "";
      const now = groupMembersOf(text);
      const called = groupNameOf(text) ?? "";
      if (now.join(",") === members.join(",") && (!losesLetters(said) || sameGroupName(called, said))) return { path, sender, members, name, started: false };
      // Someone picked this name, and a group has it. A name nobody picked, or one its group has since left, moves on.
      if (said !== "" && sameGroupName(called, said)) return { error: nameTaken(slug, { path, members: now }) };
      continue;
    }
    if (!/not found/i.test(textOf(held))) return { error: textOf(held) };
    const theirs = person !== null ? [] : members.map((each) => cardByMailName(cards ?? [], each)?.path).filter((each) => typeof each === "string");
    const made = await makeGroupNote(store, scope, rules, overrides, { path, name, members, open: person !== null }, theirs);
    return made ? { error: made } : { path, sender, members, name, started: true };
  }
  return { error: `refused: a group named "${slug}" is already here. Name this group something else` };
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
  const bot = await senderOf(store, request, mailboxName);
  const person = bot === null && request.as === undefined ? await personOf(store) : null;
  if (starting) {
    if (bot === null && person === null) return { error: "a group is started by a person, or by a bound bot: pass as (the bot you write as), or bind this connection with manage area { bind_bot }" };
    return await startGroup(store, scope, rules, overrides, request, { sender: bot ?? person, person });
  }
  if (bot === null) return null;
  const members = groupMembersOf((await textAt(store, scope, rules, overrides, path)) ?? "");
  if (!members.includes(bot) && args[SETTLES] !== true) return { error: `refused: you (${bot}) are not in this group${members.length ? ` (${members.join(", ")})` : ""}. To bring bots together, ${START}` };
  return { path, sender: bot, members, started: false };
}

/** The names a call may change a group by: its bot's, else its person's own handles. */
async function speakersFor(store, request) {
  const bot = await senderOf(store, request, null);
  if (bot !== null) return [bot];
  return request.as === undefined && (await personOf(store)) !== null ? speakersOf(store) : [];
}

/** `write mail` for a group's line: sent through `send` (the ordinary mail path) in the group note, as whoever wrote it. */
export async function sendBotGroupMail(store, scope, rules, overrides, args, send) {
  if (isGroupChange(args)) return await changeGroup(store, scope, rules, overrides, args, { speakers: await speakersFor(store, args.mail), cards: () => botCards(listed(store)).catch(() => []) });
  const box = typeof args?.mailbox === "string" && typeof store.mail?.get === "function" ? await store.mail.get(args.mailbox).catch(() => null) : null;
  const target = await botGroupTarget(store, scope, rules, overrides, args, { mailboxName: box?.name ?? null });
  if (target === null) return null;
  if (target.error) return toolError(target.error);
  const asked = typeof args.mail.to === "string" && args.mail.to.trim() !== mail.EVERYONE ? args.mail.to : null;
  let to = asked === null ? mail.EVERYONE : memberNamed(target.members, asked);
  // Tex is no group member, but a line may name it once it has joined the note's mail, as in any note (SUPA-515).
  if (to === null && asked !== null && mail.mailName(asked) === "tex") {
    const events = mail.parseMail((await textAt(store, scope, rules, overrides, target.path)) ?? "").events;
    if (addressable(events).includes("tex")) to = "tex";
  }
  // An ask opened again goes back to whoever it was on, in the group or not.
  if (to === null && args[SETTLES] !== true) return toolError(`refused: "${args.mail.to}" is not in this group (${target.members.join(", ")}): send to "everyone" or one member`);
  const { group: _group, members: _members, ...request } = args.mail;
  const { mailbox: _old, ...rest } = args;
  // A mail line's `to` is a bot or a position. A line for a person goes to everyone, with their name in front: they
  // read the chat, and nothing is waiting on a delivery to them.
  const person = to !== null && isPersonMember(to) ? to : null;
  const four = fourMessagesOn(store.env);
  if (person !== null) {
    request.to = mail.EVERYONE;
    if (request.kind === "ask" && !four) delete request.kind;
    if (!four && typeof request.text === "string" && !request.text.toLowerCase().includes(person)) request.text = `${person} ${request.text}`;
  }
  const signed = isPersonMember(target.sender) ? {} : { as: target.sender };
  // Naming a person asks them: the line says whose answer it waits for, since their handle can't be its reader.
  const moved = { ...rest, ...(four && person !== null ? { [ASKS_PERSON]: person } : {}), path: target.path, mail: { ...request, ...(to === null || person !== null || request.to === undefined ? {} : { to }), ...signed }, ...(box?.path === target.path ? { mailbox: args.mailbox } : {}) };
  const result = await send(moved);
  if (result?.isError || args.path.trim() === target.path) return result;
  const said = target.started ? `mail: started the group ${target.name} (${target.members.join(", ")}) in ${target.path}` : `mail: kept in ${target.path}, the group's note`;
  return withActivityHint(toolText(`${result.content[0].text}\n${said}`), activityHintOf(result));
}

/** The member `name` is: as the group keeps it, or a person named without their `@`; null for nobody in it. */
export function memberNamed(members, name) {
  const each = groupMember(name);
  return each === null ? null : members.includes(each) ? each : members.includes(`@${each}`) ? `@${each}` : null;
}

export { GROUP_FOLDER };
