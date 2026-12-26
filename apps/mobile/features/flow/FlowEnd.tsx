import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ScreenScroll } from "../app/Screen";
import { EmptyState, type EmptyStateAction } from "../design/components/EmptyState";
import type { IconName } from "../design/components/icons/names";
import { Loading } from "../design/components/Loading";
import { useThemedStyles, type Colors } from "../design/theme";
import { FlowTop } from "./Flow";

/**
 * A page outside the console with nothing left to do on it: a key saved, a link
 * spent, an app connected or refused. The shared `EmptyState` in the middle of
 * the window, under the bar every other such page has (Dev, 2026-12-24: the
 * pages opened from a link had a title, a wordmark and a layout of their own).
 *
 * A page that asks something is `FlowPage`.
 */
export function FlowEnd({
  icon,
  title,
  children,
  action,
  second,
  bare = false,
  below,
  testID,
}: {
  /** What the page is about. Left out, the #. */
  icon?: IconName;
  title: string;
  /** One line. */
  children?: ReactNode;
  action?: EmptyStateAction;
  /** A second way on, beside the first and the same size. */
  second?: EmptyStateAction;
  /** No bar: a customer's own domain, which is their site and not ours. */
  bare?: boolean;
  /** At the window's foot. */
  below?: ReactNode;
  testID?: string;
}) {
  return (
    <Middle bare={bare} below={below} testID={testID}>
      <View role="status">
        <EmptyState icon={icon} headline={title} level={1} detail={children} action={action} second={second} />
      </View>
    </Middle>
  );
}

/** The same page while its answer is on the way. `words` are for a screen reader; the # writing itself is the picture. */
export function FlowWait({ words, bare = false, testID }: { words: string; bare?: boolean; testID?: string }) {
  return (
    <Middle bare={bare} testID={testID}>
      <Loading place="pane" words={words} />
    </Middle>
  );
}

/** The bar at the top, and one thing in the middle of what is left of the window. */
function Middle({ children, bare, below, testID }: { children: ReactNode; bare: boolean; below?: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <ScreenScroll style={styles.ground} contentContainerStyle={styles.fill} testID={testID}>
      {bare ? null : <FlowTop />}
      <View style={styles.middle}>{children}</View>
      {/* As tall as the bar, so the middle is the window's own. */}
      <View style={bare ? null : styles.under}>{below}</View>
    </ScreenScroll>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.noteSheet },
    fill: { flexGrow: 1 },
    middle: { flexGrow: 1, justifyContent: "center" },
    under: { minHeight: 44 },
  });
