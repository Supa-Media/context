import { StyleSheet } from "react-native";
import { HereMark } from "../../design/components/HereMark";
import { Icon } from "../../design/components/Icon";
import { PressRow } from "../../design/components/PressRow";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { useOrganizationRoute } from "./organizationRoute";

export function OrganizationFolderEntry({ explorer = false, compact = false, testID }: {
  explorer?: boolean;
  compact?: boolean;
  testID?: string;
}) {
  const organization = useOrganizationRoute();
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  if (!organization) return null;
  const label = <Text variant={compact ? "treeTouch" : "tree"}>Organization</Text>;
  return (
    <PressRow
      accessibilityLabel="Organization chart"
      selected={organization.open}
      onPress={organization.open ? organization.closeFolder : organization.openFolder}
      radius={radii.sm}
      style={[styles.row, explorer && styles.explorer, compact && styles.compact]}
      hoverStyle={styles.hover}
      testID={testID ?? (explorer ? "explorer-organization" : "folder-organization")}
    >
      <Icon name="folder" size={compact ? 20 : 16} color={colors.text2} />
      {organization.open ? <HereMark seed="organization">{label}</HereMark> : label}
      <Text variant="treeMeta">Chart</Text>
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: space.x2, paddingHorizontal: space.x2 },
    explorer: { paddingLeft: space.x3 },
    compact: { minHeight: 48 },
    hover: { backgroundColor: colors.surface2 },
  });
