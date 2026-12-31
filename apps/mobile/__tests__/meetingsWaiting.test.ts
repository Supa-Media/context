import { describe, expect, test } from "@jest/globals";
import { emptyAck, meetingsWaiting, type MeetingRecord } from "../features/meetings/protocol";

/**
 * What still waits when somebody turns Meetings off. `stoppedAtEachStep.test.ts` asks the same of real saves: once a
 * meeting is one whole note, nothing waits.
 */
const words = [{ id: "s1", text: "ship it", startMs: 0, endMs: 900, isFinal: true }];
const note = { notePath: "meetings/2026/a.md" };

function record(session: Record<string, unknown>, over: Partial<MeetingRecord> = {}): MeetingRecord {
  return {
    version: 1,
    workspaceId: "ws1",
    session: { id: "m1", title: "Plan", notes: "", transcript: words, notePath: null, ...session },
    acked: emptyAck(),
    destination: null,
    runningSince: null,
    updatedAt: 0,
    attempts: 0,
    ...over,
  } as MeetingRecord;
}
const sent = { acked: { ...emptyAck(), segmentIds: ["s1"], finalized: true } };
const refused = (code: string) => ({ rejection: { code, message: "no", noticedAt: 0 } });

const place = (one: MeetingRecord) => {
  const waiting = meetingsWaiting([one]);
  const [found, more] = (Object.keys(waiting) as (keyof typeof waiting)[]).filter((name) => waiting[name].length > 0);
  expect(more).toBeUndefined();
  return found ?? null;
};

describe("saving keeps running", () => {
  test.each([
    ["while a meeting records", record({ state: "recording" })],
    ["while a meeting records, though a save of it was refused", record({ state: "recording" }, refused("forbidden"))],
    ["while late words are owed, whatever was typed after the end", record({ state: "complete", ...note, notes: "one more thing" })],
    ["while it is paused, though everything so far was sent", record({ state: "paused" }, sent)],
    ["while the note is being finished", record({ state: "finalizing" })],
    ["when the server took the ending and hasn't named the note", record({ state: "finalizing" }, sent)],
    ["after a failed try that will be made again", record({ state: "finalizing" }, { attempts: 2, lastError: "offline" })],
    ["while the Mac app holds it, since its queue may never send it", record({ state: "finalizing" }, { handedOver: true })],
    ["while a finished note still lacks words", record({ state: "complete", ...note })],
    ["while a discarded meeting is being removed", record({ state: "complete", ...note }, { ...sent, discarding: true })],
  ])("%s", (_name, one) => expect(place(one)).toBe("working"));
});

describe("saving may stop, and the meeting is named for the person", () => {
  test.each([
    ["one that was refused", record({ state: "finalizing" }, refused("forbidden"))],
    ["one that ran out of tries", record({ state: "finalizing" }, refused("RETRIES_EXHAUSTED"))],
    ["one that failed", record({ state: "failed" })],
    ["words the finished note was left without", record({ state: "complete", ...note }, { ...sent, leftOver: ["s1"] })],
    ["late words that were refused, with notes typed after the end", record({ state: "complete", ...note, notes: "one more thing" }, refused("forbidden"))],
    ["late words that were refused", record({ state: "complete", ...note }, refused("forbidden"))],
  ])("%s can be tried again", (_name, one) => expect(place(one)).toBe("stuck"));

  test.each([
    ["notes typed after the note was finished", record({ state: "complete", ...note, notes: "one more thing" }, sent)],
    ["a different copy with no words to name", record({ state: "complete", ...note }, { ...sent, leftOver: [] })],
  ])("%s can only be copied out", (_name, one) => expect(place(one)).toBe("onlyHere"));
});

describe("nothing waits", () => {
  test.each([
    ["for a finished meeting", record({ state: "complete", ...note }, sent)],
    ["for a finished meeting that was renamed", record({ state: "complete", ...note, title: "New name" }, sent)],
    ["for an empty one", record({ state: "empty", transcript: [] })],
    ["for one that captured nothing and was refused", record({ state: "finalizing", transcript: [] }, refused("NOTHING_CAPTURED"))],
  ])("%s", (_name, one) => expect(place(one)).toBeNull());
});
