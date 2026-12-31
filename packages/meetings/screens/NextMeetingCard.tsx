/**
 * The meeting about to start, pointing at the host's calendar key: from two minutes before it until ten minutes in, never
 * while one is recording, and never again after Not now for that one. Not now lasts until the page is loaded again.
 */
import { useEffect, useReducer } from "react";
import { StyleSheet, View } from "react-native";
import { Button, radii, space, Text, TextLink, useShadows, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import type { CalendarEvent } from "../src/protocol.js";
import { callNameOf, meetingForCard } from "../src/scheduled.js";
import { startWords } from "./logic/words";
import { useMeetings, useNow } from "./useMeetingsApp";

const notNow = new Set<string>();

export interface NextMeetingCardProps {
  readonly app: MeetingsApp;
  /** What the calendars hold today. */
  readonly today: readonly CalendarEvent[];
  /** Down while the host's own list of today's meetings is up. */
  readonly hidden: boolean;
  readonly onJoin: (meeting: CalendarEvent) => void;
  /** Whether it is up, so the host can light the key it points at. */
  readonly onUp: (up: boolean) => void;
}

export function NextMeetingCard({ app, today, hidden, onJoin, onUp }: NextMeetingCardProps) {
  const styles = useThemedStyles(makeStyles);
  const { floating } = useShadows();
  const now = useNow(30_000);
  const [, again] = useReducer((times: number) => times + 1, 0);
  const recording = useMeetings(app.state, (state) => state.live() !== null);
  const meeting = hidden || recording ? null : meetingForCard(today.filter(({ id }) => !notNow.has(id)), now);
  const up = meeting !== null;
  useEffect(() => {
    if (!up) return;
    onUp(true);
    return () => onUp(false);
  }, [up, onUp]);
  if (meeting === null) return null;

  const { title, conferenceUrl: call } = meeting;
  const when = startWords(meeting, now);
  const starts = when === "Now" ? "Starting now" : when.startsWith("In ") ? `Starts ${when.toLowerCase()}` : `Starts at ${when}`;
  const join = call === undefined ? "Take notes" : "Join and take notes";
  const dismiss = () => {
    notNow.add(meeting.id);
    again();
  };
  return (
    <View style={[styles.card, { boxShadow: floating }]} testID="next-up">
      <View style={styles.arrow} aria-hidden />
      <Text variant="rowSub" numberOfLines={1} style={styles.when}>{`${starts} · ${call === undefined ? "No call link" : callNameOf(call)}`}</Text>
      <Text variant="rowTitle" numberOfLines={2}>{title}</Text>
      <View style={styles.actions}>
        <Button kind="quiet" size="sm" label={join} onPress={() => onJoin(meeting)} accessibilityLabel={`${join}: ${title}`} testID="next-up-join" />
        <TextLink tone="quiet" label="Not now" onPress={dismiss} accessibilityLabel={`Not now: ${title}`} testID="next-up-dismiss" />
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Left of a key 36 wide, 12 clear of it.
    card: { position: "absolute", top: 0, right: 48, width: 240, zIndex: 10, gap: space.x2, paddingVertical: space.x3, paddingHorizontal: space.x3, borderRadius: radii.control, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface2 },
    // A square on its corner, level with the key's middle: two of its edges are the arrow's.
    arrow: { position: "absolute", top: 13, right: -5, width: 10, height: 10, backgroundColor: colors.surface2, borderTopWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, transform: [{ rotate: "45deg" }] },
    when: { color: colors.muted },
    // The button's own height, which the link's larger press box hangs over.
    actions: { flexDirection: "row", alignItems: "center", height: 28, gap: space.x3 },
  });
