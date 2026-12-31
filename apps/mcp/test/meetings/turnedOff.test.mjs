/**
 * Meetings switched off in the middle of one: the recording is still saved, a finish that failed is tried again and ends
 * as one whole note, and that note opens like any other. Only the two meeting tools go. A harness of its own, because
 * the switch belongs to the whole workspace.
 *
 * Both names are switched off: today's plugin, and the app Meetings becomes once its manifest is registered
 * (`packages/meetings/manifest.js`), so this holds across that change.
 *
 * Sabotage: the meeting routes answering 404 while the switch is off fails 7 of these.
 */

import { ENABLEMENT_KEY } from "../../src/plugins/enablement.js";
import { MEETING_PREFIX, TOKEN_OWNER, callTool, createMeetingHarness, keysIn, meetingRequest, segment } from "./fixtures.mjs";

const ID = `mtg_${"mq".repeat(10)}`;
const ROUTE = `/meetings/sessions/${ID}`;
const OFF = JSON.stringify({ version: 1, enabled: [], disabled: ["context-meetings", "context-app-meetings"] });

/** @param {(label: string, ok: boolean) => void} check */
export async function runMeetingTurnedOffChecks(check) {
  const harness = await createMeetingHarness();
  const { env, recorder } = harness;
  const send = (path, body) => meetingRequest(env, TOKEN_OWNER, path, { body });
  try {
    await send("/meetings/sessions", {
      id: ID, title: "Budget", startedAt: "2026-09-03T09:00:00.000Z", events: [{ type: "start", at: "2026-09-03T09:00:00.000Z" }],
    });
    await send(`${ROUTE}/segments`, { segments: [segment("seg-off-1", 0, "Said before the switch.")] });

    recorder.set(ENABLEMENT_KEY, { body: OFF, etag: "off1" });
    const listed = await callTool(env, TOKEN_OWNER, "list_meetings");
    check("with Meetings off, its tools are refused", /is turned off in this context/.test(listed));

    const after = await send(`${ROUTE}/segments`, { segments: [segment("seg-off-2", 4_000, "Said after the switch.")] });
    check("...but a meeting being recorded goes on being saved", after.status === 200 && after.body?.segmentCount === 2);
    const typed = await send(`${ROUTE}/notes`, { markdown: "typed after the switch" });
    check("...and so do its typed notes", typed.status === 200);

    const notes = () => keysIn(recorder, "").filter((key) => key.endsWith(".md") && /budget/i.test(key));
    harness.failPut = (url) => (/budget/i.test(url) ? 503 : null);
    const failed = await send(`${ROUTE}/finalize`, { events: [{ type: "end", at: "2026-09-03T09:01:00.000Z" }] });
    harness.failPut = null;
    check("a finish that can't reach storage says to try again", failed.status === 503 && notes().length === 0);
    check("...and keeps every word", JSON.parse(recorder.get(`${MEETING_PREFIX}${ID}.json`).body).transcript.length === 2);

    const done = await send(`${ROUTE}/finalize`, {});
    const again = await send(`${ROUTE}/finalize`, {});
    check("the retry finishes it", done.status === 200 && done.body?.state === "complete");
    check("...into one note, however often it is asked", again.body?.notePath === done.body?.notePath && notes().length === 1);

    const read = await callTool(env, TOKEN_OWNER, "read_note", { path: done.body?.notePath });
    const text = JSON.stringify(read);
    const once = (words) => text.split(words).length === 2;
    check("the note opens with Meetings off, each word in it once",
      ["Said before the switch.", "Said after the switch.", "typed after the switch"].every(once));
  } finally {
    harness.restoreAll();
  }
}
