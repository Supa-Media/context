/** A project's front note read and saved for its comments: the same reads and saves the Mail page makes (`packages/mail/screens/page/useMailIO.ts`). */

import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo } from "react";
import type { MailNoteIO } from "../../../appDoors/mail/mailThread";
import { useReadNote } from "../../useReadNote";
import { useWriteNote } from "../../useWriteNote";

export function useProjectNoteIO(workspaceId: string): Pick<MailNoteIO, "read" | "write"> {
  const readNote = useReadNote();
  const writeNote = useWriteNote();
  return useMemo(() => {
    const id = workspaceId as Id<"workspaces">;
    return {
      read: (path) => readNote({ workspaceId: id, path }),
      write: (path, text, expectedEtag) => writeNote({ workspaceId: id, path, text, expectedEtag }),
    };
  }, [readNote, writeNote, workspaceId]);
}
