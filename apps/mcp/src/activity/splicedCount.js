/**
 * How many spliced lines an activity file's rewrite drops, logged as a count and nothing else.
 *
 * Until #151 (Dec 1), two writes of `activity.md` racing could be merged letter by letter, splicing two lines into
 * one whose machine copy no longer reads. Since #152 such a line is not read back, and the next rewrite of the file
 * leaves it out. This counts those lines at that moment, so the incident's size is read from the logs as each
 * workspace's file heals itself, with no scan reading anyone's notes. The line carries the count only: no workspace,
 * path, name or text (`resources/engineering/incidents.md` in @supa, "Activity file lines spliced together").
 */

import { BEGIN_MARKER, END_MARKER, parseFile } from "../../../../packages/shared/src/activity.cjs";

const MACHINE_COPY = /<!--ctx\s+[\s\S]*?-->/g;

/** Machine copies in the file's machine region that do not read back as an entry. */
export function splicedLineCount(text) {
  if (typeof text !== "string" || text === "") return 0;
  const begin = text.indexOf(BEGIN_MARKER);
  const body = begin === -1 ? text : text.slice(begin + BEGIN_MARKER.length);
  const end = body.indexOf(END_MARKER);
  const region = end === -1 ? body : body.slice(0, end);
  const copies = region.match(MACHINE_COPY)?.length ?? 0;
  return Math.max(0, copies - parseFile(text).length);
}

/** Log how many spliced lines the rewrite of `previousText` dropped, when it dropped any. */
export function logSplicedDropped(previousText, log = (line) => console.log(line)) {
  const lines = splicedLineCount(previousText);
  if (lines > 0) log(JSON.stringify({ event: "activity_spliced_dropped", lines }));
  return lines;
}
