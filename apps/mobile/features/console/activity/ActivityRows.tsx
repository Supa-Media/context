import { PersonFace } from "../faces/PersonFace";
import { SettingsIcon } from "../settings/rows/SettingsIcon";
import { SettingsGroup, SettingsRow } from "../settings/rows/SettingsRow";
import { markFor, pageRow, rows, targetOf, type ActivityEntry } from "./activity";

/** How many of the newest lines the page draws. */
const PAGE_LINES = 50;

interface Group {
  title: string;
  /** The first group this reader has already seen says so beside its day. */
  earlier: boolean;
  entries: ActivityEntry[];
}

/** The rows under their days. A day that holds both new lines and seen ones is split, and its older half is "Earlier". */
export function groupsOf(entries: readonly ActivityEntry[], seenAt: number | null, now: number, me?: string | null): Group[] {
  const groups: Group[] = [];
  let earlier = false;
  for (const row of rows(entries, seenAt, now, me)) {
    if (row.kind === "unread") earlier = true;
    else if (row.kind === "day") {
      const again = earlier && groups.some((group) => group.title === row.label);
      groups.push({ title: again ? "Earlier" : row.label, earlier: earlier && !again, entries: [] });
      earlier = false;
    } else groups[groups.length - 1]!.entries.push(row.entry);
  }
  return groups;
}

/** `activity.md`'s lines as its page draws them: whose hand, what they did, and when. */
export function ActivityRows({
  entries,
  seenAt,
  now,
  me,
  empty,
  onOpen,
}: {
  entries: readonly ActivityEntry[];
  seenAt: number | null;
  now: number;
  me?: string | null;
  empty: string;
  /** Open the note a row is about. Rows about folders do not call it. */
  onOpen: (path: string) => void;
}) {
  if (entries.length === 0) {
    return (
      <SettingsGroup>
        <SettingsRow icon="clock" title={empty} wrap />
      </SettingsGroup>
    );
  }
  return (
    <>
      {groupsOf(entries.slice(0, PAGE_LINES), seenAt, now, me).map((group, index) => (
        <SettingsGroup key={`${group.title}-${index}`} title={group.title} aside={group.earlier ? "Earlier" : undefined}>
          {group.entries.map((entry, position) => {
            const { title, value } = pageRow(entry, me);
            const target = targetOf(entry);
            const who = entry.bot ?? entry.by;
            return (
              <SettingsRow
                key={`${entry.at}-${position}`}
                picture={who ? <PersonFace name={who} size={26} /> : <SettingsIcon name={markFor(entry) === "meeting" ? "mic" : "note"} />}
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
