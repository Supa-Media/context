import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { FlowLabel } from "../../design/components/FlowPage";
import { TextLink } from "../../design/components/TextLink";
import { Text } from "../../design/components/Text";
import { useCopy } from "../../design/useCopy";
import { leading, radii, space } from "../../design/tokens";
import { pointerType as t } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";

/**
 * A-09 — Bootstrap from an AI you already talk to.
 *
 * Paste this prompt into the connected client and let it seed the context
 * with what it already knows about the person. Written so somebody who has
 * never used Context can hand it over and get a first pass back without
 * having to type any of their life themselves.
 *
 * The prompt itself lives in `agents.ts` (as `BOOTSTRAP_PROMPT`) with the
 * other product claims about client behaviour — the folder conventions and
 * the guardrails ("call orient, announce, be thorough, do not touch index.md") are
 * product claims, not this screen's copy, and were previously duplicated
 * across two files.
 */
export function BootstrapStep({
  prompt,
  onDone,
  onSkip,
}: {
  /**
   * The exact string handed to the person. Passed in rather than imported
   * here so the same screen can render a preview with mock text and the
   * live flow can render the pinned prompt from `agents.ts`. It also means
   * a future variant — say, a shorter prompt for a lightweight client —
   * can be tried without editing this file.
   */
  prompt: string;
  onDone: () => void;
  onSkip: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { label, copy } = useCopy(prompt);

  return (
    <View>
      <Text variant="rowSub" style={styles.lede}>
        You just gave one of your AI clients access to Context. It has no idea
        who you are yet — but the client you pasted this into does. Ask it to
        pass what it knows across.
      </Text>

      <FlowLabel>The bootstrap prompt</FlowLabel>
      <View style={styles.block}>
        <Text variant="code" style={styles.body} selectable>
          {prompt}
        </Text>
      </View>
      <View style={styles.actions}>
        <Button
          label={label === "Copy" ? "Copy the prompt" : label}
          kind="primary"
          size="lg"
          style={styles.fullWidth}
          onPress={copy}
          testID="welcome-bootstrap-copy"
        />
        <Text variant="foot" style={styles.hint}>
          Paste into Claude or ChatGPT. It will announce each note before
          writing — you approve or steer.
        </Text>
      </View>

      <FlowLabel>What lands in your context</FlowLabel>
      <View style={styles.list}>
        <BulletRow label="Areas" value="a short note about you: who you are and what you're working on now" />
        <BulletRow label="Projects" value="one note per active project: goal, state, decisions open" />
        <BulletRow label="Resources" value="reusable preferences, tools, conventions" />
      </View>

      <View style={styles.pageActions}>
        <Button label="Continue" kind="quiet" onPress={onDone} />
        <TextLink label="Skip — I'll write my own notes" tone="quiet" onPress={onSkip} />
      </View>
    </View>
  );
}

function BulletRow({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lede: {
      marginBottom: space.x3,
      lineHeight: leading(12.5, 1.7),
      color: colors.text2,
    },
    /** The copyable prompt: monospace in a hairline box, the one faint fill on the page. */
    block: {
      backgroundColor: colors.surface2,
      borderColor: colors.lineStrong,
      borderWidth: 1,
      borderRadius: radii.control,
      padding: space.x4,
    },
    body: { lineHeight: leading(12.5, 1.75), color: colors.text },
    actions: {
      marginTop: space.x3,
      gap: space.x2,
    },
    fullWidth: { alignSelf: "stretch" },
    hint: { color: colors.muted, lineHeight: leading(12.5, 1.6) },
    list: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.x3,
      paddingVertical: space.x3,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    rowLabel: {
      fontSize: t.meta,
      fontWeight: "600",
      color: colors.text,
      minWidth: 76,
    },
    rowValue: {
      fontSize: t.meta,
      color: colors.text2,
      lineHeight: leading(12.5, 1.6),
      flex: 1,
    },
    pageActions: {
      marginTop: space.x5,
      flexDirection: "row",
      alignItems: "center",
      gap: space.x4,
      flexWrap: "wrap",
    },
  });
