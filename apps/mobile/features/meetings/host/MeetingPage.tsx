import { useCallback, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SAFE_AREA_MARK } from "../../app/Screen";
import { useOptionalConsoleData } from "../../console/ConsoleDataContext";
import { Breadcrumb } from "../../console/files/Breadcrumb";
import { noteHref } from "../../console/nav";
import { PhoneKey } from "../../console/phoneShell/PhoneKeys";
import { useKeyboardUp } from "../../console/phoneShell/useKeyboardUp";
import { meetingScreens } from "../../console/plugins/bundledScreens";
import { useMeetingsOn } from "../../console/plugins/meetingsOn";
import { writeClipboard } from "../../design/clipboard";
import { useKeyboardRoom } from "../../design/keyboardRoom";
import { dismissKeyboard } from "../../design/keyboardSticky";
import { useThemedStyles, type Colors } from "../../design/theme";
import { meetings } from "../controller";
import { INBOX_FOLDER } from "../destination";
import { meetingsApp } from "../meetingsApp";
import { renderMeetingNote } from "../note";
import { handPlaceTo } from "../page/keepsPlace";
import { MEETINGS_RECORD_ROUTE } from "../route";
import { computerBrowser, hearSound, hearWords, openMacApp } from "../screensHost";
import { useShowsMeeting } from "../shownMeeting";
import { useElsewhere } from "./useElsewhere";
import { useMeetingsAnswer } from "./useMeetingsAnswer";

const NOWHERE = () => {};

/** Context's part of a meeting's page: its place on the screen, the way back or the path over it, and the keyboard's room. */
export function MeetingPage({ meetingId, wide = false, onBack, onNote, onFolder }: {
  meetingId: string;
  /** Where a note would be, beside the files: no Back key and a note's column. */
  wide?: boolean;
  onBack: () => void;
  onFolder?: (path: string, slug: string | null) => void;
  /** Its note is written: go to it, in this page's place. */
  onNote: (href: string, path: string, slug: string | null) => void;
}) {
  const { MeetingPage: Page } = meetingScreens();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const root = useRef<View | null>(null);
  const room = useKeyboardRoom(root);
  const typing = useKeyboardUp() || room > 0;
  const meeting = useMeetingsAnswer((state) => state.meeting(meetingId));
  const loading = useMeetingsAnswer((state) => state.device().status === "loading");
  // Until its recorder has stopped, so the recording pill waits for that too.
  const live = useMeetingsAnswer((state) => state.live()?.id === meetingId);
  useShowsMeeting(live);

  const toNote = (note: { workspace: string; path: string }) => {
    handPlaceTo(note.path, root);
    onNote(noteHref(note.workspace, note.path), note.path, note.workspace);
  };
  // One that was here and was just discarded is not looked for. A saved one has only left this browser, and its note is there.
  const wasHere = useRef(false);
  if (meeting !== null) wasHere.current = meeting.phase !== "saved";
  const [elsewhere, looks] = useElsewhere(meetingId, meeting === null && !loading && !wasHere.current, toNote);

  const { workspace = null, folder = INBOX_FOLDER } = meeting?.destination ?? {};
  const path = meeting?.notePath ?? `${folder}/meeting.md`;
  const leading = wide ? (
    <View style={styles.path}>
      <Breadcrumb path={path} quiet onSelectFolder={(at) => onFolder?.(at, workspace)} history={{ canBack: true, canForward: false, onBack, onForward: NOWHERE }} />
    </View>
  ) : (
    <PhoneKey icon="chevronLeft" label="Back" onPress={onBack} testID="meeting-back" />
  );
  const meetingsOn = useMeetingsOn(useOptionalConsoleData());
  const copy = useCallback(async (id: string) => {
    const record = meetings.getSnapshot().records.find((each) => each.session.id === id);
    return record !== undefined && (await writeClipboard(renderMeetingNote(record.session)));
  }, []);

  return (
    <View ref={root} {...(wide ? {} : SAFE_AREA_MARK)} style={[styles.page, { paddingBottom: Math.max(room, wide ? 0 : insets.bottom) }, !wide && { paddingTop: insets.top }]} testID={live ? "live-meeting" : meeting === null && loading ? "meeting-loading" : "meeting-note"}>
      <Page
        app={meetingsApp}
        id={meetingId}
        wide={wide}
        leading={leading}
        typing={typing}
        onDoneTyping={dismissKeyboard}
        hear={hearSound}
        hearWords={hearWords}
        browser={computerBrowser()}
        onMacApp={openMacApp}
        onNote={toNote}
        elsewhere={elsewhere}
        onGone={onBack}
        onRecordAgain={meetingsOn ? () => router.push(MEETINGS_RECORD_ROUTE) : null}
        onCopy={copy}
      />
      {looks}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet },
    path: { flex: 1, minWidth: 0 },
  });
