import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Grow, Row } from "../../../design/components/Card";
import { Icon, type IconName } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { fonts, leading, pointerType, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";

/**
 * The flat pieces every settings page is built from (R10 in the UI guide: one
 * 600 column, a serif title and a one-line description, sentence-case group
 * headings, rows with an icon, words and one control on the right, no cards).
 *
 * The settings home draws the same title and headings (`home/SettingsHome.tsx`),
 * so the home and the pages it opens read as one page. Nothing here is a new
 * visual element: it composes the shared `Text`, `Icon` and `Row`, which is
 * the hairline row the cards used to hold.
 */

/** A page's serif title: the note title's face at the panel head's size. */
export function PageTitle({ children, testID }: { children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="noteTitle" role="heading" aria-level={2} style={styles.title} testID={testID}>
      {children}
    </Text>
  );
}

/** The one muted line under a page's title. */
export function PageLede({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="paneSub" style={styles.lede}>
      {children}
    </Text>
  );
}

/**
 * A group: a small muted name in sentence case, then its rows (or lines). Not a
 * heading role: a page has one heading, its title, and the group names are labels
 * the way the old eyebrows were.
 */
export function Group({ title, children, testID }: { title: string; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.group} testID={testID}>
      <Text style={styles.heading}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/**
 * A flat row: an 18 muted icon on the left, the title and an optional muted
 * line beside it, and one control on the right. A hairline divides it from the
 * row above when `divided`. `title` and `sub` are the caller's own `Text`, so
 * each keeps its test ID.
 */
export function FlatRow({
  icon,
  title,
  sub,
  control,
  divided = false,
  testID,
}: {
  icon: IconName;
  title: ReactNode;
  sub?: ReactNode;
  control?: ReactNode;
  divided?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <Row divided={divided} style={styles.row} testID={testID}>
      <View style={styles.mark} aria-hidden>
        <Icon name={icon} size={16} color={colors.muted} />
      </View>
      <Grow style={styles.grow}>
        {title}
        {sub ?? null}
      </Grow>
      {control ?? null}
    </Row>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /* Libron 600 at the title size, the note page's own title (UI guide 1, "title"). */
    title: {
      fontFamily: fonts.reading,
      fontSize: pointerType.title,
      lineHeight: leading(pointerType.title, 1.3),
      fontWeight: "600",
      color: colors.text,
    },
    /* Pulled up under the title: the page's groups are 24 apart, its title and line 8. */
    lede: { marginTop: -space.x4, marginBottom: 0 },
    group: { gap: space.x2 },
    heading: {
      fontSize: pointerType.ui,
      lineHeight: leading(pointerType.ui, 1.4),
      fontWeight: "600",
      color: colors.muted,
    },
    row: { alignItems: "center", gap: space.x3, paddingVertical: space.x3 },
    mark: { width: 18, alignItems: "center" },
    grow: { gap: 2 },
  });
