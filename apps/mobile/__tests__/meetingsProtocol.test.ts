import { describe, expect, test } from "@jest/globals";
import {
  ERRORS,
  MEETING_ID_PREFIX,
  MEETING_TRANSITIONS,
  PROTOCOL_VERSION,
  ROUTES,
  TRANSCRIPT_CHANNELS,
  isMeetingId,
} from "../features/meetings/protocol";
import { newMeetingId } from "../features/meetings/ids";
import { CLIP_CHANNELS, isRecordingId, type TranscriptSegment as ClipRow } from "../features/recordings/clip";
import {
  attendeeCount,
  clock,
  dayHeading,
  duration,
  groupMeetings,
  meetingBadge,
  meetingSubtitle,
  sourceLabel,
  startsIn,
  timeOfDay,
} from "../features/meetings/format";
import { seedSession } from "../features/meetings/session";
import type { MeetingSession, MeetingState, TranscriptSegment } from "../features/meetings/protocol";

/**
 * The contract, and the words built on top of it.
 *
 * Two things are asserted here and they are different in kind.
 *
 * **That the app is reading the real contract.** `features/meetings/protocol.ts`
 * re-exports `packages/meetings/src/protocol.js` and adds nothing. That file is
 * plain ESM with JSDoc types crossing into a TypeScript app through a workspace
 * dependency and a Metro resolver, which is a lot of machinery for something
 * that fails silently: a bad resolution gives `undefined` at runtime and a
 * cheerful `any` at compile time, and the first symptom would be a request to
 * `undefined/undefined` from somebody's phone. So the values are checked, not
 * only the types.
 *
 * **That nothing in the app re-decides what the protocol decided.** The routes,
 * the id shape, the transition table and the error codes are the gateway's and
 * three other clients'. Every assertion below reads them from the module rather
 * than repeating them as literals — except the id's alphabet, which is
 * deliberately spelled out, because `ids.ts` builds ids from an alphabet of its
 * own and the whole risk is the two drifting.
 */

describe("the contract crosses the package boundary intact", () => {
  test("the values are real, not an undefined shaped like a module", () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(MEETING_ID_PREFIX).toBe("mtg_");
    expect(typeof ROUTES.sessions).toBe("string");
    expect(typeof ROUTES.session).toBe("function");
    expect(typeof ROUTES.segments).toBe("function");
  });

  /** Recording states these itself so it needs no app. A difference would leave audio on a device that nothing sends. */
  test("recording's own copy of the id and the row is the same one", () => {
    const letters = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));
    const ids = [...letters.map((letter) => `mtg_${letter.repeat(20)}`), ...[0, 19, 21].map((length) => `mtg_${"a".repeat(length)}`),
      `MTG_${"a".repeat(20)}`, "a".repeat(24), `mtg_../${"a".repeat(17)}`, "", null, 7];
    expect(ids.map(isRecordingId)).toEqual(ids.map(isMeetingId));
    expect(isRecordingId(newMeetingId())).toBe(true);
    expect([...CLIP_CHANNELS]).toEqual([...TRANSCRIPT_CHANNELS]);
    const row: ClipRow = { id: "a", startMs: 0, endMs: 1, text: "", speaker: null, channel: "mic", confidence: null };
    const same: TranscriptSegment = row;
    const back: ClipRow = same;
    expect(back).toBe(row);
  });

  test("the routes are the gateway's, addressed under one session", () => {
    const id = "mtg_abcdefghjkmnpqrstv";
    expect(ROUTES.session(id)).toBe(`${ROUTES.sessions}/${id}`);
    expect(ROUTES.segments(id)).toBe(`${ROUTES.session(id)}/segments`);
    expect(ROUTES.notes(id)).toBe(`${ROUTES.session(id)}/notes`);
    expect(ROUTES.finalize(id)).toBe(`${ROUTES.session(id)}/finalize`);
    // The collection and one session are different paths. They were the same
    // string under two names — `session` and `list` — and one GET cannot be
    // both "read this meeting back" and "list the recent ones".
    expect(ROUTES.session(id)).not.toBe(ROUTES.sessions);
    expect((ROUTES as Record<string, unknown>).list).toBeUndefined();
  });

  test("every state names its legal moves, and `complete` is terminal", () => {
    const states: MeetingState[] = [
      "idle",
      "recording",
      "paused",
      "finalizing",
      "complete",
      "failed",
      "empty",
    ];
    for (const state of states) expect(Array.isArray(MEETING_TRANSITIONS[state])).toBe(true);
    expect(MEETING_TRANSITIONS.complete).toEqual([]);
    // `empty` is terminal the same way `complete` is: nothing returns from a
    // session that captured nothing except recording a new one.
    expect(MEETING_TRANSITIONS.empty).toEqual([]);
    // The re-entries, and the reason `capture` failures do not end a meeting.
    expect(MEETING_TRANSITIONS.failed).toContain("recording");
    // A failed recording holds a partial transcript, and a partial transcript
    // is somebody's meeting: it can still be written out.
    expect(MEETING_TRANSITIONS.failed).toContain("finalizing");
    // A finalize the gateway has not answered yet is not a finished meeting.
    // Without this the app had to fabricate a `fail` to get back to recording.
    expect(MEETING_TRANSITIONS.finalizing).toContain("recording");
    // A session with nothing in it is the fourth move `finalizing` grew.
    expect(MEETING_TRANSITIONS.finalizing).toContain("empty");
    // A meeting nobody recorded is still a meeting. Typed notes are the half
    // that cannot be regenerated, so `idle` finalizes without a forged `start`.
    expect(MEETING_TRANSITIONS.idle).toContain("finalizing");
  });

  test("the four error codes are the four the client classifies on", () => {
    expect(new Set(Object.values(ERRORS)).size).toBe(4);
  });
});

describe("meeting ids", () => {
  /** A byte source a test controls, so the id is a fact rather than a sample. */
  function bytes(values: number[]): Uint8Array {
    return Uint8Array.from(values);
  }

  test("an id the protocol accepts, from bytes we chose", () => {
    const id = newMeetingId(() => bytes(new Array(20).fill(0)));
    expect(id).toBe(`${MEETING_ID_PREFIX}00000000000000000000`);
    expect(isMeetingId(id)).toBe(true);
  });

  test("every byte value lands inside the protocol's alphabet", () => {
    // 256 values through the mask, twenty at a time: the whole range, not a
    // sample. A `% 32` over a non-power-of-two alphabet is the classic way to
    // produce a character the regex refuses about once in eight ids.
    for (let start = 0; start < 256; start += 20) {
      const id = newMeetingId(() =>
        bytes(Array.from({ length: 20 }, (_unused, index) => (start + index) % 256)),
      );
      expect(isMeetingId(id)).toBe(true);
    }
  });

  test("`i`, `l`, `o` and `u` never appear — they are what base32 leaves out", () => {
    for (let start = 0; start < 256; start += 20) {
      const id = newMeetingId(() =>
        bytes(Array.from({ length: 20 }, (_unused, index) => (start + index) % 256)),
      );
      expect(id.slice(4)).not.toMatch(/[ilou]/);
    }
  });

  test("ids do not repeat", () => {
    const minted = new Set(Array.from({ length: 500 }, () => newMeetingId()));
    expect(minted.size).toBe(500);
  });
});

/* -------------------------------------------------------------------------- */

const DEVICE = { platform: "ios" as const, name: "a phone" };

function session(overrides: Partial<MeetingSession> = {}): MeetingSession {
  return {
    ...seedSession({
      id: "mtg_abcdefghjkmnpqrstv",
      title: "Design review",
      startedAt: "2026-09-05T18:43:00.000Z",
      source: { kind: "in-person" },
      device: DEVICE,
      transcription: "cloud",
      version: PROTOCOL_VERSION,
    }),
    ...overrides,
  };
}

describe("clocks and durations are two formats on purpose", () => {
  test("the running clock counts up and pads from the right", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(41 * 60_000 + 6_000)).toBe("41:06");
    // Hours appear only when there are hours, and the minutes pad once they do.
    expect(clock(59 * 60_000 + 59_000)).toBe("59:59");
    expect(clock(3_600_000)).toBe("1:00:00");
    expect(clock(3_600_000 + 4 * 60_000 + 5_000)).toBe("1:04:05");
  });

  test("a negative elapsed reads as zero rather than as a minus sign", () => {
    // Reachable from a device whose clock was corrected mid-meeting.
    expect(clock(-5_000)).toBe("0:00");
  });

  test("a settled length is prose, not a timer", () => {
    expect(duration(41 * 60_000)).toBe("41 min");
    expect(duration(64 * 60_000)).toBe("1 h 04");
    expect(duration(120 * 60_000)).toBe("2 h 00");
  });
});

describe("times are the reader's, not the mockup's", () => {
  test("a locale that uses a 24-hour clock gets one", () => {
    // The mockup says "7:43 PM" because it was drawn in English. Hardcoding
    // that would print 19:43 as 7:43 PM to most of the world.
    const iso = "2026-09-05T18:43:00.000Z";
    const twelve = timeOfDay(iso, "en-US");
    const twentyFour = timeOfDay(iso, "en-GB");
    expect(twelve).not.toBe(twentyFour);
    expect(twentyFour).not.toMatch(/[AP]M/i);
  });

  test("an unparseable timestamp draws nothing rather than `Invalid Date`", () => {
    expect(timeOfDay("not a date")).toBe("");
    expect(dayHeading("not a date")).toBe("");
    expect(startsIn("not a date", 0)).toBe("");
  });

  test("how far off an event is", () => {
    const now = Date.parse("2026-09-05T18:00:00.000Z");
    expect(startsIn("2026-09-05T18:12:00.000Z", now)).toBe("In 12 min");
    expect(startsIn("2026-09-05T17:59:00.000Z", now)).toBe("Now");
    expect(startsIn("2026-09-05T20:05:00.000Z", now)).toBe("In 2 h 05");
  });
});

describe("the list's three bands", () => {
  const now = Date.parse("2026-09-05T20:00:00.000Z");

  test("today is `Earlier today`, and a previous day gets its date", () => {
    const sections = groupMeetings({
      meetings: [
        session({ id: "mtg_aaaaaaaaaaaaaaaaaaaa", startedAt: new Date(now - 3_600_000).toISOString() }),
        session({ id: "mtg_bbbbbbbbbbbbbbbbbbbb", startedAt: new Date(now - 4 * 86_400_000).toISOString() }),
      ],
      now,
      locale: "en-GB",
    });
    expect(sections.map((s) => s.kind)).toEqual(["today", "day"]);
    expect(sections[0].heading).toBe("Earlier today");
    expect(sections[1].heading).not.toBe("Earlier today");
  });

  test("`Coming up` is absent when there is no calendar, rather than empty", () => {
    // The rule `placeholderData.ts` states: where there is no answer the console
    // renders *nothing*, not a plausible row. A visible but empty "Coming up" is
    // a claim that the app can see somebody's calendar.
    const sections = groupMeetings({ meetings: [session()], now, locale: "en-GB" });
    expect(sections.some((s) => s.kind === "upcoming")).toBe(false);
  });

  test("an event that has already finished is not `Coming up`", () => {
    const sections = groupMeetings({
      meetings: [],
      upcoming: [
        {
          id: "ev-over",
          title: "Standup",
          startsAt: new Date(now - 3_600_000).toISOString(),
          endsAt: new Date(now - 1_800_000).toISOString(),
          attendees: [],
        },
        {
          id: "ev-soon",
          title: "Design review",
          startsAt: new Date(now + 720_000).toISOString(),
          endsAt: new Date(now + 3_600_000).toISOString(),
          attendees: [{ name: "A" }, { name: "B" }],
        },
      ],
      now,
    });
    expect(sections[0].upcoming.map((event) => event.id)).toEqual(["ev-soon"]);
  });

  test("the day is the reader's local day, not UTC's", () => {
    /*
      The bug this exists for: a meeting at 20:00 local in a UTC-7 zone is the
      *next* UTC day, so grouping on the ISO string files yesterday evening
      under today for everybody west of Greenwich. `groupMeetings` uses the
      local calendar day, so a meeting and a "now" that share a local day share
      a section however the ISO strings read.
    */
    const localEvening = new Date(2026, 8, 4, 20, 0, 0).getTime();
    const localLater = new Date(2026, 8, 4, 22, 30, 0).getTime();
    const sections = groupMeetings({
      meetings: [session({ startedAt: new Date(localEvening).toISOString() })],
      now: localLater,
      locale: "en-GB",
    });
    expect(sections).toHaveLength(1);
    expect(sections[0].kind).toBe("today");
  });

  /**
   * **This test used to assert the opposite, and the reversal is the point.**
   *
   * It read "a meeting whose timestamp will not parse is dropped, not filed
   * under a day nobody had", and half of that is still right: a meeting with no
   * readable date has no place in a chronology, and inventing one for it would
   * file somebody's meeting under a day they can see is wrong.
   *
   * The *drop* was the other half, and it is the same defect as a route with no
   * way in, one layer down: the record loads (`isSession` asks for a string,
   * not a date), it is not counted as unreadable, `/meetings/:id` renders it
   * perfectly — and the list it should appear on drops it in a `continue`. One
   * such meeting on a device and the screen says "Nothing recorded on this
   * device yet" over it.
   *
   * So it gets a section with no day, last, after every dated one.
   */
  test("a meeting whose timestamp will not parse is shown without a day, not dropped", () => {
    const sections = groupMeetings({
      meetings: [session({ id: "mtg_undatedundatedunda", startedAt: "nonsense" })],
      now,
    });
    expect(sections).toHaveLength(1);
    expect(sections[0].kind).toBe("undated");
    expect(sections[0].meetings.map((meeting) => meeting.id)).toEqual([
      "mtg_undatedundatedunda",
    ]);
    // And it does not claim a date it does not have.
    expect(sections[0].heading).not.toContain("today");
  });

  test("and it goes last, so it never displaces a day that is real", () => {
    const sections = groupMeetings({
      meetings: [
        session({ id: "mtg_undatedundatedunda", startedAt: "nonsense" }),
        session({ id: "mtg_todaytodaytodaytod", startedAt: new Date(now - 3_600_000).toISOString() }),
      ],
      now,
      locale: "en-GB",
    });
    expect(sections.map((s) => s.kind)).toEqual(["today", "undated"]);
  });

  test("and the dated ones stay in order with it in the list", () => {
    /*
      The comparator was `Date.parse(b.startedAt) - Date.parse(a.startedAt)`
      over the whole list, and one unparseable `startedAt` makes it return `NaN`
      for **every pair it is in**. A comparator that answers `NaN` is not a
      comparator: `Array.prototype.sort` is only required to produce a
      meaningful order for a consistent one, so what came out depended on where
      V8 happened to put the pivot. Measured before the fix, over 2,000
      randomised orderings of the three dated meetings below plus one undated:
      **1,346 came out with the dated meetings in the wrong order.**

      The section a meeting lands in was never wrong — that is keyed off
      `dayKey` — so this is about the order *within* a day, which is the order
      somebody reads their afternoon in. Fixed by partitioning first: the
      undated ones come out before anything is compared, and the comparator only
      ever sees dates.

      Seeded rather than randomised, because a test that is flaky in the
      direction of passing is the failure mode this whole file is about.
    */
    const at = (hour: number) => new Date(Date.UTC(2026, 8, 6, hour)).toISOString();
    const noon = Date.UTC(2026, 8, 6, 23);
    const dated = [
      session({ id: "mtg_ninenineninenineni", startedAt: at(9) }),
      session({ id: "mtg_elevenelevenelev1", startedAt: at(11) }),
      session({ id: "mtg_fourteenfourteen1", startedAt: at(14) }),
    ];
    const undated = session({ id: "mtg_undatedundatedunda", startedAt: "nonsense" });

    // Every position the undated one can occupy in the input, because which
    // pairs the NaN poisons is exactly what its position decides.
    for (let slot = 0; slot <= dated.length; slot += 1) {
      const meetings = [...dated];
      meetings.splice(slot, 0, undated);
      const sections = groupMeetings({ meetings, now: noon, locale: "en-GB" });
      const day = sections.find((section) => section.kind === "today");
      expect(`slot ${slot}: ${day?.meetings.map((m) => m.id).join(",")}`).toBe(
        "slot " +
          slot +
          ": mtg_fourteenfourteen1,mtg_elevenelevenelev1,mtg_ninenineninenineni",
      );
    }
  });
});

describe("what a row says", () => {
  test("the subtitle names the time, the length and who was there", () => {
    const line = meetingSubtitle(
      session({
        recordedMs: 41 * 60_000,
        attendees: [{ name: "A" }, { name: "B" }, { name: "C" }],
      }),
      { locale: "en-GB" },
    );
    expect(line).toContain("41 min");
    expect(line).toContain("3 people");
  });

  test("with nobody named it falls back to where the audio came from", () => {
    const line = meetingSubtitle(session({ recordedMs: 60_000 }), { locale: "en-GB" });
    expect(line).toContain("In person");
  });

  test("one attendee is a person, not `1 people`", () => {
    const line = meetingSubtitle(session({ attendees: [{ name: "A" }] }), { locale: "en-GB" });
    expect(line).toContain("1 person");
  });

  test("the count includes the person holding the device", () => {
    // "2 people" is what somebody reading a row about a two-person call expects.
    expect(attendeeCount([{ name: "Me", self: true }, { name: "Them" }])).toBe(2);
    // The recorder's own row alone is nobody else known, not "1 person".
    expect(attendeeCount([{ name: "Me", self: true }])).toBe(0);
  });

  test("every source the protocol names has a label of its own", () => {
    const kinds = [
      "in-person",
      "zoom",
      "meet",
      "teams",
      "slack-huddle",
      "webex",
      "discord",
      "facetime",
      "phone",
      "unknown",
    ] as const;
    const labels = kinds.map((kind) => sourceLabel({ kind }));
    expect(new Set(labels).size).toBe(kinds.length);
    expect(labels.every((label) => label !== "")).toBe(true);
  });
});

describe("the badge is the one fact worth knowing about a row", () => {
  test("a meeting in the bucket carries no badge at all", () => {
    expect(meetingBadge(session({ state: "complete", notePath: "0-inbox/x.md" }))).toBeNull();
  });

  test("anything else is a draft, in the warning tone", () => {
    // Warn rather than neutral: a draft is a meeting whose note is not in the
    // customer's bucket, and the bucket is the only place this product treats
    // as real.
    expect(meetingBadge(session({ state: "recording" }))).toEqual({ label: "Draft", tone: "warn" });
    expect(meetingBadge(session({ state: "idle" }))?.label).toBe("Draft");
    expect(meetingBadge(session({ state: "finalizing" }))?.label).toBe("Finalizing");
    expect(meetingBadge(session({ state: "failed" }))).toEqual({ label: "Failed", tone: "crit" });
  });

  test("a meeting parked behind a refusal stops calling itself Finalizing", () => {
    /*
      The list read `session.state` and nothing else, and a meeting the
      gateway refused keeps `finalizing` — so a parked meeting sat in the list
      in the warning tone, spelled exactly like one a second away from landing.
      That is the same lie the console panel told in sentence form, in two
      words, on the screen somebody scans to check whether anything is wrong.

      `stranded` is the caller's answer to "is anything ever going to send
      this", which is `meetingNeedsAttention`'s question and not a second
      opinion about it.
    */
    expect(meetingBadge(session({ state: "finalizing" }), { stranded: true })).toEqual({
      label: "Not saved",
      tone: "crit",
    });
    // And nothing changes for a meeting that is merely on its way.
    expect(meetingBadge(session({ state: "finalizing" }))?.label).toBe("Finalizing");
  });

  test("a failed meeting says what it says whether or not the caller flags it", () => {
    // `failed` already answers this question for itself, in crit, with a
    // reason. The flag may not overwrite a more specific sentence with a
    // vaguer one.
    expect(meetingBadge(session({ state: "failed", failureReason: "mic died" }), { stranded: true })).toEqual({
      label: "Failed — mic died",
      tone: "crit",
    });
  });

  test("a failed meeting carries its reason, so the badge answers rather than just alarms", () => {
    expect(meetingBadge(session({ state: "failed", failureReason: "storage_down" }))).toEqual({
      label: "Failed — storage_down",
      tone: "crit",
    });
  });

  test("a session that captured nothing gets its own neutral label, not `failed`'s crit one", () => {
    expect(
      meetingBadge(session({ state: "empty", emptyReason: "microphone not granted" })),
    ).toEqual({ label: "Nothing captured", tone: "neutral" });
  });

  test("...and does not fall through to Draft, `empty` is checked before the catch-all", () => {
    expect(meetingBadge(session({ state: "empty" }))?.label).not.toBe("Draft");
  });
});
