/** Where a meeting that is over got to, said only when there is something to know or to press. The words are the app's own state's. */
import { StyleSheet, View } from "react-native";
import { Banner, Button, Icon, space, Text, TextLink } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import type { NotePlace } from "./logic/meetingRows";

export interface OutcomeProps {
  readonly app: MeetingsApp;
  readonly meeting: MeetingView;
  readonly onNote: (note: NotePlace) => void;
  readonly onRecordAgain: () => void;
}

export function Outcome({ app, meeting, onNote, onRecordAgain }: OutcomeProps) {
  const { outcome, notePath, destination } = meeting;
  const toNote = notePath === null || destination === null ? undefined : () => onNote({ workspace: destination.workspace, path: notePath });
  if (outcome === null) {
    return (
      <Banner status="ok" testID="meeting-landing" title="Saved" icon={({ color }) => <Icon name="check" size={16} color={color} />}
        action={toNote === undefined ? undefined : <Button kind="quiet" size="sm" label="Open the note" onPress={toNote} testID="meeting-edit-note" />}
      >
        <View style={styles.lines}>
          <Text variant="mono">{notePath}</Text>
          {meeting.looseEnds.map(({ id, line }) => <Text key={id} variant="rowSub" testID={id}>{line}</Text>)}
        </View>
      </Banner>
    );
  }
  const { kind, title, detail } = outcome;
  const problem = kind === "refused" || kind === "failed";
  const titleID = { empty: "meeting-empty-reason", "nothing-captured": "meeting-rejection", refused: undefined, failed: "meeting-failed-reason", pending: undefined }[kind];
  const said = detail === null ? undefined : <Text variant="rowSub" testID={kind === "refused" ? "meeting-rejection" : undefined}>{detail}</Text>;
  // Its note is written, and this is about what the note has not got: both are a press away.
  const inside = meeting.phase !== "saved" || toNote === undefined ? said : <>{said}<TextLink label="Open the note" onPress={toNote} testID="meeting-edit-note" /></>;
  return (
    <Banner
      testID="meeting-landing"
      title={title}
      {...(problem ? { status: "blocked" as const } : {})}
      {...(titleID === undefined ? {} : { titleTestID: titleID })}
      icon={({ color }) => <Icon name={problem ? "close" : "folder"} size={16} color={color} />}
      action={
        kind === "empty" ? (
          <Button kind="quiet" size="sm" label="Record again" onPress={onRecordAgain} accessibilityLabel="Record this meeting again" testID="meeting-record-again" />
        ) : outcome.retry ? (
          <Button kind="quiet" size="sm" label="Try again" onPress={() => void app.actions.retry(meeting.id)} accessibilityLabel={kind === "refused" ? "Try sending this meeting again" : "Try filing this meeting again"} testID={kind === "refused" ? "meeting-retry-sync" : "meeting-retry-finalize"} />
        ) : undefined
      }
    >
      {inside}
    </Banner>
  );
}

const styles = StyleSheet.create({ lines: { gap: space.x1 } });
