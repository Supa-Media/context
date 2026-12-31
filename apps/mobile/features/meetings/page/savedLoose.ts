import { FOLDER_REJECTED_NOTICE, rejectionNotice } from "../landing";
import { notesOnlyOnDevice, pendingSteps, type MeetingRecord } from "../record";

/** Said by `meetingLanding` too, with the way to add them. */
export const LEFT_OVER = "meeting-left-over";

/**
 * What a saved meeting still has to be told about, in the order it matters, or
 * nothing. A meeting with none of these is simply its note, and the page goes
 * there; with one it stays, because the note cannot say it.
 */
export function savedLoose(record: MeetingRecord): { id: string; line: string }[] {
  const lines: { id: string; line: string }[] = [];
  if (notesOnlyOnDevice(record)) lines.push({ id: "meeting-notes-stranded", line: "What you typed after this was written up is on this device only. Open the note to add it." });
  if (record.leftOver !== undefined) lines.push({ id: LEFT_OVER, line: record.leftOver.length > 0 ? "Some of this meeting's words are only on this device." : "This device has a different copy of this meeting." });
  if (record.rejection !== undefined) lines.push({ id: "meeting-rejection", line: `Part of this meeting was not sent. ${rejectionNotice(record.rejection)}` });
  /*
    Words and typing only. A `session` step is pending on every meeting the
    moment its note lands, so counting it would say this of all of them.
  */
  else if (pendingSteps(record).some((step) => step.kind === "segments" || step.kind === "notes")) {
    lines.push({ id: "meeting-still-sending", line: "The rest of this meeting is still being sent from this device." });
  }
  if (record.folderRejected === true) lines.push({ id: "meeting-folder-rejected", line: FOLDER_REJECTED_NOTICE });
  return lines;
}
