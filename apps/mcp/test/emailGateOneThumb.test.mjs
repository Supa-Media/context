/**
 * ONE 👍 SENDS IT, CONTEXT'S HALF (the owner, 2026-10-23: "tex asked for like 4
 * confirmations again"): the gate's rule for a forward the person agreed to, as
 * `src/tools/likedPreview.js` (`agreedToForward`) enforces it for
 * `src/tools/emailGate.js`, and the words the Mail checker reads their 👍 with
 * (`checkerQuestion`, used by `src/tools/doorMailChecker.js`). A 👍 on an offer
 * that names every recipient of the forward is the yes, once; an offer that
 * names another address, or that offers nothing, is not.
 *
 * Driven directly on a literal session, as the gate sees one.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *  1. `agreedToForward` returning false. -> `the 👍 on an offer to forward
 *     names the address it goes to, and is spent once` fails.
 *  2. `agreedToForward` without the recipients check. -> `a 👍 on an offer to
 *     one address never forwards to another` fails.
 *  3. `checkerQuestion` dropping the words a 👍 was on. -> `the Mail checker
 *     reads the 👍 with the words it was on` fails.
 */

import { agreedToForward } from "../src/tools/likedPreview.js";
import { checkerQuestion } from "../../../packages/shared/src/texContract/mailCheck.cjs";

const RELAY = "supa.media.llc@receipts.relay.example";
const OFFERED = `The Relay receipt still hasn't gone out. Do you want me to send it to ${RELAY}?`;
const sessionLiked = (liked) => ({ egress: { texting: true, liked } });

export async function runEmailGateOneThumbChecks(check) {
  const session = sessionLiked(OFFERED);
  const first = agreedToForward(session, [RELAY]);
  const spent = session.egress.liked === null;
  const again = agreedToForward(session, [RELAY]);
  check(
    "the 👍 on an offer to forward names the address it goes to, and is spent once",
    first === true && spent && again === false,
  );

  const other = sessionLiked(OFFERED);
  check(
    "a 👍 on an offer to one address never forwards to another",
    agreedToForward(other, ["other@relay.example"]) === false && other.egress.liked === OFFERED,
  );
  check(
    "a 👍 on words that offer nothing, or with no recipient, forwards nothing",
    agreedToForward(sessionLiked(`Receipt from Anthropic, sent to ${RELAY}.`), [RELAY]) === false &&
      agreedToForward(sessionLiked(OFFERED), []) === false &&
      agreedToForward(sessionLiked(null), [RELAY]) === false &&
      agreedToForward({ egress: { texting: false, liked: OFFERED } }, [RELAY]) === false,
  );

  check(
    "the Mail checker reads the 👍 with the words it was on",
    checkerQuestion("👍", { tapback: "Liked", words: OFFERED }).includes("👍 (they tapped Liked on the assistant's text:") &&
      checkerQuestion("👍", { tapback: "Liked", words: OFFERED }).includes(OFFERED) &&
      checkerQuestion("yes", undefined) === "yes",
  );
}
