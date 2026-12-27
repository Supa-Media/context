import { describe, expect, test, vi } from "vitest";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, DICTATION_CONSENT_VERSION, TRANSCRIPTION_CONSENT_REQUIRED } from "@context/shared";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { asUser, captureError, createUser, errorCode, setupTest, type TestConvex } from "../fixtures.helpers";
import { CHUNK, configureWorker, workerReturning } from "./fixtures.helpers";

/**
 * Speaking a message (SUPA-388) is asked about, kept and refused apart from meetings.
 *
 * ## Sabotage record
 *
 * Each applied, run, seen to fail the named case, and reverted:
 *  1. `about` not passed to `hasConsent` → "a yes to meetings doesn't let a spoken message through, or the reverse";
 *  2. `NO_MEETING_ANSWER` not hidden from the answer → "a yes to speaking alone says nothing about meetings";
 *  3. the version check left on the meetings version → "a yes to speaking alone says nothing about meetings";
 *  4. `withdrawnAt` cleared on a yes to speaking → "a yes to speaking doesn't turn meetings back on".
 */

vi.setConfig({ testTimeout: 20_000 });

const transcribeChunk = api.functions.meetings.transcribe.transcribeChunk;
const consent = api.functions.transcriptionConsent;
const SPOKEN = { ...CHUNK, about: "dictation" as const };
const SPEAKING = { version: DICTATION_CONSENT_VERSION, about: "dictation" as const };
const MEETINGS = { version: CLOUD_TRANSCRIPTION_CONSENT_VERSION };

async function refused(t: TestConvex, userId: Id<"users">, chunk: typeof CHUNK | typeof SPOKEN) {
  const requests = workerReturning([{ startMs: 0, endMs: 10, text: "should never be heard" }]);
  expect(errorCode(await captureError(() => asUser(t, userId).action(transcribeChunk, chunk)))).toBe(TRANSCRIPTION_CONSENT_REQUIRED);
  expect(requests).toHaveLength(0);
}
async function heard(t: TestConvex, userId: Id<"users">, chunk: typeof CHUNK | typeof SPOKEN) {
  const requests = workerReturning([{ startMs: 0, endMs: 10, text: "hello" }]);
  expect((await asUser(t, userId).action(transcribeChunk, chunk)).segments).toHaveLength(1);
  expect(requests).toHaveLength(1);
}

describe("speaking a message has its own answer", () => {
  test("a yes to meetings doesn't let a spoken message through, or the reverse", async () => {
    const t = setupTest();
    configureWorker();
    const meets = await createUser(t, "meets@example.invalid");
    await asUser(t, meets).mutation(consent.allowTranscription, MEETINGS);
    await heard(t, meets, CHUNK);
    await refused(t, meets, SPOKEN);
    const speaks = await createUser(t, "speaks@example.invalid");
    await asUser(t, speaks).mutation(consent.allowTranscription, SPEAKING);
    await heard(t, speaks, SPOKEN);
    await refused(t, speaks, CHUNK);
  });

  test("a yes to speaking alone says nothing about meetings", async () => {
    const t = setupTest();
    const me = asUser(t, await createUser(t, "alone@example.invalid"));
    await me.mutation(consent.allowTranscription, SPEAKING);
    expect(await me.query(consent.myTranscriptionConsent, {})).toMatchObject({ allowed: false, outdated: false, answeredVersion: null, grantedAt: null, dictation: { allowed: true } });
    // Turning meetings off with no answer there leaves this one alone.
    await me.mutation(consent.withdrawTranscription, {});
    expect(await me.query(consent.myTranscriptionConsent, {})).toMatchObject({ dictation: { allowed: true } });
  });

  test("each is turned off without the other, and stops the next recording", async () => {
    const t = setupTest();
    configureWorker();
    const userId = await createUser(t, "both@example.invalid");
    const me = asUser(t, userId);
    await me.mutation(consent.allowTranscription, SPEAKING);
    await me.mutation(consent.allowTranscription, MEETINGS);
    await me.mutation(consent.withdrawTranscription, { about: "dictation" });
    await refused(t, userId, SPOKEN);
    await heard(t, userId, CHUNK);
    await me.mutation(consent.allowTranscription, SPEAKING);
    await me.mutation(consent.withdrawTranscription, {});
    await heard(t, userId, SPOKEN);
    await refused(t, userId, CHUNK);
  });

  test("a yes to speaking doesn't turn meetings back on", async () => {
    const t = setupTest();
    configureWorker();
    const userId = await createUser(t, "off@example.invalid");
    const me = asUser(t, userId);
    await me.mutation(consent.allowTranscription, MEETINGS);
    await me.mutation(consent.withdrawTranscription, {});
    await me.mutation(consent.allowTranscription, SPEAKING);
    expect(await me.query(consent.myTranscriptionConsent, {})).toMatchObject({ allowed: false, dictation: { allowed: true } });
    await refused(t, userId, CHUNK);
  });

  test("a yes to other words is refused", async () => {
    const t = setupTest();
    const me = asUser(t, await createUser(t, "words@example.invalid"));
    const error = await captureError(() => me.mutation(consent.allowTranscription, { version: DICTATION_CONSENT_VERSION + 1, about: "dictation" }));
    expect(errorCode(error)).toBe("DISCLOSURE_OUTDATED");
    expect(await me.query(consent.myTranscriptionConsent, {})).toMatchObject({ dictation: { allowed: false } });
  });

  test("the audio is sent on without saying what it was for", async () => {
    const t = setupTest();
    configureWorker();
    const userId = await createUser(t, "sent@example.invalid");
    await asUser(t, userId).mutation(consent.allowTranscription, SPEAKING);
    const requests = workerReturning([]);
    await asUser(t, userId).action(transcribeChunk, SPOKEN);
    expect(JSON.stringify(requests)).not.toContain("dictation");
  });
});
