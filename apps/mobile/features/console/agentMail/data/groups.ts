/**
 * Group chats of people and bots (SUPA-292; `apps/mcp/src/tools/notes/mailBotGroup.js` keeps them): the key one goes by
 * until its first message makes it, what one nobody named is called, and who can be picked into one.
 */

import { canBeWritten, membersKnown, shownName } from "./names";
import type { MailParty } from "./types";

/** The fewest a group is started with, and the most it holds, the reader counted (`apps/mcp/src/mail/botGroups.js`). */
export const GROUP_LEAST = 3;
export const GROUP_MOST = 12;
/** The longest name one takes. */
export const GROUP_NAME_MOST = 80;

/** The one line where a group is made or somebody is added: who can read it, as it is and not as its members suggest. */
export const TEAM_READS = "Anyone on the team can read this chat.";

/** A group that is picked and has no message yet. `name` is "" where nobody gave it one. */
export interface NewGroup {
  name: string;
  with: MailParty[];
}

const KEY = "new:group:";
/** The chat key it goes by until then. It carries the whole group, so a first message kept on the device still says whom it is to. */
export const groupKey = ({ name, with: parties }: NewGroup): string => KEY + JSON.stringify({ name: name.trim(), with: parties.map(({ id, name: called, seat, kind }) => ({ id, name: called, seat, kind })) });

export function newGroupOf(chat: string): NewGroup | null {
  if (!chat.startsWith(KEY)) return null;
  try {
    const held = JSON.parse(chat.slice(KEY.length)) as NewGroup;
    return typeof held.name === "string" && Array.isArray(held.with) ? held : null;
  } catch {
    return null;
  }
}

/** What a group is called where nobody names it, the same as the server calls it: "Marlow, Quill and @pike". */
export function nameFrom(parties: readonly MailParty[]): string {
  const names = parties.map((each) => (each.kind === "person" ? each.name : shownName(each)));
  const all = names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  if (all.length <= GROUP_NAME_MOST) return all;
  let kept = names.length - 1;
  const cut = () => `${names.slice(0, kept).join(", ")} and ${names.length - kept} more`;
  while (kept > 1 && cut().length > GROUP_NAME_MOST) kept -= 1;
  return cut().slice(0, GROUP_NAME_MOST);
}

/** The name a chat's title is drawn with before any read has said it. */
export const newGroupName = (chat: string): string | null => {
  const group = newGroupOf(chat);
  return group === null ? null : group.name || nameFrom(group.with);
};

const holds = (party: MailParty, words: string) => words === "" || [party.name, party.seat, shownName(party)].some((each) => each.toLowerCase().includes(words));

/**
 * Who can be picked, in the two parts the list is drawn in: who the search found, and the workspace's people it does not
 * list because they hold no position and have no mail yet. `inIt` are those already in the group.
 */
export function pickable({ found, words, yours, inIt, me }: { found: readonly MailParty[]; words: string; yours: ReadonlySet<string>; inIt: readonly MailParty[]; me: string }): { yours: MailParty[]; others: MailParty[] } {
  const there = new Set(inIt.flatMap((each) => [each.id, each.name]));
  const mine = `@${me.replace(/^@/, "")}`;
  const listed = found.filter((each) => canBeWritten(each) && each.name !== mine && !there.has(each.id) && !(each.kind === "person" && there.has(each.name)));
  const named = new Set(listed.map((each) => each.name));
  const rest = membersKnown().filter((each) => each.name !== mine && !named.has(each.name) && !there.has(each.name) && holds(each, words.toLowerCase()));
  const all = [...listed, ...rest];
  return { yours: all.filter((each) => yours.has(each.id)), others: all.filter((each) => !yours.has(each.id)) };
}
