/**
 * One conversation per group of mailboxes (Dev2, 2026-11-28): "if 2 mailboxes frequently contact each other, they
 * should just have 1 card on the left", and "it's not just pairs": an area, a bot, or a person each has a mailbox, and
 * the mail between the same ones is one conversation, whichever of their mail folders each line was written in.
 * Grok Bot's note to Pipeline (`bots/grok-bot/mail/pipeline.md`) and Pipeline's to Grok Bot
 * (`bots/pipeline/mail/grok-bot.md`) are one card. Pure: no React, no storage. The notes stay where they are.
 *
 * Who a mail folder's note is between: the folder's own mailbox (the bot or the area), the sender it is named for,
 * and any other agent that wrote in it. A person writing in another's mail (an owner looking in) does not make it a
 * different conversation. Mail at the foot of an ordinary note is that note's own, and stays one card per note.
 */

import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { cardSlug } from "../files/folderPage/areas/seat";
import { isMe, isPersonName, nameOf, sideName, type Conversation } from "./model";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The mailboxes a conversation's note is between, as card slugs, its own mailbox first; null for an ordinary note. */
export function mailboxesOf(conversation: Pick<Conversation, "path" | "place" | "joined">): string[] | null {
  const place = conversation.place;
  if (place.kind === "note") return null;
  const own = place.kind === "bot" ? place.bot : cardSlug(leaf(place.area));
  const named = cardSlug(withoutTextExtension(leaf(conversation.path)));
  const boxes = [own, named];
  for (const name of conversation.joined) if (!isPersonName(name)) boxes.push(cardSlug(name));
  return [...new Set(boxes.filter((box) => box !== ""))];
}

/** "Grok Bot ↔ Pipeline", "You ↔ Finance", "Architect, Pipeline and Grok Bot". */
export function mailboxTitle(boxes: readonly string[], names: ReadonlyMap<string, string>, me: string | undefined): string {
  const words = boxes.map((box) => sideName(names.get(box) ?? box, me));
  if (words.length === 2) return `${words[0]} ↔ ${words[1]}`;
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The note a person writes in when they start a line here: their own note in it, else the one with the newest mail. */
function homeOf(notes: readonly Conversation[], me: string | undefined): Conversation {
  const mine = notes.find((note) => me !== undefined && isMe(withoutTextExtension(leaf(note.path)), me));
  return mine ?? notes[0]!;
}

/**
 * The page's conversations: the notes between the same mailboxes as one, newest first. A gathered conversation takes
 * its newest note's last line, the newest open ask, every sender and app, and the sum of the messages and threads.
 */
export function gatherMailboxes(conversations: readonly Conversation[], me: string | undefined): Conversation[] {
  const newest = [...conversations].sort((a, b) => (b.last?.at ?? "").localeCompare(a.last?.at ?? "") || a.path.localeCompare(b.path));
  const byKey = new Map<string, { boxes: string[]; notes: Conversation[] }>();
  const order: string[] = [];
  for (const each of newest) {
    const boxes = mailboxesOf(each);
    const key = boxes === null ? `note:${each.path}` : `boxes:${[...boxes].sort().join("+")}`;
    const found = byKey.get(key);
    if (found !== undefined) found.notes.push(each);
    else {
      byKey.set(key, { boxes: boxes ?? [], notes: [each] });
      order.push(key);
    }
  }
  return order.map((key) => {
    const { boxes, notes } = byKey.get(key)!;
    if (notes.length === 1 && boxes.length <= 2) return { ...notes[0]!, paths: [notes[0]!.path] };
    const home = homeOf(notes, me);
    const names = new Map<string, string>();
    for (const note of notes) for (const name of note.joined) names.set(cardSlug(name), name);
    const joined = [...new Set(notes.flatMap((note) => note.joined))];
    const apps = Object.assign({}, ...[...notes].reverse().map((note) => note.apps ?? {})) as Record<string, string>;
    const waiting = notes.map((note) => (note.waiting && note.waitingOn !== null ? note : null)).find((note) => note !== null) ?? null;
    // The card's mailboxes in a steady order: the reader's first when they are one, then by name.
    const ordered = [...boxes].sort((a, b) => Number(isMe(b, me)) - Number(isMe(a, me)) || nameOf(a).localeCompare(nameOf(b)));
    return {
      ...home,
      paths: [home.path, ...notes.filter((note) => note !== home).map((note) => note.path)],
      title: mailboxTitle(ordered, names, me),
      other: mailboxTitle(
        ordered.filter((box) => !isMe(box, me)),
        names,
        me,
      ).replace(" ↔ ", " and "),
      joined,
      apps,
      count: notes.reduce((sum, note) => sum + note.count, 0),
      threads: notes.reduce((sum, note) => sum + (note.threads ?? 0), 0),
      last: notes[0]!.last,
      fresh: notes.some((note) => note.fresh),
      waiting: waiting?.waiting ?? null,
      waitingOn: waiting?.waitingOn ?? null,
    };
  });
}
