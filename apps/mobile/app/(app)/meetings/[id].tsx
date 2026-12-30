import { useEffect, useRef } from "react";
import { useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { densityFor } from "../../../features/app/frame";
import { CONSOLE_ROOT } from "../../../features/console/nav";
import { MeetingPage } from "../../../features/meetings/MeetingViewsEntry";
import { isMeetingId } from "../../../features/meetings/protocol";
import { meetingInConsoleHref } from "../../../features/meetings/route";
import { meetingPlace } from "../../../features/meetings/useMeetingPlace";
import { isLive } from "../../../features/meetings/session";
import { meetings } from "../../../features/meetings/controller";
import { activityActionFor } from "../../../features/meetings/activity";
import { useMeetingsSnapshot } from "../../../features/meetings/useMeetings";

/**
 * `/meetings/:id` — one meeting, at whatever point in its life it is at.
 *
 * **The route is the same before and after End**, and that is the decision this
 * file exists to hold. Ending a meeting moves the session from `recording` to
 * `finalizing`; it does not navigate. Somebody who has just finished stays on
 * the screen they were on and watches it become a note, instead of being thrown
 * back to a list and having to find the thing they were in the middle of.
 *
 * One page draws both (`MeetingPage`), and hands over to the note itself once
 * there is one. A meeting id that is not on this device says so plainly: the
 * meeting is real, this device does not hold it, and the page does not pretend
 * either way.
 */
export default function MeetingRoute() {
  const { id, activityAction, controlToken } = useLocalSearchParams<{
    id?: string;
    activityAction?: string | string[];
    controlToken?: string | string[];
  }>();
  const snapshot = useMeetingsSnapshot();
  const meetingId = typeof id === "string" ? id : "";
  const router = useRouter();
  const consumed = useRef<string | null>(null);

  useEffect(() => {
    const token = typeof controlToken === "string" ? controlToken : null;
    const action = activityActionFor(
      activityAction,
      meetingId,
      snapshot.live?.session.id ?? null,
      token ?? undefined,
    );
    const key =
      action === null || token === null
        ? null
        : `${meetingId}:${action}:${token}`;
    if (key === null || consumed.current === key || snapshot.status !== "ready")
      return;
    consumed.current = key;

    // The link wakes the app; the extension never controls audio cross-process.
    // The controller consumes a cryptographic, per-state capability before acting.
    if (token === null || !meetings.consumeActivityControl(meetingId, token))
      return;
    if (action === "pause") void meetings.pause();
    else if (action === "resume") void meetings.resume();
    else if (action === "end") void meetings.end();
  }, [
    activityAction,
    controlToken,
    meetingId,
    snapshot.live?.session.id,
    snapshot.status,
  ]);

  const record = snapshot.records.find((candidate) => candidate.session.id === meetingId) ?? null;
  const live = record !== null && isLive(record.session.state);
  const wide = densityFor(useWindowDimensions().width) !== "compact";
  /*
    Elsewhere to be: on a computer the page stands in the console, with the
    files beside it, and a meeting picked back up is worked in on its note. Only
    once this device has said what it holds, so the control a lock-screen press
    asked for above has run before its address is left.
  */
  const at = snapshot.status !== "ready" ? null : live && record.continues !== undefined ? meetingPlace(record, wide) : wide && isMeetingId(meetingId) ? meetingInConsoleHref(meetingId) : null;
  useEffect(() => {
    if (at !== null) router.replace(at);
  }, [at, router]);
  if (at !== null) return null;
  return (
    <MeetingPage
      key={meetingId}
      meetingId={meetingId}
      wide={wide}
      onBack={() => (router.canGoBack() ? router.back() : router.replace(CONSOLE_ROOT))}
      onNote={(href) => router.replace(href)}
    />
  );
}
