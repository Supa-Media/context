import { projectIdsForCopies } from "./projectIds.js";

/** A copied project is another project. With Projects off a copy keeps its text, as a save there keeps an ID. */
export const noteCopied = (store, { notes, isOn }) => projectIdsForCopies(store, notes, isOn);
