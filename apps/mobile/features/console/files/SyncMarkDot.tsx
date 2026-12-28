import { StyleSheet, View } from "react-native";
import { useThemedStyles, type Colors } from "../../design/theme";
import { StatusMark } from "../../design/components/StatusWords";
import { describeSyncMark, type SyncMark } from "./pendingMarks";
import { radii } from "../../design/tokens/radii";

/**
 * The mark on a row whose note has not reached the bucket.
 *
 * Drawn on the tree, the folder page and the sync sheet — every list a
 * person picks a note from — so "which three?" has an answer on the surface
 * they are already looking at rather than only in a sentence in the strip.
 *
 * ## Why this shape
 *
 * These rows already carry a 7pt disc: the folder page's exception pip, in
 * accent, muted or violet. A second disc in a different colour would be told
 * apart by hue alone, and amber beside violet is exactly the pair a reader who
 * cannot separate colours loses. So the two marks differ in *shape* first:
 *
 *  - **waiting to sync** is a ring — an outline with nothing inside it, which
 *    is the state: written down here, not yet there. `warn`.
 *  - **needs you**, and "Not saved", are the guide's blocked or failed mark:
 *    a drawn red ring with an "i" (`StatusMark`, `blocked`), with no centre
 *    dot (UI guide sections 2 and 7; Steve Jobs's decision B, 2026-12-27).
 *    It is the heaviest mark a row carries, in `crit`, and outranks the
 *    waiting ring the way "need you" outranks "waiting" everywhere else
 *    (`queueLine`). One list never shows two styles: every "needs you" row
 *    wears the same mark as "Not saved".
 *
 * Neither is pressable: the row it sits on already opens the note, and opening
 * the note is how a waiting write is checked and a parked one is answered.
 *
 * The accessible name is the words, always — a mark only sighted people get
 * is not a mark. It is `role="img"` so the name is announced where the mark
 * sits outside a labelled control; where it sits inside one (a `PressRow`
 * names itself), the caller adds the same words to the row's own name, because
 * a button's name replaces its children's.
 */
export function SyncMarkDot({ mark }: { mark: SyncMark }) {
  const styles = useThemedStyles(makeStyles);
  // "Not saved" and "needs you" wear the guide's blocked mark; a save on the way wears the plain ring.
  const loud = mark === "conflict" || mark === "unsaved";
  return (
    <View
      role="img"
      accessibilityLabel={describeSyncMark(mark)}
      style={loud ? styles.blocked : styles.queued}
      testID={`sync-mark-${mark}`}
    >
      {loud ? <StatusMark tone="blocked" size={BLOCKED_SIZE} drawsOn={false} /> : null}
    </View>
  );
}

/** UI guide section 2's small size, next to row text: the same box as the waiting ring. */
const BLOCKED_SIZE = 12;

/**
 * A row's accessible name with its sync state appended — `"plan, waiting to
 * sync"` — or unchanged when there is none. One helper so the three lists say
 * it in the same words and the same position.
 */
export function withSyncMark(label: string, mark: SyncMark | null | undefined): string {
  return mark == null ? label : `${label}, ${describeSyncMark(mark)}`;
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  queued: {
    width: 11,
    height: 11,
    borderRadius: radii.sm,
    borderWidth: 2,
    borderColor: colors.warn,
    flexGrow: 0,
    flexShrink: 0,
  },
  blocked: {
    width: BLOCKED_SIZE,
    height: BLOCKED_SIZE,
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 0,
    flexShrink: 0,
  },
});
