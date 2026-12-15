import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { layout, space } from "../../design/tokens";
import { OrganizationFolder } from "../settings/organization/OrganizationFolder";
import type { ConsoleContext } from "../types";

const views = [
  { value: "chart", label: "Chart" },
  { value: "files", label: "Files" },
] as const;

export function OrganizationBrowserPage({
  context,
  compact,
  children,
}: {
  context: ConsoleContext | undefined;
  compact: boolean;
  children: ReactNode;
}) {
  return context ? (
    <OrganizationFolderViews key={context.id} context={context} compact={compact}>{children}</OrganizationFolderViews>
  ) : children;
}

function OrganizationFolderViews({
  context,
  compact,
  children,
}: {
  context: ConsoleContext;
  compact: boolean;
  children: ReactNode;
}) {
  const [view, setView] = useState<"chart" | "files">("chart");
  const page = [styles.page, compact && styles.compact];
  return (
    <View style={styles.body} testID="organization-browser-page">
      <View style={page}>
        {view === "chart" && <Text variant="paneTitle" role="heading" aria-level={1}>Organization</Text>}
        <ViewSwitch label="Organization folder view" options={views} value={view} onChange={setView}
          minOptionHeight={compact ? layout.minTouchTarget : undefined} />
      </View>
      {view === "chart" ? <View style={page}><OrganizationFolder context={context} /></View> : children}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.x3 },
  page: { gap: space.x3, width: "100%", maxWidth: 1280, alignSelf: "center" },
  compact: { paddingHorizontal: layout.readingMargin },
});
