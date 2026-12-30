/** Between a document and a list as lines of text (`listLines.ts`): reading one out, writing one back. */

import type { ChangeSpec, EditorState } from "@codemirror/state";
import { itemReader } from "./lineOpening";
import { itemLine, listAround } from "./listLines";

/**
 * Put in front of something that reads as a list item and is not one: a line of
 * code or front matter such as `5. y`. The rules over strings then leave it as
 * it is, and `lineChanges` takes the mark off again, so it never reaches a note.
 */
const NOT_AN_ITEM = "\uE000";

const bare = (line: string): string => line.replace(NOT_AN_ITEM, "");

/** A line as the rules over strings may read it, asking the parsed note which are items. */
export function lineReader(state: EditorState): (number: number) => string {
  const itemOf = itemReader(state);
  return (number) => {
    const line = state.doc.line(number);
    const looks = itemLine(line.text);
    if (looks === null || itemOf(line) !== null) return line.text;
    return line.text.slice(0, looks.markerFrom) + NOT_AN_ITEM + line.text.slice(looks.markerFrom);
  };
}

/** The list's lines around `line`, as text, with the document line the first one is. */
export function listText(state: EditorState, line: number, read = lineReader(state)): { first: number; lines: string[] } {
  const around = listAround((index) => (index < 1 || index > state.doc.lines ? null : read(index)), line);
  const lines: string[] = [];
  for (let index = around.first; index <= around.last; index += 1) lines.push(read(index));
  return { first: around.first, lines };
}

/** What turns `was` into `now`, touching only the start of each line that differs. */
export function lineChanges({ doc }: Pick<EditorState, "doc">, first: number, was: readonly string[], now: readonly string[]): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  was.forEach((marked, index) => {
    const before = bare(marked);
    const after = bare(now[index]!);
    if (before === after) return;
    let tail = 0;
    while (tail < Math.min(before.length, after.length) && before.at(-1 - tail) === after.at(-1 - tail)) tail += 1;
    let head = 0;
    while (head < Math.min(before.length, after.length) - tail && before[head] === after[head]) head += 1;
    const { from } = doc.line(first + index);
    changes.push({ from: from + head, to: from + before.length - tail, insert: after.slice(head, after.length - tail) });
  });
  return changes;
}
