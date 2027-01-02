/**
 * A phone's copy can be 30,000 notes. What is drawn asks its database for what it shows
 * (`mirrorFolders.ts`, `mirrorNotes.ts`, `mirrorSearchAsked.ts`); reading the whole list stops the app
 * while it is parsed. A file may leave this list. One that has to join it is the sync, or a copy that cannot be asked.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@jest/globals";

const FEATURES = join(__dirname, "../../features");

/** Read it whatever the copy is: the sync and its upkeep, which compare every note with the server's. */
const SYNC = [
  "offline/mirrorFolder.ts",
  "offline/mirrorListing.ts",
  "offline/mirrorSync.ts",
  "offline/useMirrorSync.ts",
  // Only for a change waiting to be sent whose note has moved.
  "offline/changes/useWaitingLists.ts",
];
/** Only where the copy cannot be asked: an older app's files, the desktop app's store. */
const INSTEAD = [
  "console/home/useHomeSource.ts",
  "offline/mirror.ts",
  "offline/mirrorFolders.ts",
  "offline/mirrorHeld.ts",
  "offline/mirrorLists.ts",
  "offline/mirrorMove.ts",
  "offline/mirrorNotes.ts",
  "offline/mirrorSearch.ts",
  "offline/offlineNotes/api.ts",
  "offline/useDeviceSearch.ts",
];

test("nothing new reads the whole list of notes", () => {
  const readers = (readdirSync(FEATURES, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/mirrorStore[A-Z]?\w*(\.web)?\.ts$/.test(file))
    .filter((file) => /\b(readIndex|readableIndex|mirroredTree)\(/.test(readFileSync(join(FEATURES, file), "utf8").replace(/^\s*(\*|\/\/).*$/gm, "")))
    .map((file) => file.replaceAll("\\", "/"));
  expect(readers.sort()).toEqual([...SYNC, ...INSTEAD].sort());
});
