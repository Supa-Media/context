/** How the made-up bots are doing: most are well, and two have a problem. `every` gives one of each kind. */

import type { BotSign } from "@context/shared/src/botSign.cjs";
import { learnBot } from "../data/botState";

const HOUR = 60 * 60_000;
const well: BotSign = { here: true, running: false, model: "Opus 5.6", backup: "Luna 6" };

export function fakeBots({ every = false, now = Date.now() }: { every?: boolean; now?: number } = {}): Record<string, BotSign> {
  const midnight = new Date(new Date(now).setHours(24, 0, 0, 0)).getTime();
  // The next 11:10 PM, never the one just gone: past it the bot reads as back on its first model.
  const tonight = new Date(now).setHours(23, 10, 0, 0);
  const elevenTen = tonight > now ? tonight : new Date(tonight).setDate(new Date(tonight).getDate() + 1);
  const away = now + 13 * HOUR;
  const stopped: BotSign = { ...well, word: "stopped", why: { kind: "stopped", since: now, until: now + HOUR }, until: away };
  return {
    marlow: well,
    juniper: { here: true, running: false, model: "Sonnet 5.6", backup: null },
    quill: { here: true, running: true, until: away, model: "Luna 6", first: "Opus 5.6", backup: null, retryAt: elevenTen },
    tansy: { ...well, word: "paused", why: { kind: "budget", until: midnight }, until: midnight },
    bram: { ...well, model: "Haiku 5.5", word: "offline", why: { kind: "failing", since: now - HOUR, count: 3 }, until: away },
    odette: every ? stopped : { here: true, running: false, model: "Luna 6", backup: null },
    fennel: { here: false, running: false },
    ives: every ? { ...well, word: "paused", why: { kind: "card" } } : well,
    wren: every ? stopped : well,
    sorrel: well,
  };
}

/** Tells the page, as its first read would. */
export function learnFakeBots(signs: Record<string, BotSign>): void {
  for (const [id, sign] of Object.entries(signs)) learnBot([id], sign);
}
