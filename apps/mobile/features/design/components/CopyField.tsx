import { StyleSheet, View, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { useCopy } from "../useCopy";
import { CopiedTick } from "./CopiedTick";
import { Button } from "./Button";
import { Text } from "./Text";

/**
 * `.copyfield` — a monospaced value in an outline, as a field is, with an optional copy button
 * that flips to "Copied" for a moment. The state machine behind the label is
 * `copyController.ts`.
 */
export function CopyField({
  value,
  copyable = true,
  label,
  style,
  testID,
}: {
  value: string;
  copyable?: boolean;
  /** Announced on the copy button, e.g. "Copy your MCP endpoint". */
  label?: string;
  style?: ViewStyle;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const { label: buttonLabel, copied, copy } = useCopy(value);

  return (
    <View style={[styles.field, style]} testID={testID}>
      <Text variant="mono" numberOfLines={1} style={styles.value} selectable>
        {value}
      </Text>
      {copyable ? (
        <Button
          label={buttonLabel}
          leading={<CopiedTick on={copied} />}
          accessibilityLabel={label ?? `Copy ${value}`}
          onPress={copy}
          variant="mini"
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
});
