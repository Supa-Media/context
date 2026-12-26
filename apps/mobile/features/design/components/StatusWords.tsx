import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { motion } from "../tokens/motion";
import { Icon } from "./Icon";
import type { IconName } from "./icons/names";
import { useSharedReducedMotion } from "./Reveal";
import { DrawOn } from "./sketch/DrawOn";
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

/** One tone's icon, drawn on when it has just replaced another's. */
export function StatusMark({ tone, size, drawsOn }: { tone: StatusTone; size: number; drawsOn: boolean }) {
  const colors = useColors();
  const name = ICON[tone];
  if (name === null) return null;
  const icon = <Icon name={name} size={size} color={statusColor(tone, colors)} />;
  if (!drawsOn) return icon;
  return (
    <View style={{ width: size, height: size }}>
      <DrawOn key={tone} plays ms={motion.crossMs} width={size} height={size}>
        {icon}
      </DrawOn>
    </View>
  );
}

/**
 * A status as it should be drawn while it changes: what it was, fading (120), then what it is, its mark drawn on and
 * its words fading in (UI guide, section 6). Words that change under the same tone (a count, a time) are not a change
 * of status and are drawn as they come.
 */
export function useStatusChange<T extends { tone: StatusTone; words?: ReactNode }>(now: T): { shown: T; changed: boolean; fade: Animated.Value } {
  const reduced = useSharedReducedMotion();
  const fade = useRef(new Animated.Value(1)).current;
  const last = useRef(now);
  const [drawn, setDrawn] = useState<{ tone: StatusTone; changed: boolean }>({ tone: now.tone, changed: false });
  const interrupted = useRef(false);
  // The same words under another tone are the same status, better known: a list's rows learn their folder's own
  // statuses after they are drawn.
  const same = now.words !== undefined && last.current.words === now.words;
  const leaving = !reduced && !same && drawn.tone !== now.tone;
  useEffect(() => {
    if (!leaving) last.current = now;
  });
  useEffect(() => {
    const ease = { easing: Easing.bezier(...motion.easeBezier), useNativeDriver: false };
    if (drawn.tone === now.tone) {
      // Changed back before it had gone: it comes back from wherever the fade had got to.
      if (interrupted.current) Animated.timing(fade, { toValue: 1, duration: reduced ? 0 : motion.quickMs, ...ease }).start();
      interrupted.current = false;
      return;
    }
    if (reduced || same) {
      fade.setValue(1);
      setDrawn({ tone: now.tone, changed: false });
      return;
    }
    // Stopping an animation stops whatever its value is doing, so a fade that has finished is never stopped: by then
    // the value belongs to the next one.
    let going = true;
    const out = Animated.timing(fade, { toValue: 0, duration: motion.quickMs, ...ease });
    out.start(({ finished }) => {
      if (!finished) return;
      going = false;
      interrupted.current = false;
      setDrawn({ tone: now.tone, changed: true });
      Animated.timing(fade, { toValue: 1, duration: motion.quickMs, ...ease }).start();
    });
    return () => {
      if (!going) return;
      out.stop();
      interrupted.current = true;
    };
  }, [drawn.tone, now.tone, same, reduced, fade]);
  return { shown: leaving ? last.current : now, changed: drawn.changed && !leaving && !reduced, fade };
}

/** The icon alone, for a status whose words are drawn by something else (a note's chips). */
export function StatusIcon({ tone, size = 16 }: { tone: StatusTone; size?: number }) {
  const { shown, changed, fade } = useStatusChange({ tone });
  if (ICON[shown.tone] === null) return null;
  return (
    <Animated.View style={{ opacity: fade }}>
      <StatusMark tone={shown.tone} size={size} drawsOn={changed} />
    </Animated.View>
  );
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
  const { shown, changed, fade } = useStatusChange({ tone, leading, words: children });
  const kind = shown.tone;
  return (
    <Animated.View style={[styles.box, { opacity: fade }, style]} {...(testID === undefined ? {} : { testID })}>
      {shown.leading ?? <StatusMark tone={kind} size={16} drawsOn={changed} />}
      <Text
        variant={variant}
        {...(numberOfLines === undefined ? {} : { numberOfLines })}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
        style={[styles.words, kind === "waiting" || kind === "blocked" ? styles.needs : kind === "yours" ? styles.yours : styles.rest, inRow, textStyle]}
      >
        {shown.words}
      </Text>
    </Animated.View>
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
