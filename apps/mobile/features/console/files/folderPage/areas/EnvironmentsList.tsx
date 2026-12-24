/**
 * The Bots page's Environments, under the reader's bots (the bot runner mocks, screens 6 and 7): each of their
 * environments with what it lets a run reach ("Only these hosts · 2 repos · 1 secret") and which bots use it; "+ New environment" under them. A press opens it in the side panel
 * (`EnvironmentPanel.tsx`).
 */

import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GroupHeading, ListGroup, ListRow, RowFact } from "../../../../design/components/ListRow";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { Bot } from "./bots";
import { summaryWords, titleOf, usedWords, type EnvironmentSummary } from "./environments";
import type { BotRunIO } from "./useBotRunIO";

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
      <GroupHeading>Environments</GroupHeading>
      {environments.length === 0 ? (
        <Text variant="treeMeta" style={styles.muted} testID="bots-environments-empty">
          No environments yet.
        </Text>
      ) : (
        <ListGroup>
          {environments.map((env) => (
            <ListRow
              key={env.name}
              icon="laptop"
              title={titleOf(env.name)}
              sub={<RowFact testID={`bots-environment-summary-${env.name}`}>{summaryWords(env, counts.get(env.name))}</RowFact>}
              side={usedWords(bots.filter((bot) => bot.environment === env.name).map((bot) => bot.shown))}
              picked={selected === env.name}
              onPress={() => onOpen(env.name)}
              testID={`bots-environment-${env.name}`}
            />
          ))}
        </ListGroup>
      )}
      {canAdd ? (
        <ListGroup>
          <ListRow icon="plus" title="New environment" picked={selected === null} onPress={() => onOpen(null)} testID="bots-environment-new" />
        </ListGroup>
      ) : null}
    </View>
  );
}

/** Each environment's sealed secrets, counted once the gateway answers; none drawn before it does. */
export function useSecretCounts(run: BotRunIO | undefined, bot: string | null, environments: readonly EnvironmentSummary[]): ReadonlyMap<string, number> {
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
    muted: { color: colors.muted },
  });
