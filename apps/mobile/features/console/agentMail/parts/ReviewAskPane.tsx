/**
 * A formal position review opened from an ask in Agent Mail (SUPA-292). A review ask's path is the review's own
 * `rv-…` id, not a note (apps/mcp/src/workspaceStore/owedList.js placeOf), so it can never open in the note editor
 * behind `PagePane`: `opensAsDocument` refuses it and the pane says "This page didn’t load". It opens here with the
 * same review pane the older MailPage uses: what is under review, who decides it, and Approve / Request changes /
 * Decline.
 */

import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import type { OwedItem } from "../../mailPage/owedInbox";
import { ReviewPane } from "../../mailPage/ReviewPane";
import { useOwed, type OwedAsk } from "../../mailPage/useOwed";
import { usePositionNames } from "../../mailPage/usePositionNames";

export function ReviewAskPane({
  path,
  topic,
  ask,
  wide,
  onDecided,
  onOpenNote,
  onBack,
  onClose,
}: {
  /** The review's own id (`rv-…`), never a note path. */
  path: string;
  topic: string;
  /** `project_authority` through the page's door; null where this workspace does not offer it. */
  ask: OwedAsk | null;
  /** The reading pane beside the asks; false where the pane owns the whole screen and has Back. */
  wide: boolean;
  onDecided: () => void;
  /** Opens the reviewed note, at its thread where the review names one. */
  onOpenNote: (path: string, thread: string | null) => void;
  onBack?: () => void;
  onClose?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  usePositionNames(ask);
  const owed = useOwed(ask, true);
  if (ask === null) {
    return (
      <View style={styles.say} testID="agent-mail-review-unavailable">
        <Text style={styles.muted}>This review can’t be opened here.</Text>
      </View>
    );
  }
  const open = owed.state.status === "ready" ? owed.state.owed : null;
  const found = open === null ? undefined : [...open.yours, ...open.team].find((each) => each.path === path);
  // The owed answer names the seat that works it now; without it the read answer still names who may decide.
  const item: OwedItem = found ?? {
    id: path,
    source: "review",
    path,
    thread: "",
    topic,
    position: null,
    owedBy: null,
    handledBy: null,
    via: "holder",
    power: null,
    openedAt: 0,
    dueAt: null,
    state: "waiting",
    blockedOn: null,
    blockedUntil: null,
    overdue: false,
    startedBy: null,
    mayClaim: false,
  };
  return (
    <ReviewPane
      item={item}
      ask={ask}
      mine={open?.positions ?? []}
      wide={wide}
      onDecided={() => {
        owed.refresh();
        onDecided();
      }}
      onOpenNote={onOpenNote}
      backTo="Needs you"
      closeLabel="Hide this panel"
      {...(onBack === undefined ? {} : { onBack })}
      {...(onClose === undefined ? {} : { onClose })}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    say: { alignItems: "center", gap: space.x2, padding: space.x6 },
    muted: { color: colors.muted },
  });
