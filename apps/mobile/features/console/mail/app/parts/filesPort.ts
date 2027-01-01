/** Where this page keeps files, and the note the messages being drawn are in, which is what opens theirs. */

import { createContext } from "react";
import type { FilesPort } from "../data/attachments";

export const FilesContext = createContext<FilesPort | null>(null);
export const NoteContext = createContext<string | null>(null);
