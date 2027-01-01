import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { densityFor } from "../../../app/frame";
import { BackButton } from "../../../design/components/BackButton";
import { Button, type ButtonProps } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { PageTitle } from "../../../design/components/PageTitle";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { StatusWords, type StatusTone } from "../../../design/components/StatusWords";
import { TapeTag } from "../../../design/components/TapeTag";
import { Text } from "../../../design/components/Text";
import { fonts, leading, pointerType, settingsRowType, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useTurnedOn } from "../../../design/useEased";
import { AppLogo } from "./AppLogo";
import type { AppLogoName } from "./appLogos";
import { SettingsBackContext, useSettingsBack } from "../settingsBack";
import { SettingsIcon, SETTINGS_ICON_SIZE } from "./SettingsIcon";
import type { SettingsIconName } from "./settingsDrawings";

/**
 * The pieces every settings page is made of, the home included (the settings
 * board, approved by the owner, 2026-12-22): a serif title, bold group names,
 * and rows of a drawn icon, a name, its value and one control. No helper
 * paragraphs, no cards, no sidebar: what a setting is worth is its value, and
 * anything that must be read before a choice is said where the choice is made.
 *
 * The home and its pages draw these same parts, so they cannot drift apart
 * (`__tests__/settingsRows.test.ts`).
 */

/** Whether settings is drawn for a thumb: larger type and controls. */
export function useCompactSettings(): boolean {
  return densityFor(useWindowDimensions().width) === "compact";
}

/**
 * What a group is drawn on, so the first row's hairline is covered in the same
 * colour. The console's own pages (Activity, Shared with me, Not found) sit on
 * the note's sheet; everything else is on the ground.
 */
export const PaperContext = createContext<"ground" | "noteSheet">("ground");

/** A settings page: its title, then its groups, the same distance apart on every page. */
export function SettingsPage({
  title,
  back,
  children,
  titleTestID,
}: {
  /** `null` where what holds the page already says its name: the phone shell's bar. */
  title: ReactNode;
  /** The page this one was opened from: "‹ All plugins", in the settings bar, or over the title where there is no bar. */
  back?: { to: string; label?: string; onPress: () => void; testID?: string };
  children: ReactNode;
  titleTestID?: string;
}) {
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.page}>
      {back === undefined ? null : <PageBack {...back} touch={compact} />}
      {title === null ? null : (
        <PageTitle level={2} compact={compact} style={compact ? styles.titleTouch : undefined} testID={titleTestID}>
          {title}
        </PageTitle>
      )}
      {children}
    </View>
  );
}

/** One Back on a screen: inside Settings the bar's own points here (`settingsBack.ts`), elsewhere it is drawn. */
function PageBack(props: { to: string; label?: string; onPress: () => void; touch: boolean; testID?: string }) {
  const bar = useContext(SettingsBackContext);
  const press = useRef(props.onPress);
  press.current = props.onPress;
  const [go] = useState(() => () => press.current());
  useSettingsBack(props.to, go);
  return bar === null ? <BackButton alone {...props} /> : null;
}

/**
 * A group: a bold name, an optional fact on its right ("4 on, 1 off"), and its
 * rows. Every row draws the hairline above it and the group covers the first
 * one, so a row that decides on its own to draw nothing leaves no stray line.
 */
export function SettingsGroup({ title, aside, children, testID }: { title?: string; aside?: string; children: ReactNode; testID?: string }) {
  const colors = useColors();
  const paper = useContext(PaperContext);
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  return (
    <View testID={testID}>
      {title === undefined ? null : (
        <View style={styles.groupHead}>
          <Text role="heading" aria-level={3} style={[styles.groupName, compact ? styles.groupNameTouch : null]}>
            {title}
          </Text>
          {aside === undefined ? null : <Text style={styles.aside}>{aside}</Text>}
        </View>
      )}
      <View>
        {children}
        <View style={[styles.firstLine, { backgroundColor: colors[paper] }]} pointerEvents="none" />
      </View>
    </View>
  );
}

export interface SettingsRowProps {
  title: string;
  /** One word taped beside the title ("Experimental"). */
  tag?: string;
  /** The setting's value, one line: "3 people", never a sentence about the setting. */
  value?: string | null;
  /** When the value is a state ("Connected"), the state it is: its drawn icon goes before the words. */
  tone?: StatusTone;
  icon?: SettingsIconName;
  /** The icon in the value's grey: a row that differs from the ones around it (a time that is held). */
  iconMuted?: boolean;
  /** An app's own mark, in place of the icon. */
  logo?: AppLogoName;
  /** Somebody's picture, or a workspace's, in place of the icon. */
  picture?: ReactNode;
  /** The row's one control: a `RowButton`, a switch, a pick of words. */
  control?: ReactNode;
  /** Pressing anywhere on the row does what its button does. */
  onPress?: () => void;
  /** What pressing the row's name opens under it, when its one control is for something else. */
  disclosure?: { open: boolean; label: string; onToggle: () => void; testID?: string };
  /** Pressing the row's words goes somewhere: a note in a list of notes. Its one control stays its own. */
  opens?: { label: string; onPress: () => void; testID?: string };
  /** Drawn bold: something new to this reader. */
  strong?: boolean;
  /** One of a few and the one picked: its name wears the highlighter. Pair it with a `RowPick`. */
  chosen?: boolean;
  /** Wraps the value instead of cutting it, for a refusal or an error that must be read. */
  wrap?: boolean;
  /** Greyed: the setting is kept and does nothing now. Its value says why, so that stays readable, and its control is off too. */
  idle?: boolean;
  /** Indents a row under the one it belongs to. */
  nested?: boolean;
  testID?: string;
  valueTestID?: string;
}

export function SettingsRow({
  title,
  tag,
  value,
  tone,
  icon,
  iconMuted = false,
  logo,
  picture,
  control,
  onPress,
  disclosure,
  opens,
  strong = false,
  chosen = false,
  wrap = false,
  idle = false,
  nested = false,
  testID,
  valueTestID,
}: SettingsRowProps) {
  const colors = useColors();
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  const mark = picture ?? (logo !== undefined ? <AppLogo name={logo} /> : icon !== undefined ? <SettingsIcon name={icon} color={iconMuted ? colors.muted : undefined} /> : null);
  const line = <View style={[styles.line, { left: (nested ? SETTINGS_ICON_SIZE + 14 : 0) + (mark === null ? 0 : SETTINGS_ICON_SIZE + 14) }]} pointerEvents="none" />;
  const chevron = disclosure === undefined ? null : <Icon name={disclosure.open ? "chevronDown" : "chevronRight"} size={12} />;
  const name = (
    <Text style={[styles.name, compact ? styles.nameTouch : null, strong ? styles.nameStrong : null, chosen ? styles.nameChosen : null, idle ? styles.idle : null]} numberOfLines={wrap ? undefined : 2}>
      {title}
    </Text>
  );
  const justPicked = useTurnedOn(chosen);
  const words = (
    <>
      {chosen ? (
        <SketchBox look="pick" color={colors.pickWash} seed={`row:${title}`} arrives={justPicked} style={styles.pick}>
          {name}
        </SketchBox>
      ) : tag !== undefined ? (
        <View style={styles.named}>
          {name}
          <TapeTag word={tag} seed={title} />
        </View>
      ) : (
        name
      )}
      {value === undefined || value === null || value === "" ? null : tone !== undefined ? (
        <StatusWords tone={tone} testID={valueTestID}>
          {value}
        </StatusWords>
      ) : (
        <Text style={[styles.value, compact ? styles.valueTouch : null]} numberOfLines={wrap ? undefined : 1} testID={valueTestID}>
          {value}
        </Text>
      )}
    </>
  );
  const body = (
    <>
      {line}
      {mark === null ? null : (
        <View style={[styles.mark, idle ? styles.idle : null]} aria-hidden>
          {mark}
        </View>
      )}
      {opens !== undefined ? (
        <Pressable role="link" accessibilityLabel={opens.label} onPress={opens.onPress} style={styles.words} testID={opens.testID}>
          {words}
        </Pressable>
      ) : disclosure === undefined ? (
        <View style={styles.words}>{words}</View>
      ) : (
        <Pressable
          role="button"
          aria-expanded={disclosure.open}
          accessibilityLabel={disclosure.label}
          onPress={disclosure.onToggle}
          style={[styles.words, styles.opens, compact && value ? styles.opensTouch : null]}
          testID={disclosure.testID}
        >
          {/* A folder leads with its chevron, as the board draws it; a row with an icon keeps the chevron after its words. */}
          {mark === null ? chevron : null}
          <View style={styles.opensWords}>{words}</View>
          {mark === null ? null : chevron}
        </Pressable>
      )}
      {control === undefined || control === null ? null : <View style={styles.control}>{control}</View>}
    </>
  );
  const short = value === undefined || value === null || value === "";
  const style = [styles.row, short ? styles.rowShort : compact ? styles.rowTouch : null, nested ? styles.nested : null];
  if (onPress === undefined) {
    return (
      <View style={style} testID={testID}>
        {body}
      </View>
    );
  }
  /*
    The whole row is the target a thumb lands on, and the button inside it is
    the control a keyboard and a screen reader get: one stop, not two.
  */
  return (
    <Pressable accessible={false} focusable={false} onPress={onPress} style={style} testID={testID}>
      {body}
    </Pressable>
  );
}

/** Whether what is drawn is inside a `RowDetail`, which already sits past the icon. */
const InDetail = createContext(false);

/** What a row opens in place, under it: a field, a short list, a confirm. */
export function RowDetail({ children, attached = false, testID }: {
  children: ReactNode;
  /** A footnote to the row above, with no line between them, where a detail is something that row opened. */
  attached?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <InDetail.Provider value>
      <View style={[styles.detail, attached ? styles.attached : null]} testID={testID}>
        {children}
      </View>
    </InDetail.Provider>
  );
}

/** Whether the buttons around are stacked on a phone, where each fills the width. */
const Stacked = createContext(false);

/** Two or three `RowButton`s under a detail: one width, side by side, stacked on a phone when there are three. */
export function RowButtons({ children, stack = false }: { children: ReactNode; stack?: boolean }) {
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  const stacked = compact && stack;
  return (
    <Stacked.Provider value={stacked}>
      <View style={stacked ? styles.buttonsStacked : styles.buttons}>{children}</View>
    </Stacked.Provider>
  );
}

/** A row's controls where it can need two: side by side, one over the other on a phone. */
export function RowControls({ children }: { children: ReactNode }) {
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  return (
    <Stacked.Provider value={compact}>
      <View style={compact ? styles.controlsStacked : styles.controls}>{children}</View>
    </Stacked.Provider>
  );
}

/** The words somebody has to read before a choice they are about to make. Never a description of a setting. */
export function RowNote({ children, small = false, strong = false, testID }: {
  children: ReactNode;
  /** At a value's size and strength: a rule beside the settings it is about, with no choice waiting on it. */
  small?: boolean;
  /** The question itself, above the words that explain it. */
  strong?: boolean;
  testID?: string;
}) {
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  return (
    <Text style={small ? [styles.value, compact ? styles.valueTouch : null] : [styles.note, compact ? styles.noteTouch : null, strong ? styles.nameStrong : null]} testID={testID}>
      {children}
    </Text>
  );
}

/** Why something did not work, under the row it is about. */
export function RowProblem({ children, testID }: { children: ReactNode; testID?: string }) {
  const inDetail = useContext(InDetail);
  const styles = useThemedStyles(makeStyles);
  return (
    <Text role="status" style={[styles.problem, inDetail ? null : styles.problemUnderRow]} testID={testID}>
      {children}
    </Text>
  );
}

/** The size every row's button is drawn at, so a column of them lines up. */
export const ROW_BUTTON_WIDTH = { pointer: 88, touch: 100 } as const;

/**
 * A row's button: the shared quiet Button at one width on every row. `tone`
 * "danger" is red words in a red outline; the solid red is `confirm`, kept for
 * the last step of something that cannot be undone, and a solid blue (`kind`
 * "primary") is for the yes after a question read in full.
 */
export function RowButton({
  confirm = false,
  kind = "quiet",
  style,
  ...button
}: Omit<ButtonProps, "kind" | "size" | "variant" | "icon"> & { confirm?: boolean; kind?: "quiet" | "primary" }) {
  const compact = useCompactSettings();
  const stacked = useContext(Stacked);
  return (
    <Button
      {...button}
      kind={confirm ? "primary" : kind}
      {...(confirm ? { tone: "danger" as const } : {})}
      size={compact ? "md" : "sm"}
      labelSize={compact ? settingsRowType.touchValue : pointerType.ui}
      style={{ minWidth: compact ? ROW_BUTTON_WIDTH.touch : ROW_BUTTON_WIDTH.pointer, alignSelf: stacked ? "stretch" : "center", flexShrink: 0, ...style }}
    />
  );
}

/**
 * The control of one row in a list where exactly one is picked: Choose on the
 * others, and a plain "Chosen" on the picked one, whose name is highlighted.
 * It stays a button either way, so a keyboard keeps its place after choosing.
 */
export function RowPick({ chosen, name, label = "Choose", onPress, disabled = false, testID }: { chosen: boolean; name: string; label?: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  return (
    <RowButton
      label={chosen ? "Chosen" : label}
      labelMuted={chosen}
      accessibilityLabel={chosen ? `${name}, chosen` : `${label} ${name}`}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={chosen ? { borderColor: "transparent" } : undefined}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Its own box, so a switch sits on the row's middle line however it aligns itself.
    control: { flexShrink: 0 },
    page: { gap: 28 },
    /* The phone's large title, the size its other top pages have. */
    titleTouch: { fontSize: pointerType.title, lineHeight: leading(pointerType.title, 1.15) },
    groupHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: space.x3, marginBottom: space.x1 },
    groupName: { fontFamily: fonts.body, fontSize: pointerType.lede, lineHeight: 20, fontWeight: "600", color: colors.text, flexShrink: 1 },
    /* The name, and what is taped beside it: under it where both do not fit. */
    named: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x3, rowGap: 2 },
    groupNameTouch: { fontSize: pointerType.body, lineHeight: 22 },
    aside: { fontFamily: fonts.body, fontSize: pointerType.ui, lineHeight: 18, fontWeight: "500", color: colors.muted },
    firstLine: { position: "absolute", top: 0, left: 0, right: 0, height: 1 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      minHeight: 56,
      paddingVertical: 9,
    },
    /* Between two rows, from the words: an icon stands clear of it (the one list row, `ListRow`). */
    line: { position: "absolute", top: 0, right: 0, height: 1, backgroundColor: colors.line },
    rowShort: { minHeight: 48 },
    rowTouch: { minHeight: 60 },
    nested: { paddingLeft: SETTINGS_ICON_SIZE + 14 },
    mark: { width: SETTINGS_ICON_SIZE, alignItems: "center", flexShrink: 0 },
    words: { flex: 1, minWidth: 0, gap: 1 },
    /* The strength a switched-off button is drawn at (`Button.tsx`), so the row and its control grey together. */
    idle: { opacity: 0.45 },
    opens: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    /* A 44 press inside a 60 row, which it leaves at 60. */
    opensTouch: { minHeight: 44, marginVertical: -1 },
    opensWords: { flexShrink: 1, minWidth: 0 },
    name: { fontFamily: fonts.body, fontSize: pointerType.lede, lineHeight: 20, color: colors.text },
    nameTouch: { fontSize: pointerType.body, lineHeight: 22 },
    nameStrong: { fontWeight: "600" },
    nameChosen: { color: colors.pickInk, fontWeight: "600" },
    /* The swipe reaches a little past the word on each side, and the word stays in the column. */
    pick: { alignSelf: "flex-start", marginLeft: -5, paddingHorizontal: 5 },
    value: { fontFamily: fonts.body, fontSize: pointerType.ui, lineHeight: 18, color: colors.muted },
    valueTouch: { fontSize: settingsRowType.touchValue, lineHeight: 20 },
    /* Under the row's words, past its icon. */
    detail: {
      borderTopWidth: 1,
      borderTopColor: colors.line,
      paddingTop: 14,
      paddingBottom: space.x4,
      paddingLeft: SETTINGS_ICON_SIZE + 14,
      gap: space.x3,
    },
    attached: { borderTopWidth: 0, paddingTop: 0 },
    note: { fontFamily: fonts.body, fontSize: pointerType.lede, lineHeight: 22, color: colors.text },
    noteTouch: { fontSize: pointerType.body, lineHeight: 23 },
    problem: { fontFamily: fonts.body, fontSize: pointerType.ui, lineHeight: 18, color: colors.critText },
    problemUnderRow: { paddingLeft: SETTINGS_ICON_SIZE + 14, paddingBottom: space.x3 },
    controls: { flexDirection: "row", gap: space.x2, flexShrink: 0 },
    controlsStacked: { gap: space.x2, flexShrink: 0 },
    buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    buttonsStacked: { gap: space.x2 },
  });
