/**
 * Under an open ask in a conversation between two positions (SUPA-234, the approved mock in
 * `@supa projects/organization-and-authority/position-messaging/brief.md#mocks`): **Reply in thread** answers it in
 * its own thread, and **Start separate topic** first asks "Already about one of these?" over the asks still open in
 * this conversation, so an answer lands under its original ask rather than as a second one (the SUPA-225 wrong-thread
 * reply). "Continue as a separate topic" leaves every ask open and writes a new line below.
 *
 * Only asks this reader can already see are offered: the ones in this conversation's notes, as read. Nothing here
 * sends anything; it opens a thread or points at the box below.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";

/** One open ask the picker offers: its thread's key, and its words ("Inbox pilot · CTO · 9:15 AM"). */
export interface AskChoice {
  readonly key: string;
  readonly words: string;
}

/** The line said after a pick, as the mock words it. */
export const pickedWords = (topic: string) => `Reply to ${topic} · original thread selected.`;
export const SEPARATE_TOPIC = "New topic selected. Existing asks remain open.";

export function PositionAskActions({
  solid = true,
  choices,
  onReply,
  onPick,
  onSeparate,
  testID = "mail-ask-actions",
}: {
  /** Whether Reply in thread is the one solid button of the view; the others are quiet. */
  solid?: boolean;
  /** Every ask still open in this conversation, this one included. */
  choices: readonly AskChoice[];
  onReply: () => void;
  /** Opens the picked ask's thread. */
  onPick: (key: string) => void;
  /** Leaves the asks open and points at the conversation's own box. */
  onSeparate: () => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState("");
  return (
    <View style={styles.wrap} testID={testID}>
      <View style={styles.row}>
        <Button kind={solid ? "primary" : "quiet"} size="md" label="Reply in thread" onPress={onReply} testID={`${testID}-reply`} />
        <Button
          kind="quiet"
          size="md"
          label="Start separate topic"
          onPress={() => {
            setSaid("");
            setOpen((was) => !was);
          }}
          expanded={open}
          testID={`${testID}-start`}
        />
      </View>
      {open ? (
        <View style={styles.picker} testID={`${testID}-picker`}>
          <Text variant="tree" style={styles.ask}>
            Already about one of these?
          </Text>
          {choices.map((choice) => (
            <Button
              key={choice.key}
              kind="quiet"
              size="md"
              label={choice.words}
              style={styles.choice}
              onPress={() => {
                setOpen(false);
                setSaid(pickedWords(choice.words.split(" · ")[0] ?? choice.words));
                onPick(choice.key);
              }}
              testID={`${testID}-choice`}
            />
          ))}
          <Button
            kind="quiet"
            size="md"
            label="Continue as a separate topic"
            style={styles.choice}
            onPress={() => {
              setOpen(false);
              setSaid(SEPARATE_TOPIC);
              onSeparate();
            }}
            testID={`${testID}-separate`}
          />
        </View>
      ) : null}
      {said !== "" ? (
        <Text variant="treeMeta" style={styles.said} aria-live="polite" testID={`${testID}-said`}>
          {said}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { gap: space.x2, marginTop: space.x2 },
    row: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    picker: {
      gap: space.x2,
      padding: space.x3,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      borderRadius: radii.card,
    },
    ask: { fontWeight: "600" },
    choice: { alignSelf: "stretch", justifyContent: "flex-start" },
    said: { fontWeight: "600" },
  });
