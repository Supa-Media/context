/** The switches for bots on people's own computers (docs/decisions/app-and-console/computers.md). */
import { flagOn } from "../flags.js";

/** A computer only for its owner's bots (computers.md, "A server only for your bots"). */
export const DEDICATED_FLAG = "bots.dedicated-computers";
export const dedicatedOn = (session) => flagOn(session, DEDICATED_FLAG);
/**
 * The environment's logins on such a computer, added by Context and never sent to it (computer-logins.md). Each run is
 * known by a grant of its own there.
 */
export const COMPUTER_LOGINS_FLAG = "bots.computer-logins";
export const computerLoginsOn = (session) => dedicatedOn(session) && flagOn(session, COMPUTER_LOGINS_FLAG);
