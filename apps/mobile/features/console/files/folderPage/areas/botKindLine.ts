/**
 * The line under a bot's name in its panel: what it is and how Context reaches it (Dev, 2026-12-12: "cloudflare is not
 * really a bot type, its just a way we host Context Managed bots, but inside it could be any harness").
 *
 * - Context managed: "Context managed · Claude Code", its harness.
 * - A bot in its own app, by how it is reached: "Grok · woken by its webhook", "Poke · mail arrives in its chat",
 *   "Muse · checks in every 15 min", "Hermes · checks in when a routine runs".
 *
 * Someone else's bot adds whose it is: "· @wren's".
 */

import { appKey, appOf, reachOf, relays } from "@context/shared/src/botApps.cjs";
import { cadenceWords, DEFAULT_CHECK_MINUTES } from "@context/shared/src/botPresence.cjs";

export interface KindFacts {
  /** The card's `bot:` word. */
  readonly bot: string | null | undefined;
  /** The card's `reach:` word. */
  readonly reach: string | null | undefined;
  readonly checksEvery?: number | null;
  /** It is run by Context, with this harness's words ("Claude Code"); null for a bot in its own app. */
  readonly managed: string | null;
  /** It runs on a computer its people lend (`runs_on: computer`), not in Context's cloud. */
  readonly computer?: boolean;
  /** A saved webhook reaches it, whatever its card says. */
  readonly hooked?: boolean;
  /** Whose it is, for someone else's; null for the reader's own. */
  readonly whose: string | null;
}

/** "Grok bot" reads "Grok"; "Antigravity thread" reads "Antigravity"; a type of the card's own starts upper case ("Claude"). */
function appName(bot: string | null | undefined): string {
  const app = appOf(bot);
  if (app === null) return typeof bot === "string" && bot.trim() !== "" ? bot.trim().charAt(0).toUpperCase() + bot.trim().slice(1) : "Bot";
  return app.label.replace(/ (bot|thread)$/i, "");
}

function reachWords(facts: KindFacts): string {
  const way = facts.hooked === true ? "webhook" : reachOf(facts.reach, facts.bot);
  if (way === "webhook") return relays(facts.bot) ? "woken by its webhook" : "mail arrives in its chat";
  const key = appKey(facts.bot);
  if (key === "hermes") return "checks in when a routine runs";
  if (key === "antigravity") return "checks in on a schedule";
  return `checks in every ${cadenceWords(facts.checksEvery ?? DEFAULT_CHECK_MINUTES)}`;
}

export function botKindLine(facts: KindFacts): string {
  // On a lent computer Context starts it too, and the line says where (docs/decisions/app-and-console/computers.md).
  const what = facts.managed !== null ? `${facts.computer === true ? "On a computer" : "Context managed"} · ${facts.managed}` : `${appName(facts.bot)} · ${reachWords(facts)}`;
  return facts.whose === null ? what : `${what} · ${facts.whose}’s`;
}
