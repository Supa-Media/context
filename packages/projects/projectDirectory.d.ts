import type { NoteQueryInput, NotePage, NoteRow } from "../sdk/data.js";

export function queryProjects(queryPage: (input: NoteQueryInput) => Promise<NotePage>, folder: string, view?: "controller" | "list"): Promise<NoteRow[]>;
