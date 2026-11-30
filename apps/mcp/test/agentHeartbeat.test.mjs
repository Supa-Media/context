/**
 * The gateway's list of reads whose words are a stranger's
 * (`src/privacy/egress.js` `UNTRUSTED_READS`; owner, 2026-10-17).
 *
 * A check-in is shown mail and calendar reads beyond the person's own notes.
 * Each of those has to be an untrusted read, or a stranger's words would land
 * in the person's memory unmarked.
 *
 * Sabotage record: dropping `read_email` from `UNTRUSTED_READS` fails "every
 * check-in read beyond their own notes is an untrusted read".
 */

import { UNTRUSTED_READS } from "../src/privacy/egress.js";

// The reads a check-in is given beyond `read_note`, `list_notes` and `search_notes`: its mail and calendar reads.
const CHECK_IN_READS_BEYOND_NOTES = ["read_email", "read_calendar", "search_email"];

export async function runAgentHeartbeatChecks(check) {
  check(
    "every check-in read beyond their own notes is an untrusted read",
    CHECK_IN_READS_BEYOND_NOTES.every((name) => UNTRUSTED_READS.has(name)) && !UNTRUSTED_READS.has("read_note"),
  );
}
