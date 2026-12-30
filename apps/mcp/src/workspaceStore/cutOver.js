// The workspace object's side of retiring delegate lines (`organization/assistantSeat.js`): the person's seat from the
// org chart, read from the position notes on each lookup (`orgChart.js`), so a saved note moves it at once.
import folders from "../../../../packages/shared/src/botFolders.cjs";
import { cutOverSeat, mailAssistants } from "../organization/assistantSeat.js";
import { orgChart } from "./orgChart.js";

const { cardOwner } = folders;

/**
 * The cut-over seat (a mail name) for `handle`, or null. `routing` is `positionMail.js` `orgRouting`: false while
 * CONTEXT_ORG_CORE is off, else `{hold}`.
 */
export function cutOverOf(sql, routing, handle, bots, now) {
  if (!routing || !bots) return null;
  let chart;
  try {
    chart = orgChart(sql, now);
  } catch {
    return null;
  }
  const candidates = mailAssistants({ positions: chart.seats, links: chart.links }, { hold: routing.hold, now });
  return cutOverSeat(candidates, handle, (mail) => {
    const card = bots.cardOfMail(mail);
    return card ? cardOwner(card) : null;
  });
}
