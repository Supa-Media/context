/**
 * Whether bots on people's own computers are switched on for a session's person (`bots.own-computers`;
 * docs/decisions/app-and-console/computers.md). Off: no bot is started on a computer, a computer gets no note, and
 * Tex neither says nor changes whose bots may use one.
 */
import { flagOn } from "../flags.js";

export const OWN_COMPUTERS_FLAG = "bots.own-computers";
export const ownComputersOn = (session) => flagOn(session, OWN_COMPUTERS_FLAG);
