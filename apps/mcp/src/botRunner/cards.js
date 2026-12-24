/**
 * The bot card a runner call is about, read as the session's own person (`projects/bot-runner`, SUPA-208): only the
 * bot's own person sets up, pays for and starts its runs, the same rule as the rest of its setup ("Only you").
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { areasRootOf, botCards, speakersOf } from "../tools/notes/botCards.js";
import { servedListingStore } from "../tree/served.js";

const { cardMailName, cardName, cardOwner } = botFolders;

/** `{path, props, name, owner, mine, home}` (`home`: the Bots page's folder) for the card whose bot signs `bot`, or null when no card names it. */
export async function runnerCard(store, bot, trace) {
  const me = speakersOf(store);
  const root = await areasRootOf(store);
  // Runner calls do not go through the tool dispatcher that supplies a tree listing. Use the
  // session-bound manifest so a mail name can find a card in a differently named folder.
  const listing = typeof store.treeEntries === "function" ? store : servedListingStore(store, { narrow: true });
  const lookupTrace = trace ?? {};
  if (trace) trace.speakers = me.length;
  const cards = await botCards(listing, { root, owners: me, name: bot, trace: lookupTrace });
  if (trace) trace.cards = cards.length;
  const card = cards.find((each) => cardMailName(each) === bot) ?? null;
  // Keep the exact-path fallback when it resolves a card. A failed listing or facts read
  // without a matching card is transient, not proof that the bot belongs to someone else.
  if (card === null && (!lookupTrace.listed || (lookupTrace.paths > 0 && !lookupTrace.facts))) throw new Error("bot card lookup unavailable");
  if (card === null) return null;
  const owner = cardOwner(card).toLowerCase();
  return { path: card.path, props: card.props ?? {}, name: cardName(card) || bot, owner, mine: owner !== "" && me.includes(owner), home: areaRoutines.botsHome(root) };
}
