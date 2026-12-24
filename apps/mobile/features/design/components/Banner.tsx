/**
 * One shared banner, drawn to the approved mock (Context pages, drawn to the
 * guide: `.banner`; replaced by Urkel, Dec 9, 2026, after Sayo's "replace,
 * don't patch"). A hairline box on the page's own ground: 1px `lineStrong`,
 * corner 10, padding 8 / 10 / 8 / 14, a muted glyph, ink words and at most
 * one action, a link-blue word with no underline at rest.
 *
 * No tinted box, ever (Sayo, Dec 9: "no tinted status boxes"). When the
 * banner reports a status, the title carries it as status words with their
 * pencil mark (guide section 2): `ok` a green underline, `waiting` an amber
 * one, `blocked` the red highlighter, `done` plain grey. The box itself never
 * changes colour. No capitals, no pill, no dot, no second solid button.
 *
 * `compact` is the phone measure: the words wrap at the ui size and the
 * action drops under them.
 */

import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { pointerType, radii } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { StatusWords, type StatusTone } from "./StatusWords";
import { Text } from "./Text";

export type BannerStatus = Extract<StatusTone, "ok" | "waiting" | "blocked" | "done">;

export function Banner({
  status,
  icon,
  title,
  children,
  action,
  compact = false,
  role = "note",
  testID,
  titleTestID,
  style,
}: {
  /** The title is a status: drawn as status words, with their icon. The box stays plain. */
  status?: BannerStatus;
  /** A leading drawing at 16, where the title is not a status: a status brings its own. */
  icon?: (p: { size: number; color: string }) => ReactNode;
  /** One short line, sentence case. */
  title?: string;
  /** The words under the title (a string, or Text nodes). */
  children?: ReactNode;
  /** One action: a TextLink, or a quiet Button at sm. Never a second solid button. */
  action?: ReactNode;
  compact?: boolean;
  role?: "note" | "status" | "alert";
  testID?: string;
  titleTestID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const hasBody = children !== undefined && children !== null && children !== false;
  const oneLine = !compact && (title === undefined || !hasBody);
  const body = typeof children === "string" ? <Text style={[styles.body, compact && styles.bodyPhone]}>{children}</Text> : children;
  const hasAction = action !== undefined && action !== null;
  const titleNode =
    title === undefined ? null : status === undefined ? (
      <Text style={styles.title} {...(titleTestID === undefined ? {} : { testID: titleTestID })}>
        {title}
      </Text>
    ) : (
      <StatusWords tone={status} variant="rowTitle" textStyle={styles.statusTitle} {...(titleTestID === undefined ? {} : { testID: titleTestID })}>
        {title}
      </StatusWords>
    );
  return (
    <View role={role} testID={testID} style={[styles.box, oneLine ? styles.center : styles.top, style]}>
      {icon === undefined || status !== undefined ? null : <View style={oneLine ? undefined : styles.iconTop}>{icon({ size: 16, color: colors.accent })}</View>}
      <View style={styles.words}>
        {titleNode}
        {status === undefined ? body : hasBody ? <View style={styles.underStatus}>{body}</View> : null}
        {compact && hasAction ? <View style={[styles.actionUnder, status !== undefined && styles.underStatus]}>{action}</View> : null}
      </View>
      {!compact && hasAction ? <View style={styles.actionWide}>{action}</View> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: {
      flexDirection: "row",
      gap: 12,
      paddingTop: 8,
      paddingBottom: 8,
      paddingLeft: 14,
      paddingRight: 10,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: colors.lineStrong,
    },
    center: { alignItems: "center" },
    top: { alignItems: "flex-start" },
    iconTop: { marginTop: 2 },
    words: { flex: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    title: { fontSize: pointerType.ui, lineHeight: 20, fontWeight: "600", color: colors.text },
    // Under the title's words, not under its icon (16, and the 6 after it).
    underStatus: { paddingLeft: 22 },
    statusTitle: { fontSize: pointerType.ui, lineHeight: 20, fontWeight: "600", color: colors.text },
    body: { fontSize: pointerType.meta, lineHeight: 18, color: colors.text2 },
    bodyPhone: { fontSize: pointerType.ui, lineHeight: 20 },
    actionUnder: { marginTop: 6, alignSelf: "flex-start" },
    // The action keeps its 44 touch box but does not make a one-line banner taller.
    actionWide: { alignSelf: "center", marginVertical: -12 },
  });
