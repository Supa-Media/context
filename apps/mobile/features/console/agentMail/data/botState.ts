/**
 * How each bot on the page is doing (SUPA-292): whether it is at work, its one word when it is paused, stopped or
 * offline, and the model it is on. It comes with the names in a read (`live/wire.ts`) and, as it changes, in a live
 * frame (`store.ts` `hear`), so nothing here asks for anything. It is never in the saved copy of the page: a dot from
 * yesterday would say something nobody knows today.
 *
 * What a sign says ends by itself (`until`), on this page's own clock: a runner that went quiet leaves no dot behind.
 * No React but the one hook, so its rules are tested without a screen.
 */

import { useSyncExternalStore } from "react";
import type { BotSign } from "@context/shared/src/botSign.cjs";
import { shownSides } from "./names";
import type { MailParty } from "./types";
import { messageTime } from "./words";

const held = new Map<string, BotSign>();
const listeners = new Set<() => void>();
let version = 0;
let place: string | null = null;
let lapse: ReturnType<typeof setTimeout> | null = null;

const said = () => {
  version += 1;
  for (const listener of listeners) listener();
};
/** The next moment something held stops being true: the page draws again then. */
function wait(now: number): void {
  if (lapse !== null) clearTimeout(lapse);
  lapse = null;
  if (listeners.size === 0) return;
  const ends = [...held.values()].flatMap((each) => [each.until, each.retryAt, ...(each.work ?? []).map((one) => one.until)]).filter((at): at is number => at !== undefined && at > now);
  if (ends.length === 0) return;
  // A timer longer than this many milliseconds would go off at once.
  lapse = setTimeout(() => (said(), wait(Date.now())), Math.min(Math.min(...ends) - now + 50, 2 ** 31 - 1));
}

/** What a read or a frame said of one bot, under every id it goes by here. Null: this reader is told nothing of it. */
export function learnBot(ids: readonly string[], sign: BotSign | null): void {
  let fresh = false;
  for (const id of ids) {
    const was = held.get(id) ?? null;
    if (JSON.stringify(was) === JSON.stringify(sign)) continue;
    fresh = true;
    if (sign === null) held.delete(id);
    else held.set(id, sign);
  }
  if (!fresh) return;
  said();
  wait(Date.now());
}

/** Two workspaces can each have a bot of one name, so another one's bots are forgotten. */
export function botsIn(workspace: string): void {
  if (place === workspace) return;
  place = workspace;
  if (held.size === 0) return;
  held.clear();
  // Called as the page is drawn, which draws it whole anyway.
  version += 1;
}

/** What is still true of a sign at `now`. */
export function signAt(sign: BotSign, now: number): BotSign {
  const over = sign.until !== undefined && sign.until <= now;
  const { word, why, until, work, first, retryAt, ...rest } = sign;
  const on = work?.filter((each) => each.until > now) ?? [];
  // Its first choice is tried again from then on, and what it was on is the backup it had.
  const back = first !== undefined && retryAt !== undefined && retryAt <= now;
  return {
    ...rest,
    running: sign.running && !over,
    ...(over || word === undefined ? {} : { word, ...(why === undefined ? {} : { why }) }),
    ...(over || until === undefined ? {} : { until }),
    ...(back ? { model: first, backup: sign.model ?? null } : { ...(first === undefined ? {} : { first }), ...(retryAt === undefined ? {} : { retryAt }) }),
    ...(on.length === 0 ? {} : { work: on }),
  };
}

/** How a bot is doing now, or undefined where nothing is known: a person, an app, or a bot this reader is not told of. */
export function botStateOf(party: Pick<MailParty, "id">, now = Date.now()): BotSign | undefined {
  const sign = held.get(party.id);
  return sign === undefined ? undefined : signAt(sign, now);
}

/** Draws again as any bot's state changes, or stops being true. */
export function useBotStates(): number {
  return useSyncExternalStore(listen, () => version, () => version);
}
function listen(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) wait(Date.now());
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) wait(Date.now());
  };
}

export const WORDS = { paused: "Paused", stopped: "Stopped", offline: "Offline" } as const;

const at = (ms: number, now: number) => {
  const date = new Date(ms);
  // A day's budget ends at midnight in New York, so elsewhere it is said by the clock there.
  return ms > now && date.getHours() === 0 && date.getMinutes() === 0 ? "midnight" : messageTime(date.toISOString(), now);
};

/** Its word, and for its own person why: "Paused, out of budget until midnight". Null while nothing is wrong. */
export function troubleOf(sign: BotSign | undefined, now = Date.now()): string | null {
  if (sign?.word === undefined) return null;
  const { why } = sign;
  const until = why?.until === undefined || why.until <= now ? null : at(why.until, now);
  const since = why?.since === undefined ? null : at(why.since, now);
  const reason =
    why === undefined || why.kind === "card" ? null
    : why.kind === "budget" ? `out of budget${until === null ? "" : ` until ${until}`}`
    : why.kind === "limit" ? `its plan is used up${until === null ? "" : ` until ${until}`}`
    : why.kind === "stopped" ? `its last run failed${until === null ? "" : `, tries again at ${until}`}`
    : why.kind === "sign-in" ? "it has no sign-in"
    : why.kind === "access" ? "it can’t reach this workspace"
    : why.kind === "failing" ? `its last ${why.count ?? 3} runs failed`
    : why.kind === "stuck" ? `mail has waited${since === null ? "" : ` since ${since}`}`
    : `last checked in ${since ?? "a while ago"}`;
  return [WORDS[sign.word], reason].filter(Boolean).join(", ");
}

/** What its details say it is doing. Null for one that runs elsewhere and is well: its check-ins say more there. */
export function statusWords(sign: BotSign | undefined, now = Date.now()): string | null {
  return troubleOf(sign, now) ?? (sign?.running === true ? "Working" : sign?.here === true ? "Free" : null);
}

/** "Tries Opus 5.6 again after 2:10 PM", while a bot is on its backup. */
export const triesAgain = (sign: BotSign | undefined, now = Date.now()): string | null =>
  sign?.first === undefined || sign.retryAt === undefined ? null : `Tries ${sign.first} again after ${at(sign.retryAt, now)}`;

/** The one side a chat's sign is about: a chat with several shows none. */
export const signedSide = (parties: readonly MailParty[]): MailParty | null => {
  const sides = shownSides(parties);
  return sides.length === 1 ? sides[0]! : null;
};

/** What is wrong with the bot a chat is with, in words for a hover and a screen reader; null where nothing is. */
export function troubleWords(parties: readonly MailParty[], now = Date.now()): string | null {
  const side = signedSide(parties);
  return side === null ? null : troubleOf(botStateOf(side, now), now);
}
