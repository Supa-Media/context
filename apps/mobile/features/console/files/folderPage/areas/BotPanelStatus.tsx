/**
 * The bot panel's one status line, under its name (projects/bot-runner panel mock v3, approved by Dev 2026-12-12):
 * a word with its pencil mark, why in a few words, and the one fix. While its health is still being read it says so
 * quietly instead of drawing the old setup and then swapping it (Dev, 2026-12-12: the Bug Basher flash). A bot that
 * isn't set up gets its first step here: Copy setup prompt for a bot that pastes one, Add Poke key for Poke, whose
 * webhook is its chat; a Context managed bot's sign-in is its Billing row.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { writeClipboard } from "../../../../design/clipboard";
import { Button } from "../../../../design/components/Button";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { relays } from "@context/shared/src/botApps.cjs";
import { HealthWord, type BotHealth } from "./botHealth";
import type { Bot } from "./bots";
import { RunHealthLine } from "./RunHealthLine";
import type { HealthFix } from "./runHealth";
import type { RunStatus } from "./runSetup";
import type { FreshControl } from "./WorkspaceRow";

export interface BotPanelStatusProps {
  bot: Bot;
  /** Its health from its webhook or check-ins; undefined while being read. */
  health: BotHealth | undefined;
  /** The runner's status when it runs it (Context managed), else null. */
  live: Extract<RunStatus, { on: true }> | null;
  /** The runner's status is still being asked for. */
  asking: boolean;
  fresh: FreshControl;
  onFix: (fix: HealthFix) => void;
  /** Whoever may set it up: its person, or whoever may replace its saved webhook. */
  mayChange: boolean;
  /** Its setup prompt, for Copy setup prompt. */
  prompt: string;
  /** Opens the Setup tab, where the numbered steps and its webhook are. */
  showSetup: () => void;
}

export function BotPanelStatus({ bot, health, live, asking, fresh, onFix, mayChange, prompt, showSetup }: BotPanelStatusProps) {
  const styles = useThemedStyles(makeStyles);
  const [copied, setCopied] = useState<string | null>(null);
  if (asking || (health === undefined && live === null)) {
    return (
      <View style={styles.box} testID="bot-panel-health">
        <Text variant="tree" style={styles.muted} testID="bot-panel-loading">{`Checking on ${bot.name}…`}</Text>
      </View>
    );
  }
  if (live !== null) {
    const paused = live.run.state === "paused";
    return (
      <View style={styles.box} testID="bot-panel-health">
        {paused ? (
          <Text variant="tree" style={styles.reason}>
            <StatusWords tone="waiting" variant="tree" testID="bot-run-paused">
              Paused
            </StatusWords>
            {" at today’s limit, owner mailed"}
          </Text>
        ) : null}
        <RunHealthLine health={live.run.health} fresh={fresh} onFix={onFix} />
        {paused || health === undefined || live.run.health.ok === false ? null : <Line health={health} />}
      </View>
    );
  }
  const h = health!;
  const unset = h.state === "not set up" || h.state === "not checking";
  if (!unset) {
    return (
      <View style={styles.box} testID="bot-panel-health">
        <Line health={h} />
        {h.bad && mayChange ? <TextLink label="Set it up again" onPress={showSetup} testID="bot-panel-fix" /> : null}
      </View>
    );
  }
  // Poke's webhook lands in its one chat: its first step is a Poke API key saved on the Setup tab, not a prompt.
  const poke = !relays(bot.card.bot);
  return (
    <View style={styles.box} testID="bot-panel-health">
      <Line health={h} />
      {!mayChange ? (
        <Text variant="treeMeta" style={styles.muted}>{`${bot.whose || "Its person"} sets it up.`}</Text>
      ) : poke ? (
        <View style={styles.actions}>
          <Button label="Add Poke key" kind="primary" size="sm" onPress={showSetup} testID="bot-panel-add-key" />
        </View>
      ) : (
        <View style={styles.actions}>
          <Button label={copied ?? "Copy setup prompt"} kind="primary" size="sm" onPress={() => void writeClipboard(prompt).then((ok) => setCopied(ok ? "Copied" : "Couldn't copy"))} testID="bot-panel-copy-prompt" />
          <TextLink label="Show steps" onPress={showSetup} testID="bot-panel-show-steps" />
        </View>
      )}
    </View>
  );
}

/** The word with its mark, then why, on one wrapping line. */
function Line({ health }: { health: BotHealth }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="tree" style={styles.reason} testID="bot-panel-status">
      <HealthWord health={health} strong />
      {` ${health.why}`}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    reason: { color: colors.text2 },
    muted: { color: colors.muted },
    actions: { flexDirection: "row", alignItems: "center", gap: space.x3 },
  });
