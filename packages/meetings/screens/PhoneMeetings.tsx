/** Meetings on a phone: what is about to happen, then every meeting there has been. The host draws its scroller and its way back. */
import { StyleSheet, View } from "react-native";
import { PageTitle, space, Text } from "@context/sdk/screens";
import type { CalendarEvent } from "../src/protocol.js";
import { AllMeetings, type AllMeetingsProps } from "./AllMeetings";
import { ComingUp } from "./ComingUp";
import { useMeetings } from "./useMeetingsApp";

export interface PhoneMeetingsProps extends Omit<AllMeetingsProps, "wide"> {
  readonly today: readonly CalendarEvent[];
  readonly onJoin: (meeting: CalendarEvent) => void;
  /** Why the last press did not start a meeting. */
  readonly problem: string | null;
}

export function PhoneMeetings({ today, onJoin, problem, ...all }: PhoneMeetingsProps) {
  const { status, notDurable } = useMeetings(all.app.state, (state) => state.device());
  return (
    <>
      <PageTitle style={styles.title}>Meetings</PageTitle>
      {problem === null ? null : <Text variant="meta" style={styles.line}>{problem}</Text>}
      {status === "loading" ? (
        // Not "no meetings": somebody with fifty would be told they have none for as long as the device takes to answer.
        <View style={styles.quiet} testID="meetings-loading" />
      ) : (
        <>
          <ComingUp today={today} onJoin={onJoin} touch then="Past" />
          <AllMeetings {...all} wide={false} />
        </>
      )}
      {notDurable === null ? null : <Text variant="meta" style={styles.line}>{notDurable}</Text>}
    </>
  );
}

const styles = StyleSheet.create({
  title: { marginBottom: -6 },
  line: { paddingTop: space.x1 },
  quiet: { height: 120 },
});
