/**
 * The bot panel's Helpers: each session the bot started for deep work, a sub-agent of it. People seldom need them (Dev,
 * 2026-12-21: "humans should barely ever need to interact with helpers and even bots, this is more on an optional
 * thing"), so they are one quiet line, "2 helpers working · Helpers", closed until pressed. Open, each helper is one
 * muted line, its task and status, the ended folded under the live. A press opens the helper's thread (`open`): its
 * chat, where a person can message it. Drawn only when the bot has had a helper; a bot that never has keeps the panel
 * it has today.
 */

import { useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { type StatusTone } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { layout, radii, space } from "../../../../design/tokens";
import { densityFor } from "../../../../app/frame";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { HealthTone } from "./botHealth";
import { endedLine, isLive, liveLine, statusWords, type Helper } from "./botHelpers";

/** A bot's health tone as the status words draw it: green underline on track, amber waiting, red highlighter blocked. */
export function healthTone(tone: HealthTone): StatusTone {
  return tone === "ok" ? "ok" : tone === "warn" ? "waiting" : tone === "crit" ? "blocked" : "quiet";
}

/** The phone layout, where each line is a full touch target (UI guide 5). */
const usePhone = () => densityFor(useWindowDimensions().width) === "compact";

export function BotHelpers({ helpers, now, open }: { helpers: readonly Helper[]; now: number; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const phone = usePhone();
  const [shown, setShown] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  if (helpers.length === 0) return null;
  const live = helpers.filter(isLive);
  const ended = helpers.filter((each) => !isLive(each));
  return (
    <View style={styles.section} testID="bot-panel-helpers">
      <Pressable
        onPress={() => setShown((was) => !was)}
        accessibilityRole="button"
        aria-expanded={shown}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.fold, phone && styles.touch, hovered && styles.hover]}
        testID="bot-panel-helpers-toggle"
      >
        <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
          {`${liveLine(helpers) ?? "None working now"} · Helpers`}
        </Text>
        <Icon name={shown ? "chevronDown" : "chevronRight"} size={12} />
      </Pressable>
      {shown ? live.map((helper) => <HelperRow key={helper.path} helper={helper} now={now} open={open} />) : null}
      {shown && ended.length > 0 ? (
        <Pressable
          onPress={() => setShowEnded((was) => !was)}
          accessibilityRole="button"
          aria-expanded={showEnded}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.fold, phone && styles.touch, hovered && styles.hover]}
          testID="bot-panel-helpers-ended"
        >
          <Text variant="treeMeta" style={styles.muted}>
            {endedLine(ended, now)}
          </Text>
          <Icon name={showEnded ? "chevronDown" : "chevronRight"} size={12} />
        </Pressable>
      ) : null}
      {shown && showEnded ? ended.map((helper) => <HelperRow key={helper.path} helper={helper} now={now} open={open} />) : null}
    </View>
  );
}

function HelperRow({ helper, now, open }: { helper: Helper; now: number; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const phone = usePhone();
  const status = statusWords(helper, now);
  return (
    <Pressable
      onPress={() => open(helper.path)}
      accessibilityRole="link"
      accessibilityLabel={`${helper.name} helper. ${helper.task}. ${status}.${helper.progress ? ` ${helper.progress}.` : ""} Open its thread`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, phone && styles.touch, hovered && styles.hover]}
      testID={`bot-panel-helper-${helper.path}`}
    >
      <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
        {`${helper.task} · ${status}`}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 0 },
    muted: { color: colors.muted, flexShrink: 1, minWidth: 0 },
    row: {
      justifyContent: "center",
      minHeight: 32,
      paddingHorizontal: space.x2,
      marginHorizontal: -space.x2,
      borderRadius: radii.sm,
    },
    touch: { minHeight: layout.minTouchTarget },
    hover: { backgroundColor: colors.chipFill },
    fold: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 32,
      paddingHorizontal: space.x2,
      marginHorizontal: -space.x2,
      borderRadius: radii.sm,
      alignSelf: "flex-start",
      maxWidth: "100%",
    },
  });
