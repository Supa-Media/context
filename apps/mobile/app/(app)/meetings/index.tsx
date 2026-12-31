import { useEffect, useState } from "react";
import { Redirect } from "expo-router";
import { useWindowDimensions } from "react-native";
import { densityFor } from "../../../features/app/frame";
import { CONSOLE_ROOT } from "../../../features/console/nav";
import { MeetingsListScreen } from "../../../features/meetings/MeetingViewsEntry";
import { useMeetingsOff } from "../../../features/meetings/switchedOff";
import { useMeetingWorkspaces } from "../../../features/meetings/useMeetingWorkspaces";
import { useOwnSwitchAgain } from "../../../features/meetings/useOwnSwitchAgain";
import { useOptionalLocalSearchParams } from "../../../features/app/useOptionalLocalSearchParams";
import { MEETINGS_ALL_HREF, MEETINGS_RECORD_HREF } from "../../../features/meetings/route";

/**
 * `/meetings` — everything this device has recorded, and what is coming up.
 *
 * A route module and nothing else, the way `(app)/(workspace)/console/map.tsx` is: the
 * screen owns its own scrolling surface, its own empty state and its own
 * record button, and the route's only job is to name it.
 *
 * **Only a phone gets the page.** Every other density has the table of
 * meetings in the console, where a note would be, so the address sends them
 * there (`MEETINGS_ALL_HREF`): the same `densityFor` question the console asks.
 * The widget's `?quickAction=meeting` keeps its meaning on the way: it records.
 */
export default function MeetingsRoute() {
  const { width } = useWindowDimensions();
  const { quickAction } = useOptionalLocalSearchParams<{ quickAction?: string | string[] }>();
  if (densityFor(width) !== "compact") {
    const record = (Array.isArray(quickAction) ? quickAction[0] : quickAction) === "meeting";
    return <Redirect href={record ? MEETINGS_RECORD_HREF : MEETINGS_ALL_HREF} />;
  }
  return <OnPhone record={(Array.isArray(quickAction) ? quickAction[0] : quickAction) === "meeting"} />;
}

/** How long the page waits for an answer about a switch this device remembers as off. */
const KNOWS_BY_MS = 4_000;

/** When the widget's list last began. It takes `quickAction` off the address as it starts, which mounts this page again. */
let beganAt = Number.NEGATIVE_INFINITY;
const CARRIES_ON_MS = 5_000;

/**
 * With Meetings off, in the person's own workspace or the one the console opens on, there is no list and the widget's
 * Record starts nothing: Notes instead. The widget waits for what this device last heard, since the list records as it
 * opens. Nobody who never turned it off waits for more, so a phone with no network still records. Where it is remembered
 * off, the page first asks whether it still is and which workspace is open, for a few seconds at most: the list is never
 * taken away again once the widget's recording may have begun in it.
 */
function OnPhone({ record }: { record: boolean }) {
  const places = useMeetingWorkspaces();
  const off = useMeetingsOff();
  const asked = useOwnSwitchAgain(places?.ownId);
  const remembered = off.in.size > 0;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!remembered) return;
    const timer = setTimeout(() => setLate(true), KNOWS_BY_MS);
    return () => clearTimeout(timer);
  }, [remembered]);
  const [recording, setRecording] = useState(() => !record && Date.now() - beganAt < CARRIES_ON_MS);
  const knows = off.read && (!remembered || late || (places !== null && (!off.own || asked)));
  const isOff = off.own || (places?.openId != null && off.in.has(places.openId));
  const begins = record && knows && !isOff;
  useEffect(() => {
    if (!begins) return;
    beganAt = Date.now();
    setRecording(true);
  }, [begins]);
  if (!recording && !knows && (record || remembered)) return null;
  if (!recording && isOff) return <Redirect href={CONSOLE_ROOT} />;
  return <MeetingsListScreen from={places?.from ?? null} />;
}
