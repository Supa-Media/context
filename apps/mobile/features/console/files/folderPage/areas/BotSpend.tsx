/**
 * A bot's spend in its status card (`projects/bot-runner`, "Editing setup and limits"): dollars spent today against
 * its daily limit, estimated at list prices for a subscription, a thin meter, Raise for today, the Daily limit, which
 * its person clicks to change, and the tokens behind the spend, read-only. Dollars only (decision 6, Seyi 11:20 PM ET
 * Dec 10). No plan-window percent in v1: it can't be measured from outside (Status, 7:30 AM ET Dec 11).
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { EditFoot, Meter } from "./RunParts";
import { spendOf, type RunNow } from "./runSetup";

export interface BotSpendProps {
  run: RunSettings;
  now: RunNow;
  /** Its person may raise and change the limit; everyone else reads it. */
  editable: boolean;
  onRaise: () => Promise<string | null>;
  onLimit: (dollars: number) => Promise<string | null>;
}

export function BotSpend({ run, now, editable, onRaise, onLimit }: BotSpendProps) {
  const styles = useThemedStyles(makeStyles);
  const spend = spendOf(run, now);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState(String(run.dailyLimit));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const raise = async () => {
    setBusy(true);
    setProblem(await onRaise());
    setBusy(false);
  };
  const save = async () => {
    const amount = Number(typed.trim().replace(/^\$/, ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000) return setProblem("A daily limit is dollars, more than $0 and up to $1000.");
    setBusy(true);
    const why = await onLimit(amount);
    setBusy(false);
    setProblem(why);
    if (why === null) setEditing(false);
  };
  return (
    <View style={styles.spend} accessibilityLabel="Spend" testID="bot-spend">
      <View style={styles.amountRow}>
        <Text variant="statValue" testID="bot-spend-amount">
          {spend.spent}
        </Text>
        <Text variant="tree" style={styles.of} testID="bot-spend-of">
          {spend.of}
        </Text>
        <View style={styles.grow} />
        {!editable ? null : spend.raised ? (
          <Text variant="treeMeta" style={styles.ok} testID="bot-spend-raised">
            Raised for today
          </Text>
        ) : (
          <TextLink label={busy ? "Raising…" : "Raise for today"} onPress={() => void raise()} disabled={busy} style={[styles.raise, spend.paused && styles.hot]} testID="bot-spend-raise" />
        )}
      </View>
      <Meter pct={spend.pct} full={spend.atLimit} />
      {editing ? (
        <View style={styles.edit}>
          <View style={styles.limitRow}>
            <Text variant="treeMeta">Daily limit $</Text>
            <TextField label="Daily limit in dollars" labelHidden size="sm" containerStyle={styles.limitField} value={typed} onChangeText={setTyped} onSubmitEditing={() => void save()} inputMode="decimal" autoFocus accessibilityLabel="Daily limit in dollars" testID="bot-spend-limit-field" />
          </View>
          <EditFoot note="At the limit it pauses and mails you" busy={busy} onCancel={() => { setEditing(false); setTyped(String(run.dailyLimit)); setProblem(null); }} onSave={() => void save()} testID="bot-spend-limit" />
        </View>
      ) : (
        <View style={styles.limitRow} testID="bot-spend-limit">
          <Text variant="treeMeta">Daily limit</Text>
          {editable ? (
            <Pressable role="button" accessibilityLabel="Change the daily limit" onPress={() => { setTyped(String(run.dailyLimit)); setEditing(true); }} style={styles.limitPress} testID="bot-spend-limit-edit">
              <Text variant="treeMeta" style={styles.limitValue}>
                {spend.limit}
              </Text>
            </Pressable>
          ) : (
            <Text variant="treeMeta" style={styles.ink}>
              {spend.limit}
            </Text>
          )}
        </View>
      )}
      <Text variant="treeMeta" testID="bot-spend-tokens">
        {spend.tokens}
      </Text>
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    spend: { gap: space.x1, marginTop: space.x2 },
    amountRow: { flexDirection: "row", alignItems: "baseline", gap: 6 },
    of: { color: colors.text2, flexShrink: 1, minWidth: 0 },
    grow: { flexGrow: 1 },
    raise: { fontSize: 12, fontWeight: "600", flexShrink: 0 },
    hot: { color: colors.warnText },
    ok: { color: colors.okText },
    ink: { color: colors.text },
    limitPress: { borderBottomWidth: 1, borderStyle: "dashed", borderBottomColor: colors.lineStrong },
    limitValue: { color: colors.text },
    edit: { gap: space.x2, marginTop: 2 },
    limitRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    limitField: { width: 72 },
    problem: { color: colors.critText },
  });
