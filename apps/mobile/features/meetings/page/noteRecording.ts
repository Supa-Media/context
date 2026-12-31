import { createContext, type ReactElement } from "react";

/** Whether the open note is being recorded into right now, for its editor: the transcript it folds is only the one so far. */
export const NoteRecording = createContext(false);

/** What the line of facts under a meeting note's title says of carrying it on. */
export interface ResumeOffer {
  readonly onResume: () => void;
  /** Its summary is being written, which is said in Resume's place. */
  readonly writing: boolean;
  /** Resume was pressed and nothing started. */
  readonly failed: boolean;
}

/** The same, drawn by the app's package: what goes on the line, and what is said under it. */
export interface DrawnOffer {
  readonly link: ReactElement;
  readonly problem: string | null;
}

/** `null` where the meeting cannot be carried on: any other note, one being recorded, one that may only be read. */
export const NoteResume = createContext<ResumeOffer | DrawnOffer | null>(null);
