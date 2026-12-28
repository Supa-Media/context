// The to-dos a meeting note holds, for the Meetings table and `list_meetings`.

import { splitTranscript } from "./note.js";

/** A task line, ticked or not: `- [ ] Book the survey`. */
const TASK_LINE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+\S/;

/**
 * How many tasks a meeting note holds, open and done, for the Meetings table.
 *
 * Everything but the transcript: words somebody said are not a to-do, however
 * they were transcribed.
 *
 * @param {string} markdown
 * @returns {{ open: number, done: number }}
 */
export function meetingTasks(markdown) {
  let open = 0;
  let done = 0;
  for (const line of splitTranscript(markdown).head.split("\n")) {
    const task = TASK_LINE.exec(line);
    if (task === null) continue;
    if (task[1] === " ") open += 1;
    else done += 1;
  }
  return { open, done };
}
