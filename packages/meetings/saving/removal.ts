import type { MeetingLanding } from "./landing";
import type { MeetingRecord } from "./record";

/** What a discard still owes, on the record that marks it. */
export interface Removal {
  /** A confirmed discard awaiting device cleanup. Never sync or replay. */
  discarding?: true;
  /**
   * What is left of a discard once the words and the sound are off this device: moving its saved note to the trash.
   * `waits` is tried again by itself. `stays` could not be moved, and only the person's own press asks again.
   */
  removal?: "waits" | "stays";
  /** When a discard found the save that makes the note still unanswered, so the note may yet appear. */
  unansweredAt?: number;
}

/** Read back off a device, for a discarded meeting only. */
export function parseRemoval({ discarding, removal, unansweredAt }: Partial<MeetingRecord>): Removal {
  if (discarding !== true) return {};
  return {
    discarding,
    ...(removal === "waits" || removal === "stays" ? { removal } : {}),
    ...(Number.isFinite(unansweredAt) ? { unansweredAt } : {}),
  };
}

/** A discarded meeting whose words and sound are gone, and whose saved note is not in the trash yet. */
export function removalLanding({ discarding, removal }: MeetingRecord): MeetingLanding | null {
  if (!discarding || removal === undefined) return null;
  return {
    kind: "refused",
    title: "Its saved note is not in the trash yet",
    detail: removal === "waits"
      ? "The recording is deleted. The note moves to the trash when your workspace can be reached."
      : "The recording is deleted. The note could not be moved to the trash, so delete it from your files.",
    retry: "sync",
  };
}
