/**
 * Whether the note editor's new controls are here (SUPA-341): the web build has
 * them (a browser, and the desktop app that hosts it), the iPhone app does not.
 *
 * The platform and nothing else, so no saved setting can move either one. The
 * iPhone app stays off until somebody has tried a press and a hold on a real
 * iPhone; turning it on is a change here and in `noteUxWebOnly.test.ts`.
 *
 * Not in `noteUx.ts`: the iPhone's web view bundles that file, and is told the
 * answer rather than working one out (there, the platform would say web).
 */

import { Platform } from "react-native";

export function useNoteUx(): boolean {
  return Platform.OS === "web";
}
