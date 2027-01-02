/** When the home screen hears about the day: what the app knows, and nothing it doesn't. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const mockShown: unknown[] = [];
jest.mock("../../features/meetings/homeWidget/show", () => ({ showOnHomeWidget: (meetings: unknown, complete?: boolean) => { mockShown.push(meetings === null ? null : { meetings, complete }); } }));

import { shareArrived, shareWaiting } from "../../features/shareIn/arrived";
import { forgetSavedCopies } from "../../features/offline/forget";
import { clearScheduledMeetings, setScheduledMeetings } from "../../features/meetings/scheduled";

const SOON = { id: "m1", title: "Boat plans", startsAt: "2027-01-04T17:00:00.000Z", endsAt: "2027-01-04T18:00:00.000Z", attendees: [] } as never;

beforeEach(() => { clearScheduledMeetings(); mockShown.length = 0; });

describe("the day on the home screen", () => {
  test("is today's meetings, and a clear day when there are none", () => {
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [] });
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unavailable: false });
    expect(mockShown).toEqual([{ meetings: [SOON], complete: true }, { meetings: [], complete: true }]);
  });

  test("is nothing with no calendar, and never called free when a calendar didn't answer", () => {
    setScheduledMeetings({ status: "none", meetings: [], reconnect: [] });
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unavailable: true });
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: ["ada@example.com"] });
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unanswered: ["ada@example.com"] });
    expect(mockShown).toEqual([null, ...Array(3).fill({ meetings: [], complete: false })]);
  });

  test("keeps what was known through a hiccup", () => {
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [], unavailable: true });
    expect(mockShown).toEqual([{ meetings: [SOON], complete: false }]);
  });

  test("stays while the app is still finding out who is signed in, as on every launch", () => {
    clearScheduledMeetings({ settled: false });
    expect(mockShown).toEqual([]);
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [] });
    clearScheduledMeetings({ settled: false });
    expect(mockShown).toHaveLength(1);
  });

  test("goes when the account changes, with anything shared and not yet kept, which the app's frame may never see", async () => {
    shareArrived("file:///shared");
    await forgetSavedCopies();
    expect([mockShown, shareWaiting()]).toEqual([[null], null]);
  });

  test("goes at sign-out, also when this run of the app never knew it", () => {
    clearScheduledMeetings();
    expect(mockShown).toEqual([null]);
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [] });
    clearScheduledMeetings();
    expect(mockShown.at(-1)).toBeNull();
  });
});
