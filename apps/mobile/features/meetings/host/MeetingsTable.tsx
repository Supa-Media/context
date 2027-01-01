import { useRef } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { pageColumnWidth } from "../../app/columns";
import { noteHref } from "../../console/nav";
import { meetingScreens } from "../../console/plugins/bundledScreens";
import { Button } from "../../design/components/Button";
import { CloseButton } from "../../design/components/CloseButton";
import { Icon } from "../../design/components/Icon";
import { PageTitle } from "../../design/components/PageTitle";
import { useThemedStyles, type Colors } from "../../design/theme";
import { layout, space } from "../../design/tokens";
import { meetingsApp } from "../meetingsApp";
import { NO_RING, scrollerOf, TAKES_FOCUS, useHoldsPlace } from "../page/keepsPlace";
import type { PastWorkspace } from "../usePastMeetings";
import { useMeetingsAnswer } from "./useMeetingsAnswer";
import { usePastNotes } from "./usePastNotes";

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

/** Context's part of the page of every meeting: which notes there are, and on a computer its scroller, its title and the way out. */
export function MeetingsTable({ wide = false, from, onOpenMeeting, onOpenNote, onNewMeeting = null, onClose }: MeetingsTableProps) {
  const [notes, readsNotes] = usePastNotes(from);
  const { AllMeetings } = meetingScreens();
  const styles = useThemedStyles(makeStyles);
  const recording = useMeetingsAnswer((state) => state.live() !== null);
  const page = useRef<ScrollView | null>(null);
  useHoldsPlace(() => scrollerOf(page), "");
  const all = <AllMeetings app={meetingsApp} notes={notes} wide={wide} onMeeting={onOpenMeeting} onNote={(note: { workspace: string; path: string }) => onOpenNote(noteHref(note.workspace, note.path), note.path, note.workspace)} />;
  if (!wide) return <>{all}{readsNotes}</>;
  return (
    <ScrollView ref={page} {...TAKES_FOCUS} style={styles.page} contentContainerStyle={styles.scrolled} testID="meetings-page">
      <View style={styles.column}>
        <View style={styles.head}>
          <PageTitle level={1}>Meetings</PageTitle>
          <View style={styles.keys}>
            {onNewMeeting === null || recording ? null : <Button kind="quiet" size="md" label="New meeting" icon={({ size }) => <Icon name="mic" size={size} />} onPress={onNewMeeting} testID="meetings-new" />}
            {onClose === undefined ? null : <CloseButton onPress={onClose} label="Close Meetings" testID="meetings-close" />}
          </View>
        </View>
        {all}
      </View>
      {readsNotes}
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet, ...NO_RING },
    scrolled: { flexGrow: 1, paddingVertical: space.x8, paddingHorizontal: layout.notePadX },
    column: { width: "100%", maxWidth: pageColumnWidth, alignSelf: "center", gap: space.x5 },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x4 },
    keys: { flexDirection: "row", alignItems: "center", gap: space.x2 },
  });
