/**
 * What every surface says of a piece of work: the ordinary words of its status, whether one says it is over, and what
 * work somebody else holds waits for. Pure, and no app's own.
 */

/**
 * Ordinary lifecycle words, placed in a group when a folder's list does not
 * hold them. The order within a group is the order their columns are drawn
 * in. Lower-cased.
 */
const KNOWN_WORDS = Object.freeze({
  "not-started": Object.freeze(["not started", "idea", "next", "planned", "todo", "to do", "backlog"]),
  "in-progress": Object.freeze([
    "active", "in progress", "doing", "started", "review", "in review", "blocked", "waiting", "on hold", "paused",
  ]),
  done: Object.freeze([
    "done", "finished", "complete", "completed", "shipped", "approved", "cancelled", "canceled", "archived",
  ]),
});

/** A status word as compared: trimmed, lower-cased. */
function foldStatus(word) {
  return typeof word === "string" ? word.trim().toLowerCase() : "";
}

const DONE = new Set(KNOWN_WORDS.done);

/** Whether a status says it is finished: a Done word, or a status that starts with one ("done Dec 8"). */
function isFinished(status) {
  const folded = foldStatus(typeof status === "string" ? status : Array.isArray(status) ? status.join(" ") : "");
  if (folded === "") return false;
  if (DONE.has(folded)) return true;
  const first = folded.split(/[\s,;:(-]+/)[0];
  return DONE.has(first);
}

/** What work somebody else holds waits for: its end, or its coming back from a person who answered or a manager. */
const HELD_UNTIL = "the assignee finishes it or gives it back";

module.exports = { KNOWN_WORDS, foldStatus, isFinished, HELD_UNTIL };
