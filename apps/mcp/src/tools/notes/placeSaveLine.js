/** What a save's answer adds for where the note sits: the website's line, or whether a chat's reminder is scheduled. */

import { routineScheduleLine } from "../../notes/routineConfirm.js";
import { websiteSaveLine } from "./websiteSaveLine.js";

/** The line for the note saved at `path` (asked for as `asked`), or null: most places have none. */
export async function placeSaveLine(store, asked, path, body) {
  return websiteSaveLine([asked, path], body) ?? (await routineScheduleLine(store, path));
}
