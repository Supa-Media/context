/** Where a meeting that is over got to, said only when there is something to know or to press. The words are the app's own state's. */
import { StyleSheet, View } from "react-native";
import { Banner, Button, Icon, space, Text } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import type { NotePlace } from "./logic/meetingRows";

export interface OutcomeProps {
  readonly app: MeetingsApp;
  readonly meeting: MeetingView;
  readonly wide: boolean;
  readonly onNote: (note: NotePlace) => void;
  readonly onRecordAgain: (() => void) | null;
}

/** A written note whose notice says what it has not got: the notice has its one thing to press, so the way to the note is on the page's line of facts. */
export const noteBeside = ({ phase, outcome, notePath, destination }: MeetingView): NotePlace | null =>
  phase === "saved" && outcome !== null && notePath !== null && destination !== null ? { workspace: destination.workspace, path: notePath } : null;

export function Outcome({ app, meeting, wide, onNote, onRecordAgain }: OutcomeProps) {
  const { outcome, notePath, destination } = meeting;
  const toNote = notePath === null || destination === null ? undefined : () => onNote({ workspace: destination.workspace, path: notePath });
  if (outcome === null) {
    return (
      <Banner status="ok" compact={!wide} testID="meeting-landing" title="Saved"
        action={toNote === undefined ? undefined : <Button kind="quiet" size="sm" label="Open the note" onPress={toNote} testID="meeting-edit-note" />}
      >
        <View style={styles.lines}>
          {/* Its folder: the file is named after the meeting, and a whole path breaks in the middle of a name on a phone. */}
          <Text variant="mono">{notePath?.split("/").slice(0, -1).join("/")}</Text>
          {meeting.looseEnds.map(({ id, line }) => <Text key={id} variant="rowSub" testID={id}>{line}</Text>)}
        </View>
      </Banner>
    );
  }
  const { kind, title, detail } = outcome;
  const problem = kind === "refused" || kind === "failed";
  const titleID = { empty: "meeting-empty-reason", "nothing-captured": "meeting-rejection", refused: undefined, failed: "meeting-failed-reason", pending: undefined }[kind];
  const said = detail === null ? undefined : <Text variant="rowSub" testID={kind === "refused" ? "meeting-rejection" : undefined}>{detail}</Text>;
  return (
    <Banner
      compact={!wide}
      testID="meeting-landing"
      title={title}
      {...(problem ? { status: "blocked" as const } : kind === "pending" ? { status: "waiting" as const } : {})}
      {...(titleID === undefined ? {} : { titleTestID: titleID })}
      icon={({ color }) => <Icon name="mic" size={16} color={color} />}
      action={
        kind === "empty" ? onRecordAgain === null ? undefined : (
          <Button kind="quiet" size="sm" label="Record again" onPress={onRecordAgain} accessibilityLabel="Record this meeting again" testID="meeting-record-again" />
        ) : outcome.retry ? (
          <Button kind="quiet" size="sm" label="Try again" onPress={() => void app.actions.retry(meeting.id)} accessibilityLabel={kind === "refused" ? "Try sending this meeting again" : "Try filing this meeting again"} testID={kind === "refused" ? "meeting-retry-sync" : "meeting-retry-finalize"} />
        ) : undefined
      }
    >
      {said}
    </Banner>
  );
}

const styles = StyleSheet.create({ lines: { gap: space.x1 } });
