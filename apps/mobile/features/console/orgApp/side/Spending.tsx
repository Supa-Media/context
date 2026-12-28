/**
 * All of a workspace's bots' spend today, and the daily cap, in the org page's left list
 * (`projects/org-app/daily-cap-design.md`; context#2466). The cap is the `daily_total:` line in `bots/about.md`; only
 * an owner edits it, and the save goes through the console's own note write. The live office read carries today's
 * spend (`orgLive.js` `spending`), so the section updates without another read.
 */
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { SolidButton } from "../../../design/components/SolidButton";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, radii, space } from "../../../design/tokens";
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
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_CAP ? null : "A daily cap is dollars, more than $0 and up to $5000.";
}

export function Spending() {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const spending = ui.spending;
  if (spending === undefined || spending === null) return null;
  const unread = "unread" in spending;
  if (unread) {
    return (
      <>
        <SideHead>Spending</SideHead>
        <Text variant="rowSub" style={styles.note} testID="org-spending-unread">Can’t read today’s spend right now</Text>
      </>
    );
  }
  const total = spending.totalUsd;
  const paid = spending.paidUsd;
  const hasCap = total !== null;
  const pct = hasCap && total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : hasCap ? 100 : 0;
  const atCap = hasCap && paid >= total;
  const editable = ui.canChangeSpending === true && ui.saveSpending !== undefined;
  const begin = () => {
    setTyped(hasCap ? String(total) : "");
    setProblem(null);
    setEditing(true);
  };
  const save = async (dollars: number | null) => {
    if (ui.saveSpending === undefined) return;
    setBusy(true);
    const why = await ui.saveSpending(dollars);
    setBusy(false);
    if (why === null || why === undefined) {
      setEditing(false);
      setProblem(null);
    } else setProblem(why);
  };
  const submit = () => {
    const why = capProblem(typed);
    if (why !== null) return setProblem(why);
    void save(Number(typed.trim().replace(/^\$/, "")));
  };
  return (
    <>
      <SideHead>Spending</SideHead>
      <View style={styles.section} testID="org-spending">
        <View style={styles.amountRow}>
          <Text variant="rowSub" style={styles.muted}>All bots today</Text>
          <Text variant="rowSub" style={styles.amount} testID="org-spending-paid">
            {hasCap ? `${money(paid)} of ${money(total)}` : money(paid)}
          </Text>
        </View>
        {hasCap ? (
          <View style={styles.track} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Daily spend against cap" testID="org-spending-meter">
            <View style={[styles.fill, atCap && styles.fillFull, { width: `${pct}%` }]} />
          </View>
        ) : null}
        {atCap ? <Text variant="treeMeta" style={styles.warn} testID="org-spending-at-cap">Paused at daily cap</Text> : null}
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
            <Text variant="treeMeta" style={styles.muted}>All bots together. Takes effect on the next check.</Text>
            {problem === null ? null : (
              <Text variant="treeMeta" role="alert" style={styles.problem} testID="org-spending-problem">{problem}</Text>
            )}
            <View style={styles.actions}>
              {hasCap ? (
                <TextLink label="Remove cap" tone="quiet" disabled={busy} onPress={() => void save(null)} testID="org-spending-remove" />
              ) : <View />}
              <View style={styles.buttons}>
                <Button label="Cancel" kind="quiet" size="sm" disabled={busy} onPress={() => { setEditing(false); setProblem(null); }} testID="org-spending-cancel" />
                <SolidButton label={busy ? "Saving…" : "Save"} size="sm" disabled={busy} onPress={submit} testID="org-spending-save" />
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.capRow}>
            <Text variant="rowSub" style={styles.muted}>Daily cap</Text>
            {editable ? (
              <Pressable role="button" accessibilityLabel={hasCap ? `Change the daily cap, ${money(total)}` : "Set the daily cap"} onPress={begin} style={styles.capPress} hitSlop={8} testID="org-spending-edit-open">
                <Text variant="rowSub" style={styles.capValue}>{hasCap ? money(total) : "Set cap"}</Text>
                <TextLink label={hasCap ? "Edit" : "Set cap"} onPress={begin} testID="org-spending-edit-link" />
              </Pressable>
            ) : (
              <Text variant="rowSub" style={styles.capValue} testID="org-spending-cap">{hasCap ? money(total) : "No cap"}</Text>
            )}
          </View>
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
    capRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: layout.minTouchTarget, marginTop: space.x1 },
    capPress: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    capValue: { color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] },
    edit: { gap: space.x1, marginTop: space.x2 },
    fieldRow: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    field: { width: 84 },
    problem: { color: colors.critText },
    actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, marginTop: space.x1 },
    buttons: { flexDirection: "row", alignItems: "center", gap: space.x1 },
    note: { color: colors.frameMuted, paddingHorizontal: space.x2, paddingVertical: space.x2 },
  });
