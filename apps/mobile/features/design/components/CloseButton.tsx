import { StyleSheet } from "react-native";
import { layout } from "../tokens";
import { Button, type ButtonSize } from "./Button";
import { Icon } from "./Icon";

/**
 * The one way to shut a panel, a sheet or a notice (Dev, 2026-12-24): the
 * drawn ×, on the right. 36 beside a pointer, 44 on a phone, 28 inside a row
 * of small tools. Leaving a page is `BackButton`, on the left; a screen has
 * one or the other, never both.
 */
export function CloseButton({
  onPress,
  label = "Close",
  touch = false,
  size,
  testID,
}: {
  onPress: () => void;
  /** What a screen reader hears: "Close details". */
  label?: string;
  touch?: boolean;
  /** Only `sm`, in a row of small tools; `touch` decides otherwise. */
  size?: ButtonSize;
  testID?: string;
}) {
  return (
    <Button
      kind="icon"
      size={size ?? (touch ? "lg" : "md")}
      label={label}
      onPress={onPress}
      style={touch && size === undefined ? styles.touch : undefined}
      icon={({ size: glyph }) => <Icon name="close" size={glyph} />}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  touch: { width: layout.minTouchTarget, height: layout.minTouchTarget, minHeight: layout.minTouchTarget },
});
