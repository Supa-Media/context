import { useCallback } from "react";
import { useWindowDimensions } from "react-native";
import { densityFor } from "../app/frame";
import { noteHref } from "../console/nav";
import type { MeetingRecord } from "./record";
import { meetingHref, meetingInConsoleHref } from "./route";

/**
 * Where a running meeting is worked in, as an address.
 *
 * A meeting picked back up is its note, so its page is that note. Any other is
 * the meeting's own page: a screen on a phone, and on a computer the place in
 * the console where a note would be, with the files still beside it.
 */
export function meetingPlace(record: MeetingRecord, wide: boolean): string {
  const slug = record.destination?.contextSlug ?? null;
  if (record.continues !== undefined && slug !== null) return noteHref(slug, record.continues.path);
  return wide ? meetingInConsoleHref(record.session.id) : meetingHref(record.session.id);
}

export function useMeetingPlace(): (record: MeetingRecord) => string {
  const { width } = useWindowDimensions();
  const wide = densityFor(width) !== "compact";
  return useCallback((record) => meetingPlace(record, wide), [wide]);
}
