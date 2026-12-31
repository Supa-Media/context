import { useMemo, useSyncExternalStore } from "react";
import type { WaitingOnDevice } from "../../console/settings/panels/AppWaiting";
import { writeClipboard } from "../../design/clipboard";
import { meetings, type MeetingsController } from "../controller";
import { deleteWaiting, leftWaiting, sendWaiting, wordsOnlyHere, type Here } from "../leftWaiting";
import { meetingsApp } from "../meetingsApp";
import type { MeetingsApp } from "../protocol";

/** What Meetings still has on this device for one workspace, for the page it was turned off on. */
export const useMeetingsWaiting = (here: Here) => useWaitingOver(meetings, meetingsApp, here);

export function useWaitingOver(controller: MeetingsController, app: MeetingsApp, here: Here): readonly WaitingOnDevice[] {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return useMemo(() => {
    const { records, audio } = snapshot;
    const { unsaved, onlyHere, removing } = leftWaiting(snapshot, here);
    // Copy takes text only, so nobody deletes a recording believing they copied it.
    const soundIn = (ids: readonly string[]) => ids.some((id) => (audio[id]?.kept ?? 0) > 0 || records.some((each) => each.session.id === id && each.localQueue !== undefined));
    const copy = (ids: readonly string[]) => {
      const words = wordsOnlyHere(records, ids);
      return words === "" ? null : () => writeClipboard(words);
    };
    const lines: WaitingOnDevice[] = [];
    if (unsaved.length > 0) {
      const one = unsaved.length === 1;
      lines.push({
        id: "meetings-unsaved",
        words: one ? "1 meeting isn't fully saved yet. The rest is only on this device." : `${unsaved.length} meetings aren't fully saved yet. The rest is only on this device.`,
        send: { label: "Send now", busy: "Sending…", failed: "It couldn't be sent just now. It's still on this device.", run: () => sendWaiting(controller, app, unsaved) },
        copy: copy(unsaved),
        remove: {
          question: one ? "Delete the rest of 1 meeting?" : `Delete the rest of ${unsaved.length} meetings?`,
          means: `${goes(soundIn(unsaved), copy(unsaved) !== null)} Notes already saved stay.`,
          run: () => deleteWaiting(app, unsaved),
        },
      });
    }
    if (onlyHere.length > 0) {
      const one = onlyHere.length === 1;
            lines.push({
        id: "meetings-only-here",
        words: one ? "1 saved meeting has something that is only on this device." : `${onlyHere.length} saved meetings have something that is only on this device.`,
        send: null,
        copy: copy(onlyHere),
        remove: {
          question: one ? "Delete what 1 saved meeting has only here?" : `Delete what ${onlyHere.length} saved meetings have only here?`,
          means: `${goes(soundIn(onlyHere), copy(onlyHere) !== null)} The saved notes stay.`,
          run: () => deleteWaiting(app, onlyHere),
        },
      });
    }
    if (removing.length > 0) {
      const one = removing.length === 1;
      const noteOnly = records.every(({ session, removal }) => !removing.includes(session.id) || removal !== undefined);
      lines.push({
        id: "meetings-removing",
        words: noteOnly
          ? one ? "1 deleted meeting's saved note is not in the trash yet." : `The saved notes of ${removing.length} deleted meetings are not in the trash yet.`
          : one ? "1 deleted meeting is still on this device." : `${removing.length} deleted meetings are still on this device.`,
        // Already agreed to, so it is not asked again.
        send: { label: "Delete now", busy: "Deleting…", failed: "It couldn't be deleted. Try again.", run: () => deleteWaiting(app, removing) },
        copy: null,
        remove: null,
      });
    }
    return lines;
  }, [app, controller, here, snapshot]);
}

function goes(sound: boolean, words: boolean): string {
  if (!sound) return "The words leave this device for good.";
  return words ? "The words and the sound leave this device for good. Copy takes only the words." : "The sound leaves this device for good.";
}
