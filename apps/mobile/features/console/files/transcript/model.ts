/**
 * Where a meeting note's transcript is, so the editor can fold it away
 * (`extension.ts`). Only a note that says `type: meeting` has one: a heading
 * somebody typed in a note of their own is theirs.
 */

import { duration } from "../../../meetings/format";
import { Text } from "@codemirror/state";

export interface TranscriptSection {
  /** The start of the blank line above the heading, or of the heading. */
  readonly from: number;
  /** The heading's own line, which the folding row stands in for. */
  readonly headingFrom: number;
  readonly headingTo: number;
  /** The end of its last line with words on it. */
  readonly to: number;
  /** `32 min`, or nothing where the note does not say. */
  readonly length: string;
}

/** Front matter longer than this is not a meeting's. */
const MOST_LINES = 60;
const HEADING = /^## Transcript\s*$/;
/** What the section ends at: another heading as big, or a block the editor draws its own way. */
const ENDS = /^(?:#{1,2}\s|```(?:comments|mail)\s*$)/;

/** `32m` as `32 min` and `1h 04m` as `1 h 04`, the words the rest of the app says a meeting's length in. */
export function lengthWords(kept: string): string {
  const hours = /^(\d+)h (\d+)m$/.exec(kept);
  if (hours !== null) return `${hours[1]} h ${hours[2]!.padStart(2, "0")}`;
  const minutes = /^(\d+)m$/.exec(kept);
  return minutes === null ? "" : `${minutes[1]} min`;
}

/** The same for a front matter block on its own: a phone's editor is given the note without it. */
export const lengthInFrontMatter = (block: string) => meetingLength(Text.of(block.split(/\r?\n/)));

/** The front matter's `duration` when this is a meeting's note; `null` for any other. */
function meetingLength(doc: Text): string | null {
  if (doc.line(1).text.trimEnd() !== "---") return null;
  let meeting = false;
  let length = "";
  let exact: number | undefined;
  let readableMs = 0;
  for (let at = 2; at <= Math.min(doc.lines, MOST_LINES); at += 1) {
    const { text } = doc.line(at);
    if (text.trimEnd() === "---") {
      if (!meeting) return null;
      return exact === undefined ? length : duration(Math.max(exact, readableMs));
    }
    const clock = /^duration-ms:\s*["']?(\d{1,12})["']?\s*$/.exec(text);
    if (clock) exact = Number(clock[1]);
    if (/^type:\s*["']?meeting["']?\s*$/.test(text)) meeting = true;
    const kept = /^duration:\s*["']?(.*?)["']?\s*$/.exec(text);
    if (kept !== null) {
      length = lengthWords(kept[1]!);
      const minutes = /^(?:(\d+)h )?(\d+)m$/.exec(kept[1]!);
      if (minutes) readableMs = (Number(minutes[1] ?? 0) * 60 + Number(minutes[2])) * 60_000;
      const seconds = /^(\d+)s$/.exec(kept[1]!);
      if (seconds) readableMs = Number(seconds[1]) * 1000;
    }
  }
  return null;
}

/**
 * The last `## Transcript`, as the note's own reader takes it (`packages/meetings/src/note.js`).
 * `told` is the length where the editor holds no front matter to read it from.
 */
export function transcriptSection(doc: Text, told: string | null = null): TranscriptSection | null {
  const length = told ?? meetingLength(doc);
  if (length === null) return null;
  let at = doc.lines;
  while (at > 1 && !HEADING.test(doc.line(at).text)) at -= 1;
  const heading = doc.line(at);
  if (!HEADING.test(heading.text)) return null;
  let last = heading;
  for (let next = at + 1; next <= doc.lines; next += 1) {
    const line = doc.line(next);
    if (ENDS.test(line.text)) break;
    if (line.text.trim() !== "") last = line;
  }
  const above = at > 1 ? doc.line(at - 1) : heading;
  return { from: above.text.trim() === "" ? above.from : heading.from, headingFrom: heading.from, headingTo: heading.to, to: last.to, length };
}

export interface TurnStart {
  readonly from: number;
  readonly to: number;
  readonly who: string;
  readonly when: string;
}

/** How a turn starts in the file: `**[00:04] Mara** — ` (`renderTurn` in `packages/meetings/src/note.js`). */
const TURN = /^\*\*\[((?:\d+:)?\d+:\d\d)\] ([^*]+)\*\* — /;

export function turnsIn(doc: Text, section: TranscriptSection): TurnStart[] {
  const found: TurnStart[] = [];
  for (let at = doc.lineAt(section.headingTo).number + 1; at <= doc.lines; at += 1) {
    const line = doc.line(at);
    if (line.from > section.to) break;
    const turn = TURN.exec(line.text);
    // `00:04` is said `0:04`, as every other clock in the app is.
    if (turn !== null) found.push({ from: line.from, to: line.from + turn[0].length, who: turn[2]!, when: turn[1]!.replace(/^0(?=\d)/, "") });
  }
  return found;
}
