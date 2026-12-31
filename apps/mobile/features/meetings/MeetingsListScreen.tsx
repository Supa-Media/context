import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { ScreenScroll } from "../app/Screen";
import { useOptionalLocalSearchParams } from "../app/useOptionalLocalSearchParams";
import { layout, space } from "../design/tokens";
import { useColors, useThemedStyles } from "../design/theme";
import { PhoneKey } from "../console/phoneShell/PhoneKeys";
import { PageTitle } from "../design/components/PageTitle";
import { ListGroup } from "../design/components/ListRow";
import { GroupHeading } from "../design/components/ListRow";
import { TextLink } from "../design/components/TextLink";
import { Text } from "../design/components/Text";
import { Button } from "../design/components/Button";
import { Icon } from "../design/components/Icon";
import { meetings } from "./controller";
import { groupMeetings, type MeetingListSection } from "./format";
import { ScheduledRow, TODAY_SHOWN } from "./components/ScheduledRow";
import { useTranscriptionConsentGate } from "../recordings/useTranscriptionConsent";
import { joinStartInput } from "./join";
import { useScheduledMeetings } from "./scheduled";
import { nextMeeting } from "@context/meetings/scheduled";
import type { CalendarEvent } from "./protocol";
import { CONSOLE_ROOT } from "../console/nav";
import { MEETINGS_ROUTE, meetingHref } from "./route";
import { UNTITLED_MEETING } from "./session";
import { MeetingsTable } from "./table/MeetingsTable";
import type { PastWorkspace } from "./usePastMeetings";
import { useMeetingsSnapshot, useTick } from "./useMeetings";

/**
 * `Meetings` on a phone: what is about to happen, then every meeting there has
 * been.
 *
 * **Coming up** is today's meetings from the person's own calendars
 * (`scheduled.ts`), each with Join and take notes, drawn only when there are
 * real events: "an invented value may never reach a signed-in person as a fact
 * about their own data" (`placeholderData.ts`). Under it is the same table the
 * console has (`table/MeetingsTable.tsx`), stacked, with its people and search.
 *
 * New meeting stands across from the way back, outlined, as it stands beside
 * the title on a computer. It starts one with no dialog in front of it: a
 * title can be typed later, on the meeting's page.
 */
/**
 * The empty calendar, as one frozen value.
 *
 * A `[]` default parameter is a fresh array on every render, so it changes the
 * identity of the `useMemo` below every time and re-groups the whole list for
 * nothing. One constant, and the memo holds.
 */
const NO_EVENTS: readonly CalendarEvent[] = Object.freeze([]);

export function MeetingsListScreen({
  /**
   * Calendar events, when something can supply them.
   *
   * A prop rather than a hook so the screen is complete and testable now, and
   * so whoever wires a calendar has one place to plug into. Empty means the
   * section is not drawn at all.
   */
  upcoming: upcomingProp,
  from = null,
  locale,
}: {
  upcoming?: readonly CalendarEvent[];
  /** The workspaces whose meetings are listed; `null` lists this device's own alone. */
  from?: readonly PastWorkspace[] | null;
  locale?: string;
}) {
  const snapshot = useMeetingsSnapshot();
  const scheduled = useScheduledMeetings();
  /*
    Today's meetings from the person's own calendars (`scheduled.ts`), unless
    a caller hands a list in, which is what the render tests do.
  */
  const upcoming = upcomingProp ?? (scheduled.meetings.length > 0 ? scheduled.meetings : NO_EVENTS);
  const router = useRouter();
  const styles = useThemedStyles(makeStyles);
  const now = useTick(upcoming.length > 0, 30_000);
  const params = useOptionalLocalSearchParams<{ quickAction?: string | string[] }>();
  const handledQuickAction = useRef(false);

  const sections = useMemo(
    () =>
      groupMeetings({
        meetings: [],
        upcoming,
        now: now === 0 ? Date.now() : now,
        locale,
      }),
    [upcoming, now, locale],
  );

  /*
    Cloud transcription consent, in front of both starts below
    (docs/decisions/meetings/transcription-consent.md). Not now still starts
    the meeting: it runs as typed notes, with no microphone opened.
  */
  const consent = useTranscriptionConsentGate({ capture: snapshot.capture });
  const consentGate = consent.gate;

  const [startError, setStartError] = useState("");
  const refused = useCallback((error: unknown) => {
    setStartError(error instanceof Error && error.message === "A meeting is recording in another tab."
      ? error.message : "Could not start the meeting. Try again.");
  }, []);
  const start = useCallback(
    (title: string) =>
      new Promise<void>((resolve) => {
        setStartError("");
        consentGate(() => {
          void meetings
            .start({ title })
            .then((id) => {
              router.push(meetingHref(id));
              resolve();
            }, error => { refused(error); resolve(); });
        });
      }),
    [consentGate, router, refused],
  );

  /*
    Join and take notes. The call opens in the same press where nothing else
    needs it (a phone records the microphone, no share prompt); a browser opens
    its prompt and the live screen offers the call after
    (docs/decisions/meetings/joining-from-the-calendar.md).
  */
  const join = useCallback(
    async (meeting: CalendarEvent) => {
      if (meeting.conferenceUrl !== undefined && !snapshot.capture.systemAudioNeedsPicker) {
        void Linking.openURL(meeting.conferenceUrl).catch(() => {});
      }
      consentGate(() => {
        setStartError("");
        void meetings.start(joinStartInput(meeting)).then((id) => router.push(meetingHref(id)), refused);
      });
    },
    [consentGate, router, refused, snapshot.capture.systemAudioNeedsPicker],
  );

  useEffect(() => {
    if (
      params.quickAction !== "meeting" ||
      handledQuickAction.current ||
      snapshot.status !== "ready"
    ) return;
    handledQuickAction.current = true;
    if (snapshot.live !== null) {
      router.replace(meetingHref(snapshot.live.session.id));
      return;
    }
    // Consume the command in the current history entry before starting. Going
    // back to, or remounting, the list must not open the microphone again.
    router.replace(MEETINGS_ROUTE);
    void start(UNTITLED_MEETING);
  }, [params.quickAction, router, snapshot.live, snapshot.status, start]);

  return (
    <>
      <ScreenScroll
        contentContainerStyle={styles.content}
      >
        {/*
          The way out, which this screen did not have.

          `/meetings` sits outside the console, so nothing above it draws
          chrome: the `(app)` stack sets `headerShown: false` and the meetings
          navigator paints a background and a `Stack`. The live screen and the
          note screen each carry their own back control; this one carried none,
          which was invisible for as long as nothing navigated here and is a
          dead end the moment something does.

          Round and unlabelled, as on every page of the phone's shell.
        */}
        <TopRow onNewMeeting={snapshot.live === null && snapshot.status === "ready" ? () => void start(UNTITLED_MEETING) : null} />

        <PageTitle style={styles.title}>
          Meetings
        </PageTitle>

        {startError ? <Text variant="meta" style={styles.unreadable}>{startError}</Text> : null}
        {snapshot.status !== "ready" ? (
          // Loading is not "no meetings". Drawing the empty state here would
          // tell somebody with fifty recordings that they have none, for as
          // long as the store takes to answer — the distinction
          // `emptyConsoleStats.test.ts` exists to keep.
          <View style={styles.quiet} testID="meetings-loading" />
        ) : (
          <>
            {sections.map((section) => (
              <Upcoming key={section.id} section={section} locale={locale} now={now === 0 ? Date.now() : now} onJoin={(meeting) => void join(meeting)} />
            ))}
            {sections.length === 0 ? null : <GroupHeading>Past</GroupHeading>}
            <MeetingsTable from={from} onOpenMeeting={(id) => router.push(meetingHref(id))} onOpenNote={(href) => router.push(href)} />
          </>
        )}

        {snapshot.durabilityReason !== null ? (
          <Text variant="meta" style={styles.unreadable}>
            {snapshot.durabilityReason}
          </Text>
        ) : null}
      </ScreenScroll>

      {consent.sheet}
    </>
  );
}

/**
 * Back to wherever somebody came from, and to the console when that is nowhere.
 *
 * `router.back()` alone is a press that does nothing on a cold start — a typed
 * URL, a deep link, or a reload on the web has no entry behind it — and a
 * control that sometimes does nothing is worse than no control, because the
 * person keeps pressing it. `CONSOLE_ROOT` is the fallback because `nav.ts`
 * calls it "the one destination that is always meaningful": it resolves to a
 * context this person can actually reach rather than to a fixed pane.
 *
 * `replace` rather than `push` on that path: there is nothing behind this
 * screen to keep, and pushing would build a history where Back walks between
 * two screens forever.
 */
function TopRow({ onNewMeeting }: { /** `null` while one is recording: there is one at a time. */ onNewMeeting: (() => void) | null }) {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const ink = useColors().text;
  return (
    <View style={styles.topBar}>
      <PhoneKey icon="chevronLeft" label="Back to your notes" onPress={() => (router.canGoBack() ? router.back() : router.replace(CONSOLE_ROOT))} testID="meetings-back" />
      {onNewMeeting === null ? null : <Button kind="quiet" size="lg" style={styles.start} label="New meeting" icon={({ size }) => <Icon name="mic" size={size} color={ink} />} onPress={onNewMeeting} testID="meetings-record" />}
    </View>
  );
}

function Upcoming({ section, locale, now, onJoin }: { section: MeetingListSection; locale?: string; now: number; onJoin: (meeting: CalendarEvent) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [all, setAll] = useState(false);
  const next = nextMeeting(section.upcoming, now, Number.POSITIVE_INFINITY);
  return (
    <View style={styles.section}>
      <ListGroup title="Coming up">
        {section.upcoming.slice(0, all ? undefined : TODAY_SHOWN).map((event) => (
          <ScheduledRow key={event.id} meeting={event} now={now} next={next?.id === event.id} onJoin={onJoin} locale={locale} />
        ))}
      </ListGroup>
      {all || section.upcoming.length <= TODAY_SHOWN ? null : <TextLink label={`${section.upcoming.length - TODAY_SHOWN} more today`} onPress={() => setAll(true)} testID="meetings-today-more" />}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  content: {
    paddingHorizontal: space.x4,
    gap: 22,
  },
  /** The back key's row. */
  topBar: { height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: -space.x3 },
  start: { alignSelf: "center" },
  title: {
    marginBottom: -6,
  },
  section: { gap: 10 },
  quiet: { height: 120 },
  unreadable: { paddingTop: 4 },
});
