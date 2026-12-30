import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { MeetingsTab } from "../console/aside/MeetingsTab";
import { AsidePanel } from "../console/aside/AsidePanel";
import { AsideStrip } from "../console/aside/AsideStrip";
import { Text } from "../design/components/Text";
import { MeetingsListScreen } from "../meetings/MeetingsListScreen";
import { meetings } from "../meetings/controller";
import type { CalendarEvent } from "../meetings/protocol";
import type { MeetingRecord } from "../meetings/record";
import { setScheduledMeetings } from "../meetings/scheduled";
import { useColors } from "../design/theme";
import { MeetingJoinSettingsView } from "../console/settings/panels/MeetingJoinSettings";
import type { AskBefore } from "../meetings/joinPreferences";

/**
 * Join and take notes, for screenshots (boards w1 and w2, 2026-10-27; the next-up card, Dec 9 2026).
 *
 * `/e2e-fixture?screen=meeting-join&at=console|live|phone|panel-new`: `console` draws the
 * Meetings tab's Today list, `live` the
 * running card with its Open Google Meet button, `phone` the meetings list,
 * `settings` the Settings › Meetings card, `panel-new` the Meetings tab with
 * New meeting at its top and a Resume row under it (the floating + went, Dec 9 2026).
 * `at=rail` draws a page with the folded right rail and the next meeting a
 * minute away, so the next-up card points at the calendar icon; `at=rail-now`
 * the same, started three minutes ago ("Starting now").
 * The calendar store and the controller's snapshot are set directly: nothing
 * records and nothing reads Google.
 */
function at(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

const PEOPLE = [
  { name: "Ada", email: "ada@example.test", self: true, via: "calendar" as const },
  { name: "Zay Okafor", email: "zay@example.test", via: "calendar" as const },
  { name: "Tomi A.", email: "tomi@example.test", via: "calendar" as const },
  { name: "Ruth", email: "ruth@example.test", via: "calendar" as const },
];

/** Today's meetings; the first starts `firstAt` minutes from now, so the next-up card has one to name. */
function dayFor(firstAt: number): CalendarEvent[] {
  return [
    {
      id: "a:lw",
      title: "Supa Leadership Weekly with the whole team, the agenda and the Q4 roadmap review",
      startsAt: at(firstAt),
      endsAt: at(64),
      attendees: PEOPLE,
      conferenceUrl: "https://meet.google.com/abc-defg-hij",
    },
    { id: "a:zay", title: "Onboarding with Zay", startsAt: at(94), endsAt: at(124), attendees: PEOPLE.slice(0, 2), conferenceUrl: "https://acme.zoom.us/j/123" },
    { id: "b:pw", title: "Town Choir chapter leads", startsAt: at(184), endsAt: at(244), attendees: PEOPLE, conferenceUrl: "https://teams.microsoft.com/l/meetup-join/1" },
    { id: "a:ruth", title: "Dinner with Ruth", startsAt: at(334), endsAt: at(454), attendees: PEOPLE.slice(0, 1).concat(PEOPLE[3]!) },
    { id: "a:design", title: "Design review: settings and the account menu", startsAt: at(124), endsAt: at(154), attendees: PEOPLE, conferenceUrl: "https://meet.google.com/xyz-abcd-efg" },
    { id: "a:tomi", title: "1:1 with Tomi", startsAt: at(214), endsAt: at(244), attendees: [PEOPLE[0]!, PEOPLE[2]!], conferenceUrl: "https://acme.zoom.us/j/456" },
    { id: "b:budget", title: "Choir budget for the spring concert", startsAt: at(254), endsAt: at(284), attendees: PEOPLE, conferenceUrl: "https://meet.google.com/qrs-tuvw-xyz" },
    { id: "a:hiring", title: "Hiring sync", startsAt: at(304), endsAt: at(334), attendees: PEOPLE.slice(0, 3), conferenceUrl: "https://acme.zoom.us/j/789" },
  ].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** The rail views: a page, and the folded right rail with the calendar button the card points at. */
const RAIL_VIEWS = ["rail", "rail-now"];

/** Filed meetings, for the panel's Past list. */
function filed(id: string, title: string, daysAgo: number, minutes: number, notePath: string): MeetingRecord {
  const started = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  return {
    version: 1,
    workspaceId: "ws1",
    session: {
      id, title, state: "complete", startedAt: started, endedAt: started, recordedMs: minutes * 60_000,
      attendees: [], source: { kind: "in-person" }, notes: "", transcript: [], notePath, enhanced: null, log: [],
    },
    acked: { notes: 0, transcript: 0, log: 0 },
    destination: { kind: "personalInbox", contextSlug: "ada", folder: "inbox/meetings" },
    runningSince: null,
    updatedAt: 0,
    attempts: 0,
  } as unknown as MeetingRecord;
}

const PAST: MeetingRecord[] = [
  filed("p1", "Bea / Ada", 1, 59, "areas/choir/2026-11-18-bea-ada-p1.md"),
  filed("p2", "Cal / Ada", 3, 14, "projects/vision/2026-11-16-cal-ada-p2.md"),
  filed("p3", "Dina / Ada: financial planning", 9, 109, "projects/finances/2026-11-10-dina-p3.md"),
  filed("p4", "Eli / Ada", 30, 6, "inbox/meetings/2026-10-20-eli-p4.md"),
  filed("p5", "Design review: Projects lanes", 2, 42, "projects/projects-page/design-review-p5.md"),
  filed("p6", "Town Choir chapter leads", 4, 61, "areas/choir/chapter-leads-p6.md"),
  filed("p7", "1:1 with Tomi", 5, 28, "inbox/meetings/tomi-p7.md"),
  filed("p8", "Onboarding with Zay", 6, 33, "inbox/meetings/zay-p8.md"),
  filed("p9", "Supa Leadership Weekly", 7, 64, "areas/leadership/weekly-p9.md"),
  filed("p10", "Hiring sync", 8, 25, "areas/hiring/sync-p10.md"),
  filed("p11", "Choir budget", 11, 47, "areas/choir/budget-p11.md"),
  filed("p12", "Ruth / Ada", 13, 19, "inbox/meetings/ruth-p12.md"),
];

/**
 * Sets the calendar store and the controller's snapshot for one view: today's
 * meetings, and either the filed Past list or a running meeting. Also used by
 * `AppFrameVisualFixture`'s `meetingsList`, so the full window draws the same
 * Meetings panel the close-up does.
 */
export function seedMeetingJoin(view?: string): void {
  const DAY = dayFor(view === "rail-now" ? -3 : 1);
  setScheduledMeetings({ status: "ready", meetings: DAY, reconnect: view === "console" ? ["ada.personal@gmail.example"] : [] });
  const live =
    view === "live" || view === "panel-live"
      ? ({
          version: 1,
          workspaceId: "ws1",
          session: {
            id: "m1",
            title: DAY[0]!.title,
            state: "recording",
            startedAt: at(0),
            recordedMs: 0,
            attendees: [],
            source: { kind: "meet", url: DAY[0]!.conferenceUrl, calendarEventId: DAY[0]!.id },
            notes: view === "panel-live" ? "- [3:12] Kim owns the transparency page\n- [9:40] Ship the Q4 roadmap draft Friday" : "",
            transcript:
              view === "panel-live"
                ? [
                    { id: "s1", speaker: "Zay", text: "we can move onboarding to Monday", startMs: 751_000, endMs: 755_000 },
                    { id: "s2", speaker: "Ada", text: "works for me, put it in the notes", startMs: 760_000, endMs: 764_000 },
                  ]
                : [],
            notePath: null,
            enhanced: null,
            log: [],
          },
          acked: { notes: 0, transcript: 0, log: 0 },
          destination: { kind: "personalInbox", contextSlug: "ada", folder: "inbox/meetings" },
          runningSince: at(0),
          updatedAt: 0,
          attempts: 0,
        } as unknown as MeetingRecord)
      : null;
  meetings.set({ ...meetings.snapshot, status: "ready", records: live === null ? PAST : [live], live } as typeof meetings.snapshot);
}

export function MeetingJoinFixture({ view }: { view?: string }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    seedMeetingJoin(view);
    setReady(true);
  }, [view]);
  if (!ready) return null;
  if (view === "phone") return <MeetingsListScreen />;
  if (view === "settings") return <SettingsCard />;
  if (view !== undefined && RAIL_VIEWS.includes(view)) return <RailPage />;
  // The plain view fills the window: the meetings page beside the panel, as the app opens them; a phone gets the panel alone.
  const page = view === undefined && width >= 700;
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.surface, gap: 40, padding: 24 }} testID="meeting-join-fixture">
      {page ? (
        <View style={{ flex: 1 }}>
          <MeetingsListScreen />
        </View>
      ) : null}
      <View style={{ width: width < 700 ? "100%" : 340, height: view === "panel" || view === "panel-live" || view === "panel-new" ? 640 : undefined }}>
        {view === "panel" || view === "panel-live" ? (
          <AsidePanel started={null} onOpenNote={() => {}} onJoin={() => {}} tex={{ workspaceId: "ws1", endpoint: "https://e2e-fixture.invalid" }} />
        ) : view === "panel-new" ? (
          <MeetingsTab
            onOpenNote={() => {}}
            onJoin={() => {}}
            onNewMeeting={() => {}}
            resume={{ path: "meetings/design-review.md", slug: null, onResume: () => {} }}
          />
        ) : (
          <MeetingsTab onOpenNote={() => {}} onJoin={() => {}} />
        )}
      </View>
    </View>
  );
}

/** A page with three plain rows, and the folded rail beside it: the next-up card points at the calendar icon. */
function RailPage() {
  const colors = useColors();
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.ground }} testID="meeting-join-fixture">
      <View style={{ flex: 1, backgroundColor: colors.surface, padding: 32, gap: 12 }}>
        <Text variant="paneTitle">Projects</Text>
        <Text variant="body">Vision</Text>
        <Text variant="body">Finances</Text>
        <Text variant="body">Choir</Text>
      </View>
      <AsideStrip
        tabs={["meetings", "tex"]}
        showing="meetings"
        recording={false}
        onUnfold={() => {}}
        onJoin={() => {}}
      />
    </View>
  );
}

function SettingsCard() {
  const colors = useColors();
  const [off, setOff] = useState<readonly string[]>(["ada.personal.calendar.with.a.long.address@gmail.example"]);
  const [ask, setAsk] = useState<AskBefore>("1");
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface, padding: 16, maxWidth: 640 }} testID="meeting-join-fixture">
      <MeetingJoinSettingsView
        calendars={["ada@supa.example", "ada.personal.calendar.with.a.long.address@gmail.example"]}
        off={off}
        ask={ask}
        problem={false}
        onToggle={(address, on) => setOff(on ? off.filter((entry) => entry !== address) : [...off, address])}
        onAsk={setAsk}
      />
    </View>
  );
}
