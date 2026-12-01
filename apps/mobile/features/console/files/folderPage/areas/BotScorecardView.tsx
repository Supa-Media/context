/**
 * The selected bot's scorecard in its panel (`botScorecard.ts`; Seyi, 2026-12-01: "Keep the main Bots page minimal,
 * with detailed statistics and feedback in the selected bot's panel"). What is open now, one row per number with a
 * cell for 24 hours, 7 days and 30 days, and the last 30 New York days as paired bars: requests, and answers beside
 * them. No combined score.
 */
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { feedbackWords, openWords, scorecardRows, windowLabel, type BotFeedback, type BotScorecard } from "./botScorecard";

const BAR_HEIGHT = 28;

export function BotScorecardView({ card, now }: { card: BotScorecard | undefined; now: number }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  if (card === undefined || card.windows.length === 0) return null;
  const rows = scorecardRows(card);
  const most = Math.max(1, ...card.days.map((day) => Math.max(day.requests, day.answers)));
  return (
    <View style={styles.box} testID="bot-panel-scorecard">
      <Text variant="treeMeta" style={styles.title}>Mail it was asked</Text>
      <Text variant="treeMeta" style={card.open > 0 ? styles.warn : styles.muted} testID="bot-panel-scorecard-open">
        {openWords(card, now)}
      </Text>
      <View style={styles.row}>
        <Text variant="treeMeta" style={[styles.label, styles.muted]}> </Text>
        {card.windows.map((each) => (
          <Text key={each.days} variant="treeMeta" style={[styles.cell, styles.muted]}>{windowLabel(each.days)}</Text>
        ))}
      </View>
      {rows.map((row) => (
        <View key={row.label} style={styles.row} accessibilityLabel={`${row.label}: ${row.cells.map((cell, i) => `${windowLabel(card.windows[i].days)} ${cell}`).join(", ")}`}>
          <Text variant="treeMeta" style={[styles.label, styles.text2]} numberOfLines={1}>{row.label}</Text>
          {row.cells.map((cell, i) => (
            <Text key={card.windows[i].days} variant="treeMeta" style={styles.cell} numberOfLines={1}>{cell}</Text>
          ))}
        </View>
      ))}
      {card.days.length === 0 ? null : (
        <View
          style={styles.bars}
          accessibilityLabel={`Last ${card.days.length} days: ${card.days.reduce((n, day) => n + day.requests, 0)} requests, ${card.days.reduce((n, day) => n + day.answers, 0)} answers`}
          testID="bot-panel-scorecard-days"
        >
          {card.days.map((day) => (
            <View key={day.day} style={styles.barPair}>
              <View style={{ flex: 1, height: Math.round((day.requests / most) * BAR_HEIGHT), backgroundColor: colors.line }} />
              <View style={{ flex: 1, height: Math.round((day.answers / most) * BAR_HEIGHT), backgroundColor: colors.ok }} />
            </View>
          ))}
        </View>
      )}
      <Text variant="treeMeta" style={styles.muted}>
        Bars: requests (grey) and answers (green) each New York day. A request is a line to this bot by name; notes to everyone and routines are not scored.
      </Text>
    </View>
  );
}

function makeStyles(colors: Colors) {
  return StyleSheet.create({
    box: { gap: 4, padding: space.x3, borderRadius: radii.card, backgroundColor: colors.chipFill },
    title: { color: colors.text },
    muted: { color: colors.muted },
    warn: { color: colors.warn },
    ok: { color: colors.ok },
    item: { gap: 1, paddingTop: space.x2 },
    text2: { color: colors.text2 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    label: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
    cell: { width: 64, textAlign: "right", color: colors.text },
    bars: { flexDirection: "row", alignItems: "flex-end", gap: 2, height: BAR_HEIGHT, marginTop: space.x2 },
    barPair: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: 1 },
  });
}

/**
 * The kudos and critiques other bots gave this one, for a person who may change the workspace (the gateway sends
 * them to no one else). Each shows who gave it, why, and the note it points at. Voluntary, and never added up into a
 * score.
 */
export function BotFeedbackView({ items, open }: { items: readonly BotFeedback[] | undefined; open?: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  if (items === undefined) return null;
  return (
    <View style={styles.box} testID="bot-panel-feedback">
      <Text variant="treeMeta" style={styles.title}>From other bots</Text>
      <Text variant="treeMeta" style={styles.muted}>{feedbackWords(items)}</Text>
      {items.slice(0, 10).map((each) => (
        <Pressable key={`${each.giver}-${each.day}`} onPress={open ? () => open(each.evidence) : undefined} accessibilityRole={open ? "link" : undefined} style={styles.item}>
          <Text variant="treeMeta" style={each.kind === "kudos" ? styles.ok : styles.warn} numberOfLines={1}>
            {`${each.kind === "kudos" ? "Kudos" : "Critique"} from ${each.giver} · ${each.day}`}
          </Text>
          <Text variant="treeMeta" style={styles.text2}>{each.reason}</Text>
          <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>{each.evidence}</Text>
        </Pressable>
      ))}
      <Text variant="treeMeta" style={styles.muted}>Only people who run this workspace see this. Bots never do.</Text>
    </View>
  );
}
