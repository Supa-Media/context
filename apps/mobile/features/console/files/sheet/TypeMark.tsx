import { StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { pointerType } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { TYPE_GLYPH, type ColumnType } from "./sheetModel";
import { TYPE_ICON } from "./typeIcons";

/** What a column holds, as the small mark before its name. */
export function TypeMark({ type, label }: { type: ColumnType; label?: string }) {
  const styles = useThemedStyles(makeStyles);
  const icon = TYPE_ICON[type];
  return (
    <View style={styles.box} {...(label === undefined ? { "aria-hidden": true } : { accessible: true, accessibilityRole: "image" as const, accessibilityLabel: label })}>
      {icon === undefined ? <Text style={styles.letters}>{TYPE_GLYPH[type]}</Text> : <Icon name={icon} size={16} />}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { width: 22, height: 18, alignItems: "center", justifyContent: "center" },
    letters: { color: colors.accentText, fontSize: pointerType.meta, lineHeight: 18, fontWeight: "600" },
  });
