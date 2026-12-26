/**
 * Whether bots on people's own computers are switched on for a session's person (`bots.own-computers`;
 * docs/decisions/app-and-console/computers.md). Off: no bot is started on a computer, a computer gets no note, and
 * Tex neither says nor changes whose bots may use one.
 */
import { flagOn } from "../flags.js";

export const OWN_COMPUTERS_FLAG = "bots.own-computers";
export const ownComputersOn = (session) => flagOn(session, OWN_COMPUTERS_FLAG);
/** A computer only for its owner's bots (computers.md, "A server only for your bots"): nothing without the switch above. */
export const DEDICATED_FLAG = "bots.dedicated-computers";
export const dedicatedOn = (session) => ownComputersOn(session) && flagOn(session, DEDICATED_FLAG);
/**
 * The environment's logins on such a computer, added by Context and never sent to it (computer-logins.md). Each run is
 * known by a grant of its own there, so it is nothing without that switch either.
 */
export const COMPUTER_LOGINS_FLAG = "bots.computer-logins";
export const computerLoginsOn = (session) => dedicatedOn(session) && flagOn(session, "bots.grant-per-run") && flagOn(session, COMPUTER_LOGINS_FLAG);
