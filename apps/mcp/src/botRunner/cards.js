/**
 * The bot card a runner call is about, read as the session's own person (`projects/bot-runner`, SUPA-208): only the
 * bot's own person sets up, pays for and starts its runs, the same rule as the rest of its setup ("Only you").
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { areasRootOf, botCards, speakersOf } from "../tools/notes/botCards.js";

const { cardMailName, cardName, cardOwner } = botFolders;

/** `{path, props, name, owner, mine, home}` (`home`: the Bots page's folder) for the card whose bot signs `bot`, or null when no card names it. */
export async function runnerCard(store, bot, trace) {
  const me = speakersOf(store);
  const root = await areasRootOf(store);
  // `name` lets the cards be read at their known paths when the tree can't be listed for this session.
  if (trace) trace.speakers = me.length;
  const cards = await botCards(store, { root, owners: me, name: bot, trace });
  if (trace) trace.cards = cards.length;
  const card = cards.find((each) => cardMailName(each) === bot) ?? null;
  if (card === null) return null;
  const owner = cardOwner(card).toLowerCase();
  return { path: card.path, props: card.props ?? {}, name: cardName(card) || bot, owner, mine: owner !== "" && me.includes(owner), home: areaRoutines.botsHome(root) };
}
