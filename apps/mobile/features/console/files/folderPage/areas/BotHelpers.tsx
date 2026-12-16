/**
 * The bot panel's Helpers: each session the bot started for deep work, as a sub-agent of it, shown as its bot ("Grok
 * Bot", its own picture), its task saying which. Live ones (working, waiting on an answer) are rows; ones that ended fold into one quiet line that opens them,
 * greyed. A press opens the helper's own note: its Progress checklist and its mail with the bot. Drawn only when the
 * bot has had a helper; a bot that never has keeps the panel it has today.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { StatusWords, type StatusTone } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { OwnerFace, type Face } from "../Glyphs";
import { HelperFace } from "../../../faces/HelperFace";
import type { HealthTone } from "./botHealth";
import { endedLine, isLive, statusWords, type Helper } from "./botHelpers";

/** A bot's face: its own picture where it has one, else a neutral face (a 24 circle and the person icon), never a letter. */
export function BotFace({ face, size = 24 }: { face: Face; size?: number }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const isBot = face.kind === "bot" || face.kind === "agent";
  const pictured = (face.kind === "bot" && face.src !== null) || (face.kind === "agent" && face.picture !== undefined);
  if (!isBot || pictured) return <OwnerFace face={face} size={size} />;
  return (
    <View style={[styles.neutral, { width: size, height: size, borderRadius: size / 2 }]} testID="bot-face-neutral" aria-hidden>
      <Icon name="person" size={Math.round(size * 0.6)} color={colors.muted} />
    </View>
  );
}

/** A bot's health tone as the status words draw it: green underline on track, amber waiting, red highlighter blocked. */
export function healthTone(tone: HealthTone): StatusTone {
  return tone === "ok" ? "ok" : tone === "warn" ? "waiting" : tone === "crit" ? "blocked" : "quiet";
}

/** A helper's status as the status words draw it. */
export function helperTone(helper: Helper): StatusTone {
  return helper.status === "working" ? "ok" : helper.status === "waiting" ? "waiting" : "done";
}

export function BotHelpers({ helpers, botFace, now, open }: { helpers: readonly Helper[]; botFace: Face; now: number; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [showEnded, setShowEnded] = useState(false);
  if (helpers.length === 0) return null;
  const live = helpers.filter(isLive);
  const ended = helpers.filter((each) => !isLive(each));
  return (
    <View style={styles.section} testID="bot-panel-helpers">
      <Text variant="eyebrow" style={styles.title}>
        Helpers
      </Text>
      {live.length === 0 ? (
        <Text variant="treeMeta" style={styles.muted}>
          None working now.
        </Text>
      ) : null}
      {live.map((helper) => (
        <HelperRow key={helper.path} helper={helper} botFace={botFace} now={now} open={open} />
      ))}
      {ended.length === 0 ? null : (
        <Pressable
          onPress={() => setShowEnded((was) => !was)}
          accessibilityRole="button"
          aria-expanded={showEnded}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.fold, hovered && styles.hover]}
          testID="bot-panel-helpers-ended"
        >
          <Text variant="treeMeta" style={styles.muted}>
            {endedLine(ended, now)}
          </Text>
          <Icon name={showEnded ? "chevronDown" : "chevronRight"} size={11} color={colors.muted} />
        </Pressable>
      )}
      {showEnded ? ended.map((helper) => <HelperRow key={helper.path} helper={helper} botFace={botFace} now={now} open={open} />) : null}
    </View>
  );
}

function HelperRow({ helper, botFace, now, open }: { helper: Helper; botFace: Face; now: number; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const live = isLive(helper);
  const status = statusWords(helper, now);
  return (
    <Pressable
      onPress={() => open(helper.path)}
      accessibilityRole="link"
      accessibilityLabel={`${helper.name}. ${helper.task}. ${status}.${helper.progress ? ` ${helper.progress}.` : ""} Open its note`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, hovered && styles.hover]}
      testID={`bot-panel-helper-${helper.path}`}
    >
      <View style={styles.face}>
        <HelperFace helper={helper.helper} via={botFace} size={28} dim={!live} />
      </View>
      <View style={styles.text}>
        <View style={styles.nameLine}>
          <Text variant="tree" numberOfLines={1} style={[styles.name, !live && styles.muted]}>
            {helper.name}
          </Text>
          {helper.usage === null ? null : <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>{`${helper.usage}% of its week`}</Text>}
        </View>
        <Text variant="tree" numberOfLines={1} style={live ? styles.task : styles.muted}>
          {helper.task}
        </Text>
        <View style={styles.statusLine}>
          <StatusWords tone={helperTone(helper)} variant="treeMeta" numberOfLines={1}>
            {status}
          </StatusWords>
          {helper.progress === null ? null : (
            <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
              {` · ${helper.progress}`}
            </Text>
          )}
        </View>
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 2 },
    title: { marginBottom: space.x1 },
    muted: { color: colors.muted },
    neutral: { alignItems: "center", justifyContent: "center", backgroundColor: colors.surface3, borderWidth: 1, borderColor: colors.lineStrong },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.x3,
      paddingVertical: space.x2,
      paddingHorizontal: space.x2,
      marginHorizontal: -space.x2,
      borderRadius: radii.sm,
    },
    hover: { backgroundColor: colors.chipFill },
    face: { paddingTop: 2 },
    text: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 1 },
    nameLine: { flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    name: { fontWeight: "600", flexShrink: 1, minWidth: 0, flexGrow: 1 },
    task: { color: colors.text },
    statusLine: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 2, marginTop: 1 },
    fold: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 28,
      paddingHorizontal: space.x2,
      marginHorizontal: -space.x2,
      borderRadius: radii.sm,
      alignSelf: "flex-start",
    },
  });
