/**
 * The Bots page's Environments, under the reader's bots (the bot runner mocks, screens 6 and 7): each of their
 * environments with what it lets a run reach ("Only these hosts · 2 repos · 1 secret") and which bots use it, its rows
 * set in to the bots' text column; "+ New environment" under them. A press opens it in the side panel
 * (`EnvironmentPanel.tsx`).
 */

import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { Bot } from "./bots";
import { summaryWords, titleOf, usedWords, type EnvironmentSummary } from "./environments";
import type { BotRunIO } from "./useBotRunIO";

/** A bot row's face (28) and the gap after it: where the bots' names start. */
const TEXT_COLUMN = 28 + space.x3;

export interface EnvironmentsListProps {
  environments: readonly EnvironmentSummary[];
  /** The reader's own bots, to say which use each. */
  bots: readonly Bot[];
  selected: string | null | undefined;
  onOpen: (name: string | null) => void;
  canAdd: boolean;
  run?: BotRunIO;
  /** One of the reader's Cloudflare bots, which the gateway checks the vault against when counting secrets. */
  secretsBot: string | null;
}

export function EnvironmentsList({ environments, bots, selected, onOpen, canAdd, run, secretsBot }: EnvironmentsListProps) {
  const styles = useThemedStyles(makeStyles);
  const counts = useSecretCounts(run, secretsBot, environments);
  return (
    <View style={styles.group} testID="bots-environments">
      <Text variant="eyebrow" style={styles.title}>Environments</Text>
      {environments.length === 0 ? (
        <Text variant="treeMeta" style={[styles.muted, styles.empty]} testID="bots-environments-empty">
          No environments yet.
        </Text>
      ) : (
        environments.map((env) => (
          <Pressable
            key={env.name}
            onPress={() => onOpen(env.name)}
            accessibilityRole="button"
            accessibilityLabel={`${titleOf(env.name)}, ${summaryWords(env, counts.get(env.name))}`}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || selected === env.name) && styles.rowOn]}
            testID={`bots-environment-${env.name}`}
          >
            <View style={styles.text}>
              <Text variant="tree" style={styles.name} numberOfLines={1}>{titleOf(env.name)}</Text>
              <Text variant="treeMeta" style={styles.muted} numberOfLines={1} testID={`bots-environment-summary-${env.name}`}>
                {summaryWords(env, counts.get(env.name))}
              </Text>
            </View>
            <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
              {usedWords(bots.filter((bot) => bot.environment === env.name).map((bot) => bot.shown))}
            </Text>
          </Pressable>
        ))
      )}
      {canAdd ? (
        <Pressable onPress={() => onOpen(null)} accessibilityRole="button" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, styles.addRow, (hovered || selected === null) && styles.rowOn]} testID="bots-environment-new">
          <Text variant="tree" style={styles.addWord}>+ New environment</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Each environment's sealed secrets, counted once the gateway answers; none drawn before it does. */
function useSecretCounts(run: BotRunIO | undefined, bot: string | null, environments: readonly EnvironmentSummary[]): ReadonlyMap<string, number> {
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());
  const key = environments.map((each) => each.name).join(",");
  useEffect(() => {
    if (run === undefined || bot === null || key === "") return;
    let live = true;
    void Promise.all(key.split(",").map(async (name) => [name, await run.secrets(bot, name)] as const)).then((found) => {
      if (!live) return;
      setCounts(new Map(found.flatMap(([name, answer]) => ("error" in answer ? [] : [[name, answer.secrets.length] as const]))));
    });
    return () => {
      live = false;
    };
  }, [run, bot, key]);
  return counts;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    group: { gap: 2, marginTop: space.x6 },
    title: { marginBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 52, paddingVertical: 6, paddingLeft: TEXT_COLUMN + space.x2, paddingRight: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowOn: { backgroundColor: colors.chipFill },
    text: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    name: { fontWeight: "600" },
    muted: { color: colors.muted },
    empty: { paddingLeft: TEXT_COLUMN },
    addRow: { minHeight: 40, marginTop: space.x1, paddingLeft: space.x2 },
    addWord: { color: colors.noteLink },
  });
