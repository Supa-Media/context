import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { SwipeChoice } from "../../design/components/sketch/SwipeChoice";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../design/theme";
import { space } from "../../design/tokens";
import type { Machine, MachineValues } from "../../tex/page/texMachineTypes";
import { BOTS_CHOICES, BOTS_QUESTION, KEPT_CHOICES, KEPT_QUESTION, PENDING_LINE, PENDING_NO, PENDING_NO_CODE, PENDING_YES, UPDATE_HOW, UPDATE_LINE, WHEN_CHOICES, WHEN_QUESTION, botsLine, keptLine, pendingQuestion, whenLine } from "./computersFormat";

/**
 * What opens under a computer's row: one question, its three answers as words
 * with the highlighter behind the one in force, and one sentence saying what
 * that answer means. A press saves at once; picking the old answer is the way
 * back (guide section 7: undo beats confirm). "Whose bots?" is asked only of
 * the computer's own owner, the one person who may answer it. An answer the
 * computer's runner is too old to keep is dimmed and says why beside it. With
 * "Only mine", a person who has the switch is asked one thing more: whether it
 * is only for their bots, which lets those bring their repositories and logins.
 * A server that gives each run a box of its own is asked it with "Every bot here" too.
 *
 * A computer still waiting for its yes is asked nothing yet: its row offers
 * that yes instead, the mock's two answers, one solid and one quiet, sent as
 * the same approve or decline that Add sends (`machine.pair` on its code).
 *
 * Disconnect cannot be taken back, so it asks once, naming the computer, as
 * the Vault's "Give it back" does.
 */
export function ComputerDetail({
  machine: m,
  busy,
  offerKept = false,
  onSet,
  onAnswer,
  onAdd,
  onDisconnect,
  onOpenSettings,
}: {
  machine: Machine;
  busy: boolean;
  /** `bots.dedicated-computers` is on for the reader. A computer already kept is asked about either way, so it can be taken back. */
  offerKept?: boolean;
  onSet: (values: MachineValues) => void;
  /** A waiting computer's yes or no. */
  onAnswer: (approve: boolean) => void;
  /** Open Add, where a code is typed: for a waiting computer the list carries no code for. */
  onAdd: () => void;
  onDisconnect: () => void;
  onOpenSettings?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [leaving, setLeaving] = useState(false);
  const mine = m.mine !== false;
  const kept = m.dedicated === true;
  const everyone = m.bots === "workspace";
  if (m.state === "pending")
    return (
      <View style={styles.detail} testID={`computer-detail-${m.id}`}>
        <View style={styles.group}>
          <Text variant="eyebrow" testID={`computer-ask-${m.id}`}>
            {pendingQuestion(m.name)}
          </Text>
          <Text variant="rowSub">{m.code === undefined ? PENDING_NO_CODE : PENDING_LINE}</Text>
          {m.code === undefined ? (
            <View style={styles.links}>
              <TextLink label="Add a computer" onPress={onAdd} testID={`computer-ask-add-${m.id}`} />
            </View>
          ) : (
            <View style={styles.actions}>
              <Button kind="primary" size="sm" label={PENDING_YES} disabled={busy} testID={`computer-ask-yes-${m.id}`} onPress={() => onAnswer(true)} />
              <Button kind="quiet" size="sm" label={PENDING_NO} disabled={busy} testID={`computer-ask-no-${m.id}`} onPress={() => onAnswer(false)} />
            </View>
          )}
        </View>
      </View>
    );
  return (
    <View style={styles.detail} testID={`computer-detail-${m.id}`}>
      <View style={styles.group}>
        <Text variant="eyebrow" nativeID={`computer-when-${m.id}`}>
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
      {mine ? (
        <View style={styles.group}>
          <Text variant="eyebrow" nativeID={`computer-bots-${m.id}`}>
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
            {m.canBots ? botsLine(m.bots, m.canKeepAll === true) : UPDATE_LINE}
          </Text>
        </View>
      ) : null}
      {mine && m.canBots && (m.bots === "mine" || (everyone && m.canKeepAll === true)) && (offerKept || kept) ? (
        <View style={styles.group}>
          <Text variant="eyebrow" nativeID={`computer-kept-${m.id}`}>
            {KEPT_QUESTION}
          </Text>
          <View style={styles.choices} role="radiogroup" aria-labelledby={`computer-kept-${m.id}`}>
            {KEPT_CHOICES.map((choice) => (
              <SwipeChoice
                key={choice.label}
                radio
                label={choice.label}
                on={kept === choice.value}
                onPress={() => (kept === choice.value ? undefined : onSet({ dedicated: choice.value }))}
                testID={`computer-kept-${m.id}-${choice.value ? "yes" : "no"}`}
              />
            ))}
          </View>
          <Text variant="rowSub" testID={`computer-kept-line-${m.id}`}>
            {keptLine(kept, everyone)}
          </Text>
        </View>
      ) : null}
      {m.canAway && (m.canBots || !mine) ? null : (
        <Text variant="rowSub" testID={`computer-update-how-${m.id}`}>
          {UPDATE_HOW}
        </Text>
      )}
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
    // On the row's own left edge, as the mock draws it: the question starts where the row's icon does.
    detail: { gap: space.x4, paddingHorizontal: space.x3, paddingTop: space.x1, paddingBottom: space.x3 },
    group: { gap: space.x1 },
    // The choices' own 6 of padding is pulled back, so the first word sits on the question's edge.
    choices: { flexDirection: "row", flexWrap: "wrap", gap: space.x1, marginLeft: -6 },
    off: { opacity: 0.45 },
    links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x4 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, marginTop: space.x1 },
    oneWay: { color: colors.text },
  });
