import { useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
import { EmailToggle } from "../console/mailPage/InboxTabs";
import { MeaningSearchCardView } from "../console/search/MeaningSearchCard";
import type { MeaningSearchState, MeaningSearchStatus } from "../console/search/meaningSearch";
import { ActivityPanel } from "../console/settings/panels/ActivityPanel";
import type { AuditView } from "../console/advanced/advanced";
import { StudioTransport } from "../studio/StudioTransport";
import type { StudioPlayer } from "../studio/useStudioPlayer";
import type { CastMoment } from "../home/cast/castRun";
import { WaitlistFilter } from "../admin/WaitlistFilter";
import { RoutinesPage, CheckinsPage } from "../tex/page/TexEditPages";
import { useTexPage } from "../tex/page/useTexPage";
import { fixtureSource } from "../tex/page/texPageFixture";

/**
 * Every control the last change moved onto the shared ink Switch, on invented
 * data, so the change can be shot in light and dark at 390 and 1440 wide. Each
 * section mounts the real component with fake props and local state, so a
 * press flips the switch in place: the mail comment email, search by meaning
 * (two states), the routine sign-ins row, the studio Loop, the waitlist's
 * Answered only, and the Tex Routines and Check-ins switches (on Tex's own
 * in-memory fixture source, which answers without a network). Dated Dec 9, 2026.
 *
 * `/e2e-fixture?screen=switches`
 */
export function SwitchesFixture() {
  const colors = useColors();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ground }} contentContainerStyle={{ padding: 24, gap: 20, maxWidth: 720 }} testID="switches-fixture">
      <Section title="Mail · Email me unread comments">
        <CommentEmailSection />
      </Section>
      <Section title="Search · Search by meaning, off and on">
        <MeaningSearchSection />
      </Section>
      <Section title="Settings · Activity · Show routine sign-ins">
        <ActivitySection />
      </Section>
      <Section title="Studio · Loop">
        <StudioSection />
      </Section>
      <Section title="Admin · Waitlist · Answered only">
        <WaitlistSection />
      </Section>
      <Section title="Tex · Routines and Check-ins">
        <TexSection />
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <Text variant="eyebrow">{title}</Text>
      {children}
    </View>
  );
}

/** EmailToggle: the reader's comment email, on, then a press turns it off. */
function CommentEmailSection() {
  const [on, setOn] = useState(true);
  const email = useMemo(() => ({ on, toggle: () => setOn((v) => !v) }), [on]);
  return <EmailToggle email={email} />;
}

/** MeaningSearchCardView: one off, one on. Each is live; canPress is true (canChange, not demo, onSet given). */
function MeaningSearchSection() {
  return (
    <View style={{ gap: 12 }}>
      <LiveMeaningCard start="off" />
      <LiveMeaningCard start="on" />
    </View>
  );
}

function LiveMeaningCard({ start }: { start: MeaningSearchState }) {
  const [state, setState] = useState<MeaningSearchState>(start);
  const status: MeaningSearchStatus = { state, canChange: true, notesIndexed: 0, notesPending: 0 };
  return (
    <MeaningSearchCardView
      status={status}
      demo={false}
      onSet={async (next) => setState(next ? "on" : "off")}
    />
  );
}

/** ActivityPanel: plain props, no server. Routine sign-ins make the row appear; one change row sits above it. */
function ActivitySection() {
  const [now] = useState(() => Date.now());
  const minute = 60_000;
  const view: AuditView = {
    loading: false,
    failure: null,
    events: [
      { eventId: "sw-1", actorUserId: "u-alex", actorEmail: "alex@example.test", action: "file.write", paths: ["notes/weekly-plan.md"], at: now - 4 * minute },
      { eventId: "sw-2", actorUserId: "u-alex", actorEmail: "alex@example.test", action: "agent.session.renewed", paths: [], at: now - 30 * minute },
      { eventId: "sw-3", actorUserId: "u-alex", actorEmail: "alex@example.test", action: "agent.session.renewed", paths: [], at: now - 3 * 60 * minute },
    ],
  };
  return <ActivityPanel view={view} members={undefined} sectioned={false} />;
}

/** StudioTransport: paused at 12 s of a 60 s show, Loop off until pressed. Rows are empty; the bar still draws. */
function StudioSection() {
  const [loop, setLoop] = useState(false);
  const onEnded = useRef<(() => void) | null>(null);
  const onCue = useRef<((moment: CastMoment) => void) | null>(null);
  const player: StudioPlayer = {
    stageKey: 1,
    status: "paused",
    current: -1,
    time: 12,
    loop,
    setLoop,
    toggle: () => {},
    restart: () => {},
    jump: () => {},
    hold: () => {},
    start: () => {},
    attach: () => {},
    onEnded,
    onCue,
  };
  return <StudioTransport player={player} rows={[]} total={60} />;
}

/** WaitlistFilter: no search, Answered only off, and a count of 214. useCompact needs no provider. */
function WaitlistSection() {
  const [search, setSearch] = useState("");
  const [answered, setAnswered] = useState(true);
  return (
    <WaitlistFilter
      search={search}
      onSearch={setSearch}
      answered={answered}
      onAnswered={setAnswered}
      result={null}
      total={214}
    />
  );
}

/** The Tex pages' own switch rows, mounted on Tex's in-memory fixture source (no network). */
function TexSection() {
  const source = useMemo(() => fixtureSource(), []);
  const page = useTexPage(source, "me");
  const shared = { source, page, chat: "me", group: null, go: () => {} };
  return (
    <View style={{ gap: 16 }}>
      <RoutinesPage {...shared} />
      <CheckinsPage {...shared} />
    </View>
  );
}
