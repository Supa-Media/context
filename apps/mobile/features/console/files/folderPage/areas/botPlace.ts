/**
 * Where a bot runs, as the one fact under its name in the bots list (SUPA-367,
 * `docs/decisions/app-and-console/one-kind-of-bot.md`): "On your computer", "On Context cloud", "Runs elsewhere".
 *
 * Read off the bot's own card and nothing else, so it says where the card sends the bot, never whether it is up: that
 * is its status, on the row's right. A bot Context doesn't run (a webhook bot, one that checks in, a self-hosted
 * runner) is "Runs elsewhere": its plan and its computer can't be chosen here. Drawn only under `bots.on-tex`.
 */

import { ANY_COMPUTER, engineLinesOf } from "@context/shared/src/texContract/engineChoice.cjs";

export const ELSEWHERE = "Runs elsewhere";

/** `props` is the card's front matter; `mine` is whether the reader is its person, whose computers they are. */
export function botPlaceWords(props: Readonly<Record<string, unknown>> | null | undefined, mine: boolean): string {
  const lines = engineLinesOf(props, "bot");
  const runsOn = typeof props?.runs_on === "string" ? props.runs_on.trim().toLowerCase() : "";
  if (runsOn === "computer") {
    // A `computer:` line that can't be read picks no machine, and the list must not name one.
    if (lines.problems.includes("computer")) return "No computer chosen";
    const any = lines.choice?.computer === ANY_COMPUTER;
    if (mine) return any ? "On any of your computers" : "On your computer";
    return any ? "On any of its owner's computers" : "On its owner's computer";
  }
  // Our models answer only once the bot is on Tex's system: the bot runner has no such harness.
  if (lines.system === "tex" && lines.choice?.place === "worker") return "On Tex's models";
  return runsOn === "cloudflare" ? "On Context cloud" : ELSEWHERE;
}
