/**
 * The bot card's Cloudflare run lines that `manage set_area { bot }` sets (`tools/notes/botSettings.js`): `batch_minutes`
 * (how long its mail waits so a burst is one run), `helper_limit` (concurrent helpers), `warm_minutes` (how long its box stays running after a run) and `environment` (which of its person's environments a run gets,
 * `botEnvironment.cjs`), and `computer` (for a bot that runs on a lent computer, which one: `any` or a machine's id).
 * Only the bot's own person sets them; the caller checks that. `runs_on` itself is a card line written like any other.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";

/** The run line keys `bot` asks to change. */
export const RUN_LINE_KEYS = Object.freeze(["batch_minutes", "helper_limit", "warm_minutes", "environment", "computer"]);

/** `{lines: [[key, value]], words}` for the card and the answer, or `{error}`; null for a cleared line. */
export function runLines(bot) {
  const lines = [];
  const words = [];
  if (bot.batch_minutes !== undefined) {
    const minutes = bot.batch_minutes === null ? null : botRunner.batchMinutesOf(bot.batch_minutes);
    if (bot.batch_minutes !== null && minutes === null) return { error: "invalid: bot.batch_minutes is a whole number of minutes from 1 to 30, or null for the default of 15. Pass one, then try again." };
    lines.push(["batch_minutes", minutes === null ? null : String(minutes)]);
    words.push(`mail batched every ${minutes ?? botRunner.DEFAULT_BATCH_MINUTES} min`);
  }
  if (bot.helper_limit !== undefined) {
    const limit = typeof bot.helper_limit === "number" ? botRunner.helperLimitOf(bot.helper_limit) : null;
    if (bot.helper_limit !== null && limit === null) return { error: `invalid: bot.helper_limit must be a whole number from 1 to ${botRunner.MAX_HELPER_LIMIT}, or null to restore the default of ${botRunner.DEFAULT_HELPER_LIMIT}.` };
    lines.push(["helper_limit", limit === null ? null : String(limit)]);
    words.push(`concurrent helper limit set to ${limit ?? botRunner.DEFAULT_HELPER_LIMIT}`);
  }
  if (bot.warm_minutes !== undefined) {
    const minutes = bot.warm_minutes === null ? null : botRunner.warmMinutesOf(bot.warm_minutes);
    if (bot.warm_minutes !== null && minutes === null) return { error: `invalid: bot.warm_minutes is a whole number of minutes from 0 to ${botRunner.MAX_WARM_MINUTES}, or null for the default, 0 (off). Pass one, then try again.` };
    lines.push(["warm_minutes", minutes === null ? null : String(minutes)]);
    words.push(minutes ? `box kept warm ${minutes} min after a run` : "box not kept warm");
  }
  if (bot.environment !== undefined) {
    const picked = botEnvironment.cardEnvironment({ environment: bot.environment });
    const name = typeof bot.environment === "string" || bot.environment === null ? picked : { error: "invalid" };
    if (name !== null && typeof name !== "string") {
      return { error: "invalid: bot.environment is the name of one of your environments (bots/<you>/environments/<name>.md), or <owner>/<name> for a colleague's here: lower-case letters, digits and dashes; null for none. Pass one, then try again." };
    }
    lines.push(["environment", name]);
    words.push(name === null ? "no environment" : `environment ${name}`);
  }
  if (bot.computer !== undefined) {
    // "any" or one machine's id; never a word that is no id, which would read as no computer at all.
    const named = bot.computer === null || bot.computer === "" ? null : typeof bot.computer === "string" ? botRunner.computerOf(bot.computer) : null;
    if (bot.computer !== null && bot.computer !== "" && named === null) {
      return { error: "invalid: bot.computer is \"any\" or one computer's id (letters, digits, - and _, up to 64); null to clear it. Pass one, then try again." };
    }
    lines.push(["computer", named]);
    words.push(named === null || named === botRunner.ANY_COMPUTER ? "any of its owner's computers that admits it" : `computer ${named}`);
  }
  return { lines, words };
}

/** Whether `bot` asks to change a run line. */
export const asksRunLines = (bot) => RUN_LINE_KEYS.some((key) => bot[key] !== undefined);
