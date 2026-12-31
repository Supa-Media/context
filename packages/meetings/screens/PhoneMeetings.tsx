/** Meetings on a phone: what is about to happen, then every meeting there has been. The host draws its scroller and its way back. */
import { StyleSheet } from "react-native";
import { Loading, PageTitle, space, StatusWords } from "@context/sdk/screens";
import type { CalendarEvent } from "../src/protocol.js";
import { AllMeetings, type AllMeetingsProps } from "./AllMeetings";
import { ComingUp } from "./ComingUp";
import { useMeetings } from "./useMeetingsApp";

export interface PhoneMeetingsProps extends Omit<AllMeetingsProps, "wide"> {
  readonly today: readonly CalendarEvent[];
  readonly onJoin: (meeting: CalendarEvent) => void;
}

export function PhoneMeetings({ today, onJoin, ...all }: PhoneMeetingsProps) {
  const { status, notDurable } = useMeetings(all.app.state, (state) => state.device());
  return (
    <>
      <PageTitle style={styles.title}>Meetings</PageTitle>
      {status === "loading" ? (
        // Not "no meetings": somebody with fifty would be told they have none for as long as the device takes to answer.
        <Loading place="pane" words="Loading your meetings" testID="meetings-loading" />
      ) : (
        <>
          <ComingUp today={today} onJoin={onJoin} touch then="Past" />
          <AllMeetings {...all} wide={false} />
        </>
      )}
      {notDurable === null ? null : <StatusWords tone="waiting" variant="rowSub" style={styles.line}>{notDurable}</StatusWords>}
    </>
  );
}

const styles = StyleSheet.create({
  title: { marginBottom: -6 },
  line: { paddingTop: space.x1 },
});
