import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { layout, space } from "../../../design/tokens";
import { usePeopleNames, usePlace } from "../page/peopleNames";
import { easternClock, OfficeView } from "./OfficeView";
import type { OfficeSelection, OrgLiveSnapshot } from "./officeModel";
import { clockWords, dayStart, dayWindow, dayWords, eventsPerHour, firstDay, replayAt, stepDay, type OrgReplay } from "./officeReplay";
import { nextLiveAskMs } from "./orgLiveClient";
import type { OrgLiveIO } from "./useOrgLiveIO";

/** How often the live office asks again. */
/** A hidden browser tab asks nothing; the next tick after it shows again catches up. */
function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}
/** One step of play: ten minutes of the day for each tick. */
const PLAY_STEP_MS = 10 * 60_000;
const PLAY_TICK_MS = 250;

type Mode = "live" | "replay";

/**
 * The office with its two ways to look: Live (asked again every minute) and Replay (Dev2, Dec 16: "add a way to
 * replay previous days"): a day picker over the last 30 days and a timeline of the day's hours, each hour pressable
 * and marked by how much happened in it, with Play, and an hour back or forward. The office drawn is the one the live
 * view would have shown at that moment (`replayAt`).
 */
export function OfficePane({
  io,
  selected = null,
  onSelect,
  now: nowProp,
  people: peopleProp,
  place: placeProp,
  onSnapshot,
  testID = "office-pane",
}: {
  io: OrgLiveIO;
  /** Each live read as it lands, for the side panel to draw what the office already knows. */
  onSnapshot?: (snapshot: OrgLiveSnapshot) => void;
  /** Account id to `@handle`; the open workspace's members otherwise. */
  people?: ReadonlyMap<string, string>;
  /** The workspace's name and handle for the wall board; the open workspace's otherwise. */
  place?: { name: string; handle: string };
  selected?: OfficeSelection | null;
  onSelect: (selection: OfficeSelection) => void;
  /** The clock, for a fixture or a test; the device's otherwise. */
  now?: () => number;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const now = nowProp ?? Date.now;
  const [mode, setMode] = useState<Mode>("live");
  const members = usePeopleNames();
  const open = usePlace();
  const look = { people: peopleProp ?? members, place: placeProp ?? open };
  return (
    <View style={styles.pane} testID={testID}>
      <ViewSwitch<Mode>
        options={[
          { value: "live", label: "Live" },
          { value: "replay", label: "Replay" },
        ]}
        value={mode}
        onChange={setMode}
        label="Show the office"
        testID={`${testID}-mode`}
      />
      {mode === "live" ? (
        <LiveOffice io={io} selected={selected} onSelect={onSelect} look={look} {...(onSnapshot === undefined ? {} : { onSnapshot })} />
      ) : (
        <ReplayOffice io={io} selected={selected} onSelect={onSelect} now={now} look={look} />
      )}
    </View>
  );
}

type Look = { people: ReadonlyMap<string, string>; place: { name: string; handle: string } };

function LiveOffice({ io, selected, onSelect, look, onSnapshot }: { io: OrgLiveIO; selected: OfficeSelection | null; onSelect: (s: OfficeSelection) => void; look: Look; onSnapshot?: (s: OrgLiveSnapshot) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [snapshot, setSnapshot] = useState<OrgLiveSnapshot | null | "failed">(null);
  const told = useRef(onSnapshot);
  told.current = onSnapshot;
  useEffect(() => {
    let alive = true;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      if (!pageHidden()) {
        let answer: OrgLiveSnapshot | null = null;
        try {
          answer = await io.live();
        } catch {
          answer = null;
        }
        if (!alive) return;
        failures = answer === null ? failures + 1 : 0;
        setSnapshot((prior) => answer ?? (prior === null ? "failed" : prior));
        if (answer !== null) told.current?.(answer);
      }
      if (alive) timer = setTimeout(() => void ask(), nextLiveAskMs(failures));
    };
    void ask();
    return () => {
      alive = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [io]);
  if (snapshot === null) return <Text variant="meta" style={styles.quiet}>Loading the office…</Text>;
  if (snapshot === "failed") return <Text variant="meta" style={styles.quiet}>The office could not be loaded. Trying again shortly.</Text>;
  return (
    <OfficeView
      snapshot={snapshot}
      people={look.people}
      place={look.place}
      heading={{
        label: "The real org",
        clock: easternClock(snapshot.at),
        line: `Live from ${look.place.handle || "this workspace"}, read again every minute. Times are Eastern. Press anyone to open their settings.`,
      }}
      selected={selected}
      onSelect={onSelect}
      testID="office"
    />
  );
}

function ReplayOffice({
  io,
  selected,
  onSelect,
  now,
  look,
}: {
  io: OrgLiveIO;
  selected: OfficeSelection | null;
  onSelect: (s: OfficeSelection) => void;
  now: () => number;
  look: Look;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const today = dayStart(now());
  const [day, setDay] = useState(() => stepDay(today, -1, now()));
  const [replay, setReplay] = useState<OrgReplay | null | "failed">(null);
  const [t, setT] = useState(day);
  const [playing, setPlaying] = useState(false);
  const span = useMemo(() => dayWindow(day, now()), [day, now]);

  useEffect(() => {
    let alive = true;
    setReplay(null);
    setPlaying(false);
    setT(span.from);
    io.replay(span.from, span.to).then(
      (answer) => alive && setReplay(answer ?? "failed"),
      () => alive && setReplay("failed"),
    );
    return () => {
      alive = false;
    };
  }, [io, span.from, span.to]);

  const end = replay !== null && replay !== "failed" ? replay.to : span.to;
  const ticking = useRef(end);
  ticking.current = end;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setT((at) => {
        const next = Math.min(ticking.current, at + PLAY_STEP_MS);
        if (next >= ticking.current) setPlaying(false);
        return next;
      });
    }, PLAY_TICK_MS);
    return () => clearInterval(timer);
  }, [playing]);

  const snapshot = useMemo(() => (replay !== null && replay !== "failed" ? replayAt(replay, t) : null), [replay, t]);
  const hours = useMemo(() => (replay !== null && replay !== "failed" ? eventsPerHour(replay) : []), [replay]);
  const busiest = Math.max(1, ...hours);
  const hourAt = Math.floor((t - span.from) / 3_600_000);
  const earliest = firstDay(now());
  // Name every third hour on a desk, every sixth under 880.
  const every = useWindowDimensions().width < layout.narrowBreakpoint ? 6 : 3;

  return (
    <View style={styles.replay}>
      <View style={styles.controls}>
        <Button label="Earlier day" size="sm" onPress={() => setDay(stepDay(day, -1, now()))} disabled={day <= earliest} testID="office-day-back" />
        <Text variant="rowTitle" testID="office-day">
          {dayWords(day, now())}
        </Text>
        <Button label="Later day" size="sm" onPress={() => setDay(stepDay(day, 1, now()))} disabled={day >= today} testID="office-day-next" />
        <View style={styles.spacer} />
        <Button label="Hour back" size="sm" onPress={() => setT((at) => Math.max(span.from, at - 3_600_000))} disabled={snapshot === null} testID="office-hour-back" />
        <Button
          label={playing ? "Pause" : t >= end ? "Play again" : "Play"}
          size="sm"
          kind="primary"
          onPress={() => {
            if (!playing && t >= end) setT(span.from);
            setPlaying(!playing);
          }}
          disabled={snapshot === null}
          testID="office-play"
        />
        <Button label="Hour forward" size="sm" onPress={() => setT((at) => Math.min(end, at + 3_600_000))} disabled={snapshot === null} testID="office-hour-next" />
        <Text variant="meta" style={styles.clock} testID="office-clock">
          {clockWords(t)}
        </Text>
      </View>
      {hours.length > 0 ? (
        <View style={styles.timeline} accessibilityRole="adjustable" accessibilityLabel={`Timeline, at ${clockWords(t)}`} testID="office-timeline">
          {hours.map((n, h) => {
            const at = span.from + h * 3_600_000;
            return (
              <PressRow
                key={h}
                onPress={() => {
                  setPlaying(false);
                  setT(Math.min(end, at));
                }}
                accessibilityLabel={`${clockWords(at)}: ${n === 0 ? "nothing happened" : n === 1 ? "one event" : `${n} events`}`}
                selected={h === hourAt}
                style={styles.hour}
                testID={`office-hour-${h}`}
              >
                <View style={styles.hourTrack}>
                  <View style={[styles.hourFill, { height: `${Math.round((n / busiest) * 100)}%` }]} />
                </View>
                <View style={[styles.hourMark, h === hourAt && { backgroundColor: colors.accent }]} />
              </PressRow>
            );
          })}
        </View>
      ) : null}
      {hours.length > 0 ? (
        // The hours named under the timeline, one word per group of hours so a word never has to fit in one hour's width.
        <View style={styles.timeline} aria-hidden>
          {Array.from({ length: Math.ceil(hours.length / every) }, (_, g) => (
            <View key={g} style={{ flex: Math.min(every, hours.length - g * every) }}>
              <Text variant="meta" style={styles.hourWords} numberOfLines={1}>
                {new Date(span.from + g * every * 3_600_000).toLocaleTimeString("en-US", { hour: "numeric" })}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {replay === null ? (
        <Text variant="meta" style={styles.quiet}>
          Loading the day…
        </Text>
      ) : replay === "failed" ? (
        <Text variant="meta" style={styles.quiet}>
          This day could not be loaded.
        </Text>
      ) : (
        <>
          {replay.events.length === 0 ? (
            <Text variant="meta" style={styles.quiet} testID="office-replay-empty">
              Nothing was recorded this day.
            </Text>
          ) : null}
          {replay.truncated ? (
            <Text variant="meta" style={styles.quiet}>
              A very busy day: only its first 5,000 events are shown.
            </Text>
          ) : null}
          {snapshot === null ? null : (
            <OfficeView
              snapshot={snapshot}
              people={look.people}
              place={look.place}
              heading={{
                label: dayWords(day, now()),
                clock: easternClock(t),
                line: `${replay.events.filter((e) => e.kind === "mail" && e.at <= t).length} mail between seats so far this day. Times are Eastern.`,
              }}
              card={t >= end && !playing && replay.events.length > 0 ? { title: `${dayWords(day, now())}, replayed`, line: `${replay.events.filter((e) => e.kind === "mail").length} mail between seats` } : null}
              selected={selected}
              onSelect={onSelect}
              testID="office"
            />
          )}
          <Text variant="meta" style={styles.quiet}>
            Seats and pauses are today&apos;s; check-ins are kept from Dec 16, 2026, so earlier days show bots by what they did.
          </Text>
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { gap: space.x4 },
    replay: { gap: space.x3 },
    controls: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x3 },
    spacer: { flexGrow: 1 },
    clock: { minWidth: 64, color: colors.text2 },
    timeline: { flexDirection: "row", gap: space.x1 },
    hour: { flex: 1, minWidth: 0, gap: space.x1, paddingVertical: space.x1 },
    hourTrack: { height: 24, justifyContent: "flex-end", backgroundColor: colors.surface2 },
    hourFill: { backgroundColor: colors.lineStrong },
    hourMark: { height: 2, backgroundColor: colors.line },
    hourWords: { color: colors.muted },
    quiet: { color: colors.muted },
  });
