import { signOutWarning } from "./copy";
import type { OutboxCounts } from "./outbox";

/** What signing out would delete from this device, by kind. */
export interface SignOutLosses {
  changes: OutboxCounts;
  /** Meetings whose words are in no note yet. */
  meetings: number;
  /** Other meetings with audio still to be transcribed. */
  meetingAudio: number;
  /** Feedback reports that have not gone. */
  reports: number;
}

/** What the question says: one kind is a sentence, more are a list under a line. */
export type SignOutQuestionBody =
  | { kind: "sentence"; text: string }
  | { kind: "list"; lead: string; items: string[]; close: string };

export const BUCKET_UNTOUCHED = "Your bucket is untouched.";

/** `null` when signing out would lose nothing, and there is nothing to ask. */
export function signOutQuestion(losses: SignOutLosses): SignOutQuestionBody | null {
  const { changes, meetings, meetingAudio, reports } = losses;
  const waiting = changes.pending + changes.conflicted + changes.rejected;
  const items: string[] = [];
  if (waiting > 0) {
    items.push(one(waiting) ? "1 change that hasn't reached your bucket" : `${waiting} changes that haven't reached your bucket`);
  }
  if (meetings > 0) {
    items.push(one(meetings) ? "1 meeting that hasn't been saved to your workspace" : `${meetings} meetings that haven't been saved to your workspace`);
  }
  if (meetingAudio > 0) {
    items.push(`Audio from ${meetingAudio} ${one(meetingAudio) ? "meeting" : "meetings"} that hasn't been transcribed`);
  }
  if (reports > 0) {
    items.push(one(reports) ? "1 feedback report that hasn't been sent" : `${reports} feedback reports that haven't been sent`);
  }
  if (items.length === 0) return null;
  if (items.length > 1) return { kind: "list", lead: "Signing out deletes:", items, close: BUCKET_UNTOUCHED };
  return { kind: "sentence", text: `${sentence(losses)} ${BUCKET_UNTOUCHED}` };
}

/** The one kind that is waiting, in a sentence. Changes and audio keep the ones they have had. */
function sentence({ changes, meetings, meetingAudio, reports }: SignOutLosses): string {
  if (meetings > 0) {
    return one(meetings)
      ? "1 meeting hasn't been saved to your workspace. Signing out deletes it."
      : `${meetings} meetings haven't been saved to your workspace. Signing out deletes them.`;
  }
  if (reports > 0) {
    return one(reports)
      ? "1 feedback report hasn't been sent. Signing out deletes it."
      : `${reports} feedback reports haven't been sent. Signing out deletes them.`;
  }
  return signOutWarning(changes, meetingAudio) ?? "";
}

function one(count: number): boolean {
  return count === 1;
}
