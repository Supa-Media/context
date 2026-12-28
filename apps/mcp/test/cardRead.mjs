/**
 * A store's `treeFacts` for a check-in that only needs its bot's card settled: `noCard` answers that this workspace
 * holds no card, and `cardRead` judges the cards it is given (`src/orient/judgeBotCard.js`), every one of them seen.
 * Anything else is asked of `rest`.
 */
import botFolders from "../../../packages/shared/src/botFolders.cjs";
import { noteProperties } from "../src/lists/properties.js";
import { judgeBotCard } from "../src/orient/judgeBotCard.js";

export const cardRead = (cards = {}, rest = async () => ({ served: false })) => async (request) => {
  if (request?.ask !== "botCard") return await rest(request);
  const notes = Object.entries(cards).map(([path, text]) => ({ path, props: noteProperties(text) }));
  const held = botFolders.botCardsOf(notes, "bots").map((card) => ({ ...card, named: true, state: "read", seen: true }));
  return { served: true, verdict: judgeBotCard({ ...request, cards: held, areas: "areas" }) };
};

export const noCard = cardRead();
