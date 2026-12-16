// The workspace object's side of retiring delegate lines (`projects/assistantSeat.js`): the person's seat from the
// chart this object holds, read on each lookup so a republished chart moves it at once.
import folders from "../../../../packages/shared/src/botFolders.cjs";
import { cutOverSeat, mailAssistants } from "../projects/assistantSeat.js";

const { cardOwner } = folders;

/**
 * The cut-over seat (a mail name) for `handle`, or null. `routing` is `positionMail.js` `orgRouting`: false while
 * CONTEXT_ORG_CORE is off, else `{hold}`.
 */
export function cutOverOf(sql, routing, handle, bots, now) {
  if (!routing || !bots) return null;
  let record;
  try {
    record = JSON.parse(sql.exec("SELECT record FROM ws_decisions WHERE id='chart'").toArray()[0]?.record ?? "null");
  } catch {
    return null;
  }
  if (!record) return null;
  const candidates = mailAssistants({ positions: record.mailSeats ?? [], links: record.links ?? [] }, { hold: routing.hold, now });
  return cutOverSeat(candidates, handle, (mail) => {
    const card = bots.cardOfMail(mail);
    return card ? cardOwner(card) : null;
  });
}
