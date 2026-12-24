import { createContext, useContext, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { Icon } from "./Icon";
import type { IconName } from "./icons/names";
import { Text, type TextVariant } from "./Text";

/**
 * How a status reads: a small drawn icon and plain words (Dev, 2026-12-24,
 * replacing the coloured pencil marks: "the highlight looks out of place but at
 * the same time the regular tex looks a bit bland"). Never a capsule, badge,
 * tinted tag or dot, and never the highlighter, which only ever means picked.
 *
 * - `ok`: it is so, it is finished (Done, Connected, Answering): a green tick in a ring.
 * - `track`: it is moving (On track, Working): a blue ring with a dot in it.
 * - `waiting`: an amber clock; the words say on whom ("Waiting on Lin").
 * - `blocked` (or failed): red, a ring with an "i" in it, kept rare.
 * - `done`: `ok`'s tick; the name for a thing that is over.
 * - `quiet`: a fact that is not a state (a count, a kind): words alone.
 * - `yours`: "here, yours" in blue words alone.
 *
 * Only what needs somebody (waiting, blocked) is in ink; the rest is muted. The
 * words say why ("Blocked: no crane quote", never a bare "In progress" or "To do").
 */
export type StatusTone = "ok" | "track" | "waiting" | "blocked" | "done" | "quiet" | "yours";

const ICON: Record<StatusTone, IconName | null> = {
  ok: "checkCircle",
  track: "touch",
  waiting: "clock",
  blocked: "info",
  done: "checkCircle",
  quiet: null,
  yours: null,
};

/** The icon a tone draws, or none. */
export const statusIcon = (tone: StatusTone): IconName | null => ICON[tone];

export function statusColor(tone: StatusTone, colors: Colors): string {
  if (tone === "ok" || tone === "done") return colors.ok;
  if (tone === "waiting") return colors.statusWarn;
  return tone === "blocked" ? colors.crit : colors.accent;
}

/** The icon alone, for a status whose words are drawn by something else (a note's chips). */
export function StatusIcon({ tone, size = 16 }: { tone: StatusTone; size?: number }) {
  const colors = useColors();
  const name = ICON[tone];
  return name === null ? null : <Icon name={name} size={size} color={statusColor(tone, colors)} />;
}

/** The size a list row draws its quiet words at, so a status in it is the size of the fact beside it. Set by `ListRow`. */
export const StatusSizeContext = createContext<{ fontSize: number; lineHeight: number } | null>(null);

export function StatusWords({
  tone,
  children,
  variant = "meta",
  leading,
  numberOfLines,
  style,
  textStyle,
  testID,
  accessibilityLabel,
}: {
  tone: StatusTone;
  children: ReactNode;
  variant?: TextVariant;
  /** An icon that says more than the tone's own (a cloud on its way up), drawn instead of it. */
  leading?: ReactNode;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const inRow = useContext(StatusSizeContext);
  return (
    <View style={[styles.box, style]} {...(testID === undefined ? {} : { testID })}>
      {leading ?? <StatusIcon tone={tone} />}
      <Text
        variant={variant}
        {...(numberOfLines === undefined ? {} : { numberOfLines })}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
        style={[styles.words, tone === "waiting" || tone === "blocked" ? styles.needs : tone === "yours" ? styles.yours : styles.rest, inRow, textStyle]}
      >
        {children}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", maxWidth: "100%", gap: 6 },
    words: { flexShrink: 1, fontWeight: "400" },
    needs: { color: colors.text },
    rest: { color: colors.muted },
    yours: { color: colors.accentText },
  });

/** The five tones the retired Pill and Dot took, onto the status words. */
export type LegacyTone = "ok" | "warn" | "crit" | "neutral" | "accent";

const FROM_LEGACY: Record<LegacyTone, StatusTone> = {
  ok: "ok",
  warn: "waiting",
  crit: "blocked",
  neutral: "quiet",
  accent: "yours",
};

/** A data tone written for the retired Pill or Dot, as status words' tone. */
export const statusToneOf = (tone: LegacyTone): StatusTone => FROM_LEGACY[tone];

/** The tone names data modules still compute (the retired Pill's and Dot's): read through `statusToneOf`. */
export type PillTone = LegacyTone;
export type DotTone = LegacyTone;
