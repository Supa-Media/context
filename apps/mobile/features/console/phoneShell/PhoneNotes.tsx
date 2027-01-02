import { isPastMeeting } from "../../meetings/pastMeetings";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { layout, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { HomePin, HomeRecent } from "../home/homeModel";
import { during } from "../../observability/timing/stalls";
import { ALL_NOTES, buildInbox, type Inbox, type InboxActivity, type InboxNote } from "../home/inboxModel";
import { baseName } from "../files/paths";
import { showSelectBar, type BulkActions } from "../files/selectActions";
import type { FileEntry } from "../files/types";
import { HOME_LABEL } from "../home/phoneBack";
import { useReadShownAhead } from "../home/readShownAhead";
import type { HomeSource } from "../home/useHomeSource";
import { barRoomFor } from "./barRoom";
import { useNotesSort } from "./notesSort";
import { PhoneRow, PhoneSection, PhoneTitle } from "./PhoneRow";
import { usePhoneShell } from "./PhoneShellContext";
import { howLongAgo, underDay } from "./when";
import { BusyPart } from "../../observability/timing/busy";

/** The days behind this week and this month, in the mock's words; a month keeps its own name. */
const EARLIER: Record<string, string> = { "Previous 7 Days": "Earlier this week", "Previous 30 Days": "Earlier this month" };
/** How many of a list with no days are drawn at once. */
const MORE = 50;

/** Nothing to list yet, as one array. */
const NO_NOTES: readonly never[] = [];
/** How long the page stays quiet before it says it is loading (UI guide, section 7). */
const QUIET_MS = 1_000;

const NONE: ReadonlySet<string> = new Set();

/** The same notes by name, under one heading: the pinned ones still lead. */
export const byName = (list: Pick<Inbox, "groups">): InboxNote[] => list.groups.flatMap((group) => group.notes).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }));

/** A note picked from this list, as the file actions take it; one whose folder this phone has not listed is known by its path alone. */
const pickable = (path: string, entryOf: ((path: string) => FileEntry | null | undefined) | undefined): FileEntry =>
  entryOf?.(path) ?? { kind: "file", path, name: baseName(path), visibility: "private", inherited: "private", exception: false, readOnly: false };

/**
 * The phone shell's Notes: pinned notes, then the ones you wrote, by day. Names and times only (the mock approved on
 * 2026-12-24). A row opens its note and does nothing else: what can be done to a note is in the note's own menu, and to several at
 * once in "Select notes" of the three dots beside Search, which also has the order they are in. The
 * folders are one swipe right, so no row of them is drawn here, and what is on the page is what `PhoneInbox` lists,
 * from the same model.
 */
export function PhoneNotes({
  source,
  pins,
  recents,
  entries,
  isMe,
  ready,
  waiting = false,
  opening,
  onOpen,
  onShownNotes,
  entryOf,
  bulk,
  onMeetings,
  onRecord,
  countMeetings = true,
  recording = null,
  place,
}: {
  source: HomeSource;
  pins: readonly HomePin[];
  recents: readonly HomeRecent[];
  entries: readonly InboxActivity[];
  isMe: (by: string) => boolean;
  /** Whether what the page is built from has arrived: until then grey rows, never "no notes". */
  ready: boolean;
  /** What is in `source` is not this workspace's own list yet: none of it is drawn. */
  waiting?: boolean;
  opening: string | null;
  onOpen: (path: string) => void;
  /** The notes listed, in order, so the first few are read ahead of a tap. */
  onShownNotes?: (paths: readonly string[]) => void;
  entryOf?: (path: string) => FileEntry | null | undefined;
  /** What can be done to the notes picked; absent for somebody who may change none. */
  bulk?: (entries: readonly FileEntry[]) => BulkActions;
  /** Every meeting, on a page of their own. */
  onMeetings?: () => void;
  onRecord?: () => void;
  /** Whether the ones here are all of them, so their number is the page's. */
  countMeetings?: boolean;
  /** The meeting recording now, which has no note yet: it leads Today. */
  recording?: { title: string; paused: boolean; onOpen: () => void } | null;
  /** Where the workspace lives, when that is a Mac: "On Dana's MacBook Pro, awake". */
  place?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const sort = useNotesSort();
  const [shown, setShown] = useState(MORE);
  const allNotes = useRef<View>(null);
  const showMore = () => setShown(shown + MORE);
  // The keyboard goes to the first note that came, since the last press takes the button away (UI guide, section 11).
  useEffect(() => {
    if (shown === MORE || Platform.OS !== "web") return;
    const rows = (allNotes.current as unknown as HTMLElement | null)?.querySelectorAll<HTMLElement>('[data-testid="phone-note-row"]');
    rows?.[shown - MORE]?.focus();
  }, [shown]);
  // An answer takes "Try again" away with the keyboard on it: that goes to the first note instead.
  const unanswered = source.retry !== undefined;
  const page = useRef<View>(null);
  const was = useRef(unanswered);
  useEffect(() => {
    const answered = was.current && !unanswered;
    was.current = unanswered;
    if (!answered || Platform.OS !== "web" || document.activeElement !== document.body) return;
    const here = page.current as unknown as HTMLElement | null;
    (here?.querySelector<HTMLElement>('[data-testid="phone-note-row"]') ?? here?.querySelector<HTMLElement>('[data-testid="phone-meetings-row"]'))?.focus();
  }, [unanswered]);
  // The scroller holds its content clear of the keys; the list's own ground runs up under them, so the page is one colour.
  const under = insets.top + layout.phoneTopBar;
  const [now] = useState(() => Date.now());
  const list = useMemo(() => {
    // No Home behind it: this page draws no folder, and counting them reads every note once per folder on every change.
    return during("home", () => buildInbox(waiting ? { notes: NO_NOTES, entries: NO_NOTES, isMe, now } : { notes: source.notes, pins, recents, entries, isMe, now, undated: source.undated }));
    // `folderFacts` too: which folder is the Archive comes with the listings, and its notes are left out.
  }, [waiting, source.notes, source.undated, source.folderFacts, pins, recents, entries, isMe, now]);
  const named = useMemo(() => (sort === "name" ? byName(list) : null), [sort, list]);
  const paths = useMemo(() => [...list.pinned, ...(named ?? list.groups.flatMap((group) => group.notes))].map((note) => note.path), [list, named]);
  useReadShownAhead(paths, onShownNotes);

  // Picking several: a press picks or lets go, and the bar's place is taken by what can be done with them.
  const selecting = usePhoneShell()?.selecting === true && bulk !== undefined;
  const [marked, setMarked] = useState<ReadonlySet<string>>(NONE);
  if (!selecting && marked.size > 0) setMarked(NONE);
  // One that has been moved or archived away is no longer listed, so no longer picked.
  const picked = useMemo(() => (selecting ? paths.filter((path) => marked.has(path)) : []), [selecting, paths, marked]);
  useEffect(() => {
    if (!selecting) return undefined;
    showSelectBar({ count: picked.length, actions: bulk(picked.map((path) => pickable(path, entryOf))) });
    return () => showSelectBar(null);
  }, [selecting, picked, bulk, entryOf]);
  const toggle = (path: string) =>
    setMarked((was) => {
      const next = new Set(was);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const row = (when: (at: number, now: number) => string) => (note: InboxNote) => (
    <PhoneRow
      key={note.path}
      mark={
        !selecting ? (
          <Icon name={isSheetPath(note.path) ? "table" : "file"} size={20} color={colors.muted} />
        ) : marked.has(note.path) ? (
          <Icon name="checkCircle" size={20} color={colors.text} bold />
        ) : (
          <View style={styles.unpicked} />
        )
      }
      picked={selecting ? marked.has(note.path) : undefined}
      title={note.title}
      end={note.at === undefined ? undefined : when(note.at, now)}
      busy={opening === note.path}
      onPress={() => (selecting ? toggle(note.path) : onOpen(note.path))}
      testID="phone-note-row"
    />
  );
  // The way in is there before the first recording and while the list loads.
  const { notes, meetings } = source;
  const meetingsHeld = useMemo(() => meetings?.() ?? notes.filter((note) => isPastMeeting(note.path, note.noteType)).length, [notes, meetings]);
  const meetingsRow = onMeetings !== undefined && !selecting;
  const today = named === null && list.groups[0]?.label === "Today";
  const recordingRow =
    recording === null || selecting ? null : (
      <PhoneRow mark={<Icon name="file" size={20} color={colors.muted} />} title={recording.title} end={recording.paused ? "Paused" : "Recording"} onPress={recording.onOpen} testID="phone-recording-row" />
    );
  const empty = recordingRow === null && list.pinned.length === 0 && list.groups.length === 0;
  return (
    <View ref={page} style={[styles.root, { marginTop: -under, paddingTop: under, paddingBottom: barRoomFor(insets.bottom) }]} testID="phone-notes">
      <PhoneTitle>{!selecting ? HOME_LABEL : picked.length === 0 ? "Select notes" : `${picked.length} selected`}</PhoneTitle>
      {place === undefined || selecting || unanswered ? null : (
        <Text variant="meta" numberOfLines={1} style={styles.place} testID="phone-notes-place">
          {place}
        </Text>
      )}
      {!meetingsRow ? null : (
        <View style={styles.meetings}>
          <View style={styles.history}>
            <PhoneRow
              mark={<Icon name="calendar" size={20} />}
              title="Meetings"
              end={countMeetings && !waiting && meetingsHeld > 0 ? String(meetingsHeld) : undefined}
              onPress={onMeetings}
              testID="phone-meetings-row"
            />
          </View>
          {recording !== null || onRecord === undefined ? null : (
            <Button
              kind="quiet"
              size="lg"
              label="Record"
              accessibilityLabel="Record a meeting"
              icon={({ size }) => <Icon name="mic" size={size} />}
              onPress={onRecord}
              testID="phone-meeting-record"
            />
          )}
        </View>
      )}
      {list.pinned.length === 0 ? null : <PhoneSection>Pinned</PhoneSection>}
      {list.pinned.map(row(howLongAgo))}
      {recordingRow === null || today ? null : (
        <>
          <PhoneSection>Today</PhoneSection>
          {recordingRow}
        </>
      )}
      {named === null || named.length === 0 ? null : (
        <>
          <PhoneSection>A to Z</PhoneSection>
          {named.map(row(howLongAgo))}
        </>
      )}
      {(named === null ? list.groups : []).map((group, at) => (
        <View key={group.label} ref={group.label === ALL_NOTES ? allNotes : undefined}>
          <PhoneSection>{EARLIER[group.label] ?? group.label}</PhoneSection>
          {at === 0 && today ? recordingRow : null}
          {(group.label === ALL_NOTES ? group.notes.slice(0, shown) : group.notes).map(row(underDay))}
          {group.label !== ALL_NOTES || group.notes.length <= shown ? null : (
            <View style={styles.more}>
              <Button kind="quiet" size="lg" label="Show more" onPress={showMore} testID="phone-notes-show-more" />
            </View>
          )}
        </View>
      ))}
      {!empty ? null : ready && !waiting ? (
        <Text style={styles.none} testID="phone-notes-empty">
          Nothing here yet. The plus starts a note.
        </Text>
      ) : source.retry !== undefined && !waiting ? (
        <View style={styles.more} testID="phone-notes-unanswered">
          <Text style={styles.unanswered}>The computer didn’t answer, so its notes can’t be listed.</Text>
          <Button kind="quiet" size="lg" label={source.asking === true ? "Trying again…" : "Try again"} onPress={source.asking === true ? () => {} : source.retry} testID="phone-notes-retry" />
        </View>
      ) : (
        <Loading styles={styles} />
      )}
    </View>
  );
}

/** Quiet first, so a list that is a moment away comes onto an empty page and not over grey rows. */
function Loading({ styles }: { styles: ReturnType<typeof makeStyles> }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={styles.waiting} testID="phone-notes-loading">
      <BusyPart id="phone-notes-loading" />
      {!slow ? null : [0, 1, 2, 3].map((at) => <View key={at} style={styles.grey} />)}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flexGrow: 1, backgroundColor: colors.ground },
    meetings: { flexDirection: "row", alignItems: "center", paddingRight: space.x4 },
    history: { flex: 1, minWidth: 0 },
    place: { paddingHorizontal: space.x4, paddingBottom: space.x3, color: colors.muted },
    more: { alignItems: "flex-start", paddingHorizontal: space.x4, paddingTop: space.x3, gap: space.x3 },
    unanswered: { color: colors.muted },
    none: { paddingHorizontal: space.x4, paddingTop: space.x4, color: colors.muted },
    waiting: { paddingHorizontal: space.x4, paddingTop: space.x5, gap: space.x5 },
    /** The same ring the tick is drawn in, empty. */
    unpicked: { width: 16, height: 16, margin: 2, borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.muted },
    grey: { height: space.x5, borderRadius: radii.md, backgroundColor: colors.chipFill },
  });
