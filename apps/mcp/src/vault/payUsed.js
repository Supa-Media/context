/**
 * THE YESES A CARD WAS LATELY FILLED ON, kept in its sealed meta (`payUsed`) so the next payment question at the same
 * shop can say to check with the shop first. They are kept apart from the yeses themselves (`pay.js`), which end
 * thirty minutes after they were given, or with their last fill. They only ever add words to a question: nothing here
 * allows a payment or refuses one.
 */

import { CHECK_SHOP } from "./groupPay.js";

/** How long after a yes was last used a new question at that shop says so. */
export const PAY_USED_MS = 30 * 60 * 1000;

/** Added to the question itself, so the person reads it wherever they answer. */
export const USED_LATELY = `A yes for this card at this shop was used in the last 30 minutes. ${CHECK_SHOP}`;

const recent = (meta, now) => (Array.isArray(meta?.payUsed) ? meta.payUsed : []).filter((use) => now - Number(use?.at) < PAY_USED_MS);

/** The card's recent uses with this one added: one for each shop, person and chat, the newest. */
export function withUse(meta, { host, userId, chat, now }) {
  const others = recent(meta, now).filter((use) => !(use.host === host && use.by === userId && (use.chat ?? null) === chat));
  return [...others, { host, by: userId, at: now, ...(chat === null ? {} : { chat }) }];
}

/**
 * Whether a yes for this card at this shop was used lately, as far as whoever reads the question may know. In a group
 * chat: one used in that chat, whoever gave it. Anywhere else: this person's own. So a chat is never told of a payment
 * made outside it, nor anyone of another person's.
 */
export function usedLately(meta, { host, userId, chat, now }) {
  return recent(meta, now).some((use) => use.host === host && (chat === null ? use.by === userId : use.chat === chat));
}
