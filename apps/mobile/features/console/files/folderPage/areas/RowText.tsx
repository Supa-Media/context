/**
 * The words of a row in a bot's panel, at the size its other rows are drawn in (`agentMail/parts/look.ts`): the
 * tree's on a computer, a phone's own under a finger. One place, so no part of the panel falls back to small text.
 */

import { StyleSheet, type TextProps } from "react-native";
import { Text } from "../../../../design/components/Text";
import { pointerType, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailLook } from "../../../agentMail/parts/look";

/** What a row says. `label` is the quiet name on its left. */
export function RowText({ label = false, style, ...props }: TextProps & { label?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { compact } = useMailLook();
  return <Text {...props} variant={compact ? "treeTouch" : "tree"} style={[label && styles.label, style]} />;
}

/** The small heading over a few of those rows, inside one of the panel's sections. */
export function RowGroup({ children }: { children: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <Text variant="treeMeta" role="heading" aria-level={4} style={[styles.group, look.compact && { fontSize: look.meta }]}>
      {children}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    label: { color: colors.muted },
    group: { color: colors.text2, fontSize: pointerType.meta, fontWeight: "600", paddingTop: space.x3, paddingBottom: space.x1 },
  });
