import { View, StyleSheet } from "react-native";
import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { layout, space } from "../../design/tokens";
import { OrganizationFolder } from "../settings/organization/OrganizationFolder";
import type { ConsoleContext } from "../types";

export function OrganizationBrowserPage({
  context,
  compact,
  onBack,
}: {
  context: ConsoleContext;
  compact: boolean;
  onBack: () => void;
}) {
  return (
    <View style={[styles.page, compact && styles.compact]} testID="organization-browser-page">
      <Button label="Back to folders" kind="quiet" onPress={onBack} style={styles.back} />
      <Text variant="paneTitle" role="heading" aria-level={1}>Organization</Text>
      <OrganizationFolder key={context.id} context={context} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.x3, width: "100%", maxWidth: 1280, alignSelf: "center" },
  compact: { paddingHorizontal: layout.readingMargin },
  back: { alignSelf: "flex-start" },
});
