/**
 * One topic of a chat, drawn as a line of an inbox (Dev, 2026-12-24): a box to pick it, its subject, how its last
 * message starts and when that was. An unread one is bold on a lighter ground; a small reply arrow says it waits on
 * the reader. A pointer passing over it finds Mark as unread, what ends it, Remind me later and Archive
 * where the time was, the last two on every open one (Dev2, 2026-12-30). A phone keeps the two-line row (`MailRow`).
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { CheckBox } from "../../../../design/components/CheckBox";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon } from "../../../../design/components/Icon";
import type { IconName } from "../../../../design/components/icons/names";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { focusFromKeyboard } from "../../../../design/focusModality";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { END_WORDS, type Ends } from "../data/ends";
import { LaterKey, type LaterKeyProps } from "./LaterKey";
import { useMailLook } from "./look";
import { spacePresses } from "./Picking";

export interface TopicRowProps {
  thread: string;
  subject: string;
  /** How its last message starts, or what it waits on. */
  words: string;
  time: string;
  /** It is the open one. */
  on: boolean;
  /** It holds something not read. */
  fresh: boolean;
  /** It waits on the reader. */
  mine: boolean;
  /** The reader muted it. */
  muted: boolean;
  /** Marked done already, or archived: nothing to pick, and drawn quietly. */
  done: boolean;
  picked: boolean;
  /** Some row is picked, so no row shows its own key. */
  picking: boolean;
  /** What a screen reader says for the whole row. */
  label: string;
  onPress: () => void;
  onIntent?: () => void;
  onPick: () => void;
  onDone: () => void;
  /** How the reader ends it; null where that is somebody else's to do, or needs a word first. */
  ends: Exclude<Ends, "cant"> | null;
  onUnread: () => void;
  /** Putting it off. */
  later: Pick<LaterKeyProps, "off" | "now" | "onPut" | "onWhen">;
  /** Out of Open for the reader, until somebody writes in it. */
  onArchive: () => void;
  /** An archived one back in Open; null for one really done, and for any on Open. */
  onBack: (() => void) | null;
}

export function TopicRow({ thread, subject, words, time, on, fresh, mine, muted, done, picked, picking, label, onPress, onIntent, onPick, onDone, ends, onUnread, later, onArchive, onBack }: TopicRowProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [marked, setMarked] = useState(false);
  /** Mark as unread was just pressed under this pointer: its place stays until the pointer leaves, so a second press doesn't open the topic. */
  const [held, setHeld] = useState(false);
  const keyed = !picking && (!done || onBack !== null);
  const shown = keyed && (over || focused || choosing);
  const id = `agent-mail-topic-${thread}`;
  const chose = (open: boolean) => {
    setChoosing(open);
    // Passing over the menu counts as passing over the row it opened from, and a menu that goes says nothing of leaving.
    if (!open) setOver(false);
  };
  const unread = () => {
    // The key goes as the row turns unread, and a key that goes while it is focused never says it lost the focus.
    setFocused(false);
    setHeld(over);
    onUnread();
  };
  const end = ends === null ? null : END_WORDS[ends];
  const key = (icon: IconName, tip: string, onKey: () => void, id: string) => <Button kind="icon" size="sm" label={`${tip}: ${subject}`} tip={tip} onPress={onKey} icon={({ color }) => <Icon name={icon} size={look.icon} color={color} />} style={styles.key} testID={`agent-mail-${id}-${thread}`} />;
  return (
    <View onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && setOver(true)} onPointerLeave={() => { setOver(false); setHeld(false); }}>
      <PressRow accessibilityLabel={label} onPress={onPress} onIntent={onIntent} selected={on || picked} radius={radii.card} style={[styles.row, fresh && styles.fresh]} hoverStyle={styles.over} selectedStyle={styles.picked} testID={id}>
        <View style={styles.turn}>{mine ? <Icon name="reply" size={16} color={colors.text} /> : null}</View>
        <Text numberOfLines={1} style={[styles.subject, fresh || mine ? styles.ink : styles.read, fresh && styles.bold, { fontSize: look.row }]}>{subject}</Text>
        <Text numberOfLines={1} style={[styles.words, { fontSize: look.row }]}>{words}</Text>
        {muted ? <Icon name="bellOff" size={16} color={colors.muted} /> : null}
        <Text style={[styles.time, fresh && styles.ink, fresh && styles.bold, shown && styles.away, shown && { minWidth: roomFor(done ? 1 : 2 + (ends === null ? 0 : 1) + (fresh && !held ? 0 : 1)) }, { fontSize: look.meta }]}>{time}</Text>
      </PressRow>
      {done ? null : (
        <Pressable role="checkbox" aria-checked={picked} accessibilityLabel={`Select ${subject}`} onPress={onPick} {...spacePresses(onPick)} onFocus={() => setMarked(true)} onBlur={() => setMarked(false)} hitSlop={space.x1} style={styles.mark} testID={`agent-mail-pick-${thread}`}>
          <CheckBox on={picked} />
          <FocusRing visible={marked} radius={radii.sm} />
        </Pressable>
      )}
      {!keyed ? null : (
        // Always there for the keyboard, which shows it by reaching it. A menu that closes under a pointer leaves the focus here too.
        <View style={[styles.keys, shown ? null : styles.away]} onFocus={() => setFocused(focusFromKeyboard())} onBlur={() => setFocused(false)}>
          {/* Only what this topic can take, and never a gap: Remind me later and Archive are last, so each is in one spot down the list. */}
          {done ? key("undo", "Bring back", onBack!, "back") : (
            <>
              {fresh ? (held ? <View style={styles.held} testID={`agent-mail-held-${thread}`} /> : null) : key("mail", "Mark as unread", unread, "unread")}
              {end === null ? null : key(end.icon, end.label, onDone, "done")}
              <LaterKey {...later} subject={subject} onOpen={chose} testID={`agent-mail-later-${thread}`} />
              {key("archive", "Archive", onArchive, "archive")}
            </>
          )}
        </View>
      )}
    </View>
  );
}

/** The room a row keeps at its left for the box laid over it. */
export const BOX = 22;

/** The room these keys take where the time was, so the words end before them. */
const roomFor = (keys: number) => 28 * keys + space.x1 * (keys - 1);

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, height: 44, marginTop: space.x1, paddingLeft: space.x3 + BOX + space.x3, paddingRight: space.x3, borderRadius: radii.card },
    fresh: { backgroundColor: colors.chipFill },
    over: { backgroundColor: colors.surface3 },
    picked: { backgroundColor: colors.rowSelected },
    turn: { width: 16, flexShrink: 0 },
    subject: { flexShrink: 0, maxWidth: "45%" },
    words: { flex: 1, minWidth: 0, color: colors.muted },
    time: { flexShrink: 0, minWidth: 64, textAlign: "right", color: colors.muted },
    ink: { color: colors.text },
    read: { color: colors.text2 },
    bold: { fontWeight: "600" },
    away: { opacity: 0, pointerEvents: "none" },
    mark: { position: "absolute", left: space.x3, top: space.x1, height: 44, width: BOX, justifyContent: "center", outlineStyle: "none" } as never,
    /** A button starts at its row's top unless told. */
    key: { alignSelf: "center" },
    held: { width: 28, height: 28 },
    keys: { position: "absolute", right: space.x2, top: space.x1, height: 44, flexDirection: "row", alignItems: "center", gap: space.x1 },
  });
