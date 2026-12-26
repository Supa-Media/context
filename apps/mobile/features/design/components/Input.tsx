import { useState, type ReactNode, type Ref } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { fonts, leading as lineHeightFor, pointerType as t, radii } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { useFieldFont } from "../fieldFont";
import { densityFor } from "../../app/frame";
import { FocusRing } from "./FocusRing";
import { CheckBox } from "./CheckBox";
import { SketchBox } from "./sketch/SketchBox";
import { Reveal } from "./Reveal";
import { Text } from "./Text";

/**
 * What you fill in: a text box, one of a few, some of a few.
 *
 * The box is one outline on the page's own paper, 48 tall: `controlLine` at
 * rest, blue while you type in it, red when it is wrong, 1 thick in all three
 * (Dev, 2026-12-24). Its name is above it, in ink.
 */

export interface TextFieldProps extends TextInputProps {
  label: string;
  /** Explanatory line under the control. Never used to carry an error. */
  hint?: string;
  /** Field-level validation message. Renders in the critical tone. */
  error?: string;
  /** Renders a "· optional" marker beside the label. */
  optional?: boolean;
  /**
   * Keep the label as the field's name, draw no label row.
   *
   * For a field whose surroundings already name it — a search box in a
   * toolbar, under the heading it searches. The accessible name is unchanged,
   * which is the whole point: this hides a line of type, never a label.
   */
  labelHidden?: boolean;
  testID?: string;
  containerStyle?: ViewStyle;
  /** Reaches the `TextInput` (React 19 passes `ref` as a prop), to focus it. */
  ref?: Ref<TextInput>;
  /**
   * The box's height, the same three as `Button` so a field and the button
   * beside it line up: `sm` 28 in a toolbar or a row, `md` 36 in a dialog or a
   * panel, `lg` 48 for a form and a phone (the default). The corner follows
   * Button's: the inner 6 at 28 and 36, the container 10 at 44. A multiline
   * field takes the height as its least and grows. On a phone and a tablet
   * held in the hand all three are drawn at 48 (`useFieldSize`), so a field is
   * never shorter than the button under it, nor than the 44 a finger wants.
   */
  size?: InputSize;
  /** The type size of the label and the line under the box, where a page of rows sets its own; the shared one otherwise. */
  wordsSize?: number;
  /** A glyph inside the box, before the words: a search field's magnifier, a handle's `@`. */
  leading?: ReactNode;
  /** A short answer inside the box, after the words, like a handle's "✓ Available"; the words stop before it. */
  trailing?: ReactNode;
}

export type InputSize = "sm" | "md" | "lg";

/** Button's heights, so a field never sits a point off the button beside it. */
/**
 * The form field is a box 48 tall (the owner, 2026-12-08, 11:33 PM ET: "a box, 48 tall, 1px line, 10 corners, on
 * sign-in and in every form"); `sm` and `md` stay for fields that sit in a toolbar row beside a 28 or 36 button.
 */
export const INPUT_HEIGHT: Record<InputSize, number> = { sm: 28, md: 36, lg: 48 };

/**
 * The size a field asked for is drawn at: under 880 wide on a touch screen is the phone layout, where every field is
 * the 48 form box (`sm` too since 2026-12-24: 28 is under the 44 a finger wants). A button in the same row as a field takes its size and its height (`INPUT_HEIGHT`) from here, so the
 * two stay one height (`FieldButton`): a large button on its own is 44.
 */
export function useFieldSize(asked: InputSize): InputSize {
  const compact = densityFor(useWindowDimensions().width) === "compact";
  return compact ? "lg" : asked;
}

export function TextField({
  label,
  hint,
  error,
  optional = false,
  labelHidden = false,
  testID,
  containerStyle,
  size: asked = "lg",
  wordsSize,
  leading,
  trailing,
  ...props
}: TextFieldProps) {
  const size = useFieldSize(asked);
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const [trailingWidth, setTrailingWidth] = useState(0);
  const words = wordsSize === undefined ? null : { fontSize: wordsSize, lineHeight: lineHeightFor(wordsSize, 1.4) };
  const labelId = testID ? `${testID}-label` : undefined;
  const describedBy = testID && (hint || error) ? `${testID}-note` : undefined;
  // 16px on a phone, whatever size the caller set, so focusing it never zooms.
  const own = (StyleSheet.flatten([styles[size], props.style]) as { fontSize?: number }).fontSize;
  const fieldFont = useFieldFont(typeof own === "number" ? own : size === "lg" ? t.lede : t.ui);

  return (
    <View style={containerStyle}>
      {/*
        `labelHidden` draws no label row and keeps the name: a field in a
        toolbar is named by the thing it sits in — a search box on a pane
        titled Plugins, beside that pane's own filters — and printing
        "Search plugins" above a placeholder reading "Name, what it does, or a
        tool name" spends a line saying what the next one says better. The
        `accessibilityLabel` below still falls back to `label`, so nothing a
        screen reader hears changes.

        `label=""` is not the same thing and is not a substitute: an empty
        `Text` still takes a line box, which is the gap this exists to remove.
      */}
      {labelHidden ? null : (
        <View style={styles.labelRow}>
          <Text variant="eyebrow" nativeID={labelId} style={words}>
            {label}
          </Text>
          {optional ? (
            <Text variant="eyebrow" style={styles.optional}>
              optional
            </Text>
          ) : null}
        </View>
      )}
      <View style={styles.box}>
      {leading ? (
        <View style={[styles.leading, { height: INPUT_HEIGHT[size] }]} aria-hidden pointerEvents="none">
          {leading}
        </View>
      ) : null}
      <TextInput
        {...props}
        testID={testID}
        aria-labelledby={labelHidden ? undefined : labelId}
        aria-describedby={describedBy}
        aria-invalid={error !== undefined}
        // The visible label is the default, but a caller may override it. A
        // repeated row — "Folder", "What goes in it" — shows its labels once at
        // the top and leaves the rest blank, and every input in it still has to
        // announce which row it belongs to. Spreading `props` above is not
        // enough to allow that: this line runs after it and would win.
        accessibilityLabel={props.accessibilityLabel ?? label}
        placeholderTextColor={colors.muted}
        onFocus={(event) => {
          setFocused(true);
          props.onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          props.onBlur?.(event);
        }}
        style={[
          styles.input,
          styles[size],
          props.multiline ? styles[`${size}Multi` as const] : styles[`${size}One` as const],
          // A box for a time or a percent is as narrow on a phone, so its words keep the inset they had.
          asked === "sm" && styles.smInset,
          leading ? styles.withLeading : null,
          trailing ? { paddingRight: trailingWidth + 18 } : null,
          focused && styles.inputFocused,
          error !== undefined && styles.inputError,
          props.style,
          fieldFont,
        ]}
      />
      {trailing ? (
        <View
          style={[styles.trailing, { height: INPUT_HEIGHT[size] }]}
          pointerEvents="none"
          onLayout={(event) => setTrailingWidth(Math.ceil(event.nativeEvent.layout.width))}
        >
          {trailing}
        </View>
      ) : null}
      </View>
      {/* What went wrong makes its own room, unless it takes the hint's. */}
      <Reveal open={error !== undefined}>
        {error !== undefined ? (
          <Text variant="error" role="alert" nativeID={describedBy} style={[styles.note, styles.errorNote, words]}>
            {error}
          </Text>
        ) : null}
      </Reveal>
      {error === undefined && hint ? (
        <Text variant="rowSub" nativeID={describedBy} style={[styles.note, words]}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  /** One line under the label. This is where the trade-off gets explained. */
  detail?: string;
}

/**
 * A radio group, drawn as rows; the pick is the highlighter behind its name.
 *
 * Deliberately a radio group and not a segmented control or a toggle: the two
 * places this is used — picking which context an AI client gets, and picking a
 * URL addressing style — are both decisions where neither option may be
 * pre-selected as "the safe one", and where each option needs a sentence of
 * its own. A row of pills has nowhere to put that sentence.
 *
 * `value` may be `null`, which renders with nothing selected. That is a real
 * state, not an oversight: a consent screen must not arrive with an answer
 * already filled in.
 */
export function ChoiceGroup<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
  disabled = false,
  testID,
  style,
}: {
  label: string;
  hint?: string;
  options: ReadonlyArray<ChoiceOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={style} role="radiogroup" aria-label={label}>
      <Text variant="eyebrow">{label}</Text>
      {hint ? (
        <Text variant="rowSub" style={styles.groupHint}>
          {hint}
        </Text>
      ) : null}
      <View style={styles.options}>
        {options.map((option, index) => (
          <ChoiceRow
            key={option.value}
            option={option}
            last={index === options.length - 1}
            selected={option.value === value}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            testID={testID ? `${testID}-${option.value}` : undefined}
          />
        ))}
      </View>
    </View>
  );
}

function ChoiceRow<T extends string>({
  option,
  last,
  selected,
  disabled,
  onPress,
  testID,
}: {
  option: ChoiceOption<T>;
  /** The lines run between the choices, never under the last. */
  last: boolean;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      role="radio"
      accessibilityState={{ selected, checked: selected, disabled }}
      aria-checked={selected}
      accessibilityLabel={option.detail ? `${option.label}. ${option.detail}` : option.label}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={[
        styles.choice,
        last && styles.choiceLast,
        hovered && !selected && styles.choiceHover,
        disabled && styles.choiceDisabled,
      ]}
    >
      <View style={styles.choiceText}>
        <SketchBox look={selected ? "pick" : null} color={colors.pickWash} seed={`choice:${option.label}`} style={styles.choiceName}>
          <Text variant="rowTitle" style={selected ? styles.choiceLabelOn : undefined}>
            {option.label}
          </Text>
        </SketchBox>
        {option.detail ? (
          <Text variant="rowSub" style={styles.choiceDetail}>
            {option.detail}
          </Text>
        ) : null}
      </View>
      <FocusRing visible={focused && !disabled} radius={radii.xl} />
    </Pressable>
  );
}

export interface ToggleOption {
  value: string;
  label: string;
  /** One line under the label. This is where the trade-off gets explained. */
  detail?: string;
  /** Whether this one is on. Each row is independent of the others. */
  on: boolean;
  /**
   * Shown, greyed, and not answerable.
   *
   * For a permission that was asked for and cannot be handed over. It stays on
   * the list because a screen that silently dropped part of the request would
   * be hiding the reason somebody's AI client half-works afterwards.
   */
  locked?: boolean;
}

/**
 * Independent tick boxes, drawn in `ChoiceGroup`'s visual language.
 *
 * A checkbox group and not a radio group, because these answers genuinely are
 * independent: "read" and "write" are not two answers to one question, and a
 * person narrowing an OAuth request is turning individual permissions off, not
 * picking a preset. RFC 6749 §3.3 lets an authorization server grant less than
 * was asked for, and this is what that looks like on a screen.
 *
 * Rows arrive ticked, because they show what the client requested — the
 * starting point is the request, and unticking is the narrowing. Nothing here
 * decides anything: the backend clamps whatever is submitted, so a locked row
 * is a courtesy rather than a control.
 */
export function ToggleGroup({
  label,
  hint,
  options,
  onToggle,
  disabled = false,
  testID,
  style,
}: {
  label: string;
  hint?: string;
  options: ReadonlyArray<ToggleOption>;
  onToggle: (value: string, next: boolean) => void;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={style} role="group" aria-label={label}>
      <Text variant="eyebrow">{label}</Text>
      {hint ? (
        <Text variant="rowSub" style={styles.groupHint}>
          {hint}
        </Text>
      ) : null}
      <View style={styles.options}>
        {options.map((option, index) => (
          <ToggleRow
            key={option.value}
            option={option}
            last={index === options.length - 1}
            disabled={disabled || option.locked === true}
            onPress={() => onToggle(option.value, !option.on)}
            testID={testID ? `${testID}-${option.value}` : undefined}
          />
        ))}
      </View>
    </View>
  );
}

function ToggleRow({
  option,
  last,
  disabled,
  onPress,
  testID,
}: {
  option: ToggleOption;
  last: boolean;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const on = option.on;

  return (
    <Pressable
      role="checkbox"
      accessibilityState={{ checked: on, disabled }}
      aria-checked={on}
      accessibilityLabel={option.detail ? `${option.label}. ${option.detail}` : option.label}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={[
        styles.choice,
        last && styles.choiceLast,
        hovered && !on && styles.choiceHover,
        disabled && styles.choiceDisabled,
      ]}
    >
      <CheckBox on={on} />
      <View style={styles.choiceText}>
        <Text variant="rowTitle">
          {option.label}
        </Text>
        {option.detail ? (
          <Text variant="rowSub" style={styles.choiceDetail}>
            {option.detail}
          </Text>
        ) : null}
      </View>
      <FocusRing visible={focused && !disabled} radius={radii.xl} />
    </Pressable>
  );
}

/** A form-level failure: what went wrong on the first line, what to do on the second. */
export function FormError({
  headline,
  next,
  style,
}: {
  headline: string;
  next?: string;
  style?: ViewStyle;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.formError, style]} role="alert">
      <Text variant="error" style={styles.formErrorHead}>
        {headline}
      </Text>
      {next ? (
        <Text variant="rowSub" style={styles.formErrorNext}>
          {next}
        </Text>
      ) : null}
    </View>
  );
}

/** A neutral inline note, for progress lines like "Checking your bucket…". */
export function Notice({
  children,
  style,
  testID,
}: {
  /**
   * What the words inside say, for them to follow — `NoticeLine`'s coloured
   * mark, or a `warnText` / `okText` style. Never drawn as a tinted panel any
   * more (Dev2, 2026-10-11: those boxes read as generated).
   */
  tone?: "neutral" | "ok" | "warn";
  children: ReactNode;
  style?: ViewStyle;
  /**
   * So a test can assert the whole notice is **absent** rather than merely
   * empty. A rule of the form "nothing is drawn here" cannot be checked by
   * reading the rendered text — a placeholder put inside it reads as ordinary
   * copy — so the container itself has to be findable.
   */
  testID?: string;
}) {
  return (
    <View
      style={style}
      role="status"
      testID={testID}
    >
      {children}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 6,
  },
  optional: { color: colors.muted, fontWeight: "400" },
  box: { position: "relative" },
  input: {
    borderWidth: 1,
    borderColor: colors.controlLine,
    // No well fill: a 1px edge on the page (the owner, 2026-12-08).
    backgroundColor: "transparent",
    paddingVertical: 0,
    fontFamily: fonts.body,
    color: colors.text,
    /*
      The accent hairline is the focus mark. The browser's own ring would be a
      second frame inside it, which the owner ruled out for every field
      (2026-10-14, "not needed ever"); only `outlineStyle: "none"` stops
      Safari's as well as Chrome's.
    */
    outlineStyle: "none",
  } as never,
  /*
    One line is a fixed height with the words centred by the browser; several
    lines take that height as their least and pad the first line down to
    where a single line's words sit.
  */
  sm: { borderRadius: radii.control, paddingHorizontal: 8, fontSize: t.ui },
  md: { borderRadius: radii.control, paddingHorizontal: 10, fontSize: t.ui },
  lg: { borderRadius: radii.control, paddingHorizontal: 14, fontSize: t.lede },
  smInset: { paddingHorizontal: 8 },
  smOne: { height: INPUT_HEIGHT.sm },
  mdOne: { height: INPUT_HEIGHT.md },
  lgOne: { height: INPUT_HEIGHT.lg },
  smMulti: { minHeight: INPUT_HEIGHT.sm, paddingVertical: 5, textAlignVertical: "top" },
  mdMulti: { minHeight: INPUT_HEIGHT.md, paddingVertical: 8, textAlignVertical: "top" },
  lgMulti: { minHeight: INPUT_HEIGHT.lg, paddingVertical: 11, textAlignVertical: "top" },
  leading: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 32,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  withLeading: { paddingLeft: 30 },
  trailing: { position: "absolute", right: 14, top: 0, justifyContent: "center", zIndex: 1 },
  inputFocused: { borderColor: colors.accent },
  inputError: { borderColor: colors.crit },
  note: { marginTop: 6 },
  errorNote: { fontSize: t.meta, lineHeight: lineHeightFor(t.meta, 1.4) },

  groupHint: { marginTop: 6 },
  options: { marginTop: 6 },
  // A plain row on a hairline. The pick is the highlighter behind its name, as
  // it is everywhere else, with no dot beside it (Dev, 2026-12-24).
  choice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 44,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  choiceLast: { borderBottomWidth: 0 },
  choiceHover: { backgroundColor: colors.chipFill },
  choiceDisabled: { opacity: 0.45 },
  choiceText: { flex: 1, minWidth: 0 },
  choiceName: { alignSelf: "flex-start", paddingHorizontal: 6, marginLeft: -6 },
  choiceLabelOn: { color: colors.pickInk, fontWeight: "600" },
  choiceDetail: { marginTop: 1 },

  // A box is the one thing a tick is drawn in, so "any of these" is told from "one of these" at a glance.
  // The headline is already red and bold; a red box around it as well was
  // one emphasis too many (Dev2, 2026-10-11).
  formError: {},
  formErrorHead: { fontWeight: "600" },
  formErrorNext: { marginTop: 4, color: colors.text2 },

});
