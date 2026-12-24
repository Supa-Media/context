/**
 * The note's Link sheet: the words it is open over, and its answer.
 *
 * The answer reaches the editor once the sheet is gone, not at the press. The
 * editor takes the caret back as it writes (`runCommand` in `editorSetup.ts`),
 * and a sheet still on the page has a focus trap that takes it away again, so
 * somebody on a keyboard was left nowhere after Escape or a pick (SUPA-344).
 * An effect here runs after the trap's own clean-up.
 */

import { useEffect, useRef, useState, type RefObject } from "react";
import type { LinkTarget } from "../linkMarkdown";
import type { EditorControls } from "../liveEditorWeb/contract";

export function useLinkAsk(controls: RefObject<EditorControls | null>, path: string | null) {
  /** The selected words the sheet is open over, or `null` when it is shut. */
  const [words, setWords] = useState<string | null>(null);
  const answer = useRef<((editor: EditorControls) => void) | null>(null);
  // A different note is a different editor, which holds no saved selection.
  useEffect(() => {
    answer.current = null;
    setWords(null);
  }, [path]);
  useEffect(() => {
    if (words !== null) return;
    const give = answer.current;
    answer.current = null;
    if (give !== null && controls.current !== null) give(controls.current);
  }, [words, controls]);
  const close = (give: (editor: EditorControls) => void) => {
    answer.current = give;
    setWords(null);
  };
  return {
    words,
    ask: setWords,
    pick: (link: LinkTarget) => close((editor) => editor.applyLink(link)),
    cancel: () => close((editor) => editor.cancelLink()),
  };
}
