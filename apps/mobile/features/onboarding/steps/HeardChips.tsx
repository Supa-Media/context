import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { FlowLabel } from "../../design/components/FlowPage";
import { LoopChoice } from "../../design/components/sketch/LoopChoice";
import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { firstTouch } from "../../auth/firstTouch";
import { useSignupChannel } from "../../auth/useSignupChannel";

/**
 * "How did you hear about us?" under Claim on the handle screen (Dev2,
 * 2026-11-28, boards `signup-channel-chip/c1.png` and `c2.png`). Optional: one
 * tap records the answer as the account's sign-up channel
 * (`signupChannels.heard`), skipping it changes nothing.
 *
 * Shown only when nothing said where the person came from: this browser saw no
 * referrer, utm or ref, and the server has no channel but `direct` for the
 * account (`signupChannels.heardAsk`).
 *
 * The choices are `LoopChoice`s, a pencil loop round the one picked, in a
 * wrapping row under a sentence-case label. No pills.
 */
export const HEARD_CHOICES = [
  { answer: "search", label: "Search" },
  { answer: "ai", label: "ChatGPT or another AI" },
  { answer: "x", label: "X" },
  { answer: "friend", label: "A friend or invite" },
  { answer: "other", label: "Other" },
] as const;

export type Answer = (typeof HEARD_CHOICES)[number]["answer"];

/** Whether this browser's first touch said anything about where it came from. */
export function touchSaidWhere(): boolean {
  const touch = firstTouch();
  return touch !== undefined && (touch.referrer !== undefined || touch.source !== undefined || touch.medium !== undefined || touch.ref !== undefined);
}

export function HeardChips() {
  // The first run comes before the signed-in layout, so the touch is sent from here too (once per device).
  useSignupChannel();
  const ask = useQuery(api.functions.signupChannels.heardAsk, {});
  const answer = useMutation(api.functions.signupChannels.heard);
  if (touchSaidWhere() || ask === undefined || !ask.ask) return null;
  return <HeardChipsView answered={ask.answered ?? null} onAnswer={(choice) => answer({ answer: choice })} />;
}

/** The row itself, given the answer already on the account; the fixture draws it with no server behind it. */
export function HeardChipsView({ answered, onAnswer }: { answered: Answer | null; onAnswer: (answer: Answer) => Promise<unknown> }) {
  const styles = useThemedStyles(makeStyles);
  const [picked, setPicked] = useState<Answer | null>(null);
  const chosen = picked ?? answered;

  return (
    <View style={styles.wrap} testID="welcome-heard">
      <FlowLabel>How did you hear about us? Optional</FlowLabel>
      <View style={styles.row} role="radiogroup" aria-label="How did you hear about us? Optional">
        {HEARD_CHOICES.map((choice) => {
          const on = chosen === choice.answer;
          return (
            // The radio wrapper carries the state; LoopChoice draws the pencil loop and takes the press.
            <View key={choice.answer} role="radio" aria-checked={on}>
              <LoopChoice
                label={choice.label}
                on={on}
                onPress={() => {
                  // One answer per account: once one is chosen, the others are not offered.
                  if (chosen !== null) return;
                  setPicked(choice.answer);
                  void onAnswer(choice.answer).catch(() => setPicked(null));
                }}
                testID={`welcome-heard-${choice.answer}`}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    wrap: { marginTop: space.x6 },
    row: { marginTop: space.x2, flexDirection: "row", flexWrap: "wrap", columnGap: space.x4, rowGap: space.x2 },
  });
