/**
 * Who a group is made of, and changing it: members added or taken out, and its name (`mail/botGroups.js`;
 * `docs/decisions/note-mail-groups.md`; Seyi, 2026-12-24: "easily create groups").
 *
 * People as well as bots are members, so a name is settled by the workspace object, which knows both
 * (`workspaceStore/mailRows/who.js`). Where the mail rows are off only bots can be, by their cards, as before.
 *
 * Whoever is in a group may add someone, take someone out or rename it. Members say who a line reaches and whose Inbox
 * the group sits in. They never say who may read it: that is the note's own access.
 */

import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { GROUP_MAX, GROUP_NAME_MAX, groupMember, groupMembersOf, groupNameOf, isGroupNote, isPersonMember, regrouped, sameGroupName } from "../../mail/botGroups.js";
import { readerOf } from "../../mail/rowsRead.js";
import { objectReader } from "../../store/objectLookup.js";
import { mailRowsOn } from "../../workspaceStore/mailRows/switch.js";
import { toolError, toolText } from "../results.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";

const { cardByMailName } = botFolders;

/**
 * Each of `names` as a member: `[{ asked, member, shown }]`, `member` null for anybody who can't be one. A person the
 * object has not met yet is asked of the control plane once. `cards()` are the bots' own, for where the object can't say.
 */
export async function membersAsked(store, names, cards) {
  const reader = mailRowsOn(store.env) ? objectReader(store.objectReading ?? {}) : null;
  if (reader !== null && typeof reader.client.mailRows?.who === "function") {
    const ask = async (more = {}) => {
      const answer = await reader.client.mailRows.who({ names, ...more, ...readerOf(store.actor, reader.workspaceId), ...reader.judged }).catch(() => null);
      return answer?.served === true && Array.isArray(answer.who) && !reader.settledBehind(answer) ? answer.who : null;
    };
    const who = await ask();
    if (who !== null) {
      const strangers = who.filter((each) => each.member === null).map((each) => groupMember(each.asked)).filter((each) => each !== null && isPersonMember(each));
      const resolved = strangers.length === 0 ? [] : ((await store.objectComments?.accountsOf?.(strangers)) ?? []);
      return resolved.length === 0 ? who : ((await ask({ resolved })) ?? who);
    }
  }
  const held = await cards();
  return names.map((asked) => {
    const member = groupMember(asked);
    const known = member !== null && !isPersonMember(member) && cardByMailName(held, member) !== null;
    return { asked, member: known ? member : null, shown: known ? member : null };
  });
}

/** The group the caller can see that goes by `name` now, `{ path, members }`, or null; null too where the rows are off. */
export async function groupCalled(store, name) {
  const reader = mailRowsOn(store.env) ? objectReader(store.objectReading ?? {}) : null;
  if (reader === null || typeof reader.client.mailRows?.who !== "function") return null;
  const answer = await reader.client.mailRows.who({ names: [], called: name, ...readerOf(store.actor, reader.workspaceId), ...reader.judged }).catch(() => null);
  return answer?.served === true && !reader.settledBehind(answer) ? (answer.group ?? null) : null;
}

/** The refusal for a name another group goes by. */
export const nameTaken = (name, { path, members }) => `refused: a group named "${name}" is already ${members.join(", ")}. Write in ${path} if you are one of them, or name this group something else`;

/** The refusal for names that can't be in a group, or null when each can. */
export function strangersIn(who) {
  const strangers = who.filter((each) => each.member === null).map((each) => String(each.asked));
  if (strangers.length === 0) return null;
  return `refused: ${strangers.join(", ")} ${strangers.length === 1 ? "is no bot" : "are no bots"} with a card here and nobody in this workspace. Members are bots' mail names and people's @handles`;
}

/** Whether this call changes a group and sends nothing in it. */
export const isGroupChange = (args) => {
  const request = args?.mail;
  return typeof args?.path === "string" && isGroupNote(args.path.trim()) && request !== null && typeof request === "object" && request.text === undefined && [request.group, request.add, request.remove].some((each) => each !== undefined);
};

const listOf = (value) => (value === undefined ? [] : Array.isArray(value) && value.length <= GROUP_MAX && value.every((each) => typeof each === "string") ? value : null);

/** `write mail` with `{ group?, add?, remove? }` at a group's note, from `speakers`, the names its caller goes by. */
export async function changeGroup(store, scope, rules, overrides, args, { speakers, cards }) {
  const { group, add: adding, remove: removing } = args.mail;
  const add = listOf(adding);
  const remove = listOf(removing);
  if (add === null || remove === null) return toolError(`mail.add and mail.remove are lists of at most ${GROUP_MAX} names: bots' mail names and people's @handles`);
  const asked = group === undefined ? null : typeof group === "string" ? group.trim().replace(/\s+/g, " ") : "";
  if (asked === "") return toolError("refused: a group needs a name");
  if (asked !== null && asked.length > GROUP_NAME_MAX) return toolError(`refused: a group's name is at most ${GROUP_NAME_MAX} characters`);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await toolReadNote(store, scope, rules, overrides, args.path);
    if (read?.isError) return read;
    const { fields, body } = parseRead(read) ?? {};
    const now = groupMembersOf(body ?? "");
    if (!fields?.etag || now.length === 0) return toolError("refused: this note names no group's members");
    if (!speakers.some((each) => now.includes(each))) return toolError(`refused: you are not in this group (${now.join(", ")}), and only its members change it`);
    const who = add.length === 0 ? [] : await membersAsked(store, add, cards);
    const strangers = strangersIn(who);
    if (strangers !== null) return toolError(strangers);
    // Someone who has left the workspace, or a bot whose card is gone, can still be taken out: by the name the note has.
    const named = remove.some((each) => !now.includes(groupMember(each))) ? await membersAsked(store, remove, cards) : [];
    const leaving = remove.map((each, index) => (now.includes(groupMember(each)) ? groupMember(each) : (named[index]?.member ?? null)));
    const out = new Set(leaving);
    const missing = remove.filter((_, index) => !now.includes(leaving[index]));
    if (missing.length > 0) return toolError(`refused: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not in this group (${now.join(", ")})`);
    const members = [...new Set([...now, ...who.map((each) => each.member)])].filter((each) => !out.has(each)).sort();
    if (members.length < 2) return toolError("refused: a group needs someone else in it");
    if (members.length > GROUP_MAX) return toolError(`refused: a group has at most ${GROUP_MAX} members`);
    const was = groupNameOf(body);
    const other = asked === null || (was !== null && sameGroupName(was, asked)) ? null : await groupCalled(store, asked);
    if (other !== null && other.path !== fields.path) return toolError(nameTaken(asked, other));
    const name = asked ?? was ?? "Group";
    const next = regrouped(body, { name, members });
    if (next === null) return toolError("refused: this note names no group's members");
    const said = `mail: the group ${name} is ${members.join(", ")}, in ${fields.path}`;
    if (next === body) return toolText(said);
    const written = await toolWriteNote(store, scope, rules, overrides, { path: fields.path, content: next, expected_etag: fields.etag, summary: `changed the group ${name}` }, { mailOwn: true });
    if (written?.isError && attempt === 0 && /^conflict:/.test(written.content?.[0]?.text ?? "")) continue;
    return written?.isError ? written : toolText(`${written.content[0].text}\n${said}`);
  }
  return toolError("conflict: the group kept changing; try again");
}
