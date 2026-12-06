/** `read_activity` — the context's recent changes, filtered through `canSee`. */

import {
  ACTIVITY_PATH,
  describeEntry as describeActivityEntry,
  parseFile as parseActivityFile,
  visibleEntries as visibleActivityEntries,
} from "../../../../packages/shared/src/activity.cjs";
import { canSee } from "../privacy/engine.js";
import { forwardPath, readForwarding } from "../forwarding.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { activityNotePaused } from "./record.js";
import { toolError, toolText } from "../tools/results.js";

/**
 * The viewing layer, for a caller that is not the file's owner.
 *
 * The file is private, so this is the only way a team-tier connection reads
 * any of it — and what it returns is built per caller: the event-time flag,
 * then `canSee` re-derived through the live manifest, then the prose. A line
 * somebody may not see is absent. It is never replaced by a placeholder and
 * never counted, because a gap a reader can count is the disclosure the flag
 * was there to prevent.
 */
export async function toolReadActivity(store, scope, rules, overrides, args) {
  const limit = Number.isInteger(args?.limit) ? args.limit : 30;
  if (limit < 1 || limit > 200) return toolError("limit must be between 1 and 200");
  /*
    While `activity.md`'s writes are paused (`record.js`, the gateway memory incident of 2026-12-05) the note stops
    growing, and a reader who is not told reads its last line as "now" — or, with no note at all, reads "nothing has
    changed here". Every change is still audited (`record_audit` runs before the pause), so the reader is told that
    and where to find them. Asked at call time, so this and the write path can never disagree.
  */
  const paused = activityNotePaused();
  const PAUSED_LINE = "(activity.md's writes are paused while the gateway's memory incident is worked on; every change is still recorded — read them with list_changes)";
  const object = await getWithLegacyFallback(store, ACTIVITY_PATH);
  if (!object) {
    return toolText(
      paused
        ? PAUSED_LINE
        : "(no activity recorded yet — this context's activity file appears once something changes)",
    );
  }
  /*
    A LINE POINTS AT A NOTE, NOT AT A PATH IT ONCE HAD.

    An entry written on Tuesday names where the note was on Tuesday, and
    tidying a context on Thursday makes every one of those lines point at
    nothing. So each path is forwarded through the forwarding ledger —
    held by the control plane since 2026-10-14, the same trail a share link
    follows — before the line is drawn or filtered.

    Two consequences, both wanted. Following a row lands on the note rather
    than on a gone path; and `canSee` is asked about where the note *is*,
    so one moved into a private folder drops out of the lines written while
    it was shared, which is the direction that fails closed. The historical
    path is not lost: `.context/audit/` keeps it, and `list_changes` prints it.
  */
  const forwarding = await readForwarding(store);
  const forwarded = parseActivityFile(await object.text()).map((entry) => ({
    ...entry,
    paths: entry.paths.map((path) => forwardPath(forwarding, path)),
  }));
  const entries = visibleActivityEntries(forwarded, {
    owner: scope === "private",
    // `null`: forwarded somewhere this caller may not see, so the line is not theirs.
    canSee: (path) => path !== null && canSee(path, scope, rules, overrides),
  }).slice(0, limit);
  if (!entries.length) return toolText(paused ? PAUSED_LINE : "(no visible activity)");
  const lines = entries.map((entry) => {
    const summary = entry.note ? ` — ${entry.note}` : "";
    return `${entry.at} — ${describeActivityEntry(entry)}${summary}`;
  });
  // The notice last, where the newest line is, because that is the line a reader otherwise takes for "now".
  return toolText(paused ? `${lines.join("\n")}\n${PAUSED_LINE}` : lines.join("\n"));
}
