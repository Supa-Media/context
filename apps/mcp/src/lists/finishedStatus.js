import { KNOWN_WORDS, foldStatus } from "./statuses.js";

const DONE = new Set(KNOWN_WORDS.done);

/** Whether a status says it is finished: a Done word, or a status that starts with one ("done Dec 8"). */
export function isFinished(status) {
  const folded = foldStatus(typeof status === "string" ? status : Array.isArray(status) ? status.join(" ") : "");
  if (folded === "") return false;
  if (DONE.has(folded)) return true;
  const first = folded.split(/[\s,;:(-]+/)[0];
  return DONE.has(first);
}
