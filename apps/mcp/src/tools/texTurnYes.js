/**
 * A TEXTED YES, READ BY CONTEXT ON A TURN OVER TEX'S MCP DOOR (`tools/texTurn.js`; `docs/decisions/texting-assistant/tex-service.md`).
 *
 * In-process, `/agent` reads two more marks from the person's text and the chat's turns before the model runs
 * (`Supa-Media/tex:tex/gateway/agent/texEntryPoint/readTheHistory.js`):
 *
 *   - `liked`, on a typed yes: the words of Tex's last text when it offered a held change in its own words
 *     (`texContract/heldOffer.cjs`) or showed an email and asked to send it (`shownEmail.js` `lastShownSend`), in a
 *     group only words that asked the tagger by name. A 👍 sets it from the tapback instead (`texTurnMarks.js`).
 *   - `saidYes`: whether the text is itself a yes in code (`texContract/yesWords.cjs`), which an email Tex showed goes
 *     on beside the Mail checker's yes, never on the checker's yes alone (`emailGate.js`).
 *
 * Over the door both are read here, on every call, from what the turn's record kept: the person's words and the chat's
 * turns, both written once by the inbound handoff, the turns read by Context from its own ledger
 * (`texTurnHistory.js`). Nothing a call sends is read: no argument, `_meta` key or `person_said`.
 */

import { approvalVerdict, saysYes } from "../../../../packages/shared/src/texContract/yesWords.cjs";
import { offersAHeldChange } from "../../../../packages/shared/src/texContract/heldOffer.cjs";
import { addressedTo } from "../../../../packages/shared/src/texContract/toolContract.cjs";
import { lastShownSend } from "./shownEmail.js";

/** Tex's last text, when it offered a held change in its own words; null otherwise (`agent/claimCheck.js` `lastOffer`). */
function lastOffer(history) {
  const said = (Array.isArray(history) ? history : []).filter((turn) => turn?.role === "assistant" && typeof turn.text === "string").at(-1)?.text;
  return typeof said === "string" && offersAHeldChange(said) ? said : null;
}

/**
 * The typed-yes marks for one call, to lay on its `session.egress` after the turn's other marks: `{ liked?, saidYes }`,
 * or nothing for a turn that is not a texted one. `spent` is what earlier calls of the turn used up (`texTurnMarks.js`
 * `spentOf`): a `liked` spent is never read again.
 */
export function typedYesMarks(egress, { spent = {} } = {}) {
  const turn = egress?.turn;
  if (egress?.texting !== true || typeof turn?.question !== "string") return {};
  const history = Array.isArray(turn.history) ? turn.history : [];
  const group = egress.group ?? null;
  const liked =
    egress.liked === undefined && spent.liked !== true && approvalVerdict(turn.question) === "approve"
      ? [lastOffer(history) ?? lastShownSend(history)].find((offer) => typeof offer === "string" && (group === null || addressedTo(offer, group.from)))
      : undefined;
  const words = typeof liked === "string" ? liked : egress.liked;
  return { ...(typeof liked === "string" ? { liked } : {}), saidYes: typeof words === "string" || saysYes(turn.question) };
}
