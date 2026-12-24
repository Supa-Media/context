/** Whose asks or rules an agent names (`for`), for the Asks list (`list.js`) and the standing rules (`rules.js`). */

import { cardsOf, handlesKept, seatsOf } from "../mailRows/sameChat.js";
import { seatOf } from "../positionMail.js";

const text = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;
const name = (value) => value.trim().toLowerCase().replace(/^role:/, "");

/** Whoever `asked` names, as `mailRows/reader.js` takes a reader: a person by account, a bot by its mail name; or null. */
export function readerNamed(store, asked, caller) {
  const wanted = name(asked);
  if (wanted.startsWith("@")) {
    const own = caller.handles.some((handle) => name(handle) === wanted);
    const account = own ? caller.userId : (handlesKept(store.sql).find((each) => each.handle.toLowerCase() === wanted)?.account ?? null);
    return account === null ? null : { userId: account, handles: own ? caller.handles : [wanted] };
  }
  const seat = seatOf(seatsOf(store.sql), wanted);
  if (seat) return !text(seat.actor) ? null : seat.kind === "human" ? { userId: seat.actor, handles: seat.actor === caller.userId ? caller.handles : [] } : { helper: seat.actor };
  return cardsOf(store).byMail.has(wanted) ? { helper: wanted } : null;
}
