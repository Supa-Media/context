/**
 * The Owed tab's list (SUPA-226, the unified inbox): what you owe, then what your team owes, most urgent first. Each
 * row is the note the ask is in, whose it is and where it came from, and its state in plain words with a pencil mark
 * (UI guide, sections 2 and 7: never a pill). A row opens its thread in Agent Mail, or its note at the thread for a
 * comment or a review. "On it" marks one of yours as being worked on (`project_authority` `claim`): nothing is answered
 * and nobody is woken, and it lapses after two idle hours.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { Button } from "../../../design/components/Button";
import { StatusWords } from "../../../design/components/StatusWords";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { makeStyles as makePageStyles } from "./mailPageStyles";
import { owedGroups, owedHandledLine, owedStatus, owedTitle, owedWhere, spanLabel, type OwedItem } from "./owedInbox";
import type { OwedState } from "./useOwed";

export function OwedList({
  state,
  selected,
  onOpen,
  onClaim,
  now = Date.now(),
}: {
  state: OwedState;
  selected: string | null;
  onOpen: (item: OwedItem) => void;
  onClaim: (id: string) => Promise<string | null>;
  now?: number;
}) {
  const styles = useThemedStyles(makePageStyles);
  if (state.status !== "ready")
    return (
      <View style={styles.list} testID="owed-list">
        <Text variant="treeMeta" style={styles.muted}>
          {state.status === "loading" ? "Gathering what's owed…" : "Nothing owed can be read here yet."}
        </Text>
      </View>
    );
  const groups = owedGroups(state.owed);
  return (
    <View style={styles.list} testID="owed-list">
      {groups.length === 0 ? (
        <Text variant="treeMeta" style={styles.muted} testID="owed-empty">
          Nothing owed.
        </Text>
      ) : null}
      {groups.map((group) => (
        <View key={group.key} style={styles.group} testID={`owed-group-${group.key}`}>
          <Text variant="eyebrow" style={styles.groupTitle}>
            {`${group.title} · ${group.items.length}`}
          </Text>
          {group.items.map((item) => (
            <OwedRow key={item.id} item={item} selected={selected === item.id} now={now} onPress={() => onOpen(item)} onClaim={onClaim} />
          ))}
        </View>
      ))}
      {state.owed.more ? (
        <Text variant="treeMeta" style={styles.muted}>
          The oldest 200 are shown.
        </Text>
      ) : null}
    </View>
  );
}

function OwedRow({ item, selected, now, onPress, onClaim }: { item: OwedItem; selected: boolean; now: number; onPress: () => void; onClaim: (id: string) => Promise<string | null> }) {
  const styles = useThemedStyles(makePageStyles);
  const own = useThemedStyles(makeStyles);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const status = owedStatus(item, now);
  const handled = owedHandledLine(item);
  const claim = async () => {
    setBusy(true);
    setProblem(null);
    const failed = await onClaim(item.id);
    setBusy(false);
    setProblem(failed);
  };
  return (
    <View style={[styles.row, own.row, selected && styles.rowOn]} testID={`owed-row-${item.id}`}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${owedTitle(item)}, ${owedWhere(item)}, ${status.words}`}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [own.open, hovered && styles.rowOn]}
        testID={`owed-open-${item.id}`}
      >
        <View style={styles.rowTop}>
          <Text variant="tree" numberOfLines={1} style={[styles.name, styles.grow]}>
            {owedTitle(item)}
          </Text>
          <Text variant="treeMeta" style={[styles.muted, styles.keep]}>
            {spanLabel(now - item.openedAt)}
          </Text>
        </View>
        <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
          {owedWhere(item)}
        </Text>
        <StatusWords tone={status.tone} numberOfLines={1} testID={`owed-state-${item.id}`}>
          {status.words}
        </StatusWords>
        {handled !== null ? (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
            {handled}
          </Text>
        ) : null}
        {problem !== null ? (
          <Text variant="treeMeta" style={own.problem}>
            {problem}
          </Text>
        ) : null}
      </Pressable>
      {item.mayClaim ? (
        <View style={own.action}>
          <Button label={busy ? "Saving…" : "On it"} kind="quiet" size="sm" disabled={busy} onPress={() => void claim()} testID={`owed-claim-${item.id}`} />
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { alignItems: "flex-start", paddingHorizontal: 0 },
    open: { flex: 1, minWidth: 0, gap: 2, paddingHorizontal: 6, borderRadius: radii.sm },
    action: { paddingTop: 2, paddingRight: space.x1 },
    problem: { color: colors.critText },
  });
