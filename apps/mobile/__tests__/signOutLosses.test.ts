import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { setCurrentAccount } from "../features/offline/account";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import { fakeSegment } from "../features/meetings/capture/fake";
import { memorySpool, setAudioSpool } from "../features/meetings/capture/spool";
import { meetingKey } from "../features/meetings/keys";
import { PROTOCOL_VERSION, type MeetingSession } from "../features/meetings/protocol";
import { emptyAck, metadataFingerprint, type MeetingAck, type MeetingRecord } from "../features/meetings/record";
import { seedSession } from "../features/meetings/session";
import { unsavedMeetings, wouldBeLost } from "../features/meetings/unsaved";
import { signOutQuestion, type SignOutLosses } from "../features/offline/signOutCopy";

/** What the Sign out question counts, and the words it says it in. */

let mockStore: KeyValueStore = memoryStore();
jest.mock("../features/offline/store", () => ({ openStore: () => mockStore }));
jest.mock("../features/offline/mailStore", () => ({ openMailStore: () => mockStore }));

const { signOutLosses } = require("../features/offline/signOut") as typeof import("../features/offline/signOut");
const { meetings } = require("../features/meetings/controller") as typeof import("../features/meetings/controller");

const NONE = { pending: 0, conflicted: 0, rejected: 0 };
const ID = { a: "mtg_abcdefghjkmnpqrsta", b: "mtg_abcdefghjkmnpqrstb", c: "mtg_abcdefghjkmnpqrstc" };

function record(
  id: string,
  session: Partial<MeetingSession>,
  { acked = {}, workspaceId = "w1", ...over }: { acked?: Partial<MeetingAck>; workspaceId?: string; handedOver?: true } = {},
): MeetingRecord {
  return {
    version: 1,
    workspaceId,
    session: {
      ...seedSession({
        id,
        title: "Design review",
        startedAt: "2026-09-05T18:00:00.000Z",
        source: { kind: "in-person" },
        device: { platform: "ios" },
        transcription: "cloud",
        version: PROTOCOL_VERSION,
      }),
      ...session,
    },
    destination: null,
    acked: { ...emptyAck(), ...acked },
    runningSince: null,
    updatedAt: 0,
    attempts: 0,
    ...over,
  };
}

async function keep(...records: MeetingRecord[]) {
  for (const item of records) await mockStore.set(meetingKey(item.workspaceId, item.session.id), JSON.stringify(item));
}

const words = [fakeSegment("s1", 0, "said")];
const saved = { segmentIds: ["s1"], notes: "typed", finalized: true };

beforeEach(() => {
  setCurrentAccount("account1");
  mockStore = memoryStore();
  setAudioSpool(null);
});
afterEach(() => {
  setAudioSpool(undefined);
  jest.restoreAllMocks();
});

describe("which meetings signing out would lose", () => {
  const cases: [string, MeetingRecord, boolean][] = [
    ["still recording, with nothing said yet", record(ID.a, { state: "recording" }), true],
    ["paused", record(ID.a, { state: "paused", notes: "typed" }), true],
    ["waiting to be sent", record(ID.a, { state: "finalizing", notes: "typed", transcript: words }), true],
    ["given up on, with words in it", record(ID.a, { state: "failed", notes: "typed" }), true],
    ["finished, with typing added after its note", record(ID.a, { state: "complete", notes: "typed, and more" }, { acked: saved }), true],
    ["finished, with words its note never got", record(ID.a, { state: "complete", notes: "typed", transcript: [...words, fakeSegment("s2", 1, "more")] }, { acked: saved }), true],
    ["saved", record(ID.a, { state: "complete", notes: "typed", transcript: words }, { acked: saved }), false],
    ["accepted, its note on the way", record(ID.a, { state: "finalizing", notes: "typed", transcript: words }, { acked: saved }), false],
    ["empty", record(ID.a, { state: "empty" }), false],
    ["ended with nothing in it", record(ID.a, { state: "finalizing", notes: "  " }), false],
    ["taken over by the Mac app", record(ID.a, { state: "finalizing", notes: "typed", transcript: words }, { handedOver: true }), false],
  ];
  test.each(cases)("%s", (_name, item, lost) => {
    expect(wouldBeLost(item)).toBe(lost);
  });

  test("a saved meeting whose title is still to be sent is not one", () => {
    const item = record(ID.a, { state: "complete", notes: "typed", transcript: words }, { acked: saved });
    expect(item.acked.metadata).not.toBe(metadataFingerprint(item.session));
    expect(wouldBeLost(item)).toBe(false);
  });

  test("every workspace counts, each meeting once, and one this version cannot read counts", async () => {
    const typed = { state: "finalizing" as const, notes: "typed" };
    await keep(record(ID.a, typed), record(ID.b, typed, { workspaceId: "w2" }));
    await mockStore.set(meetingKey("w2", ID.c), "{ not json");
    expect([...(await unsavedMeetings(mockStore, [record(ID.a, typed)]))].sort()).toEqual([ID.a, ID.b, ID.c]);
  });

  test("what the open app holds wins over the stored copy", async () => {
    await keep(record(ID.a, { state: "finalizing", notes: "typed" }));
    const now = record(ID.a, { state: "complete", notes: "typed" }, { acked: saved });
    expect((await unsavedMeetings(mockStore, [now])).size).toBe(0);
  });
});

describe("the whole count", () => {
  test("a meeting with unsaved words and audio is counted as a meeting, not again as audio", async () => {
    const spool = memorySpool();
    setAudioSpool(spool);
    for (const meetingId of [ID.a, ID.b]) {
      spool.keep({ meetingId, index: 0, offsetMs: 0, durationMs: 1_000 }, { kind: "bytes", bytes: new Uint8Array([1]), mimeType: "audio/wav" } as never, 0);
    }
    expect(spool.list()).toHaveLength(2);
    jest.spyOn(meetings, "getSnapshot").mockReturnValue({
      ...meetings.getSnapshot(),
      records: [record(ID.a, { state: "finalizing", notes: "typed" })],
    });
    const losses = await signOutLosses({ contextId: null, changesHere: { ...NONE, pending: 2 } });
    expect(losses).toEqual({ changes: { ...NONE, pending: 2 }, meetings: 1, meetingAudio: 1, reports: 0 });
  });

  test("a store that cannot be read holds up nothing", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const broken = () => Promise.reject(new Error("no store"));
    mockStore = { durable: true, get: broken, set: broken, remove: broken, keys: broken };
    expect(await signOutLosses({ contextId: null, changesHere: NONE })).toEqual({ changes: NONE, meetings: 0, meetingAudio: 0, reports: 0 });
  });
});

describe("the words", () => {
  const says = (over: Partial<SignOutLosses>) =>
    signOutQuestion({ changes: NONE, meetings: 0, meetingAudio: 0, reports: 0, ...over });
  const text = (value: string) => ({ kind: "sentence", text: `${value} Your bucket is untouched.` });

  test("nothing to lose, nothing to ask", () => expect(says({})).toBeNull());

  test("one kind is one sentence", () => {
    expect(says({ reports: 1 })).toEqual(text("1 feedback report hasn't been sent. Signing out deletes it."));
    expect(says({ reports: 3 })).toEqual(text("3 feedback reports haven't been sent. Signing out deletes them."));
    expect(says({ meetings: 1 })).toEqual(text("1 meeting hasn't been saved to your workspace. Signing out deletes it."));
    expect(says({ meetings: 2 })).toEqual(text("2 meetings haven't been saved to your workspace. Signing out deletes them."));
  });

  test("changes alone and audio alone keep the sentences they had", () => {
    expect(says({ changes: { pending: 1, conflicted: 1, rejected: 1 } })).toEqual(
      text("3 changes have not reached your bucket. Signing out discards them."),
    );
    expect(says({ meetingAudio: 1 })).toEqual(
      text("1 meeting's audio has not been transcribed yet \u2014 signing out deletes it from this phone."),
    );
  });

  test("two kinds or more are a list, in the brief's order", () => {
    expect(says({ changes: { ...NONE, pending: 3 }, meetings: 2, meetingAudio: 2, reports: 3 })).toEqual({
      kind: "list",
      lead: "Signing out deletes:",
      items: [
        "3 changes that haven't reached your bucket",
        "2 meetings that haven't been saved to your workspace",
        "Audio from 2 meetings that hasn't been transcribed",
        "3 feedback reports that haven't been sent",
      ],
      close: "Your bucket is untouched.",
    });
    expect(says({ changes: { ...NONE, pending: 1 }, meetings: 1, meetingAudio: 1, reports: 1 })).toMatchObject({
      items: [
        "1 change that hasn't reached your bucket",
        "1 meeting that hasn't been saved to your workspace",
        "Audio from 1 meeting that hasn't been transcribed",
        "1 feedback report that hasn't been sent",
      ],
    });
  });
});
