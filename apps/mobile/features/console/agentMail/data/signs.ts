/**
 * What the page says under a message to a bot (SUPA-290): whether the bot has read it, and what the bot is doing about
 * it. Pure, so each rule has its own test. Every sign rests on something the server said, and one that would stop being
 * true by itself says when (`until`), so nothing is left saying "Working" for a run that died.
 */

import type { MailParty, MessageRow, PeopleMap } from "./types";
import { nameOf, messageTime } from "./words";

/** A thread a bot's run is on. `quick`: its answer is being written. `run`: started for this thread, until it answers. `main`: it holds the thread, answered or not. */
export interface BotWork {
  thread: string;
  how: "quick" | "run" | "main" | "stopped";
  /** Milliseconds, as is `until`: past it the entry says nothing. */
  since: number;
  until: number;
  /** The bot's own words for its step; only where this reader may read what it is about. */
  step?: string;
}
/** What is known of a bot now. Absent fields are not known, and nothing is said of them. */
export interface BotNow {
  /** Whether Context runs it: one run elsewhere never says when it is working. */
  here?: boolean;
  word?: "paused" | "offline";
  /** When what holds it up ends by itself. */
  retryAt?: number;
  work?: readonly BotWork[];
}

export interface ThreadSign {
  kind: "working" | "paused" | "stopped" | "late";
  words: string;
  /** The bot it is about. */
  party: MailParty;
  /** It needs somebody, so it has a pencil line under it; one that ends by itself has none. */
  marked: boolean;
}

/** Mail to a bot Context runs is fetched within a minute or two; one run elsewhere looks every quarter of an hour, and three missed looks is late. */
export const LATE_HERE_MS = 5 * 60_000;
export const LATE_ELSEWHERE_MS = 45 * 60_000;

const isBot = (id: string, people: PeopleMap): boolean => people[id]?.kind === "bot";

/** Under the reader's newest message to a bot: "Read 2:15 PM", or "Sent 2:14 PM" where it is known not to be read. Null leaves what the message says today. `talk` is oldest first. */
export function readWords(message: MessageRow, talk: readonly MessageRow[], { me, people, now, several }: { me: string; people: PeopleMap; now: number; several: boolean }): string | null {
  if (message.from !== me || message.read_at === undefined || !isBot(message.to, people)) return null;
  const newest = [...talk].reverse().find((each) => each.from === me && each.to === message.to);
  if (newest !== message) return null;
  if (message.read_at === null) return `Sent ${messageTime(message.at, now)}`;
  return `Read ${several ? `by ${nameOf(message.to, people)} ` : ""}${messageTime(message.read_at, now)}`;
}

/**
 * The one line at a thread's foot, and when to look again. `bots` are the thread's bots with what is known of each.
 * Work comes first, then what a run left undone, then what holds the bot up, then that nobody has fetched it.
 */
export function threadSign({ thread, closed, talk, me, bots, now }: { thread: string; closed: boolean; talk: readonly MessageRow[]; me: string; bots: readonly { party: MailParty; now: BotNow }[]; now: number }): { sign: ThreadSign | null; until: number | null } {
  const last = talk[talk.length - 1];
  if (closed || last === undefined) return { sign: null, until: null };
  let until: number | null = null;
  const again = (at: number) => (until = until === null ? at : Math.min(until, at));
  const of = bots.map((bot) => ({ ...bot, work: (bot.now.work ?? []).find((each) => each.thread === thread && each.until > now) }));

  for (const { party, work } of of) {
    if (work === undefined) continue;
    again(work.until);
    // Its answer ends what was only for the answer.
    if (work.how === "stopped" || (work.how !== "main" && last.from === party.id)) continue;
    return { sign: { kind: "working", words: work.how === "quick" ? "Writing" : (work.step ?? "Working"), party, marked: false }, until };
  }
  // The rest is about a message of the reader's nobody has answered, and only from the bot it was sent to.
  const asked = last.from === me && last.unsent === undefined ? of.find((each) => each.party.id === last.to) : undefined;
  if (asked === undefined) return { sign: null, until };
  const { party, work, now: bot } = asked;
  if (work?.how === "stopped" && work.since >= Date.parse(last.at)) return { sign: { kind: "stopped", words: "Stopped", party, marked: true }, until };
  if (bot.word === "paused") {
    const itself = bot.retryAt !== undefined && bot.retryAt > now;
    if (itself) again(bot.retryAt!);
    return { sign: { kind: "paused", words: "Paused", party, marked: !itself }, until };
  }
  if (last.read_at !== null || bot.here === undefined) return { sign: null, until };
  const due = Date.parse(last.at) + (bot.here ? LATE_HERE_MS : LATE_ELSEWHERE_MS);
  if (now >= due) return { sign: { kind: "late", words: "Not picked up yet", party, marked: true }, until };
  again(due);
  return { sign: null, until };
}
