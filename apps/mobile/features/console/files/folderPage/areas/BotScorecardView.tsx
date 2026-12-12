/**
 * The selected bot's scorecard in its panel: option D, picked by Dev on 2026-12-01 ("I like D, but give it a day week
 * month button, and start on day"). One number leads, its typical (median) time to answer; one line under it says how
 * many asks it answered and how many wait; everything else opens on tap. A Day / Week / Month switch, Day first, sets
 * the period for the numbers and for the kudos and critiques below, which stay two separate counts.
 *
 * Every number is still counted by the gateway (`botScorecard.ts`); this only chooses what shows. No combined score.
 */
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { detailRows, feedbackCounts, feedbackIn, headline, SCORECARD_PERIODS, type BotFeedback, type BotScorecard, type ScorecardPeriod } from "./botScorecard";

/** Kudos and critiques listed under the counts; the rest are counted, not listed. */
const FEEDBACK_LISTED = 5;

export function BotScorecardView({
  card,
  feedback,
  now,
  open,
}: {
  card: BotScorecard | undefined;
  feedback: readonly BotFeedback[] | undefined;
  now: number;
  open?: (path: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [period, setPeriod] = useState<ScorecardPeriod>("day");
  const [details, setDetails] = useState(false);
  if (card === undefined && feedback === undefined) return null;
  return (
    <>
      <View style={styles.box} testID="bot-panel-scorecard">
        <View style={styles.switch} accessibilityRole="tablist" testID="bot-panel-period">
          {SCORECARD_PERIODS.map((each) => (
            <Pressable
              key={each.id}
              onPress={() => setPeriod(each.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: period === each.id }}
              style={styles.segment}
              testID={`bot-panel-period-${each.id}`}
            >
              <Text variant="treeMeta" style={period === each.id ? styles.segmentWordOn : styles.muted}>
                {each.label}
              </Text>
            </Pressable>
          ))}
        </View>
        {card === undefined ? null : <Lead card={card} period={period} now={now} details={details} onToggle={() => setDetails(!details)} />}
      </View>
      {feedback === undefined ? null : <FeedbackCard items={feedbackIn(feedback, period, now)} period={period} open={open} />}
    </>
  );
}

function Lead({ card, period, now, details, onToggle }: { card: BotScorecard; period: ScorecardPeriod; now: number; details: boolean; onToggle: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const lead = headline(card, period);
  const rows = detailRows(card, period, now);
  return (
    <>
      <View style={styles.lead} accessibilityLabel={`Typical reply ${lead.typical}. ${lead.line}`}>
        <Text variant="statValue" style={styles.big} testID="bot-panel-typical">
          {lead.typical}
        </Text>
        <Text variant="treeMeta" style={styles.text2}>
          typical reply
        </Text>
      </View>
      <Text variant="treeMeta" style={card.open > 0 ? styles.warn : styles.text2} testID="bot-panel-answered">
        {lead.line}
      </Text>
      {rows.length === 0 ? null : (
        <Pressable onPress={onToggle} accessibilityRole="button" style={styles.more} testID="bot-panel-details-toggle">
          <Text variant="treeMeta" style={styles.text}>
            {details ? "Hide details" : "Show all numbers"}
          </Text>
        </Pressable>
      )}
      {details
        ? rows.map((row) => (
            <View key={row.label} style={styles.row} testID="bot-panel-detail">
              <Text variant="treeMeta" style={[styles.label, styles.muted]} numberOfLines={1}>
                {row.label}
              </Text>
              <Text variant="treeMeta" style={styles.text}>
                {row.value}
              </Text>
            </View>
          ))
        : null}
    </>
  );
}

/**
 * The kudos and critiques other bots gave this one in the period, for a person who may change the workspace (the
 * gateway sends them to no one else): two counts, then the newest few with who gave it, why and the note it points at.
 */
function FeedbackCard({ items, period, open }: { items: readonly BotFeedback[]; period: ScorecardPeriod; open?: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const { kudos, critiques } = feedbackCounts(items);
  const span = period === "day" ? "Last 24 hours" : period === "week" ? "Last 7 days" : "Last 30 days";
  return (
    <View style={styles.box} testID="bot-panel-feedback">
      <View style={styles.row}>
        <Text variant="treeMeta" style={[styles.label, styles.text]}>
          From other bots
        </Text>
        <Text variant="treeMeta" style={styles.muted}>
          {span}
        </Text>
      </View>
      <View
        style={styles.counts}
        testID="bot-panel-feedback-counts"
        accessibilityLabel={`${kudos} kudos, ${critiques} ${critiques === 1 ? "critique" : "critiques"}`}
      >
        <Text variant="treeMeta" style={styles.ok}>{`${kudos} kudos`}</Text>
        <Text variant="treeMeta" style={styles.warn}>{`${critiques} ${critiques === 1 ? "critique" : "critiques"}`}</Text>
      </View>
      {items.slice(0, FEEDBACK_LISTED).map((each) => (
        <Pressable
          key={`${each.giver}-${each.day}`}
          onPress={open ? () => open(each.evidence) : undefined}
          accessibilityRole={open ? "link" : undefined}
          style={styles.item}
        >
          <Text variant="treeMeta" style={each.kind === "kudos" ? styles.ok : styles.warn} numberOfLines={1}>
            {`${each.kind === "kudos" ? "Kudos" : "Critique"} from ${each.giver} · ${each.day}`}
          </Text>
          <Text variant="treeMeta" style={styles.text2}>
            {each.reason}
          </Text>
          <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
            {each.evidence}
          </Text>
        </Pressable>
      ))}
      <Text variant="treeMeta" style={styles.muted}>
        Only people who run this workspace see this. Bots never do.
      </Text>
    </View>
  );
}

function makeStyles(colors: Colors) {
  return StyleSheet.create({
    // Groups are separated by hairlines, not boxes.
    box: { gap: space.x2, paddingVertical: space.x3, borderBottomWidth: 1, borderBottomColor: colors.line },
    // Day / Week / Month as plain words: the chosen one in text colour at 600, the rest muted.
    switch: { flexDirection: "row", alignSelf: "flex-start", gap: space.x3 },
    segment: { minHeight: 28, justifyContent: "center" },
    segmentWordOn: { color: colors.text, fontWeight: "600" },
    lead: { flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    big: { color: colors.text },
    more: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
    counts: { flexDirection: "row", gap: space.x3 },
    item: { gap: 1, paddingTop: space.x2 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    label: { flexGrow: 1, flexShrink: 1 },
    text: { color: colors.text },
    text2: { color: colors.text2 },
    muted: { color: colors.muted },
    warn: { color: colors.warn },
    ok: { color: colors.ok },
  });
}
