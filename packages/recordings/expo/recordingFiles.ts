import { Directory, File, Paths } from "expo-file-system";

/** Where an iPhone's `expo-audio` writes: `<caches>/ExpoAudio/recording-<uuid>`. */
const RECORDING_DIR = "ExpoAudio";

/** The recorders this app holds right now, a meeting's and a spoken message's. Their files are not leftovers. */
export const openInputs = new Set<{ readonly uri: string | null }>();

const nameOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

/**
 * Delete the sound an earlier run left where an iPhone records, and answer how much would not go.
 *
 * An iPhone meeting's file has two names: this one, and a protected one beside the meeting's clips
 * (`expo/activeWav.ts`), made before the first word. A crash leaves both. Recovery reads only the protected one, and
 * erasing a meeting deletes only that one, so without this the whole meeting stays here until iOS wants the space.
 * Taking this name away does not touch the other.
 *
 * A file in use is told by its name, never its whole address: iOS lists `/private/var/…` for what a recorder calls
 * `/var/…`, and a mismatch would delete the meeting being recorded. `everything` takes the open ones too: signing out.
 *
 * Android writes elsewhere, and its files are named by their markers (`expo/androidFile.ts`).
 */
export function sweepLeftovers(everything = false): number {
  let left = 0;
  try {
    const directory = new Directory(Paths.cache, RECORDING_DIR);
    if (!directory.exists) return 0;
    const open = new Set(everything ? [] : [...openInputs].map((input) => input.uri && nameOf(input.uri)));
    for (const entry of directory.list()) {
      if (open.has(nameOf(entry.uri))) continue;
      try { entry.delete(); } catch { if (entry.exists) left++; }
    }
  } catch { left++; }
  return left;
}

/**
 * Delete, and never let the delete be the thing that breaks a meeting.
 *
 * Takes a uri rather than a `File` because `new File(uri)` is itself a call
 * that can throw — a path the file system will not accept — and the one place
 * that must never throw is the sweep on the way out of a recording.
 */
export function discard(uri: string): void {
  try {
    new File(uri).delete();
  } catch {
    // A file that was never written, one already collected, or a path this
    // build cannot make a handle for. Nothing to do, and nothing worth telling
    // somebody in a meeting about.
  }
}

/**
 * A window of a file, or `null` if it cannot be read right now.
 *
 * The handle is closed on every path. A recorder is writing into this file
 * ten times a second, and a leaked descriptor per tick is a meeting that
 * stops being able to open its own recording somewhere around the twentieth
 * minute.
 */
export function readRange(file: File, at: number, length: number): Uint8Array | null {
  let handle: { close(): void; readBytes(length: number): Uint8Array; offset: number | null } | null =
    null;
  try {
    handle = file.open();
    handle.offset = at;
    const bytes = handle.readBytes(length);
    return bytes.length === 0 ? null : bytes;
  } catch {
    return null;
  } finally {
    try {
      handle?.close();
    } catch {
      // Nothing to do with it, and not worth a chip in somebody's meeting.
    }
  }
}
