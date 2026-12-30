import { createContext } from "react";

/** Whether the open note is being recorded into right now, for its editor: the transcript it folds is only the one so far. */
export const NoteRecording = createContext(false);
