import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { TextLink } from "../../design/components/TextLink";
import { StatusWords, type StatusTone } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { fonts, leading, space } from "../../design/tokens";
import { pointerType as t } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { DRY_RUN_LEDE } from "../dryRun";

/**
 * B1-02 — the dry-run report.
 *
 * The person handed us S3 credentials and pointed at a bucket. Before we
 * write a single byte we say what we saw: how many objects, whether it looks
 * empty, whether it looks like an Obsidian vault, whether a `.context`
 * manifest already exists (which means somebody has run this before). The
 * two buttons close the loop honestly — continue only if this is the bucket
 * you meant.
 */
export interface DryRunFinding {
  key: string;
  label: string;
  value: string;
  tone: "ok" | "warn" | "neutral";
}

export function DryRunStep({
  bucket,
  region,
  findings,
  looksReady,
  onContinue,
  onShowFolder,
  onBack,
}: {
  bucket: string;
  region: string;
  findings: readonly DryRunFinding[];
  looksReady: boolean;
  onContinue: () => void;
  /** Absent where there is nowhere to show one from. */
  onShowFolder?: () => void;
  /** Absent where going back would not undo anything. */
  onBack?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View>
      <Text variant="rowSub" style={styles.lede}>
        {DRY_RUN_LEDE}
      </Text>

      <View style={styles.verdict}>
        <StatusWords tone={looksReady ? "ok" : "waiting"}>
          {looksReady ? "Looks ready" : "Worth a second look"}
        </StatusWords>
      </View>

      <View style={styles.list}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Bucket</Text>
          <Text style={styles.addrValue}>{bucket}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Region</Text>
          <Text style={styles.addrValue}>{region}</Text>
        </View>
        {findings.map((finding) => (
          <View key={finding.key} style={styles.row}>
            <Text style={styles.rowLabel}>{finding.label}</Text>
            <View style={styles.rowValue}>
              <Text style={styles.rowValueText}>{finding.value}</Text>
              <StatusWords tone={toneWords(finding.tone)}>{toneLabel(finding.tone)}</StatusWords>
            </View>
          </View>
        ))}
      </View>

      <View style={styles.actions}>
        <Button
          label={looksReady ? "Looks right — continue →" : "Continue anyway →"}
          kind="primary"
          size="lg"
          style={styles.fullWidth}
          onPress={onContinue}
          testID="welcome-dryrun-continue"
        />
        {onShowFolder || onBack ? (
          <View style={styles.links}>
            {onShowFolder ? <TextLink label="Show me a folder" tone="quiet" onPress={onShowFolder} /> : null}
            {onBack ? <TextLink label="Back" tone="quiet" onPress={onBack} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function toneLabel(tone: "ok" | "warn" | "neutral"): string {
  switch (tone) {
    case "ok":
      return "OK";
    case "warn":
      return "Note";
    case "neutral":
      return "—";
  }
}

function toneWords(tone: "ok" | "warn" | "neutral"): StatusTone {
  switch (tone) {
    case "ok":
      return "ok";
    case "warn":
      return "waiting";
    case "neutral":
      return "quiet";
  }
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lede: {
      marginBottom: space.x3,
      lineHeight: leading(12.5, 1.7),
      color: colors.text2,
    },
    verdict: { marginBottom: space.x4 },
    list: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      minHeight: 44,
      paddingVertical: space.x3,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    rowLabel: {
      fontFamily: fonts.body,
      fontSize: t.meta,
      color: colors.muted,
      minWidth: 84,
    },
    addrValue: {
      fontFamily: fonts.mono,
      fontSize: t.ui,
      color: colors.text,
      flex: 1,
    },
    rowValue: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.x3,
    },
    rowValueText: {
      fontFamily: fonts.body,
      fontSize: t.meta,
      color: colors.text,
      fontWeight: "500",
      flex: 1,
    },
    actions: {
      marginTop: space.x5,
      gap: space.x4,
    },
    fullWidth: { alignSelf: "stretch" },
    links: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: space.x5,
      flexWrap: "wrap",
    },
  });
