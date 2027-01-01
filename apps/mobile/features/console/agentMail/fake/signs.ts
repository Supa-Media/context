/** A made-up message to a bot, and what the bot is doing about it: one entry for each sign (`../data/signs.ts`). */

import type { BotSign } from "@context/shared/src/botSign.cjs";
import type { MessageRow } from "../data/types";
import { at, FAKE_NOW, FAKE_THREADS, type FakeThread } from "./mail";
import { ME } from "./people";

export interface FakeSign {
  /** When the bot read it; null, not yet. */
  read: string | null;
  sent?: string;
  bot: () => BotSign;
}
const HOUR = 60 * 60_000;
const THREAD = FAKE_THREADS[0]!.thread;
/** Its ends are by the browser's own clock, which the page's timers go by. */
const sign = (more: Partial<BotSign> = {}, how?: "quick" | "run" | "main" | "stopped", step?: string): BotSign => ({
  here: true,
  running: how !== undefined && how !== "stopped",
  model: "Opus 5.6",
  backup: null,
  ...more,
  ...(how === undefined ? {} : { work: [{ thread: THREAD, how, since: Date.parse(at(13, 36)), until: Date.now() + HOUR, ...(step === undefined ? {} : { step }) }] }),
});

export const FAKE_SIGNS: Readonly<Record<string, FakeSign>> = {
  sent: { read: null, sent: at(13, 38), bot: () => sign() },
  writing: { read: at(13, 36), bot: () => sign({}, "quick") },
  doing: { read: at(13, 36), bot: () => sign({}, "run", "Reading notes") },
  working: { read: at(13, 36), bot: () => sign({}, "main") },
  step: { read: at(13, 36), bot: () => sign({}, "main", "Pricing the oak edge at both yards, then checking when each can deliver it") },
  stopped: { read: at(13, 36), bot: () => sign({}, "stopped") },
  paused: { read: null, bot: () => sign({ word: "paused", why: { kind: "card" } }) },
  budget: { read: null, bot: () => sign({ word: "paused", until: Date.now() + HOUR, why: { kind: "budget", until: Date.now() + HOUR } }) },
  late: { read: null, sent: at(13, 5), bot: () => sign() },
};

/** The made-up mail's clock, running, so the time beside a sign counts. */
export function signClock(): () => number {
  const opened = Date.now();
  return () => FAKE_NOW + (Date.now() - opened);
}

/** The slipway thread, answered by the reader a few minutes ago. */
export function signThread({ read, sent = at(13, 35) }: FakeSign): FakeThread {
  const thread = FAKE_THREADS[0]!;
  const last: MessageRow = { message: "signs", at: sent, from: ME, to: "marlow", kind: "reply", text: "Larch with an oak edge. What would the oak cost from each yard?", reply_to: null, read_at: read };
  return { ...thread, waiting_on: "marlow", unread: false, due_at: null, messages: [...thread.messages, last] };
}

/** Marlow and Wren have each sent an update since they were asked, and no answer yet. */
export function progressThreads(): FakeThread[] {
  const asked = signThread({ read: at(13, 36), bot: () => sign() });
  const update: MessageRow = { message: "update", at: at(13, 37), from: "marlow", to: "everyone", kind: "ack", text: "Asking both yards now. I'll send the two prices here when I have them.", reply_to: null };
  return [{ ...asked, progress: true, messages: [...asked.messages, update] }, ...FAKE_THREADS.slice(1).map((each) => (each.waiting_on === "bram" ? { ...each, progress: true as const } : each.waiting_on === "wren" ? { ...each, progress: true as const, messages: [...each.messages, { ...update, message: "wren-update", at: at(12, 31), from: "wren", text: "Checking who has the late one first." }] } : each))];
}
