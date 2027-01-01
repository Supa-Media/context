/** When the home screen hears about the day: what the app knows, and nothing it doesn't. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const mockShown: unknown[] = [];
jest.mock("../../features/meetings/homeWidget/show", () => ({ showOnHomeWidget: (meetings: unknown) => { mockShown.push(meetings); } }));

import { clearScheduledMeetings, setScheduledMeetings } from "../../features/meetings/scheduled";

const SOON = { id: "m1", title: "Boat plans", startsAt: "2027-01-04T17:00:00.000Z", endsAt: "2027-01-04T18:00:00.000Z", attendees: [] } as never;

beforeEach(() => { clearScheduledMeetings(); mockShown.length = 0; });

describe("the day on the home screen", () => {
  test("is today's meetings, and a clear day when there are none", () => {
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [] });
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unavailable: false });
    expect(mockShown).toEqual([[SOON], []]);
  });

  test("is nothing with no calendar, and nothing when it was never answered for", () => {
    setScheduledMeetings({ status: "none", meetings: [], reconnect: [] });
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unavailable: true });
    expect(mockShown).toEqual([null, null]);
  });

  test("keeps what was known through a hiccup", () => {
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [], unavailable: true });
    expect(mockShown).toEqual([[SOON]]);
  });

  test("goes at sign-out, also when this run of the app never knew it", () => {
    clearScheduledMeetings();
    expect(mockShown).toEqual([null]);
    setScheduledMeetings({ status: "ready", meetings: [SOON], reconnect: [] });
    clearScheduledMeetings();
    expect(mockShown.at(-1)).toBeNull();
  });
});
