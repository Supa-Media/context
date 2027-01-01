/** A bot's picture is visible only through the card naming it. */
import { imageRefFor } from "../tools/readImage.js";
import { personReader, propsOf } from "./commentReach.js";
import { cardsOf } from "./mailRows/sameChat.js";

export const ALERT_PICTURE_OP = "ws.alerts.picture";

export function pictureFor(store, mailName, opens) {
  if (!mailName) return null;
  try {
    const card = cardsOf(store).byMail.get(mailName);
    if (!card || opens(card.path) !== true) return null;
    const ref = imageRefFor(card.props?.avatar);
    return ref ? { card: card.path, image: ref.leaf } : null;
  } catch {
    // An unreadable card must never cost someone their alert.
    return null;
  }
}

export function servePictureCheck(store, { userId, card, image }) {
  if (personReader(store, userId)(card) !== true || !cardsOf(store).cards.some(each => each.path === card)) return { may: false };
  // The directory can remember a card briefly. Read its current front matter before granting the fetch.
  const ref = imageRefFor(propsOf(store.facts, card)?.avatar);
  return { may: ref !== null && ref.leaf === image };
}
