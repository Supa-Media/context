import { useEffect, useRef } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { ScreenScroll } from "../../app/Screen";
import { useOptionalLocalSearchParams } from "../../app/useOptionalLocalSearchParams";
import { CONSOLE_ROOT, noteHref } from "../../console/nav";
import { PhoneKey } from "../../console/phoneShell/PhoneKeys";
import { meetingScreens } from "../../console/plugins/bundledScreens";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { useColors } from "../../design/theme";
import { layout, space } from "../../design/tokens";
import { meetingsApp } from "../meetingsApp";
import type { CalendarEvent } from "../protocol";
import { recordings } from "../recordings";
import { MEETINGS_ROUTE, meetingHref } from "../route";
import { useScheduledMeetings } from "../scheduled";
import { openMacApp } from "../screensHost";
import type { PastWorkspace } from "../usePastMeetings";
import { useMeetingsAnswer } from "./useMeetingsAnswer";
import { usePastNotes } from "./usePastNotes";

const NEVER = () => false;

/** Context's part of Meetings on a phone: the way back, New meeting, and the consent and the pages a press leads to. */
export function MeetingsListScreen({ upcoming, from = null }: {
  /** Meetings coming up, in place of the calendars' own. */
  upcoming?: readonly CalendarEvent[];
  /** The workspaces whose meetings are listed; `null` lists this device's own alone. */
  from?: readonly PastWorkspace[] | null;
}) {
  const [notes, readsNotes] = usePastNotes(from);
  const { PhoneMeetings, StartMeeting } = meetingScreens();
  const router = useRouter();
  const ink = useColors().text;
  const scheduled = useScheduledMeetings();
  const { quickAction } = useOptionalLocalSearchParams<{ quickAction?: string | string[] }>();
  const { capture, status } = useMeetingsAnswer((state) => state.device());
  const running = useMeetingsAnswer((state) => state.live()?.id ?? null);
  const consent = recordings.consent.useConsent({ capability: capture });
  const keys = useRef<{ start: () => void; join: (meeting: (typeof scheduled.meetings)[number]) => void }>(null);

  // The widget's press, once a visit: going back to the page must not open the microphone again.
  const answered = useRef(false);
  useEffect(() => {
    if (quickAction !== "meeting" || answered.current || status !== "ready") return;
    answered.current = true;
    if (running !== null) {
      router.replace(meetingHref(running));
      return;
    }
    router.replace(MEETINGS_ROUTE);
    keys.current?.start();
  }, [quickAction, router, running, status]);

  return (
    <>
      <ScreenScroll contentContainerStyle={styles.content}>
        <View style={styles.topBar}>
          <PhoneKey icon="chevronLeft" label="Back to your notes" onPress={() => (router.canGoBack() ? router.back() : router.replace(CONSOLE_ROOT))} testID="meetings-back" />
          {running !== null || status !== "ready" ? null : (
            <Button kind="quiet" size="lg" style={styles.start} label="New meeting" icon={({ size }) => <Icon name="mic" size={size} color={ink} />} onPress={() => keys.current?.start()} testID="meetings-record" />
          )}
        </View>
        <PhoneMeetings
          app={meetingsApp}
          notes={notes}
          today={upcoming ?? scheduled.meetings}
          onJoin={(meeting: (typeof scheduled.meetings)[number]) => keys.current?.join(meeting)}
          onMeeting={(id: string) => router.push(meetingHref(id))}
          onNote={(note: { workspace: string; path: string }) => router.push(noteHref(note.workspace, note.path))}
        />
      </ScreenScroll>
      {/* A phone records by itself, into whatever this account has, and hears no call. */}
      <StartMeeting
        ref={keys}
        app={meetingsApp}
        hasPlace
        onClaimName={null}
        computer={null}
        consent={consent.ask}
        asksToShare={NEVER}
        browser={null}
        onMacApp={openMacApp}
        onCall={(url: string) => void Linking.openURL(url).catch(() => {})}
        onShow={(id: string) => router.push(meetingHref(id))}
      />
      {consent.question}
      {readsNotes}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.x4, gap: 22 },
  topBar: { height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: -space.x3 },
  start: { alignSelf: "center" },
});
