/**
 * Every meeting, newest first, found by person and by words (Dev, 2026-12-27: "do we have a table for meetings so it's
 * easily findable and queryable?"). A table on a computer, a list on a phone. The host draws the page round it: its
 * scroller, its heading and its way out.
 */
import { memo, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button, EmptyState, fonts, Icon, layout, ListGroup, ListRow, Loading, pointerType, space, StatusWords, TableHead, TableRow, Text, TextField, useColors,
  useThemedStyles, ViewSwitch, type Colors, type Column,
} from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import type { PastMeeting } from "../src/directory.js";
import { CutWords } from "./CutWords";
import { meetingRows, metMost, rowsKept, type MeetingRow, type NotePlace } from "./logic/meetingRows";
import { whenWords } from "./logic/words";
import { useMeetings, useNow } from "./useMeetingsApp";

/** Drawn before Show more: a year of meetings is a lot of rows to lay out for the ten anybody reads. */
const SHOWN = 50;
const EVERYONE = "";
const NO_NOTES: readonly PastMeeting[] = [];
const COLUMNS: readonly Column[] = [
  { label: "When", width: 136 },
  { label: "Meeting", flex: 3 },
  { label: "Length", width: 72 },
  { label: "People", flex: 2 },
  { label: "To do", width: 176 },
];

export interface AllMeetingsProps {
  readonly app: MeetingsApp;
  /** The meeting notes the server lists; null while it has not answered. */
  readonly notes: readonly PastMeeting[] | null;
  /** A computer's width: a table, with the names across from the search. */
  readonly wide: boolean;
  /** One with no note yet: its own page. */
  readonly onMeeting: (id: string) => void;
  readonly onNote: (note: NotePlace) => void;
}

export function AllMeetings({ app, notes, wide, onMeeting, onNote }: AllMeetingsProps) {
  const styles = useThemedStyles(makeStyles);
  const meetings = useMeetings(app.state, (state) => state.meetings());
  const device = useMeetings(app.state, (state) => state.device());
  const now = useNow(60_000);
  const [person, setPerson] = useState(EVERYONE);
  const [words, setWords] = useState("");
  const [most, setMost] = useState(SHOWN);

  // The clock is only asked whether a note's meeting has started, so a minute passing makes no new list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const all = useMemo(() => meetingRows(meetings, notes ?? NO_NOTES, now), [meetings, notes]);
  const people = useMemo(() => metMost(all, wide ? 6 : 4), [all, wide]);
  const kept = useMemo(() => rowsKept(all, person === EVERYONE ? null : person, words), [all, person, words]);
  // Rows keep one function for as long as they are on the page, so only a row that changed is drawn again.
  const go = useRef({ onMeeting, onNote });
  go.current = { onMeeting, onNote };
  const [open] = useState(() => (row: MeetingRow) => {
    if (row.note !== null && (row.recordingId === null || row.left === "" || row.open > 0)) go.current.onNote(row.note);
    else if (row.recordingId !== null) go.current.onMeeting(row.recordingId);
  });

  const unreadable = device.unreadable === 0 ? null : (
    <Text variant="meta" style={styles.warning}>
      {device.unreadable === 1 ? "1 meeting on this device could not be read." : `${device.unreadable} meetings on this device could not be read.`}
    </Text>
  );
  if (all.length === 0) {
    // One it can't show is not "none yet": it could not be read, or another tab is recording it.
    const none = unreadable !== null ? null : device.recordingElsewhere
      ? <EmptyState icon="mic" headline="A meeting is recording in another tab" detail="It is listed here once it ends." testID="meetings-elsewhere" />
      : <EmptyState icon="mic" headline="No meetings yet" {...(device.notDurable === null ? { detail: "Record one and it is kept here." } : {})} testID="meetings-none" />;
    return <View style={wide ? styles.wide : styles.phone}>{unreadable}{notes === null ? <Loading words="Loading your meetings" /> : none}</View>;
  }
  const everything = () => {
    setPerson(EVERYONE);
    setWords("");
  };
  const names = people.length === 0 ? null : <People people={people} person={person} onPerson={setPerson} wide={wide} />;
  const search = <Search words={words} onWords={setWords} wide={wide} />;
  const shown = kept.slice(0, most);
  const Row = wide ? WideRow : PhoneRow;
  const rows = shown.map((row, at) => <Row key={row.key} row={row} when={whenWords(row.when, now)} last={at === shown.length - 1} onOpen={open} />);
  return (
    <View style={wide ? styles.wide : styles.phone}>
      {unreadable}
      <View style={wide ? styles.filtersWide : styles.phone}>{wide ? <>{names}{search}</> : <>{search}{names}</>}</View>
      {rows.length === 0 ? (
        <EmptyState icon="search" headline="No meetings match" action={{ label: "Show all meetings", onPress: everything, testID: "meetings-clear" }} testID="meetings-no-match" />
      ) : wide ? (
        <View role="table" aria-label="Meetings" testID="meetings-table"><TableHead columns={COLUMNS} inset={0} />{rows}</View>
      ) : (
        <ListGroup testID="meetings-table">{rows}</ListGroup>
      )}
      {kept.length <= most ? null : <Button kind="quiet" size={wide ? "sm" : "lg"} label="Show more" onPress={() => setMost(most + SHOWN)} style={styles.more} testID="meetings-more" />}
    </View>
  );
}

function People({ people, person, onPerson, wide }: { people: readonly string[]; person: string; onPerson: (person: string) => void; wide: boolean }) {
  return (
    <ViewSwitch
      options={[{ value: EVERYONE, label: "Everyone" }, ...people.map((name) => ({ value: name, label: name }))]}
      value={person}
      onChange={onPerson}
      label="Show meetings with"
      role="radiogroup"
      wrap
      {...(wide ? {} : { minOptionHeight: layout.minTouchTarget })}
      testID="meetings-person"
      optionTestID={(name) => `meetings-person-${name === EVERYONE ? "everyone" : name}`}
    />
  );
}

function Search({ words, onWords, wide }: { words: string; onWords: (words: string) => void; wide: boolean }) {
  const colors = useColors();
  return (
    <TextField
      label="Search meetings"
      labelHidden
      placeholder="Search meetings"
      size={wide ? "md" : "lg"}
      leading={<Icon name="search" size={16} {...(wide ? {} : { color: colors.muted })} />}
      value={words}
      onChangeText={onWords}
      autoCorrect={false}
      {...(wide ? { containerStyle: fixed.searchWide } : {})}
      testID="meetings-search"
    />
  );
}

interface RowProps {
  readonly row: MeetingRow;
  readonly when: string;
  readonly last: boolean;
  readonly onOpen: (row: MeetingRow) => void;
}
const spoken = ({ row, when }: RowProps) => [row.title, when, row.length, row.people.join(", "), row.left].filter(Boolean).join(", ");
/** The same meeting saying the same: a new list of rows is made whenever one of them changes. */
const sameRow = (a: RowProps, b: RowProps) =>
  a.when === b.when && a.last === b.last && a.onOpen === b.onOpen &&
  (Object.keys(b.row) as (keyof MeetingRow)[]).every((key) => key === "people" || key === "note" || a.row[key] === b.row[key]) &&
  a.row.people.join("\n") === b.row.people.join("\n") && a.row.note?.path === b.row.note?.path && a.row.note?.workspace === b.row.note?.workspace;

/** What is left of it: a count in plain words, or how it stands with its icon. */
function Left({ row }: { row: MeetingRow }) {
  return row.left === "" ? null : <StatusWords tone={row.tone} variant="meta" numberOfLines={1}>{row.left}</StatusWords>;
}

const WideRow = memo(function WideRow(props: RowProps) {
  const { row, when, last, onOpen } = props;
  const styles = useThemedStyles(makeStyles);
  const cells: ReactNode[] = [
    <Text key="when" numberOfLines={1} style={styles.fact}>{when}</Text>,
    <CutWords key="title" style={styles.title}>{row.title}</CutWords>,
    row.length,
    <CutWords key="people" style={styles.fact}>{row.people.join(", ")}</CutWords>,
    // Under a heading that says To do, a number is enough.
    row.open > 0 ? String(row.open) : <Left key="left" row={row} />,
  ];
  return <TableRow columns={COLUMNS} cells={cells} last={last} onPress={() => onOpen(row)} label={spoken(props)} inset={0} testID="meetings-row" />;
}, sameRow);

const PhoneRow = memo(function PhoneRow(props: RowProps) {
  const { row, when, onOpen } = props;
  return (
    <ListRow
      role="link"
      oneLine
      onPress={() => onOpen(row)}
      label={spoken(props)}
      title={row.title}
      sub={[when, row.length, row.people.join(", ")].filter(Boolean).join(" · ")}
      {...(row.left === "" ? {} : { side: <Left row={row} /> })}
      testID="meetings-row"
    />
  );
}, sameRow);

const fixed = StyleSheet.create({ searchWide: { width: 240, marginLeft: "auto" } });
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wide: { gap: space.x5 },
    phone: { gap: space.x3 },
    filtersWide: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x4 },
    warning: { fontSize: layout.phoneRowSub, lineHeight: 20, color: colors.muted },
    fact: { fontSize: pointerType.ui, lineHeight: 18, color: colors.muted, fontVariant: ["tabular-nums"] },
    title: { fontFamily: fonts.reading, fontSize: pointerType.body, lineHeight: 20, fontWeight: "600", color: colors.text },
    more: { alignSelf: "flex-start" },
  });
