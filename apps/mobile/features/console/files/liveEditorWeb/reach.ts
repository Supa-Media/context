import { EditorView } from "@codemirror/view";
import { addToThread, sendComment } from "../comments/extension";
import { findPlace, type EditorReach, type NoteHeading } from "../editorReach";
import { openFind } from "../findInNote";

const FENCE = /^\s{0,3}(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;

/** A note's headings, in order, leaving out anything inside a code block. */
export function headingsIn(lines: Iterable<{ text: string; from: number }>): NoteHeading[] {
  const found: NoteHeading[] = [];
  let fence: string | null = null;
  for (const { text, from } of lines) {
    const mark = FENCE.exec(text)?.[1] ?? null;
    if (mark !== null) {
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const heading = HEADING.exec(text);
    if (heading !== null) found.push({ text: heading[2]!.replace(/[*_`]/g, ""), level: heading[1]!.length, at: from });
  }
  return found;
}

function* linesOf(view: EditorView) {
  for (let at = 1; at <= view.state.doc.lines; at += 1) yield view.state.doc.line(at);
}

/** What the mounted editor lets the rest of the page do (`editorReach.ts`). */
export function reachOf(view: EditorView): EditorReach {
  return {
    find: () => void openFind(view, findPlace()),
    headings: () => headingsIn(linesOf(view)),
    // Clear of the bar floating over the top of a phone's note.
    goTo: (at) => view.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, view.state.doc.length), { y: "start", yMargin: 112 }) }),
    reply: (thread, body) => sendComment(view, thread, body),
    resolve: (thread) => addToThread(view, thread, "resolved"),
  };
}
