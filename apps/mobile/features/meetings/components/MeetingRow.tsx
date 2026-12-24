import { ListRow } from "../../design/components/ListRow";
import { Pill } from "../../design/components/Pill";
import { meetingBadge, meetingSubtitle } from "../format";
import type { MeetingSession } from "../protocol";

/**
 * One meeting in the list: what it was, when, how long, and whether it is done.
 *
 * The app's one list row (`ListRow`), in a `ListGroup` under its day.
 *
 * ## The trailing element carries the one thing that matters
 *
 * A meeting whose note is in the customer's bucket shows nothing; one that is
 * not shows **Draft**. That distinction is the product: this app is a way of
 * getting a meeting into storage the customer owns, and a row that looked the
 * same either way would hide the only fact worth knowing about it. `format.ts`
 * decides the word, so the list, the live screen and the bar cannot disagree.
 */
export function MeetingRow({
  meeting,
  onPress,
  locale,
  stranded = false,
}: {
  meeting: MeetingSession;
  onPress: () => void;
  locale?: string;
  /** Nothing is going to send this one on its own. See `meetingBadge`. */
  stranded?: boolean;
}) {
  const badge = meetingBadge(meeting, { stranded });
  const subtitle = meetingSubtitle(meeting, { locale });

  return (
    <ListRow
      icon={meeting.state === "complete" ? "file" : "folder"}
      title={meeting.title}
      sub={subtitle}
      // The visible row is three separate texts; a screen reader should hear
      // one sentence, in the order a sighted reader takes them in.
      label={[meeting.title, subtitle, badge?.label].filter(Boolean).join(", ")}
      onPress={onPress}
      side={badge === null ? null : <Pill tone={badge.tone} numberOfLines={1}>{badge.label}</Pill>}
      testID={`meeting-row-${meeting.id}`}
    />
  );
}
