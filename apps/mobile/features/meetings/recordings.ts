import { recordingsFor } from "../recordings/recordingsFor";

/**
 * Recording, as Context offers it to Meetings. Everything Meetings does with a microphone, unsent audio or consent goes
 * through this. Only this file names the host, so it is the one line that changes when Meetings becomes a package.
 */
export const recordings = recordingsFor("meetings");
