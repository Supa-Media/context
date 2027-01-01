/**
 * All of a workspace's bots' spend today, and the daily cap, in the org page's left list
 * (`projects/org-app/daily-cap-design.md`; context#2466). The cap is the `daily_total:` line in `bots/about.md`; only
 * an owner edits it, and the save goes through the console's own note write. The live office read carries today's
 * spend (`orgLive.js` `spending`), so the section updates without another read.
 *
 * Every state is drawn, not assumed: no cap, a cap with money left, cap reached (bots pause at the next run until
 * midnight ET), invalid input, saving, a failed save, confirming Remove cap, and a non-owner's read-only view.
 */
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { PressRow } from "../../../../design/components/PressRow";
import { SolidButton } from "../../../../design/components/SolidButton";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout, radii, space } from "../../../../design/tokens";
import { useOrg } from "../orgUi";
import { SideHead } from "./SideRow";

const MAX_CAP = 5000;

export function money(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `$${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)}`;
}

/** What an entered cap says, or null when it is a dollar amount in range. */
export function capProblem(typed: string): string | null {
  const amount = Number(typed.trim().replace(/^\$/, ""));
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_CAP ? null : "Enter dollars, more than $0 and up to $5,000.";
}

export function Spending() {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const spending = ui.spending;
  if (spending === undefined || spending === null) return null;
  const unread = "unread" in spending;
  if (unread) {
    return (
      <>
        <SideHead>Spending · all bots</SideHead>
        <Text variant="rowSub" style={styles.note} testID="org-spending-unread">Can’t read today’s spend right now</Text>
      </>
    );
  }
  const total = spending.totalUsd;
  const paid = spending.paidUsd;
  const hasCap = total !== null;
  const pct = hasCap && total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : hasCap ? 100 : 0;
  const atCap = hasCap && paid >= total;
  const left = hasCap ? Math.max(0, total - paid) : 0;
  const editable = ui.canChangeSpending === true && ui.saveSpending !== undefined;
  const begin = () => {
    setTyped(hasCap ? String(total) : "");
    setProblem(null);
    setConfirmRemove(false);
    setEditing(true);
  };
  const stopEditing = () => {
    setEditing(false);
    setProblem(null);
    setConfirmRemove(false);
  };
  const save = async (dollars: number | null) => {
    if (ui.saveSpending === undefined) return;
    setBusy(true);
    const why = await ui.saveSpending(dollars);
    setBusy(false);
    if (why === null || why === undefined) stopEditing();
    else setProblem(why);
  };
  const submit = () => {
    const why = capProblem(typed);
    if (why !== null) return setProblem(why);
    void save(Number(typed.trim().replace(/^\$/, "")));
  };
  return (
    <>
      <SideHead>Spending · all bots</SideHead>
      <View style={styles.section} testID="org-spending">
        <View style={styles.amountRow}>
          <Text variant="rowSub" style={styles.muted}>Today</Text>
          <Text variant="rowSub" style={styles.amount} testID="org-spending-paid">
            {hasCap ? `${money(paid)} of ${money(total)}` : money(paid)}
          </Text>
        </View>
        {hasCap ? (
          <View style={styles.track} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Daily spend against cap" testID="org-spending-meter">
            <View style={[styles.fill, atCap && styles.fillFull, { width: `${pct}%` }]} />
          </View>
        ) : null}
        {atCap ? (
          <Text variant="treeMeta" style={styles.warn} testID="org-spending-at-cap">Cap reached — bots paused</Text>
        ) : hasCap ? (
          <Text variant="treeMeta" style={styles.muted} testID="org-spending-left">{money(left)} left today</Text>
        ) : null}
        {editing ? (
          <View style={styles.edit} testID="org-spending-edit">
            <View style={styles.fieldRow}>
              <Text variant="rowSub" style={styles.muted}>Daily cap $</Text>
              <TextField
                label="Daily cap in dollars"
                labelHidden
                size="sm"
                containerStyle={styles.field}
                value={typed}
                onChangeText={setTyped}
                onSubmitEditing={submit}
                inputMode="decimal"
                autoFocus
                accessibilityLabel="Daily cap in dollars"
                testID="org-spending-field"
              />
            </View>
            <Text variant="treeMeta" style={styles.hint}>
              Dollars, more than $0 and up to $5,000. New runs stop at the cap; resets at midnight ET.
            </Text>
            {problem === null ? null : (
              <Text variant="treeMeta" role="alert" style={styles.problem} testID="org-spending-problem">{problem}</Text>
            )}
            {confirmRemove ? (
              <View style={styles.confirm} testID="org-spending-remove-confirm">
                <Text variant="treeMeta" style={styles.muted}>
                  Remove the cap? Bots can then spend with no daily limit.
                </Text>
                <View style={styles.buttons}>
                  <Button label="Keep cap" kind="quiet" size="sm" disabled={busy} onPress={() => setConfirmRemove(false)} testID="org-spending-keep" />
                  <Button label="Remove cap" kind="quiet" tone="danger" size="sm" disabled={busy} onPress={() => void save(null)} testID="org-spending-remove-yes" />
                </View>
              </View>
            ) : (
              <View style={styles.actions}>
                {hasCap ? (
                  <Button label="Remove cap" kind="quiet" tone="danger" size="sm" disabled={busy} onPress={() => setConfirmRemove(true)} testID="org-spending-remove" />
                ) : <View />}
                <View style={styles.buttons}>
                  <Button label="Cancel" kind="quiet" size="sm" disabled={busy} onPress={stopEditing} testID="org-spending-cancel" />
                  <SolidButton label={busy ? "Saving…" : "Save"} size="sm" disabled={busy || typed.trim() === ""} onPress={submit} testID="org-spending-save" />
                </View>
              </View>
            )}
          </View>
        ) : editable ? (
          <PressRow
            onPress={begin}
            accessibilityLabel={hasCap ? `Daily cap, ${money(total)}. Change the cap` : "Daily cap, none. Set the cap"}
            style={styles.capRow}
            testID="org-spending-edit-open"
          >
            <Text variant="rowSub" style={styles.muted}>Daily cap</Text>
            <Text variant="rowSub" style={styles.capValue}>
              {hasCap ? <>{money(total)} <Text variant="rowSub" style={styles.editWord}>Edit</Text></> : <Text variant="rowSub" style={styles.editWord}>Set cap</Text>}
            </Text>
          </PressRow>
        ) : (
          <View style={styles.capRow}>
            <Text variant="rowSub" style={styles.muted}>Daily cap</Text>
            <Text variant="rowSub" style={styles.capValue} testID="org-spending-cap">{hasCap ? money(total) : "No cap"}</Text>
          </View>
        )}
        {editing ? null : (
          <Text variant="treeMeta" style={styles.hint} testID="org-spending-hint">
            {hasCap ? "New runs stop at the cap. Resets at midnight ET." : "No daily limit on what all bots spend."}
          </Text>
        )}
      </View>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { paddingHorizontal: space.x2, paddingTop: space.x1, paddingBottom: space.x2 },
    amountRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.x2 },
    muted: { color: colors.frameMuted },
    amount: { color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] },
    track: { height: 4, borderRadius: radii.pill, backgroundColor: colors.chipFill, overflow: "hidden", marginTop: space.x1 },
    fill: { height: "100%", borderRadius: radii.pill, backgroundColor: colors.ok },
    fillFull: { backgroundColor: colors.warn },
    warn: { color: colors.warnText, marginTop: space.x1 },
    hint: { color: colors.frameMuted, marginTop: space.x1 },
    capRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: layout.minTouchTarget, marginTop: space.x1 },
    capValue: { color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] },
    editWord: { color: colors.accent, fontWeight: "500" },
    edit: { gap: space.x1, marginTop: space.x2 },
    fieldRow: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    field: { width: 84 },
    problem: { color: colors.critText },
    actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, marginTop: space.x1 },
    confirm: { gap: space.x1, marginTop: space.x1 },
    buttons: { flexDirection: "row", alignItems: "center", gap: space.x1 },
    note: { color: colors.frameMuted, paddingHorizontal: space.x2, paddingVertical: space.x2 },
  });
