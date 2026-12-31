import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { Banner } from "../../design/components/Banner";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useOptionalConsoleData } from "../../console/ConsoleDataContext";
import { useMeetingsOn } from "../../console/plugins/meetingsOn";
import { meetings } from "../controller";
import { meetingLanding } from "../landing";
import { noteEditorHref } from "../noteLink";
import type { MeetingRecord } from "../record";
import { MEETINGS_RECORD_ROUTE } from "../route";
import { savedLoose } from "./savedLoose";

/**
 * Where a meeting that has ended got to, said only when there is something to
 * know or to press: it was not sent, it was not filed, it held nothing, or it
 * is saved with a loose end. Which of those is true, and its words, are
 * `landing.ts`'s, so this page and the side panel never disagree.
 */
export function MeetingOutcome({ record }: { record: MeetingRecord }) {
  const router = useRouter();
  const landing = meetingLanding(record);
  const meetingsOn = useMeetingsOn(useOptionalConsoleData());
  const { session } = record;

  if (landing === null) {
    const href = noteEditorHref(record);
    return (
      <Banner status="ok" testID="meeting-landing" title="Saved" icon={({ color }) => <Icon name="check" size={16} color={color} />}
        action={href === null ? undefined : <Button kind="quiet" size="sm" label="Open the note" onPress={() => router.replace(href)} testID="meeting-edit-note" />}
      >
        <View style={styles.lines}>
          <Text variant="mono">{session.notePath}</Text>
          {savedLoose(record).map((each) => (
            <Text key={each.id} variant="rowSub" testID={each.id}>
              {each.line}
            </Text>
          ))}
        </View>
      </Banner>
    );
  }

  const quiet = landing.kind === "empty" || landing.kind === "nothing-captured" || landing.kind === "pending";
  const titleID = { empty: "meeting-empty-reason", "nothing-captured": "meeting-rejection", refused: undefined, failed: "meeting-failed-reason", pending: undefined }[landing.kind];
  return (
    <Banner
      testID="meeting-landing"
      title={landing.title}
      {...(quiet ? {} : { status: "blocked" as const })}
      {...(titleID === undefined ? {} : { titleTestID: titleID })}
      icon={({ color }) => <Icon name={quiet ? "folder" : "close"} size={16} color={color} />}
      action={
        landing.kind === "empty" ? !meetingsOn ? undefined : (
          <Button kind="quiet" size="sm" label="Record again" onPress={() => router.push(MEETINGS_RECORD_ROUTE)} accessibilityLabel="Record this meeting again" testID="meeting-record-again" />
        ) : landing.retry === "sync" ? (
          <Button kind="quiet" size="sm" label="Try again" onPress={() => void meetings.retry(session.id)} accessibilityLabel="Try sending this meeting again" testID="meeting-retry-sync" />
        ) : landing.retry === "finalize" ? (
          <Button kind="quiet" size="sm" label="Try again" onPress={() => void meetings.retryFinalize(session.id)} accessibilityLabel="Try filing this meeting again" testID="meeting-retry-finalize" />
        ) : undefined
      }
    >
      {landing.detail === null ? undefined : (
        <Text variant="rowSub" testID={landing.kind === "refused" ? "meeting-rejection" : undefined}>
          {landing.detail}
        </Text>
      )}
    </Banner>
  );
}

const styles = StyleSheet.create({ lines: { gap: space.x1 } });
