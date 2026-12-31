/**
 * WHICH RECORDINGS ARE STILL BEING RECORDED BY ANOTHER TAB OF THIS BROWSER.
 *
 * `recoverInterruptedRecordings` ends every meeting it finds `recording` when
 * a controller is configured, on the argument that a fresh process cannot be
 * holding a microphone some earlier process opened. On a phone that is true:
 * one app, one process. In a browser it is not. Every tab of context.lc reads
 * and writes the same `localStorage`, so a second tab opened while the first
 * is recording finds the first tab's meeting `recording` on disk and, before
 * this file, ended it there and then — filing a note with the first minutes
 * while the first tab went on recording into a session that was already
 * complete. When the first tab's End came, its finalize met a note at its own
 * path and took that as its own earlier write, so everything after the second
 * tab opened was never written anywhere but the device (2026-11-30: a
 * 39-minute meeting filed as its first two minutes).
 *
 * The answer is a lease the recording tab holds for as long as it records,
 * one Web Lock per meeting. The browser releases a lock the moment the tab
 * that holds it closes or crashes, which is exactly the line between "being
 * recorded somewhere" and "interrupted": a tab that died lets the next one
 * recover its meeting as before, and a tab that is alive keeps it.
 *
 * Where there are no Web Locks — React Native, an old browser, the test
 * runner — nothing is held and nothing is reported held, which is the
 * one-process behaviour this app always had.
 */

/** The lock's name: per meeting, so two meetings never wait on each other. */
export function recordingLockName(meetingId: string): string {
  return `context.lc.meetings.recording:${meetingId}`;
}

const PREFIX = recordingLockName("");

interface LockManagerLike {
  request(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: unknown) => Promise<void>,
  ): Promise<unknown>;
  query(): Promise<{ held?: Array<{ name?: string }> }>;
}

function locks(): LockManagerLike | null {
  const candidate = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  return candidate && typeof candidate.request === "function" && typeof candidate.query === "function"
    ? candidate
    : null;
}

/** Releases for the leases this tab holds, by meeting. */
const held = new Map<string, () => void>();

/**
 * Hold the lease on this meeting until `releaseRecordingLease`, the tab
 * closing, or the tab crashing, whichever is first. Holding it twice is one
 * hold. Never throws: a lease that could not be taken costs the protection,
 * never the recording.
 */
export function holdRecordingLease(meetingId: string): void {
  const manager = locks();
  if (manager === null || held.has(meetingId)) return;
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  held.set(meetingId, release);
  manager
    .request(recordingLockName(meetingId), { mode: "exclusive", ifAvailable: true }, () => released)
    .catch(() => {
      held.delete(meetingId);
    });
}

/** Let the lease go: the meeting stopped recording in this tab. */
export function releaseRecordingLease(meetingId: string): void {
  const release = held.get(meetingId);
  if (release === undefined) return;
  held.delete(meetingId);
  release();
}

/**
 * The meetings a live tab of this browser is recording right now.
 *
 * This tab's own leases are included: a controller configured again in the
 * tab that is recording (a context switch and back) has a recorder still
 * running too, so that meeting is not interrupted either. An empty set where
 * there are no Web Locks, or where the query fails, so recovery behaves as it
 * always did rather than not at all.
 */
export async function recordingElsewhere(known: readonly string[] = []): Promise<ReadonlySet<string>> {
  const manager = locks();
  if (manager === null) return new Set(known);
  try {
    const state = await manager.query();
    const ids = new Set<string>();
    for (const lock of state.held ?? []) {
      if (typeof lock?.name !== "string" || !lock.name.startsWith(PREFIX)) continue;
      const id = lock.name.slice(PREFIX.length);
      if (id !== "") ids.add(id);
    }
    return ids;
  } catch {
    return new Set(known);
  }
}
