/**
 * The bot card a runner call is about, read as the session's own person (`projects/bot-runner`, SUPA-208): only the
 * bot's own person sets up, pays for and starts its runs, the same rule as the rest of its setup ("Only you").
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { areasRootOf, botCards, speakersOf } from "../tools/notes/botCards.js";
import { unlessOff } from "./botsOff.js";
import { servedListingStore } from "../tree/served.js";

const { cardByMailName, cardName, cardOwner } = botFolders;

/** How long a lookup that could not be read waits before its one second try. */
const RETRY_MS = 250;

/**
 * `store` with a listing for the cards alone. Runner calls and Tex's do not go through the tool dispatcher that supplies
 * a tree listing: the session-bound manifest lets a mail name find a card in a differently named folder.
 */
export const listingStore = (store) => (typeof store.treeEntries === "function" ? store : Object.assign(servedListingStore(store, { narrow: true }), { cardLevels: true }));

/** The card whose bot signs `bot`, or null; throws where neither the listing nor the cards' own words could be read. */
async function lookUp(store, bot, { root, me, trace }) {
  const cards = await botCards(listingStore(store), { root, owners: me, name: bot, trace });
  trace.cards = cards.length;
  // The listing holds every owner's cards: the person's own comes first where two sign with one mail name.
  const card = cardByMailName(cards.filter((each) => me.includes(cardOwner(each).toLowerCase())), bot) ?? cardByMailName(cards, bot);
  // Keep the exact-path fallback when it resolves a card. A failed listing or facts read
  // without a matching card is transient, not proof that the bot belongs to someone else.
  if (card === null && (!trace.listed || (trace.paths > 0 && !trace.facts))) throw new Error("bot card lookup unavailable");
  return card;
}

/** `{path, props, name, owner, mine, home}` (`home`: the Bots page's folder) for the card whose bot signs `bot`, or null when no card names it. */
export async function runnerCard(store, bot, trace = {}) {
  const me = speakersOf(store);
  const root = await areasRootOf(store);
  trace.speakers = me.length;
  // A read that failed is asked once more here: the runner's own next try is five minutes away, with a person waiting.
  const card = await lookUp(store, bot, { root, me, trace }).catch(async () => {
    await new Promise((done) => setTimeout(done, RETRY_MS));
    return lookUp(store, bot, { root, me, trace });
  });
  if (card === null) return null;
  const owner = cardOwner(card).toLowerCase();
  return unlessOff(store, { path: card.path, props: card.props ?? {}, name: cardName(card) || bot, owner, mine: owner !== "" && me.includes(owner), home: areaRoutines.botsHome(root) });
}
