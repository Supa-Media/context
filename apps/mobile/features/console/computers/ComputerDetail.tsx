import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { SwipeChoice } from "../../design/components/sketch/SwipeChoice";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../design/theme";
import { space } from "../../design/tokens";
import type { Machine, MachineValues } from "../../tex/page/texMachineTypes";
import { BOTS_CHOICES, BOTS_QUESTION, UPDATE_LINE, WHEN_CHOICES, WHEN_QUESTION, botsLine, whenLine } from "./computersFormat";

/**
 * What opens under a computer's row: one question, its three answers as words
 * with the highlighter behind the one in force, and one sentence saying what
 * that answer means. A press saves at once; picking the old answer is the way
 * back (guide section 7: undo beats confirm). "Whose bots?" is asked only of
 * the computer's own owner, the one person who may answer it. An answer the
 * computer's runner is too old to keep is dimmed and says why beside it.
 *
 * Disconnect cannot be taken back, so it asks once, naming the computer, as
 * the Vault's "Give it back" does.
 */
export function ComputerDetail({
  machine: m,
  busy,
  onSet,
  onDisconnect,
  onOpenSettings,
}: {
  machine: Machine;
  busy: boolean;
  onSet: (values: MachineValues) => void;
  onDisconnect: () => void;
  onOpenSettings?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [leaving, setLeaving] = useState(false);
  const mine = m.mine !== false;
  // A computer still waiting for its code's yes has nothing to answer yet.
  const asks = m.state !== "pending";
  return (
    <View style={styles.detail} testID={`computer-detail-${m.id}`}>
      {asks ? (
        <View style={styles.group}>
          <Text variant="rowTitle" style={styles.question} nativeID={`computer-when-${m.id}`}>
            {WHEN_QUESTION}
          </Text>
          <View style={styles.choices} role="radiogroup" aria-labelledby={`computer-when-${m.id}`}>
            {WHEN_CHOICES.map((choice) => {
              const off = choice.value === "away" && !m.canAway;
              return (
                <SwipeChoice
                  key={choice.value}
                  radio
                  label={choice.label}
                  on={m.when === choice.value}
                  disabled={off}
                  style={off ? styles.off : undefined}
                  onPress={() => (m.when === choice.value ? undefined : onSet({ when: choice.value }))}
                  testID={`computer-when-${m.id}-${choice.value}`}
                />
              );
            })}
          </View>
          <Text variant="rowSub" testID={`computer-when-line-${m.id}`}>
            {whenLine(m.when)}
          </Text>
          {m.canAway ? null : (
            <Text variant="rowSub" testID={`computer-when-update-${m.id}`}>
              {`When I'm away: ${UPDATE_LINE}`}
            </Text>
          )}
        </View>
      ) : null}
      {asks && mine ? (
        <View style={styles.group}>
          <Text variant="rowTitle" style={styles.question} nativeID={`computer-bots-${m.id}`}>
            {BOTS_QUESTION}
          </Text>
          <View style={styles.choices} role="radiogroup" aria-labelledby={`computer-bots-${m.id}`}>
            {BOTS_CHOICES.map((choice) => {
              const off = choice.value !== "none" && !m.canBots;
              return (
                <SwipeChoice
                  key={choice.value}
                  radio
                  label={choice.label}
                  on={m.bots === choice.value}
                  disabled={off}
                  style={off ? styles.off : undefined}
                  onPress={() => (m.bots === choice.value ? undefined : onSet({ bots: choice.value }))}
                  testID={`computer-bots-${m.id}-${choice.value}`}
                />
              );
            })}
          </View>
          <Text variant="rowSub" testID={`computer-bots-line-${m.id}`}>
            {m.canBots ? botsLine(m.bots) : UPDATE_LINE}
          </Text>
        </View>
      ) : null}
      {leaving ? (
        <View style={styles.group}>
          <Text variant="rowTitle" style={styles.oneWay} testID={`computer-disconnect-ask-${m.id}`}>
            {`Disconnect ${m.name}? Work running there stops, and it has to be added again to come back.`}
          </Text>
          <View style={styles.actions}>
            <Button kind="quiet" tone="danger" size="sm" label="Disconnect" disabled={busy} testID={`computer-disconnect-yes-${m.id}`} onPress={onDisconnect} />
            <Button kind="quiet" size="sm" label="Keep" disabled={busy} testID={`computer-disconnect-no-${m.id}`} onPress={() => setLeaving(false)} />
          </View>
        </View>
      ) : (
        <View style={styles.links}>
          {onOpenSettings === undefined ? null : <TextLink label="All settings" onPress={onOpenSettings} testID={`computer-settings-${m.id}`} />}
          <TextLink tone="quiet" label="Disconnect" disabled={busy} onPress={() => setLeaving(true)} testID={`computer-disconnect-${m.id}`} />
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Under the row's words, past its icon: the answers read as the row's own.
    detail: { gap: space.x4, paddingLeft: space.x2 + 20 + space.x3, paddingRight: space.x2, paddingTop: space.x1, paddingBottom: space.x2 },
    group: { gap: space.x1 },
    question: { fontWeight: "600" },
    // The choices' own 6 of padding is pulled back, so the first word sits on the question's edge.
    choices: { flexDirection: "row", flexWrap: "wrap", gap: space.x1, marginLeft: -6 },
    off: { opacity: 0.45 },
    links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x4 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, marginTop: space.x1 },
    oneWay: { color: colors.text },
  });
