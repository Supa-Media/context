/**
 * The bot panel's one status line, under its name (projects/bot-runner panel mock v3, approved by Dev 2026-12-12):
 * a word with its pencil mark, why in a few words, and the one fix. While its health is still being read it says so
 * quietly instead of drawing the old setup and then swapping it (Dev, 2026-12-12: the Bug Basher flash). A bot that
 * isn't set up gets its first step here: Copy setup prompt for a bot that pastes one, Add Poke key for Poke, whose
 * webhook is its chat; a Context managed bot's sign-in is its Billing row. Where its health can't be read at all (no
 * webhook list), nothing is drawn.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { writeClipboard } from "../../../../design/clipboard";
import { StandingButton } from "../../../../design/components/SolidButton";
import { StatusWords } from "../../../../design/components/StatusWords";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { appKey, appOf, reachOf, relays } from "@context/shared/src/botApps.cjs";
import { agoLabel, timeLabel } from "../../mail/model";
import { placeStatus } from "./botComputers";
import { botStatusNow, healthWordsTone, type BotHealth } from "./botHealth";
import type { Bot } from "./bots";
import { RowText, useRowLink, useRowVariant } from "./RowText";
import { RunHealthLine } from "./RunHealthLine";
import type { HealthFix } from "./runHealth";
import type { RunStatus } from "./runSetup";
import type { FreshControl } from "./WorkspaceRow";

export interface BotPanelStatusProps {
  bot: Bot;
  /** Its health from its webhook or check-ins; undefined while being read. */
  health: BotHealth | undefined;
  /** The runner's status when Context runs it (Context managed), else null: a self-hosted bot reads its own health. */
  live: Extract<RunStatus, { on: true }> | null;
  /** The runner's status is still being asked for. */
  asking: boolean;
  fresh: FreshControl;
  onFix: (fix: HealthFix) => void;
  /** Whoever may set it up: its person, or whoever may replace its saved webhook. */
  mayChange: boolean;
  /** Its setup prompt, for Copy setup prompt. */
  prompt: string;
  /** Opens the Setup tab (Poke's key). */
  showSetup: () => void;
  /** Opens the Setup tab with its numbered steps (Set it up again, Show it); Setup alone where absent. */
  showSteps?: () => void;
  /** Opens the Logins row, for a bot that waits for its person's approval; absent for anybody else. */
  onLogins?: () => void;
  /** When its saved webhook last took a call, for a short reason; null for none. */
  lastCallAt?: number | null;
  /**
   * Its card says Context runs it. A webhook or a check-in is then not how it is reached, so while the runner's answer
   * is missing the line says so rather than reading the old webhook's health (Dev, 2026-12-13: Urkel).
   */
  managedCard?: boolean;
}

export function BotPanelStatus({ bot, health, live, asking, fresh, onFix, mayChange, prompt, showSetup, lastCallAt = null, managedCard = false, showSteps = showSetup, onLogins }: BotPanelStatusProps) {
  const styles = useThemedStyles(makeStyles);
  const [copied, setCopied] = useState<string | null>(null);
  const variant = useRowVariant();
  const link = useRowLink();
  if (asking) {
    return (
      <View style={styles.box} testID="bot-panel-health">
        <RowText style={styles.muted} testID="bot-panel-loading">{`Checking on ${bot.name}…`}</RowText>
      </View>
    );
  }
  if (live !== null && live.run.unread !== true) {
    const paused = live.run.state === "paused";
    // On a computer: that it waits for one and why (amber, it may need its person), or the one its run is on.
    const where = paused || !live.run.health.ok ? null : placeStatus(live.place, live.run.state === "running");
    const now = botStatusNow(health, live.run.state) ?? { word: "Online", tone: "ok" as const };
    const last = live.run.lastRunAt === null ? `${live.run.runsToday} ${live.run.runsToday === 1 ? "run" : "runs"} today` : `last run ${agoLabel(new Date(live.run.lastRunAt).toISOString())}`;
    return (
      <View style={styles.box} testID="bot-panel-health">
        {paused ? (
          <RowText style={styles.reason}>
            <StatusWords tone="waiting" variant={variant} testID="bot-run-paused">
              Paused
            </StatusWords>
            {" at today’s limit, owner mailed"}
          </RowText>
        ) : null}
        <RunHealthLine health={live.run.health} fresh={fresh} onFix={onFix} {...(bot.mine ? {} : { whose: bot.whose || "its person" })} />
        {where === null ? null : (
          <View testID="bot-panel-status">
            <StatusWords tone={where.tone} variant={variant} testID="bot-panel-place">
              {where.words}
            </StatusWords>
            {where.more === undefined ? null : (
              <RowText style={styles.muted} testID="bot-panel-place-why">{`${where.more}.`}</RowText>
            )}
            {live.place?.waiting?.reason !== "loginApproval" || onLogins === undefined ? null : <TextLink style={link} label="Review and approve" onPress={onLogins} testID="bot-panel-approve-logins" />}
          </View>
        )}
        {paused || !live.run.health.ok || where !== null ? null : (
          // A bad health says why (mail it missed, a routine unanswered); a good one, when it last ran.
          <StatusWords tone={now.tone} variant={variant} testID="bot-panel-status">
            {`${now.word}, ${health?.bad === true && live.run.state !== "running" ? shortWhy(health, null) : last}`}
          </StatusWords>
        )}
      </View>
    );
  }
  if (managedCard) {
    return (
      <View style={styles.box} testID="bot-panel-health">
        <StatusWords tone={health?.bad === true ? healthWordsTone(health.tone) : "quiet"} variant={variant} testID="bot-panel-status">
          {`${health?.bad === true ? `${health.word}. ` : ""}No answer from the runner. New mail still starts a run.`}
        </StatusWords>
      </View>
    );
  }
  // Its health unknown (no webhook list here): nothing is drawn rather than a guess.
  if (health === undefined) return null;
  const h = health;
  const unset = h.state === "not set up" || h.state === "not checking";
  if (!unset) {
    return (
      <View style={styles.box} testID="bot-panel-health">
        {/* Its fix sits on the same line, after why (mock v3). */}
        <View style={styles.inline}>
          <Line health={h} why={shortWhy(h, lastCallAt)} />
          {h.bad && mayChange ? <TextLink style={link} label="Set it up again" onPress={showSteps} testID="bot-panel-fix" /> : null}
        </View>
      </View>
    );
  }
  // Poke's webhook lands in its one chat: its first step is a Poke API key saved on the Setup tab, not a prompt.
  const poke = !relays(bot.card.bot);
  const app = appOf(bot.card.bot)?.label.replace(/ (bot|thread)$/i, "") ?? "its app";
  const when = appKey(bot.card.bot) === "hermes" ? "checks in when a routine runs" : "checks in every 15 min";
  const first = poke
    ? "Add Context in Poke, then save a Poke API key here. Its mail then arrives in its Poke chat."
    : h.via === "check" || reachOf(bot.card.reach, bot.card.bot) === "mail"
      ? `Paste its setup prompt into ${app}. It signs in and ${when}.`
      : `Paste its setup prompt into ${app}. It gives Context its webhook and checks in every 15 min.`;
  return (
    <View style={styles.box} testID="bot-panel-health">
      {/* Not set up waits on its person: the amber mark, as Needs you (UI guide section 2). */}
      <StatusWords tone="waiting" variant={variant} testID="bot-panel-status" accessibilityLabel={h.word}>
        {h.word}
      </StatusWords>
      <RowText style={styles.reason} testID="bot-panel-first-step">{mayChange ? first : `${h.why}`}</RowText>
      {!mayChange ? (
        <RowText style={styles.muted}>{`${bot.whose || "Its person"} sets it up.`}</RowText>
      ) : poke ? (
        <View style={styles.actions}>
          <StandingButton label="Add Poke key" size={variant === "treeTouch" ? "lg" : "sm"} onPress={showSetup} testID="bot-panel-add-key" />
        </View>
      ) : (
        <View style={styles.actions}>
          <StandingButton label={copied ?? "Copy setup prompt"} size={variant === "treeTouch" ? "lg" : "sm"} onPress={() => void writeClipboard(prompt).then((ok) => setCopied(ok ? "Copied" : "Couldn't copy"))} testID="bot-panel-copy-prompt" />
          <TextLink style={link} label="Show it" onPress={showSteps} testID="bot-panel-show-steps" />
        </View>
      )}
    </View>
  );
}

/**
 * Its reason in a few words, read on from the word: a webhook that took its last call says when, at 2:15 PM, without
 * the call's status code; any other reason as its health says it, starting lower case.
 */
export function shortWhy(health: BotHealth, lastCallAt: number | null): string {
  if (health.state === "reachable" && lastCallAt !== null) return `its webhook took a call at ${timeLabel(new Date(lastCallAt).toISOString())}`;
  // "Paused. It isn't expected to check in." reads on from its word without saying it twice.
  const why = health.why.replace(new RegExp(`^${health.word}(\\.| ·)\\s*`), "").replace(/\.$/, "");
  return why.charAt(0).toLowerCase() + why.slice(1);
}

/** The word with its mark, then why, on one wrapping line. */
function Line({ health, why }: { health: BotHealth; why: string }) {
  const variant = useRowVariant();
  return (
    <StatusWords tone={healthWordsTone(health.tone)} variant={variant} style={{ alignSelf: "center" }} testID="bot-panel-status">
      {`${health.word}, ${why}`}
    </StatusWords>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    reason: { color: colors.text2 },
    muted: { color: colors.muted },
    actions: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    inline: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x2 },
  });
