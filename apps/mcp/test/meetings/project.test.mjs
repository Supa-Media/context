/**
 * A meeting's project, from the device to its note, and kept when the note is written again: a finish that stopped
 * before its receipt writes the whole note from the meeting a second time.
 *
 * Sabotage: `publishMeetingNote` writing `markdown` where it asks `over` fails the last of these.
 */

import { MEETING_PREFIX, TOKEN_OWNER, createMeetingHarness, keysIn, meetingRequest, segment } from "./fixtures.mjs";

/** @param {(label: string, ok: boolean) => void} check */
export async function runMeetingProjectChecks(check) {
  const harness = await createMeetingHarness();
  const { env, recorder } = harness;
  const meeting = async (letters, title, project) => {
    const id = `mtg_${letters.repeat(10)}`;
    const route = `/meetings/sessions/${id}`;
    const send = (path, body) => meetingRequest(env, TOKEN_OWNER, path, { body });
    await send("/meetings/sessions", { id, title, project, startedAt: "2026-09-03T09:00:00.000Z", events: [{ type: "start", at: "2026-09-03T09:00:00.000Z" }] });
    await send(`${route}/segments`, { segments: [segment(`seg-${letters}`, 0, "One thing said.")] });
    const key = () => keysIn(recorder, "").find((each) => each.endsWith(".md") && each.toLowerCase().includes(title.toLowerCase()));
    return { id, key, finish: () => send(`${route}/finalize`, { events: [{ type: "end", at: "2026-09-03T09:01:00.000Z" }] }), text: () => recorder.get(key())?.body ?? "" };
  };
  try {
    const filed = await meeting("pq", "Roadmap", "SUPA-12");
    const done = await filed.finish();
    check("a meeting's project is written on its note", done.status === 200 && /^project: SUPA-12$/m.test(filed.text()));

    const odd = await meeting("pr", "Retro", "not a project");
    check("one that is not an ID never stops the meeting", (await odd.finish()).status === 200 && !/^project:/m.test(odd.text()));

    const cut = await meeting("ps", "Offsite", undefined);
    harness.failPut = (url) => (url.includes(`${MEETING_PREFIX}${cut.id}`) && cut.key() !== undefined ? 503 : null);
    const first = await cut.finish();
    harness.failPut = null;
    check("a finish cut after its note was written is tried again", first.status === 503 && cut.text() !== "");
    recorder.set(cut.key(), { body: cut.text().replace(/^status:/m, "project: SUPA-9\nstatus:"), etag: "typed1" });
    const again = await cut.finish();
    check("...and keeps the project somebody gave the note meanwhile",
      again.status === 200 && /^project: SUPA-9$/m.test(cut.text()) && cut.text().split("One thing said.").length === 2);
  } finally {
    harness.restoreAll();
  }
}
