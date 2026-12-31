/**
 * A project's steps in a row of plain words (the UI/UX guide's call 1, the step track, picked 2026-12-08). An open step
 * says its state with its pencil mark; a done or skipped one is crossed out in muted words; a later one is in the body
 * colour. The panel's Status section and a Board card (`CardSteps`) both draw it.
 */

import { StyleSheet, View } from "react-native";
import { space, StatusWords, Text, useThemedStyles, type Colors, type TextVariant } from "@context/sdk/screens";
import type { CardLifecycle } from "./logic/cardLifecycle";
import { cardTrack } from "./logic/cardStatus";
import { isClosedStep, trackLabel, type LifecycleStep } from "./logic/lifecycle";

interface StepTrackProps {
  readonly steps: readonly LifecycleStep[];
  /** The ids of the open steps. */
  readonly open: ReadonlySet<string>;
  readonly variant: TextVariant;
  /** The track's testID; each step's is this, a dash and its id. */
  readonly testID: string;
  /** Open steps in plain words with no mark: on a card, its status words carry the mark. */
  readonly plain?: boolean;
}

export function StepTrack({ steps, open, variant, testID, plain = false }: StepTrackProps) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.track} testID={testID}>
      {steps.map((step) => {
        const id = `${testID}-${step.id}`;
        const current = open.has(step.id);
        if (current && !plain) {
          const { tone, words } = trackLabel(step);
          return (
            <StatusWords key={step.id} tone={tone} variant={variant} style={styles.mark} textStyle={styles.word} testID={id}>
              {words}
            </StatusWords>
          );
        }
        // An exception's name is crossed out and the words after it are not.
        const historical = !current && step.state === "historical";
        const look = current ? styles.current : historical ? styles.muted : isClosedStep(step) ? styles.done : styles.later;
        return (
          <Text key={step.id} variant={variant} style={[styles.word, look]} testID={id}>
            {historical ? (
              <Text variant={variant} style={[styles.word, styles.done]}>
                {step.step}
              </Text>
            ) : (
              step.step
            )}
            {historical ? " · historical exception" : null}
          </Text>
        );
      })}
    </View>
  );
}

/** A Board card's track: a short window of its lifecycle, which `useCardLifecycle` read once for the card. */
export function CardSteps({ lifecycle }: { lifecycle: CardLifecycle | null }) {
  const track = cardTrack(lifecycle?.steps ?? null, lifecycle?.own ?? false);
  return track.steps.length === 0 ? null : <StepTrack steps={track.steps} open={track.current} variant="meta" testID="card-track" plain />;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    track: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x4, rowGap: space.x1 },
    word: { fontWeight: "400" },
    // StatusWords pads 4 a side for its mark; pulled back so the words line up with the plain steps and the text above.
    mark: { marginHorizontal: -4 },
    done: { color: colors.chromeMuted, textDecorationLine: "line-through", textDecorationColor: colors.lineStrong },
    later: { color: colors.text2 },
    muted: { color: colors.chromeMuted },
    current: { color: colors.text, fontWeight: "500" },
  });
