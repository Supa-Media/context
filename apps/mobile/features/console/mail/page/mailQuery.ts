/**
 * Agent Mail's search words (Dev2, 2026-11-28: "a way to quickly check and search for specific mail … see my poke bot
 * and check which mail its been sending out quickly"). `from:<name>` keeps what one mailbox sent, `to:<name>` what it
 * was sent, and the other words are looked for in the lines; the gateway reads the same words (`mailIndex.js`
 * `mailQueryOf`), so an agent searching mail writes them too. Pure: no React, no storage.
 */

import { isMe, nameOf, sideName, type Conversation } from "./model";

export interface MailQuery {
  /** The sender kept, lower-cased, or null. */
  readonly from: string | null;
  /** The addressee kept, lower-cased, or null. */
  readonly to: string | null;
  /** The other words, lower-cased and joined by one space. */
  readonly words: string;
}

/** A search's `from:` and `to:` (the last of each wins) and its other words, read as the gateway reads them. */
export function mailQueryOf(q: string): MailQuery {
  let from: string | null = null;
  let to: string | null = null;
  const rest: string[] = [];
  for (const part of q.trim().split(/\s+/)) {
    const tag = /^(from|to):(\S+)$/i.exec(part);
    if (tag === null) {
      if (part !== "") rest.push(part);
    } else if (tag[1]!.toLowerCase() === "from") from = tag[2]!.toLowerCase();
    else to = tag[2]!.toLowerCase();
  }
  return { from, to, words: rest.join(" ").toLowerCase() };
}

/** The search that shows one mailbox's mail: what it sent, or what it was sent. */
export function mailboxQuery(kind: "from" | "to", name: string): string {
  return `${kind}:${name} `;
}

/** Every sender in the reader's mail, by mail name, other than "everyone": the mailboxes a search can name. */
export function mailboxNames(conversations: readonly Pick<Conversation, "joined">[]): string[] {
  const names = new Set<string>();
  for (const each of conversations) for (const name of each.joined) if (name !== "everyone") names.add(name);
  return [...names].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
}

/** At most `MAX_SUGGESTED` mailboxes whose name holds the typed words, while the search names none; the reader last. */
export function suggestedMailboxes(q: string, names: readonly string[], me: string | undefined): string[] {
  const { from, to, words } = mailQueryOf(q);
  if (from !== null || to !== null || words === "") return [];
  const found = names.filter((name) => name.toLowerCase().includes(words) || nameOf(name).toLowerCase().includes(words));
  return found.sort((a, b) => Number(isMe(a, me)) - Number(isMe(b, me))).slice(0, MAX_SUGGESTED);
}

export const MAX_SUGGESTED = 4;

/** What a mailbox search shows, in words: "Mail Poke Bot sent", "Mail sent to Finance", or null for plain words. */
export function mailQueryTitle(query: MailQuery, me: string | undefined): string | null {
  const from = query.from === null ? null : sideName(query.from, me);
  const to = query.to === null ? null : sideName(query.to, me);
  const said = query.words === "" ? "" : ` saying "${query.words}"`;
  if (from !== null && to !== null) return `Mail ${from} sent to ${to}${said}`;
  if (from !== null) return `Mail ${from === "You" ? "you" : from} sent${said}`;
  if (to !== null) return `Mail sent to ${to === "You" ? "you" : to}${said}`;
  return null;
}
