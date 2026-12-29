import { RecordingPill } from "../meetings/components/RecordingPill";
import { useMeetingShown } from "../meetings/shownMeeting";
import { useMeetingsSnapshot } from "../meetings/useMeetings";

/**
 * The recording pill in a computer's title bar, on every page but the
 * meeting's own (the approved mock, Dev, 2026-12-27: "so you can see you are
 * recording the meeting no matter where you are"). It stays whether or not
 * the right panel is open, because the panel may be on any of its tabs.
 */
export function ConsoleLiveMeeting({ onOpen }: { onOpen: () => void }) {
  const live = useMeetingsSnapshot().live;
  const shown = useMeetingShown();
  if (live === null || shown) return null;
  return <RecordingPill record={live} compact onPress={() => onOpen()} testID="console-live-meeting" />;
}
