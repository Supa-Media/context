/**
 * `![[name.html]]` lines: a live mock kept in its own file beside the note.
 *
 * A line that is that one embed and nothing else is drawn as the mock, by the
 * rules every folded block here follows: not inside code (a fenced example of
 * the syntax is an example), not under the caret (the line comes back as text
 * to be edited), and not inside the front matter.
 */

import type { EditorState } from "@codemirror/state";
import { embedPath } from "@context/shared/src/htmlMocks.cjs";
import { inCode } from "../imageBlock/model";
import { revealSelection } from "../livePreview/engagement";
import { selectionTouches } from "../livePreview/reveal";
import { mockEmbedDevice, mockEmbedName } from "./embedName";

export { mockEmbedName };

/** One `![[name.html]]` line: its range, the name as written, and where it points (`null`: nowhere it may). */
export interface MockEmbedLine {
  readonly from: number;
  readonly to: number;
  readonly name: string;
  readonly path: string | null;
  /** `![[name.html|mobile]]`: the device it is first drawn on. */
  readonly device: "desktop" | "mobile" | null;
}

/** Every such line that should be drawn now, for the note at `notePath`. */
export function mockEmbedLines(state: EditorState, notePath: string | null, frontEnd = 0): MockEmbedLine[] {
  const lines: MockEmbedLine[] = [];
  const selection = revealSelection(state);
  for (let pos = frontEnd; pos <= state.doc.length; ) {
    const line = state.doc.lineAt(pos);
    pos = line.to + 1;
    const name = line.text.includes("]]") ? mockEmbedName(line.text) : null;
    if (name !== null && !inCode(state, line.from + 1) && !selectionTouches({ from: line.from, to: line.to }, selection)) {
      lines.push({ from: line.from, to: line.to, name, path: notePath === null ? null : embedPath(notePath, name), device: mockEmbedDevice(line.text) });
    }
    if (line.to >= state.doc.length) break;
  }
  return lines;
}
