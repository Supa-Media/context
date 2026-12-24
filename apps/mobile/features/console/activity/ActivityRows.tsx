import { ROW_FACE } from "../../design/components/ListRow";
import { PersonFace } from "../faces/PersonFace";
import { SettingsIcon } from "../settings/rows/SettingsIcon";
import { SettingsGroup, SettingsRow } from "../settings/rows/SettingsRow";
import { dayLabel, markFor, pageRow, targetOf, type ActivityEntry } from "./activity";

/** How many of the newest lines the page draws. */
const PAGE_LINES = 50;

interface Group {
  title: string;
  entries: ActivityEntry[];
}

/** The rows under their days, newest first, each day once. */
export function groupsOf(entries: readonly ActivityEntry[], now: number): Group[] {
  const groups: Group[] = [];
  for (const entry of entries) {
    const title = dayLabel(entry.at, now);
    const last = groups[groups.length - 1];
    if (last?.title === title) last.entries.push(entry);
    else groups.push({ title, entries: [entry] });
  }
  return groups;
}

/** `activity.md`'s lines as its page draws them: whose hand, what they did, and when. */
export function ActivityRows({
  entries,
  now,
  me,
  empty,
  onOpen,
}: {
  entries: readonly ActivityEntry[];
  now: number;
  me?: string | null;
  /** What fills the page, said while nothing has. */
  empty: string;
  /** Open the note a row is about. Rows about folders do not call it. */
  onOpen: (path: string) => void;
}) {
  if (entries.length === 0) {
    return (
      <SettingsGroup>
        <SettingsRow icon="clock" title="Nothing yet" value={empty} wrap />
      </SettingsGroup>
    );
  }
  return (
    <>
      {groupsOf(entries.slice(0, PAGE_LINES), now).map((group, index) => (
        <SettingsGroup key={`${group.title}-${index}`} title={group.title}>
          {group.entries.map((entry, position) => {
            const { title, value } = pageRow(entry, me);
            const target = targetOf(entry);
            const who = entry.bot ?? entry.by;
            return (
              <SettingsRow
                key={`${entry.at}-${position}`}
                picture={who ? <PersonFace name={who} size={ROW_FACE} /> : <SettingsIcon name={markFor(entry) === "meeting" ? "mic" : "note"} />}
                title={title}
                value={value}
                {...(target === null ? {} : { opens: { label: `${title}. Open ${target}`, onPress: () => onOpen(target) } })}
              />
            );
          })}
        </SettingsGroup>
      ))}
    </>
  );
}
