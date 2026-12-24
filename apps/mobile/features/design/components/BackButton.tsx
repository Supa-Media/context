import { useState } from "react";
import { Pressable, StyleSheet, type GestureResponderEvent } from "react-native";
import { pointerType, radii, touchType } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { FocusRing } from "./FocusRing";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * The one way back (Dev, 2026-12-24: "why do we have so many ways to go
 * back?"): a drawn chevron and the name of the place it goes to, "‹ Projects",
 * in the text colour with no box. A screen reader hears "Back to Projects".
 *
 * `bare` draws the chevron alone, for a head with no room for the words: a
 * chat whose name follows straight after, a column too thin for them. It still
 * says where it goes when the pointer rests on it, and to a screen reader.
 */
export function BackButton({
  to,
  onPress,
  onLongPress,
  touch = false,
  disabled = false,
  bare = false,
  alone = false,
  label,
  hint,
  testID,
}: {
  /** The place it goes to: "Projects". */
  to: string;
  onPress: (event: GestureResponderEvent) => void;
  onLongPress?: () => void;
  /** On a phone: 44 tall and 16 words. */
  touch?: boolean;
  disabled?: boolean;
  bare?: boolean;
  /** On a line of its own, above a title: only as wide as its words. In a bar, the bar centres it. */
  alone?: boolean;
  /** What a screen reader hears; "Back to" and the place by default. */
  label?: string;
  hint?: string;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const says = label ?? `Back to ${to}`;
  return (
    <Pressable
      role="button"
      accessibilityLabel={says}
      accessibilityHint={hint}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      hitSlop={touch ? undefined : { top: 4, bottom: 4 }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      {...(bare ? ({ title: says } as object) : {})}
      style={({ pressed }) => [
        styles.base,
        touch ? styles.touch : styles.pointer,
        alone && styles.alone,
        bare && (touch ? styles.bareTouch : styles.barePointer),
        hovered && !touch && styles.hover,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Icon name="chevronLeft" size={touch ? 20 : 16} />
      {bare ? null : (
        <Text variant="body" numberOfLines={1} style={[styles.words, touch && styles.wordsTouch]}>
          {to}
        </Text>
      )}
      <FocusRing visible={focused && !disabled} radius={radii.control} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    base: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 1,
      minWidth: 0,
      gap: 6,
      paddingRight: 8,
      borderRadius: radii.control,
      // The ring above is the focus mark; the browser's own would be a second one.
      outlineStyle: "none",
    } as never,
    alone: { alignSelf: "flex-start" },
    // The chevron's ink starts at the page's own left edge, so the drawing's empty side hangs outside it.
    pointer: { minHeight: 36, marginLeft: -4 },
    touch: { minHeight: 44, marginLeft: -6 },
    barePointer: { width: 36, justifyContent: "center", paddingRight: 0, marginLeft: 0 },
    bareTouch: { width: 44, justifyContent: "center", paddingRight: 0, marginLeft: 0 },
    hover: { backgroundColor: colors.chipFill },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.45 },
    words: { flexShrink: 1, fontSize: pointerType.ui, lineHeight: 22, color: colors.text },
    wordsTouch: { fontSize: touchType.ui, lineHeight: 24 },
  });
