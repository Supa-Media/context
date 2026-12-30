/** Between a document and a list as lines of text (`listLines.ts`): reading one out, writing one back. */

import type { ChangeSpec, Text } from "@codemirror/state";
import { listAround } from "./listLines";

/** The list's lines around `line`, as text, with the document line the first one is. */
export function listText(doc: Text, line: number): { first: number; lines: string[] } {
  const around = listAround((index) => (index < 1 || index > doc.lines ? null : doc.line(index).text), line);
  const lines: string[] = [];
  for (let index = around.first; index <= around.last; index += 1) lines.push(doc.line(index).text);
  return { first: around.first, lines };
}

/** What turns `was` into `now`, touching only the start of each line that differs. */
export function lineChanges(doc: Text, first: number, was: readonly string[], now: readonly string[]): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  was.forEach((before, index) => {
    const after = now[index]!;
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
