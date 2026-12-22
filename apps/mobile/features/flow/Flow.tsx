import { useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenScroll } from "../app/Screen";
import { ShellTitleBand } from "../app/ShellTitleBandView";
import { SettingsGroup, useCompactSettings } from "../console/settings/rows/SettingsRow";
import { SETTINGS_ICON_SIZE } from "../console/settings/rows/SettingsIcon";
import { Button, type ButtonProps } from "../design/components/Button";
import { FocusRing } from "../design/components/FocusRing";
import { TextField, type TextFieldProps } from "../design/components/Input";
import { PageTitle } from "../design/components/PageTitle";
import { Text } from "../design/components/Text";
import { fonts, leading, pointerType as t, radii, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { useReducedMotion } from "../design/useReducedMotion";

/**
 * A page outside the console that asks something: an invitation, allowing an AI
 * app, making an account, a new workspace, connecting a source (the settings
 * board's "Other pages", approved by the owner, 2026-12-22;
 * docs/decisions/app-and-console/settings-one-page.md).
 *
 * It is a settings page with a way through it. The same serif title, bold group
 * names and rows (`console/settings/rows/SettingsRow`), under a thin bar that
 * says how to leave and how far along this is, and over one or two buttons of
 * one size. No card, no wordmark, no paragraph under the title.
 */

export interface FlowBar {
  /** The way back, named for where it goes: "‹ Back", "‹ Storage". */
  back?: { label: string; onPress: () => void; disabled?: boolean; testID?: string };
  /** "2 of 6". */
  progress?: string;
  progressTestID?: string;
  /** The ✕. On the left when there is no way back, beside the count when there is. */
  onClose?: () => void;
  closeLabel?: string;
  closeTestID?: string;
}

function BarPress({ glyph, label, onPress, disabled = false, testID }: { glyph: string; label: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      role="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      hitSlop={{ left: 12, right: 12 }}
      style={styles.barPress}
      testID={testID}
    >
      <Text style={[styles.barText, compact ? styles.barTextTouch : null]}>{glyph}</Text>
      <FocusRing visible={focused} radius={radii.sm} />
    </Pressable>
  );
}

/** The thin bar: the way out on the left, how far along on the right. The product's name where there is no way out. */
export function FlowTop({ back, progress, progressTestID, onClose, closeLabel = "Close", closeTestID }: FlowBar) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  const text = [styles.barText, compact ? styles.barTextTouch : null];
  const close = onClose === undefined ? null : <BarPress glyph="✕" label={closeLabel} onPress={onClose} testID={closeTestID} />;
  return (
    <View style={[styles.bar, compact ? styles.barTouch : null]}>
      {back !== undefined ? (
        <BarPress glyph={`‹ ${back.label}`} label={back.label} onPress={back.onPress} disabled={back.disabled} testID={back.testID} />
      ) : (
        (close ?? <Text style={text}>Context</Text>)
      )}
      <View style={styles.barEnd}>
        {progress === undefined ? null : (
          <Text style={text} testID={progressTestID}>
            {progress}
          </Text>
        )}
        {back === undefined ? null : close}
      </View>
    </View>
  );
}

/** The title and everything under it, in the 600 column every settings page has. */
export function FlowBody({ title, children, foot, testID, titleTestID }: { title: ReactNode; children: ReactNode; foot?: ReactNode; testID?: string; titleTestID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  return (
    <View style={[styles.column, compact ? styles.columnTouch : null]} testID={testID}>
      <PageTitle compact={compact} style={compact ? styles.titleTouch : undefined} testID={titleTestID}>
        {title}
      </PageTitle>
      {children}
      {foot === undefined || foot === null ? null : <FlowFoot>{foot}</FlowFoot>}
    </View>
  );
}

/** A whole route: the bar, then the page, scrolling together on a short window. */
export function FlowPage({ bar = {}, ground, testID, ...body }: { bar?: FlowBar; ground?: ReactNode; testID?: string } & Omit<Parameters<typeof FlowBody>[0], "testID">) {
  const styles = useThemedStyles(makeStyles);
  return (
    <ScreenScroll style={styles.ground} contentContainerStyle={GROWS} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" testID={testID}>
      {ground}
      <FlowTop {...bar} />
      <FlowBody {...body} />
    </ScreenScroll>
  );
}

/** The same page over the console, which stays where it was underneath. */
export function FlowModal({ bar = {}, onRequestClose, testID, ...body }: { bar?: FlowBar; onRequestClose: () => void; testID?: string } & Omit<Parameters<typeof FlowBody>[0], "testID">) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const compact = useCompactSettings();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible animationType={reduced ? "none" : compact ? "slide" : "fade"} onRequestClose={onRequestClose}>
      <View style={[styles.ground, { paddingTop: insets.top, paddingBottom: insets.bottom }]} testID={testID}>
        <ShellTitleBand color={colors.ground} />
        <FlowTop {...bar} />
        <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
          <FlowBody {...body} />
        </ScrollView>
      </View>
    </Modal>
  );
}

/** What comes first on such a page, with no name over it: it sits a little closer to the title. */
export function FlowLead({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <View style={styles.unnamed}>{children}</View>;
}

/** A group on such a page. */
export function FlowGroup({ title, aside, children, testID }: { title?: string; aside?: string; children: ReactNode; testID?: string }) {
  const group = (
    <SettingsGroup title={title} aside={aside} testID={testID}>
      {children}
    </SettingsGroup>
  );
  return title === undefined ? <FlowLead>{group}</FlowLead> : group;
}

/** The page's last buttons, for a step that is drawn inside a frame it does not own. */
export function FlowFoot({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <View style={styles.foot}>{children}</View>;
}

/** One of the page's last buttons: they share the width on a phone and are one size, at the right, on a computer. */
export function FlowButton({ kind = "quiet", ...button }: Omit<ButtonProps, "kind" | "size" | "variant" | "icon" | "style"> & { kind?: "quiet" | "primary" }) {
  const compact = useCompactSettings();
  return (
    <Button
      {...button}
      kind={kind}
      size={compact ? "lg" : "md"}
      labelSize={compact ? t.body : t.ui}
      style={compact ? { flexGrow: 1, flexShrink: 1, flexBasis: 0, alignSelf: "stretch", paddingHorizontal: space.x3 } : { minWidth: 132 }}
    />
  );
}

/** A box to type in, among rows. */
export function FlowField({ free = false, trailing, containerStyle, ...field }: TextFieldProps & { /** The name typed is nobody's yet. */ free?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  return (
    <TextField
      wordsSize={compact ? t.ui : ROW_VALUE}
      {...field}
      containerStyle={{ ...FIELD_ROOM, ...containerStyle }}
      trailing={
        free ? (
          <Text role="status" style={styles.free} {...(field.testID === undefined ? {} : { testID: `${field.testID}-free` })}>
            Free
          </Text>
        ) : (
          trailing
        )
      }
    />
  );
}

/** Boxes in a group with no rows, a little apart. */
export function FlowFields({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <View style={styles.fields}>{children}</View>;
}

/** One numbered thing to do in another app. */
export function FlowStep({ n, children, value }: { n: number; children: ReactNode; value?: string }) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  return (
    <View style={[styles.step, compact ? styles.stepTouch : null]} role="listitem">
      <Text style={[styles.number, compact ? styles.numberTouch : null]}>{n}</Text>
      <View style={styles.stepWords}>
        <Text style={[styles.stepText, compact ? styles.stepTextTouch : null]}>{children}</Text>
        {value === undefined ? null : <Text style={[styles.quiet, compact ? styles.quietTouch : null]}>{value}</Text>}
      </View>
    </View>
  );
}

/** One quiet sentence that has to be read: why something is off, or what a press will do. Never a description. */
export function FlowNote({ children, tone = "quiet", testID }: { children: ReactNode; tone?: "quiet" | "warn"; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  return (
    <Text role="status" style={[styles.quiet, compact ? styles.quietTouch : null, tone === "warn" ? styles.warn : null]} testID={testID}>
      {children}
    </Text>
  );
}

/** A short page still fills the window, so its ground is pressable to the foot. */
const GROWS = { flexGrow: 1 } as const;

/** The size a row says its value in, on a computer. */
const ROW_VALUE = 13;

const FIELD_ROOM = { paddingTop: 8, paddingBottom: 10 } as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    scroll: { flex: 1 },
    bar: { height: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4 },
    barTouch: { height: 52, paddingHorizontal: 20 },
    barEnd: { flexDirection: "row", alignItems: "center", gap: space.x4 },
    barPress: { height: 44, justifyContent: "center", outlineStyle: "none" } as never,
    barText: { fontFamily: fonts.body, fontSize: t.ui, lineHeight: 20, fontWeight: "500", color: colors.muted },
    barTextTouch: { fontSize: t.body, lineHeight: 22 },
    column: { width: "100%", maxWidth: 600, alignSelf: "center", paddingHorizontal: 20, paddingTop: space.x4, paddingBottom: 48, gap: 28 },
    columnTouch: { paddingTop: space.x2 },
    titleTouch: { fontSize: t.page, lineHeight: leading(t.page, 1.15) },
    unnamed: { marginTop: -8 },
    foot: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
    fields: { gap: space.x1 },
    free: { fontFamily: fonts.body, fontSize: t.ui, fontWeight: "500", color: colors.okText },
    step: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 56, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.line },
    stepTouch: { minHeight: 60 },
    stepWords: { flex: 1, minWidth: 0 },
    number: { width: SETTINGS_ICON_SIZE, textAlign: "center", fontFamily: fonts.reading, fontWeight: "700", fontSize: t.body, lineHeight: 24, color: colors.accentText },
    numberTouch: { fontSize: t.h3 },
    stepText: { fontFamily: fonts.body, fontSize: t.lede, lineHeight: 20, color: colors.text },
    stepTextTouch: { fontSize: t.body, lineHeight: 22 },
    quiet: { fontFamily: fonts.body, fontSize: t.ui, lineHeight: 18, color: colors.muted },
    quietTouch: { lineHeight: 20 },
    warn: { color: colors.warnText },
  });
