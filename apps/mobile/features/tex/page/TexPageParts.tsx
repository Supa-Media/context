import { createContext, useContext, type ReactNode } from "react";
import { StyleSheet, Text as RNText, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Tex } from "../../chaos/Tex";
import { fonts, pointerType, texPageType, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { Mood } from "./texPageTypes";
import { radii } from "../../design/tokens/radii";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import type { IconName } from "../../design/components/icons/names";
import { GroupHeading, ListGroup, ListRow as KitRow, RowFact } from "../../design/components/ListRow";
import { PageTitle } from "../../design/components/PageTitle";
import { TextLink } from "../../design/components/TextLink";
import { BackButton } from "../../design/components/BackButton";

/**
 * The pieces every part of the Tex page is built from, each one the mock's
 * CSS class of the same name (`/tex-page/mockup.html`, Dev2's approved v18):
 * `.eh` is `SectionHead`, `.more` is `More`, `.lk` is `LinkWord`, `.li` is
 * `ListRow`, `.sub` is `SubPage`; the rows, headings, titles and buttons are the kit's. Context's paper and ink, the app's tokens:
 * a component never names a colour.
 *
 * `wide` is the mock's `@container (min-width:640px)`: the page's own width,
 * not the window's, so the desktop layout follows the column it sits in.
 */

export const WIDE_PX = 640;
export const WideContext = createContext(false);
export const useWide = () => useContext(WideContext);

/** The page's clock: the real one, or a fixed moment in the visual fixture so its times read as the mock's. */
export const NowContext = createContext<() => number>(() => Date.now());
export const useNow = () => useContext(NowContext)();

/** The mock's Tex figures, as `figureParts` draws them: chaos 0, 55, 70 tugging at 0.8, 90. */
const MOODS: Record<Mood, { chaos: number; tug?: number; dim?: boolean }> = {
  calm: { chaos: 0 },
  rest: { chaos: 0, dim: true },
  busy: { chaos: 55 },
  stuck: { chaos: 70, tug: 0.8 },
  wild: { chaos: 90 },
};

export function Figure({ mood, size, testID }: { mood: Mood; size: number; testID?: string }) {
  const m = MOODS[mood];
  return (
    <View style={{ width: size, height: size, opacity: m.dim ? 0.35 : 1 }} testID={testID}>
      <Tex chaos={m.chaos} tug={m.tug} size={size} />
    </View>
  );
}

type Tone = "text" | "text2" | "muted" | "accent" | "link" | "warn" | "crit" | "ok";

/** One run of type. `serif` is the reading face, as the mock's thoughts and headings are set. */
export function T({
  children,
  size: asked,
  weight = "400",
  tone = "text",
  serif = false,
  mono = false,
  line,
  numberOfLines,
  selectable,
  style,
  testID,
}: {
  children: ReactNode;
  /** Left out, it is the body size: 15 on a pointer, 16 on a phone. */
  size?: number;
  weight?: "400" | "500" | "600";
  tone?: Tone;
  serif?: boolean;
  mono?: boolean;
  /** Line height as a multiple; the mock's body is 1.5. */
  line?: number;
  numberOfLines?: number;
  /** Lets the reader select and copy it, as a code they type elsewhere. */
  selectable?: boolean;
  style?: StyleProp<TextStyle>;
  testID?: string;
}) {
  const colors = useColors();
  const wide = useWide();
  const size = asked ?? (wide ? pointerType.ui : touchType.ui);
  const color = { text: colors.text, text2: colors.text2, muted: colors.muted, accent: colors.accent, link: colors.noteLink, warn: colors.warn, crit: colors.crit, ok: colors.ok }[tone];
  return (
    <RNText
      numberOfLines={numberOfLines}
      selectable={selectable}
      testID={testID}
      style={[
        {
          color,
          fontSize: size,
          fontWeight: weight,
          fontFamily: mono ? fonts.mono : serif ? fonts.reading : fonts.body,
          lineHeight: Math.round(size * (line ?? 1.5)),
        },
        style,
      ]}
    >
      {children}
    </RNText>
  );
}

/** A section's heading: the kit's `GroupHeading`, 15 bold in ink. */
export function SectionHead({ children }: { children: ReactNode }) {
  return <GroupHeading>{children}</GroupHeading>;
}

/** `.lk`: a link word inside a line of type. */
export function LinkWord({ children, onPress, testID }: { children: ReactNode; onPress: () => void; testID?: string }) {
  const colors = useColors();
  return (
    <RNText
      accessibilityRole="link"
      onPress={onPress}
      testID={testID}
      style={{ color: colors.noteLink }}
    >
      {children}
    </RNText>
  );
}

/** On a phone a link word is as tall as a thumb, and takes no more room on the page for it. */
export const THUMB: TextStyle = { paddingVertical: 11, marginVertical: -11 };

/** `.more`: "Show all 6 from today", the kit's `TextLink` on a line of its own. */
export function More({ children, onPress, testID, style }: { children: string; onPress: () => void; testID?: string; style?: StyleProp<ViewStyle> }) {
  const wide = useWide();
  return (
    <View style={[{ paddingTop: 4, alignSelf: "flex-start" }, style]}>
      <TextLink label={children} onPress={onPress} {...(wide ? {} : { style: THUMB })} testID={testID} />
    </View>
  );
}

/** The way back above every page that is not the first: "‹ Tex". */
export function Back({ onPress, to = "Tex", testID = "tex-back" }: { onPress: () => void; to?: string; testID?: string }) {
  return <BackButton alone touch={!useWide()} to={to} onPress={onPress} testID={testID} />;
}

/** `.sub`: a page's title, its lead line, and what follows, 18 apart. */
export function SubPage({ title, lead, children, testID }: { title: string; lead?: string; children?: ReactNode; testID?: string }) {
  const wide = useWide();
  return (
    <View style={{ gap: 18 }} testID={testID}>
      <PageTitle compact={!wide}>{title}</PageTitle>
      {lead ? (
        <T tone="muted" style={{ marginTop: -10 }}>
          {lead}
        </T>
      ) : null}
      {children}
    </View>
  );
}

/** `.list`: the kit's rows, a hairline between each. `open` is a list of blocks that draw their own. */
export function ListBox({ children, open = false }: { children: ReactNode; open?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  if (!open) return <ListGroup>{children}</ListGroup>;
  // Each block draws the line above it; the list is moved up by it and cut, so the first one's never shows.
  return (
    <View style={styles.blocks}>
      <View style={styles.blocksUp}>{children}</View>
    </View>
  );
}

/** `.li`: the kit's `ListRow`, its line free to wrap: on these pages it explains a setting. */
export function ListRow({ title, sub, right, icon, onPress, testID }: { title: string; sub?: string; right?: ReactNode; icon?: IconName; onPress?: () => void; testID?: string }) {
  return (
    <KitRow
      title={title}
      {...(sub ? { sub: <RowFact wrap>{sub}</RowFact> } : {})}
      {...(right ? { side: right } : {})}
      {...(icon ? { icon } : {})}
      {...(onPress ? { onPress } : {})}
      testID={testID}
    />
  );
}

/** What a list holds that is not a row (an editor, a note under a row): lined up with the rows' words. */
export function InList({ children, indent = 0, testID }: { children: ReactNode; indent?: number; testID?: string }) {
  return (
    <View style={{ gap: 10, paddingHorizontal: 12, paddingLeft: 12 + indent, paddingVertical: 11 }} testID={testID}>
      {children}
    </View>
  );
}

/** `.ghost`: a small outlined button, the kit's; the next size up on a phone. `primary` is the one that saves a form. */
export function Ghost({ label, onPress, danger = false, primary = false, testID, disabled }: { label: string; onPress: () => void; danger?: boolean; primary?: boolean; testID?: string; disabled?: boolean }) {
  return <Button label={label} size={useWide() ? "sm" : "md"} kind={primary ? "primary" : "quiet"} style={{ alignSelf: "center" }} {...(danger ? { tone: "danger" as const } : {})} onPress={onPress} disabled={disabled} testID={testID} />;
}

/** The arrow before something that opens in place: right when shut, down when open. */
export function Twist({ open, size = 14 }: { open: boolean; size?: number }) {
  return (
    <View style={{ width: size, height: 22, alignItems: "center", justifyContent: "center", flexShrink: 0 }} aria-hidden>
      <Icon name={open ? "chevronDown" : "chevronRight"} size={size} />
    </View>
  );
}

/** `.think`: a block of a list, 6 apart, a hairline between two. */
export function ThinkBlock({ children, testID }: { children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.think} testID={testID}>
      {children}
    </View>
  );
}

/** `.hint`: a quiet line that says how to do what the page does not. */
export function Hint({ children }: { children: ReactNode }) {
  return <T tone="muted">{children}</T>;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    blocks: { overflow: "hidden" },
    blocksUp: { marginTop: -1 },
    think: { gap: 6, paddingVertical: 14, borderTopWidth: 1, borderTopColor: colors.line },
  });

/** The styles the page's own sections share, for the screens. A field is a thumb's height on a phone (`wide` false). */
export const pageStyles = (colors: Colors, wide = true) =>
  StyleSheet.create({
    card: { borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.popup, padding: 18 },
    input: {
      height: wide ? 36 : 48,
      borderRadius: radii.control,
      borderWidth: 1,
      borderColor: colors.controlLine,
      backgroundColor: "transparent",
      color: colors.text,
      paddingHorizontal: 12,
      fontSize: texPageType.field,
      fontFamily: fonts.body,
    },
  });
