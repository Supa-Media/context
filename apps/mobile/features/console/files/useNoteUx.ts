/**
 * Whether this person has the note editor's new controls here (SUPA-341): the
 * one place the two flags are read together.
 *
 * `notes.editor-ux` turns them on everywhere, the iPhone app included.
 * `notes.editor-ux-web` turns them on in the web build alone (a browser, and
 * the desktop app that hosts it), so the web can go first while nobody has
 * tried a press and a hold on a real iPhone. An installed app that predates
 * the second flag does not know its name and stays off.
 *
 * Not in `noteUx.ts`: the iPhone's web view bundles that file, and is told the
 * answer rather than working one out.
 */

import { Platform } from "react-native";
import { useFlagWhereConnected } from "../../flags/useFlag";
import { NOTE_UX_FLAG } from "./noteUx";

export const NOTE_UX_WEB_FLAG = "notes.editor-ux-web";

export function useNoteUx(): boolean {
  const everywhere = useFlagWhereConnected(NOTE_UX_FLAG);
  const web = useFlagWhereConnected(NOTE_UX_WEB_FLAG);
  return everywhere || (web && Platform.OS === "web");
}
