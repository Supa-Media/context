import type { ProjectView } from "./manifest.js";
import type { NoteQueryInput, NotePage, NoteRow } from "../sdk/data.js";

export function queryProjects(queryPage: (input: NoteQueryInput) => Promise<NotePage>, folder: string, view?: ProjectView): Promise<NoteRow[]>;

export const readProjectIndex: typeof import("./workspace.js").projectDirectoryIndex.read;
