import { Redirect } from "expo-router";
import { useWindowDimensions } from "react-native";
import { densityFor } from "../../../features/app/frame";
import { MeetingsListScreen } from "../../../features/meetings/MeetingViewsEntry";
import { useMeetingWorkspaces } from "../../../features/meetings/useMeetingWorkspaces";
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
  return <OnPhone />;
}

function OnPhone() {
  return <MeetingsListScreen from={useMeetingWorkspaces()} />;
}
