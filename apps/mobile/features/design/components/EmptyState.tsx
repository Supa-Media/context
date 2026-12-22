import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";
import { space } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { Button } from "./Button";
import { Text } from "./Text";

/** The # mark's box: 44 square, as the mock draws it. */
const MARK = 44;

/**
 * The hand-drawn #: two slanted verticals and two horizontals, round caps,
 * drawn in Tex blue (`colors.emptyMark`). It is the one mark an empty page
 * carries (guide section 7, call 7, picked by Sayo), so it lives here and no
 * caller draws its own.
 */
function HashMark({ color }: { color: string }) {
  return (
    <Svg width={MARK} height={MARK} viewBox="0 0 44 44" aria-hidden accessible={false}>
      <Path d="M18 7 L15 37" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
      <Path d="M30 7 L27 37" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
      <Path d="M7 17 L37 15.5" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
      <Path d="M6 28.5 L36 27" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
    </Svg>
  );
}

/**
 * An empty, not-found or failed page: a centred column with the # mark, at
 * most three words under it in the secondary colour, one muted line only when
 * it is needed to act, and one outline button only where there is a next step.
 * No card, no tinted box, no capitals, no emoji (guide section 7).
 *
 * `children` sits under the action for what a page lists beside the message
 * (similar notes, the other ways out). It is content, not chrome.
 */
export function EmptyState({
  headline,
  detail,
  action,
  children,
  testID,
}: {
  /** Three words at most. */
  headline: string;
  /** One muted line, only when it helps the person act. */
  detail?: ReactNode;
  /** The one next step, as an outline button. */
  action?: { label: string; onPress: () => void; testID?: string; accessibilityLabel?: string };
  children?: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.column} testID={testID}>
      <HashMark color={colors.emptyMark} />
      <Text role="heading" aria-level={2} variant="rowTitle" style={styles.headline}>
        {headline}
      </Text>
      {detail === undefined ? null : (
        <View style={styles.detail}>
          {typeof detail === "string" ? (
            <Text variant="paneSub" style={styles.muted}>
              {detail}
            </Text>
          ) : (
            detail
          )}
        </View>
      )}
      {action === undefined ? null : (
        <View style={styles.action}>
          <Button
            label={action.label}
            kind="quiet"
            onPress={action.onPress}
            accessibilityLabel={action.accessibilityLabel}
            testID={action.testID}
          />
        </View>
      )}
      {children === undefined ? null : <View style={styles.below}>{children}</View>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { alignItems: "center", alignSelf: "stretch", paddingVertical: space.x6, paddingHorizontal: space.x4, gap: space.x2 },
    headline: { color: colors.muted, textAlign: "center" },
    // `width` and not `alignSelf: "stretch"`: a stretched box that stops at its
    // `maxWidth` stays at the left edge, so on a wide page the line sat off to
    // the left of the mark it belongs under.
    detail: { width: "100%", maxWidth: 420, alignItems: "center" },
    muted: { color: colors.muted, textAlign: "center" },
    action: { marginTop: space.x3 },
    below: { alignSelf: "stretch", marginTop: space.x4 },
  });
