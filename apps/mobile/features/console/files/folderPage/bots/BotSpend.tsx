/**
 * A bot's spend under its status line (`projects/bot-runner`, "Editing setup and limits"): dollars spent today against
 * its daily limit, estimated at list prices for a subscription, a thin meter, Raise for today, the Daily limit, which
 * its person clicks to change, and the tokens behind the spend, read-only. Dollars only (decision 6, Seyi 11:20 PM ET
 * Dec 10). No plan-window percent in v1: it can't be measured from outside (Status, 7:30 AM ET Dec 11).
 */

import { useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { layout, space, touchType } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { RowText } from "./RowText";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { EditFoot, Meter } from "./RunParts";
import { serverFlash, spendOf, type RunNow } from "./runSetup";

export interface BotSpendProps {
  run: RunSettings;
  now: RunNow;
  /** Its person may raise and change the limit; everyone else reads it. */
  editable: boolean;
  onRaise: () => Promise<string | null>;
}

/** Today's spend under the status line, one line and its meter (the compact panel, Dev 2026-12-12). */
export function BotSpend({ run, now, editable, onRaise }: BotSpendProps) {
  const styles = useThemedStyles(makeStyles);
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const spend = spendOf(run, now);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const raise = async () => {
    setBusy(true);
    setProblem(await onRaise());
    setBusy(false);
  };
  // computerAct returns a placeholder zero and cannot raise a computer's cap.
  if (serverFlash(run)) {
    return (
      <View style={styles.spend} accessibilityLabel="Spend" testID="bot-spend">
        <RowText style={styles.of} testID="bot-computer-limit">{`Daily limit ${spend.limit} · Check spend on ${run.billing === "openrouter-key" ? "OpenRouter" : "your provider"}`}</RowText>
      </View>
    );
  }
  if (spend.unread) {
    return (
      <View style={styles.spend} accessibilityLabel="Spend" testID="bot-spend">
        <RowText style={styles.of} testID="bot-spend-unread">Can’t read today’s spend right now</RowText>
      </View>
    );
  }
  return (
    <View style={styles.spend} accessibilityLabel="Spend" testID="bot-spend">
      <View style={styles.amountRow}>
        <RowText style={styles.amount} testID="bot-spend-amount">
          {spend.spent}
        </RowText>
        <RowText style={styles.of} testID="bot-spend-of">
          {spend.of.replace(/, estimated$/, "")}
        </RowText>
        {!editable ? null : spend.raised ? (
          <RowText style={styles.ok} testID="bot-spend-raised">
            Raised for today
          </RowText>
        ) : (
          <TextLink label={busy ? "Raising…" : "Raise"} accessibilityLabel="Raise the limit for today" onPress={() => void raise()} disabled={busy} style={[styles.raise, compact && styles.raiseTouch, spend.paused && styles.hot]} testID="bot-spend-raise" />
        )}
      </View>
      <Meter pct={spend.pct} full={spend.atLimit} />
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
    </View>
  );
}

export interface BotLimitProps {
  run: RunSettings;
  now: RunNow;
  editable: boolean;
  onLimit: (dollars: number) => Promise<string | null>;
}

/** Its daily limit, which its person clicks to change, and the tokens behind today's spend: a row in Setup. */
export function BotLimit({ run, now, editable, onLimit }: BotLimitProps) {
  const styles = useThemedStyles(makeStyles);
  // On a phone it sits among the 44px run rows (Harness to Keys), so it takes their touch height (A-B4 follow-up).
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const spend = spendOf(run, now);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState(String(run.dailyLimit));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const amount = Number(typed.trim().replace(/^\$/, ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 5000) return setProblem("A daily limit is dollars, more than $0 and up to $5000.");
    setBusy(true);
    const why = await onLimit(amount);
    setBusy(false);
    setProblem(why);
    if (why === null) setEditing(false);
  };
  return (
    <View style={styles.limit}>
      {editing ? (
        <View style={styles.edit}>
          <View style={styles.limitRow}>
            <RowText>Daily limit $</RowText>
            <TextField label="Daily limit in dollars" labelHidden size="sm" containerStyle={styles.limitField} value={typed} onChangeText={setTyped} onSubmitEditing={() => void save()} inputMode="decimal" autoFocus accessibilityLabel="Daily limit in dollars" testID="bot-spend-limit-field" />
          </View>
          <EditFoot note="At the limit it pauses and mails you" busy={busy} onCancel={() => { setEditing(false); setTyped(String(run.dailyLimit)); setProblem(null); }} onSave={() => void save()} testID="bot-spend-limit" />
        </View>
      ) : (
        <View style={[styles.limitRow, compact && styles.touchRow]} testID="bot-spend-limit">
          <RowText label style={styles.grow}>Daily limit</RowText>
          {editable ? (
            <Pressable role="button" accessibilityLabel="Change the daily limit" onPress={() => { setTyped(String(run.dailyLimit)); setEditing(true); }} style={styles.limitPress} hitSlop={13} testID="bot-spend-limit-edit">
              <RowText style={styles.limitValue}>
                {spend.limit}
              </RowText>
            </Pressable>
          ) : (
            <RowText style={styles.ink}>
              {spend.limit}
            </RowText>
          )}
        </View>
      )}
      {editing && !serverFlash(run) ? (
        <Text variant="treeMeta" testID="bot-spend-tokens">
          {`Today: ${spend.tokens}${spend.of.endsWith(", estimated") ? " · estimated" : ""}`}
        </Text>
      ) : null}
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
    spend: { gap: space.x1 },
    limit: { gap: 2 },
    amountRow: { flexDirection: "row", alignItems: "baseline", gap: 6 },
    amount: { color: colors.text, fontWeight: "600" },
    of: { color: colors.text2, flexShrink: 1, minWidth: 0 },
    grow: { flexGrow: 1 },
    raise: { flexShrink: 0 },
    raiseTouch: { fontSize: touchType.ui, paddingVertical: 12, paddingRight: space.x3 },
    hot: { color: colors.warnText },
    ok: { color: colors.okText },
    ink: { color: colors.text },
    limitPress: {},
    limitValue: { color: colors.text },
    edit: { gap: space.x2, marginTop: 2 },
    limitRow: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 },
    touchRow: { minHeight: layout.minTouchTarget },
    limitField: { width: 72 },
    trail: { width: 12 },
    problem: { color: colors.critText },
  });
