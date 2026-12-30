import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { densityFor } from "../../app/frame";
import { fonts, leading, space, typeFor } from "../tokens";
import { useReducedMotion } from "../useReducedMotion";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { Button } from "./Button";
import { HashLoader } from "./HashLoader";
import { Icon } from "./Icon";
import type { IconName } from "./icons/names";
import { Text } from "./Text";

/** The drawing over the words. */
const MARK = 40;

export interface EmptyStateAction {
  label: string;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
}

/**
 * An empty, not-found or failed page: a centred column with one drawing in
 * Context blue (the feature's own icon, or the # where a page has none), a short
 * title in the reading face, one muted line only when it is needed to act, and
 * one outline button only where there is a next step (Dev, 2026-12-24).
 * No card, no tinted box, no capitals, no emoji (guide section 7).
 *
 * `children` sits under the action for what a page lists beside the message
 * (similar notes, the other ways out). It is content, not chrome.
 */
export function EmptyState({
  icon,
  busy = false,
  headline,
  level = 2,
  detail,
  action,
  second,
  children,
  testID,
}: {
  /** What the page is about. Left out, the #. */
  icon?: IconName;
  /** Something is being made here and is not ready: the # writes itself. Only with no `icon`. */
  busy?: boolean;
  /** A few words. */
  headline: string;
  /** The heading level a screen reader announces: 1 where this is the whole page. */
  level?: 1 | 2;
  /** One muted line, only when it helps the person act: words, or words with a `Text` among them. */
  detail?: ReactNode;
  /** The one next step, as an outline button. */
  action?: EmptyStateAction;
  /** Where there are two ways on, the other one, beside the first and the same size. */
  second?: EmptyStateAction;
  children?: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const reduced = useReducedMotion();
  const density = densityFor(useWindowDimensions().width);
  const type = typeFor(density);
  return (
    <View style={styles.column} testID={testID}>
      <View aria-hidden>{icon === undefined ? <HashLoader size={MARK} still={!busy || reduced} /> : <Icon name={icon} size={MARK} color={colors.accent} />}</View>
      <Text role="heading" aria-level={level} style={[styles.headline, { fontSize: type.h3, lineHeight: leading(type.h3, 1.3) }]}>
        {headline}
      </Text>
      {detail === undefined ? null : (
        <View style={styles.detail}>
          {typeof detail === "string" || Array.isArray(detail) ? (
            <Text variant="paneSub" style={[styles.muted, { fontSize: type.ui, lineHeight: leading(type.ui, 1.5) }]}>
              {detail}
            </Text>
          ) : (
            detail
          )}
        </View>
      )}
      {action === undefined ? null : (
        <View style={styles.action}>
          {[action, ...(second === undefined ? [] : [second])].map((one) => (
            <Button
              key={one.label}
              label={one.label}
              kind="quiet"
              size={density === "compact" ? "lg" : "md"}
              onPress={one.onPress}
              accessibilityLabel={one.accessibilityLabel}
              testID={one.testID}
            />
          ))}
        </View>
      )}
      {children === undefined ? null : <View style={styles.below}>{children}</View>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { alignItems: "center", alignSelf: "stretch", paddingVertical: space.x6, paddingHorizontal: space.x4, gap: space.x2 },
    // Held to the column, so a long name with no spaces breaks instead of running off a phone.
    headline: { maxWidth: "100%", fontFamily: fonts.reading, fontWeight: "600", color: colors.text, textAlign: "center", marginTop: space.x2 },
    // `width` and not `alignSelf: "stretch"`: a stretched box that stops at its
    // `maxWidth` stays at the left edge, so on a wide page the line sat off to
    // the left of the mark it belongs under.
    detail: { width: "100%", maxWidth: 420, alignItems: "center" },
    // Balanced, so a line of two never leaves one word on the second. Web only, and not in React Native's types.
    muted: { color: colors.muted, textAlign: "center", ...({ textWrap: "balance" } as object) },
    action: { marginTop: space.x3, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.x2 },
    below: { alignSelf: "stretch", marginTop: space.x4 },
  });
