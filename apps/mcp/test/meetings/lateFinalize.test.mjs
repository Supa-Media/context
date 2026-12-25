/** A finalize the app sends late: when the meeting ended and how long it ran. Last, because the sections before count notes. */

import { MEETING_PREFIX, TOKEN_OWNER, meetingRequest } from "./fixtures.mjs";

/** @param {(label: string, ok: boolean) => void} check */
export async function runMeetingLateFinalizeChecks(check, harness) {
  const { env, recorder } = harness;
  /*
    The app hands over a meeting, not its event log, and a Mac offline hands it
    over late. Both the end and the length were the gateway's own guess: the
    time the connection came back, and "0s" (seen on a real Mac, 2026-12-24).
  */
  const late = async (suffix, finalizeBody) => {
    const id = `mtg_${suffix.repeat(10)}`;
    await meetingRequest(env, TOKEN_OWNER, "/meetings/sessions", {
      body: { id, title: `Late ${suffix}`, startedAt: "2026-09-02T09:00:00.000Z", state: "finalizing", notes: "typed" },
    });
    const done = await meetingRequest(env, TOKEN_OWNER, `/meetings/sessions/${id}/finalize`, { body: finalizeBody });
    return { done, record: JSON.parse(recorder.get(`${MEETING_PREFIX}${id}.json`).body) };
  };
  const endedAt = "2026-09-02T09:01:00.000Z";
  const sentLate = await late("hq", { events: [{ type: "end", at: endedAt }], recordedMs: 55_000 });
  check("a finalize sent late keeps the time the meeting ended", sentLate.done.status === 200 && sentLate.record.endedAt === endedAt);
  check("...and the length the device recorded", sentLate.record.recordedMs === 55_000);
  const tooLong = await late("jq", { events: [{ type: "end", at: endedAt }], recordedMs: 9e12 });
  check("a length longer than the meeting is cut to the meeting", tooLong.record.recordedMs === 60_000);
  const notANumber = await late("kq", { events: [{ type: "end", at: endedAt }], recordedMs: "55000" });
  check("a length that is not a number is ignored, and the note is still written", notANumber.done.status === 200 && notANumber.record.recordedMs === 0);
}
