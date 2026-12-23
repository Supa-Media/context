import { useEffect, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { relativeTime } from "../../format";
import type { FileBrowser } from "../browser";
import { eraseLabel, erasedSoon } from "../../trash/trashCopy";

/**
 * A note in the trash, on screen: one line, "In trash · You, just now · 30
 * days left", and Restore (Dev, 2026-12-22, replacing design A's red tag,
 * second line and dimmed page). On a pointer layout the line is level with
 * Restore at the top. On a phone it is over the title, or, when somebody else
 * deleted the note while it was being read, pinned over Restore, where it is
 * seen however far the page is scrolled. The words are at full strength and
 * read-only.
 */
export interface TrashedView {
  byYou: boolean;
  /** "Ana", or `null` when the mover has no name to show. */
  byName: string | null;
  at: number;
  /** When the trash erases it for good; absent until the server has said. */
  eraseAt?: number | null;
  /** It went while the person was reading it. */
  whileOpen: boolean;
  /** Put it back. Absent for somebody who may not. */
  onRestore?: () => void;
  restoring?: boolean;
}

/** A person as the members list has them: what turns "@ana" into "Ana". */
type Named = { name?: string; handle?: string };

/** What the editor draws for the open note when it is in the trash, or `undefined` when it is not. */
export function trashedViewOf(
  files: Pick<FileBrowser, "canEdit" | "editor" | "trashed" | "restoreTrashed" | "restoringTrashed">,
  members: readonly Named[] = [],
): TrashedView | undefined {
  const trashed = files.trashed ?? null;
  if (trashed === null || files.editor.path !== trashed.path) return undefined;
  const handle = trashed.byName?.replace(/^@/, "") ?? null;
  return {
    byYou: trashed.byYou,
    byName: handle === null ? null : members.find((member) => member.handle === handle)?.name || handle,
    at: trashed.at,
    eraseAt: trashed.eraseAt ?? null,
    whileOpen: trashed.whileOpen === true,
    onRestore: files.canEdit ? files.restoreTrashed : undefined,
    restoring: files.restoringTrashed === true,
  };
}

/**
 * The path whose live room the route joins (`useNoteRoom`): the open note's,
 * or `null` while that note is in the trash. A trashed note is read-only and
 * nobody types in it here, so there is nothing to merge and nothing to say who
 * else is reading; joining its room only showed "Reconnecting" over a note the
 * room cannot find, and could replay a room's text into a page that is meant
 * to show what the trash holds. Restore clears the state and the room is
 * joined again for the note back at its name.
 */
export function roomPathOf(files: Pick<FileBrowser, "editor" | "trashed">): string | null {
  const path = files.editor.path;
  return path !== null && files.trashed?.path === path ? null : path;
}

/** How often "2 minutes ago" is worked out again while the note is on screen. */
const TICK_MS = 30_000;

/** A dot with air either side, as wide as the properties row's; it may still wrap after. */
const DOT = "\u00a0\u00a0·\u00a0 ";

/** "In trash · Ana, just now", and when it is erased, apart because that turns red in its last week. */
export function trashedLine(
  trashed: Pick<TrashedView, "byYou" | "byName" | "at" | "eraseAt">,
  now: number,
): { said: string; erase: string | null; soon: boolean } {
  const who = trashed.byYou ? "You" : (trashed.byName ?? "Someone");
  const eraseAt = trashed.eraseAt ?? null;
  return {
    said: `In trash${DOT}${who}, ${relativeTime(trashed.at, now)}`,
    erase: eraseAt === null ? null : eraseLabel(eraseAt, now),
    soon: eraseAt !== null && erasedSoon(eraseAt, now),
  };
}

/** Said once to a screen reader when the note goes, in words the clock does not change; not drawn. */
function Announced({ words }: { words: string }) {
  const styles = useThemedStyles(makeStyles);
  const [said, setSaid] = useState("");
  // After it mounts: a live region is only heard when it changes.
  useEffect(() => setSaid(words), [words]);
  return (
    <Text variant="meta" role="status" accessibilityLiveRegion="polite" style={styles.unseen}>
      {said}
    </Text>
  );
}

/** The one line. It wraps rather than losing its end, which is the part with a deadline in it. */
export function TrashedLine({ trashed, style }: { trashed: TrashedView; style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(makeStyles);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const { said, erase, soon } = trashedLine(trashed, now);
  return (
    <View style={style} testID="trashed-line">
      {trashed.whileOpen ? <Announced words={`${trashed.byYou ? "You" : (trashed.byName ?? "Someone")} moved this note to trash`} /> : null}
      <Text variant="meta" style={trashed.whileOpen ? styles.centred : undefined}>
        {said}
        {erase === null ? null : DOT}
        {erase === null ? null : (
          <Text variant="meta" style={soon ? styles.soon : undefined} testID="trashed-erase">
            {erase}
          </Text>
        )}
      </Text>
    </View>
  );
}

/**
 * Restore, solid in the accent: the header's, where Share was, or the
 * phone's, full width at the foot of the note. Nothing for somebody who may
 * not restore.
 */
export function RestoreButton({ trashed, wide = false }: { trashed: TrashedView; wide?: boolean }) {
  const colors = useColors();
  if (trashed.onRestore === undefined) return null;
  return (
    <Button
      label={trashed.restoring === true ? "Restoring…" : "Restore"}
      kind="primary"
      size={wide ? "lg" : "sm"}
      accessibilityLabel={trashed.restoring === true ? "Restoring…" : "Restore"}
      leading={wide ? <Icon name="undo" size={20} color={colors.ink} /> : undefined}
      disabled={trashed.restoring === true}
      onPress={trashed.onRestore}
      style={wide ? { alignSelf: "stretch" } : { alignSelf: "center" }}
      testID={wide ? "trashed-restore-wide" : "trashed-restore"}
    />
  );
}

/** The phone's Restore, pinned over the foot of the note in place of the toolbar. */
export function TrashedRestoreBar({ trashed }: { trashed: TrashedView }) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  if (trashed.onRestore === undefined && !trashed.whileOpen) return null;
  return (
    <View style={[styles.bar, trashed.whileOpen && styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      {trashed.whileOpen ? <TrashedLine trashed={trashed} style={styles.pinned} /> : null}
      <RestoreButton trashed={trashed} wide />
    </View>
  );
}

/** Room at the foot of a phone's note, so its last line scrolls clear of the bar. */
export function restoreBarRoom(trashed: TrashedView): number {
  return trashed.whileOpen ? 120 : 88;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    unseen: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
    centred: { textAlign: "center" },
    soon: { color: colors.critText },
    bar: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, pointerEvents: "box-none" },
    // The page's own sheet, so the note's words do not run through the line.
    sheet: { backgroundColor: colors.noteSheet },
    pinned: { alignItems: "center", paddingVertical: 8 },
  });
