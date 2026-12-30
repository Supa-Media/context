import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { CloseButton } from "../../design/components/CloseButton";
import { InkIcon } from "../../console/phoneShell/makeMenu";
import { Icon } from "../../design/components/Icon";
import { TextField } from "../../design/components/Input";
import { Loading } from "../../design/components/Loading";
import { PageTitle } from "../../design/components/PageTitle";
import { TableHead, TableRow, type Column } from "../../design/components/Table";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { fonts, layout, pointerType, space, touchType } from "../../design/tokens";
import { CutText } from "../../design/components/CutText";
import { useThemedStyles, type Colors } from "../../design/theme";
import { pageColumnWidth } from "../../app/columns";
import { NO_RING, scrollerOf, TAKES_FOCUS, useHoldsPlace } from "../page/keepsPlace";
import type { PastMeeting } from "../pastMeetings";
import { usePastMeetings, type PastWorkspace } from "../usePastMeetings";
import { useMeetingsSnapshot, useTick } from "../useMeetings";
import { frequentPeople, keptEntries, meetingEntries, todoLabel, whenLabel, type MeetingEntry } from "./meetingRows";

/**
 * Every meeting, findable: newest first, by person and by words.
 *
 * "do we have a table for meetings so it's easily findable and queryable?"
 * (Dev, 2026-12-27, who approved the mock this follows). It lists the meeting
 * notes the server knows, from any device, with this device's own recordings;
 * the people and words are asked the way `list_meetings` asks them
 * (`@context/meetings/filter`), so an AI app and this page keep the same rows.
 *
 * A computer draws it where a note would be, as a table. A phone draws the
 * same rows stacked, inside its own Meetings page.
 */
export interface MeetingsTableProps {
  /** The page in the console, with its own scroller and heading; otherwise only the filters and the rows. */
  wide?: boolean;
  from: readonly PastWorkspace[] | null;
  /** One with no note yet: its own page. */
  onOpenMeeting: (id: string) => void;
  onOpenNote: (href: string, path: string, slug: string | null) => void;
  onNewMeeting?: (() => void) | null;
  onClose?: () => void;
}

export function MeetingsTable(props: MeetingsTableProps) {
  return props.from === null || props.from.length === 0 ? <Drawn {...props} notes={NO_NOTES} /> : <FromServer {...props} from={props.from} />;
}

function FromServer(props: MeetingsTableProps & { from: readonly PastWorkspace[] }) {
  return <Drawn {...props} notes={usePastMeetings(props.from)} />;
}

const NO_NOTES: readonly PastMeeting[] = [];
/** Names offered beside Everyone; anybody else is a word in Search. */
const NAMES = { wide: 6, phone: 4 };
/** Rows drawn before Show more: a year of meetings is a lot of rows to lay out for the ten anybody reads. */
const SHOWN = 50;
const EVERYONE = "";

const COLUMNS: readonly Column[] = [
  { label: "When", width: 136 },
  { label: "Meeting", flex: 3 },
  { label: "Length", width: 72 },
  { label: "People", flex: 2 },
  { label: "To do", width: 96 },
];

function Drawn({ wide = false, onOpenMeeting, onOpenNote, onNewMeeting = null, onClose, notes }: MeetingsTableProps & { notes: readonly PastMeeting[] | null }) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const tick = useTick(true, 60_000);
  const now = tick === 0 ? Date.now() : tick;
  const [person, setPerson] = useState<string>(EVERYONE);
  const [query, setQuery] = useState("");
  const [most, setMost] = useState(SHOWN);
  const page = useRef<ScrollView | null>(null);
  // Inside a phone's own page it has no page to hold a place on.
  useHoldsPlace(() => scrollerOf(page), "");

  const all = useMemo(
    () => meetingEntries(snapshot.records, notes ?? NO_NOTES, now),
    // `now` moves every minute; the list only needs it for "not started yet".
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot.records, notes],
  );
  const names = useMemo(() => frequentPeople(all, wide ? NAMES.wide : NAMES.phone), [all, wide]);
  const kept = useMemo(() => keptEntries(all, { person: person === EVERYONE ? null : person, query }), [all, person, query]);
  const rows = kept.slice(0, most);
  const open = (row: MeetingEntry) => {
    if (row.state === null && row.note !== null) onOpenNote(row.note.href, row.note.path, row.note.slug);
    else if (row.recordId !== null) onOpenMeeting(row.recordId);
  };

  const warning = snapshot.unreadable > 0 ? (
    <Text variant="meta" style={styles.line}>
      {snapshot.unreadable === 1
        ? "1 meeting on this device could not be read."
        : `${snapshot.unreadable} meetings on this device could not be read.`}
    </Text>
  ) : null;
  const filters = all.length === 0 ? null : (
    <View style={wide ? styles.filtersWide : styles.filters}>
      {names.length === 0 ? null : (
        <ViewSwitch
          options={[{ value: EVERYONE, label: "Everyone" }, ...names.map((name) => ({ value: name, label: name }))]}
          value={person}
          onChange={setPerson}
          label="Show meetings with"
          role="radiogroup"
          wrap
          {...(wide ? {} : { minOptionHeight: layout.minTouchTarget })}
          testID="meetings-person"
          optionTestID={(value) => `meetings-person-${value === EVERYONE ? "everyone" : value}`}
        />
      )}
      <TextField
        label="Search meetings"
        labelHidden
        placeholder="Search meetings"
        size={wide ? "md" : "lg"}
        leading={wide ? <Icon name="search" size={16} /> : <InkIcon name="search" size={16} quiet />}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        containerStyle={wide ? styles.searchWide : undefined}
        testID="meetings-search"
      />
    </View>
  );

  const body =
    all.length === 0 ? (
      notes === null ? (
        <Loading words="Loading your meetings" />
      ) : warning || snapshot.foreignIds?.length ? null : (
        <Text variant="body" style={styles.none} testID="meetings-none">
          No meetings yet. Record one and it is kept here.
        </Text>
      )
    ) : rows.length === 0 ? (
      <Text variant="body" style={styles.none} testID="meetings-no-match">
        No meetings match.
      </Text>
    ) : wide ? (
      <View role="table" aria-label="Meetings" testID="meetings-table">
        <TableHead columns={COLUMNS} inset={0} />
        {rows.map((row, i) => (
          <TableRow
            key={row.key}
            columns={COLUMNS}
            cells={[
              <Text key="when" numberOfLines={1} style={styles.when}>
                {whenLabel(row.when, now)}
              </Text>,
              <CutText key="title" style={styles.title}>
                {row.title}
              </CutText>,
              row.length,
              <CutText key="people" style={styles.when}>
                {row.people.join(", ")}
              </CutText>,
              todoLabel(row),
            ]}
            last={i === rows.length - 1}
            onPress={() => open(row)}
            label={spoken(row, now)}
            inset={0}
            testID="meetings-row"
          />
        ))}
      </View>
    ) : (
      <View testID="meetings-table">
        {rows.map((row) => (
          <Pressable key={row.key} onPress={() => open(row)} role="link" accessibilityLabel={spoken(row, now)} style={({ pressed }) => [styles.stacked, pressed && styles.pressed]} testID="meetings-row">
            <CutText style={styles.name}>
              {row.title}
            </CutText>
            <Text numberOfLines={1} style={styles.line}>
              {[whenLabel(row.when, now), row.length, row.people.join(", ")].filter(Boolean).join(" · ")}
            </Text>
            {todoLabel(row) === "" ? null : <Text style={styles.line}>{row.state === null ? `To do: ${todoLabel(row)}` : todoLabel(row)}</Text>}
          </Pressable>
        ))}
      </View>
    );

  const more = kept.length <= most ? null : (
    <Button kind="quiet" size={wide ? "sm" : "lg"} label="Show more" onPress={() => setMost((was) => was + SHOWN)} style={styles.more} testID="meetings-more" />
  );

  if (!wide) {
    return (
      <View style={styles.stack}>
        {warning}
        {filters}
        {body}
        {more}
      </View>
    );
  }
  return (
    <ScrollView ref={page} {...TAKES_FOCUS} style={styles.page} contentContainerStyle={styles.scrolled} testID="meetings-page">
      <View style={styles.column}>
        <View style={styles.head}>
          <PageTitle level={1}>Meetings</PageTitle>
          <View style={styles.keys}>
            {onNewMeeting === null || snapshot.live !== null ? null : <Button kind="quiet" size="md" label="New meeting" icon={({ size }) => <Icon name="mic" size={size} />} onPress={onNewMeeting} testID="meetings-new" />}
            {onClose === undefined ? null : <CloseButton onPress={onClose} label="Close Meetings" testID="meetings-close" />}
          </View>
        </View>
        {warning}
        {filters}
        {body}
        {more}
      </View>
    </ScrollView>
  );
}

const spoken = (row: MeetingEntry, now: number) => [row.title, whenLabel(row.when, now), row.length, row.people.join(", "), todoLabel(row)].filter(Boolean).join(", ");

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet, ...NO_RING },
    scrolled: { flexGrow: 1, paddingVertical: space.x8, paddingHorizontal: layout.notePadX },
    column: { width: "100%", maxWidth: pageColumnWidth, alignSelf: "center", gap: space.x5 },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x4 },
    keys: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    filters: { gap: space.x3 },
    filtersWide: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x4 },
    searchWide: { width: 240 },
    stack: { gap: space.x3 },
    stacked: { paddingVertical: space.x3, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pressed: { opacity: 0.6 },
    name: { fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 24, fontWeight: "600", color: colors.text },
    line: { fontSize: layout.phoneRowSub, lineHeight: 20, color: colors.muted },
    when: { fontSize: pointerType.ui, lineHeight: 18, color: colors.muted, fontVariant: ["tabular-nums"] },
    title: { fontFamily: fonts.reading, fontSize: pointerType.body, lineHeight: 20, fontWeight: "600", color: colors.text },
    none: { color: colors.muted, paddingVertical: space.x4 },
    more: { alignSelf: "flex-start" },
  });
