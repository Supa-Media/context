/** The one thing the app kept working on and could not finish alone, as the line that stays (`quietLines.ts`). */
import { useMemo } from "react";
import type { ToastSpec } from "../../../design/components/Toast";
import { unfinishedLine, unsavedLine } from "../quietLines";
import type { BesideNoteValues } from "./useBesideNote";
import type { ContextMovesValues } from "./useContextMoves";
import type { UnsavedWordsValues } from "./useUnsavedWords";

type StayingLineDeps =
  & Pick<BesideNoteValues, "select">
  & Pick<ContextMovesValues, "resumeContextMove" | "unfinishedMoves">
  & Pick<UnsavedWordsValues, "unsavedPaths">;

export function useStayingLine({ select, resumeContextMove, unfinishedMoves, unsavedPaths }: StayingLineDeps): { stayingLine: ToastSpec | null } {
  // Somebody's words come before a folder that can wait. The next is said once this one is dealt with.
  const path = unsavedPaths[0];
  const move = unfinishedMoves[0];
  const stayingLine = useMemo(
    () =>
      path !== undefined
        ? unsavedLine(path, () => void select(path))
        : move !== undefined
          ? unfinishedLine(move, () => resumeContextMove(move.id))
          : null,
    [move, path, resumeContextMove, select],
  );
  return { stayingLine };
}

export type StayingLineValues = ReturnType<typeof useStayingLine>;
