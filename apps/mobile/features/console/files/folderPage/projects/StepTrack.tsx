/**
 * A project's step track (the UI/UX guide's call 1, the step track, picked 2026-12-08): every step of its
 * `lifecycle.csv` in a row of plain words. An open step says its state with its pencil mark (`StatusWords`, via
 * `trackLabel`); a done or skipped step is crossed out in muted words; a later step is in the body colour.
 * The panel's Status section and a Board card both draw it, at the size their `variant` names.
 */

import { StyleSheet, View } from "react-native";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text, type TextVariant } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { isClosedStep, trackLabel, type LifecycleStep } from "./lifecycle";

export function StepTrack({
  steps,
  open,
  variant,
  testIDPrefix = "lifecycle-track",
  plainCurrent = false,
}: {
  steps: readonly LifecycleStep[];
  /** The ids of the open steps. */
  open: ReadonlySet<string>;
  variant: TextVariant;
  /** The track's testID; each step is `${testIDPrefix}-${id}`. */
  testIDPrefix?: string;
  /** The open steps in plain body-colour words, weight 500, with no pencil mark: a card's track, where its status words carry the mark. */
  plainCurrent?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.track} testID={testIDPrefix}>
      {steps.map((step) => {
        if (open.has(step.id) && plainCurrent) {
          return (
            <Text key={step.id} variant={variant} style={[styles.trackWord, styles.trackCurrent]} testID={`${testIDPrefix}-${step.id}`}>
              {step.step}
            </Text>
          );
        }
        if (open.has(step.id)) {
          const label = trackLabel(step);
          return (
            <StatusWords
              key={step.id}
              tone={label.tone}
              variant={variant}
              style={styles.mark}
              textStyle={styles.trackWord}
              testID={`${testIDPrefix}-${step.id}`}
            >
              {label.words}
            </StatusWords>
          );
        }
        if (step.state === "historical") {
          return (
            <Text key={step.id} variant={variant} style={[styles.trackWord, styles.trackMuted]} testID={`${testIDPrefix}-${step.id}`}>
              <Text variant={variant} style={[styles.trackWord, styles.trackDone]}>
                {step.step}
              </Text>
              {" · historical exception"}
            </Text>
          );
        }
        const closedStep = isClosedStep(step);
        return (
          <Text
            key={step.id}
            variant={variant}
            style={[styles.trackWord, closedStep ? styles.trackDone : styles.trackLater]}
            testID={`${testIDPrefix}-${step.id}`}
          >
            {step.step}
          </Text>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The steps at the interface size, wrapping, done ones crossed out.
    track: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x4, rowGap: space.x1 },
    trackWord: { fontWeight: "400" },
    // StatusWords pads 4 a side for its mark; pulled back so the words line up with the plain steps and the text above.
    mark: { marginHorizontal: -4 },
    trackDone: { color: colors.chromeMuted, textDecorationLine: "line-through", textDecorationColor: colors.lineStrong },
    trackLater: { color: colors.text2 },
    trackMuted: { color: colors.chromeMuted },
    trackCurrent: { color: colors.text, fontWeight: "500" },
  });
