import { StyleSheet, View, type ViewStyle } from "react-native";
import { radii, space } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { useCopy } from "../useCopy";
import { CopiedTick } from "./CopiedTick";
import { Button } from "./Button";
import { Text } from "./Text";

/**
 * `.copyfield` — a monospaced value in an outline, as a field is, with an optional copy button
 * that flips to "Copied" for a moment. The state machine behind the label is
 * `copyController.ts`.
 *
 * `wrap` is a command: the whole of it on as many lines as it needs, never cut,
 * with Copy under it (a person reads a command before they paste it).
 */
export function CopyField({
  value,
  copyable = true,
  wrap = false,
  label,
  style,
  testID,
}: {
  value: string;
  copyable?: boolean;
  /** Show the whole value on several lines, the copy button under it. */
  wrap?: boolean;
  /** Announced on the copy button, e.g. "Copy your MCP endpoint". */
  label?: string;
  style?: ViewStyle;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const { label: buttonLabel, copied, copy } = useCopy(value);

  return (
    <View style={[styles.field, wrap && styles.wrapped, style]} testID={testID}>
      <Text variant="mono" {...(wrap ? {} : { numberOfLines: 1 })} style={wrap ? styles.whole : styles.value} selectable testID={testID ? `${testID}-value` : undefined}>
        {value}
      </Text>
      {copyable ? (
        <Button
          label={buttonLabel}
          leading={<CopiedTick on={copied} />}
          accessibilityLabel={label ?? `Copy ${value}`}
          onPress={copy}
          variant="mini"
          {...(wrap ? { style: styles.under } : {})}
          testID={testID ? `${testID}-copy` : undefined}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 7,
    paddingRight: 7,
    paddingLeft: 14,
    borderWidth: 1,
    borderColor: colors.controlLine,
    borderRadius: radii.control,
  },
  value: {
    flex: 1,
    minWidth: 0,
  },
  // A command: the words take the box's width and break anywhere, the button sits under them.
  wrapped: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingVertical: space.x3,
    paddingRight: space.x3,
    paddingLeft: space.x3,
  },
  whole: { overflowWrap: "anywhere" } as never,
  under: { alignSelf: "flex-start" },
});
