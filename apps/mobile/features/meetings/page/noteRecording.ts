import { createContext, type ReactElement } from "react";

/** Whether the open note is being recorded into right now, for its editor: the transcript it folds is only the one so far. */
export const NoteRecording = createContext(false);

/** Carrying a meeting on, from the line of facts under its note's title: what goes on the line, and what is said under it. */
export interface ResumeOffer {
  readonly link: ReactElement;
  readonly problem: string | null;
}

/** `null` where the meeting cannot be carried on: any other note, one being recorded, one that may only be read. */
export const NoteResume = createContext<ResumeOffer | null>(null);
