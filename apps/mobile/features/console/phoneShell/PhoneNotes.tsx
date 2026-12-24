import { useMemo, useState } from "react";
import { StyleSheet, View, type GestureResponderEvent } from "react-native";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { layout, radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { buildHome, type HomeOpened, type HomePin, type HomeRecent } from "../home/homeModel";
import type { HoldPoint } from "../home/homeRows";
import { buildInbox, type InboxActivity, type InboxNote } from "../home/inboxModel";
import { HOME_LABEL } from "../home/phoneBack";
import { useReadShownAhead } from "../home/readShownAhead";
import type { HomeSource } from "../home/useHomeSource";
import { PhoneRow, PhoneSection } from "./PhoneRow";
import { howLongAgo, underDay } from "./when";

/**
 * The phone shell's Notes: pinned notes, then the ones you wrote, by day. Names and times only (the mock approved on
 * 2026-12-24). The folders are one swipe right, so no row of them is drawn here, and what is on the page is what
 * `PhoneInbox` lists, from the same model.
 */
export function PhoneNotes({
  source,
  pins,
  recents,
  opened,
  entries,
  isMe,
  ready,
  opening,
  onOpen,
  onHold,
  onShownNotes,
}: {
  source: HomeSource;
  pins: readonly HomePin[];
  recents: readonly HomeRecent[];
  opened: readonly HomeOpened[];
  entries: readonly InboxActivity[];
  isMe: (by: string) => boolean;
  /** Whether what the page is built from has arrived: until then grey rows, never "no notes". */
  ready: boolean;
  opening: string | null;
  onOpen: (path: string) => void;
  onHold?: (path: string, at: HoldPoint) => void;
  /** The notes listed, in order, so the first few are read ahead of a tap. */
  onShownNotes?: (paths: readonly string[]) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [now] = useState(() => Date.now());
  const list = useMemo(() => {
    const home = buildHome({ ...source, pins: [], opened, recents: null, tag: null, now });
    return buildInbox({ notes: source.notes, pins, recents, home, entries, isMe, now });
  }, [source, pins, recents, opened, entries, isMe, now]);
  useReadShownAhead(useMemo(() => [...list.pinned, ...list.groups.flatMap((group) => group.notes)].map((note) => note.path), [list]), onShownNotes);

  const row = (when: (at: number, now: number) => string) => (note: InboxNote) => (
    <PhoneRow
      key={note.path}
      mark={<Icon name={isSheetPath(note.path) ? "table" : "file"} size={20} />}
      title={note.title}
      end={note.at === undefined ? undefined : when(note.at, now)}
      busy={opening === note.path}
      onPress={() => onOpen(note.path)}
      onLongPress={onHold === undefined ? undefined : (event: GestureResponderEvent) => onHold(note.path, { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY })}
      testID="phone-note-row"
    />
  );
  const empty = list.pinned.length === 0 && list.groups.length === 0;
  return (
    <View style={{ paddingBottom: layout.phoneTabBar + space.x6 }} testID="phone-notes">
      <Text variant="pageTitleTouch" style={styles.title} accessibilityRole="header">
        {HOME_LABEL}
      </Text>
      {list.pinned.length === 0 ? null : <PhoneSection>Pinned</PhoneSection>}
      {list.pinned.map(row(howLongAgo))}
      {list.groups.map((group) => (
        <View key={group.label}>
          <PhoneSection>{group.label.replace(" Days", " days")}</PhoneSection>
          {group.notes.map(row(underDay))}
        </View>
      ))}
      {!empty ? null : ready ? (
        <Text style={styles.none} testID="phone-notes-empty">
          Nothing here yet. The blue key starts a note.
        </Text>
      ) : (
        <View style={styles.waiting} testID="phone-notes-loading">
          {[0, 1, 2, 3].map((at) => (
            <View key={at} style={styles.grey} />
          ))}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: { paddingHorizontal: space.x6, paddingTop: space.x3, paddingBottom: space.x2 },
    none: { paddingHorizontal: space.x6, paddingTop: space.x4, color: colors.muted },
    waiting: { paddingHorizontal: space.x6, paddingTop: space.x5, gap: space.x5 },
    grey: { height: space.x5, borderRadius: radii.md, backgroundColor: colors.chipFill },
  });
