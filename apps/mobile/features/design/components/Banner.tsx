/**
 * One shared banner (UI/UX guide section 3, row Banner; built by Urkel, Dec 9, 2026). A wash plus its border, corner 10. Never a status pill; never a second solid button.
 *
 * Tone picks the wash and border (neutral is a surface with a line); the icon and title take the tone's text colour, the body words stay `text2`. `compact` is the phone measure: the words wrap at the ui size, the icon lines up with the first line, and the action drops under the words.
 */

import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { pointerType, radii } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { Text } from "./Text";

export type BannerTone = "neutral" | "ok" | "warn" | "crit";

export function Banner({
  tone = "neutral",
  icon,
  title,
  children,
  action,
  compact = false,
  role = "note",
  testID,
  style,
}: {
  tone?: BannerTone;
  icon?: (p: { size: number; color: string }) => ReactNode;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  role?: "note" | "status" | "alert";
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const glyphColor = tone === "neutral" ? colors.muted : toneText(colors, tone);
  const oneLine = !compact && (title === undefined || children === undefined || children === null);
  const body = typeof children === "string" ? <Text style={[styles.body, compact && styles.bodyPhone]}>{children}</Text> : children;
  const actionUnder = compact && action !== undefined && action !== null;
  return (
    <View role={role} testID={testID} style={[styles.box, styles.tones[tone], oneLine ? styles.center : styles.top, style]}>
      {icon === undefined ? null : <View style={oneLine ? undefined : styles.iconTop}>{icon({ size: 16, color: glyphColor })}</View>}
      <View style={styles.words}>
        {title === undefined ? null : <Text style={[styles.title, styles.titleTone[tone]]}>{title}</Text>}
        {body}
        {actionUnder ? <View style={styles.actionUnder}>{action}</View> : null}
      </View>
      {!actionUnder && action !== undefined && action !== null ? <View style={styles.actionWide}>{action}</View> : null}
    </View>
  );
}

function toneText(colors: Colors, tone: Exclude<BannerTone, "neutral">) {
  return tone === "ok" ? colors.okText : tone === "warn" ? colors.warnText : colors.critText;
}

const makeStyles = (colors: Colors) => {
  const tone = (border: string, wash: string) => StyleSheet.create({ box: { borderColor: border, backgroundColor: wash } }).box;
  const titleTone = (color: string) => StyleSheet.create({ title: { color } }).title;
  const base = StyleSheet.create({
    box: {
      flexDirection: "row",
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: radii.card,
      borderWidth: 1,
    },
    center: { alignItems: "center" },
    top: { alignItems: "flex-start" },
    iconTop: { marginTop: 2 },
    words: { flex: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    title: { fontSize: pointerType.ui, lineHeight: 20, fontWeight: "600" },
    body: { fontSize: pointerType.meta, lineHeight: 18, color: colors.text2 },
    bodyPhone: { fontSize: pointerType.ui, lineHeight: 20 },
    actionUnder: { marginTop: 6, alignSelf: "flex-start" },
    // The action keeps its 44 touch box but does not make a one-line banner taller.
    actionWide: { alignSelf: "center", marginVertical: -12 },
  });
  return {
    ...base,
    tones: {
      neutral: tone(colors.line, colors.surface2),
      ok: tone(colors.okBorder, colors.okWash),
      warn: tone(colors.warnBorder, colors.warnWash),
      crit: tone(colors.critBorder, colors.critWash),
    } satisfies Record<BannerTone, ViewStyle>,
    titleTone: {
      neutral: titleTone(colors.text),
      ok: titleTone(colors.okText),
      warn: titleTone(colors.warnText),
      crit: titleTone(colors.critText),
    } satisfies Record<BannerTone, TextStyle>,
  };
};
