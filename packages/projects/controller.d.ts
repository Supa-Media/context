import type { ReadBudget } from "../sdk/readNoteRows.js";
import type { NoteQueryInput, NotePage } from "../sdk/data.js";
import type { ProjectDiagnosis } from "./diagnoseProject.js";

type RecordNote = {
  path: string;
  properties: Readonly<Record<string, string | readonly string[]>>;
};
type IndexedNote = RecordNote & {
  noteId?: string;
  lifecycle?: { own: boolean; sealed?: boolean; text: string | null };
};
export type ControllerSnapshot = {
  rows: (RecordNote & { noteId: string; title: string; diagnosis: ProjectDiagnosis })[];
  fallback: boolean;
};
export function groupFor(state: string): number;
export function readController(
  source: {
    queryNotes?(input: NoteQueryInput): Promise<NotePage>;
    loadProjects?(): Promise<readonly IndexedNote[] | null>;
  },
  options: { folder: string; project?: string; include: (row: RecordNote) => boolean },
  budget?: ReadBudget,
): Promise<ControllerSnapshot>;
