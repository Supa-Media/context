import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { layout, space } from "../../design/tokens";
import { OrgViews } from "../appDoors/organization/entries";
import { OrganizationFolder } from "../appDoors/organization/entries";
import type { ConsoleContext } from "../types";
import type { Listings } from "./data/useDataWorkspace";
import type { FolderPageHost } from "./folderPage/useFolderPage";

const EXTRA = [
  { value: "positions", label: "Positions" },
  { value: "files", label: "Files" },
] as const;

/**
 * The organization folder opens as the org (Dev2, Dec 16, 2026: "this should open up when I click the organization
 * folder … and then the right panel should open up whenever I click on an individual"): the live Office first, then the
 * Chart, the Positions editor and the folder's Files, under one switch. Pressing anyone opens their side panel beside
 * it (`packages/organization/screens/page/OrgViews.tsx`).
 */
export function OrganizationBrowserPage({
  context,
  compact,
  host,
  listings,
  onSelect,
  children,
}: {
  context: ConsoleContext | undefined;
  compact: boolean;
  /** The folder page's host, so a bot's side panel is the Bots page's own. */
  host?: FolderPageHost;
  listings?: Listings;
  onSelect?: (path: string) => void;
  children: ReactNode;
}) {
  return context ? (
    <OrganizationFolderViews key={context.id} context={context} compact={compact} {...(host === undefined ? {} : { host })} {...(listings === undefined ? {} : { listings })} {...(onSelect === undefined ? {} : { onSelect })}>
      {children}
    </OrganizationFolderViews>
  ) : (
    children
  );
}

function OrganizationFolderViews({
  context,
  compact,
  host,
  listings,
  onSelect,
  children,
}: {
  context: ConsoleContext;
  compact: boolean;
  host?: FolderPageHost;
  listings?: Listings;
  onSelect?: (path: string) => void;
  children: ReactNode;
}) {
  const [view, setView] = useState("office");
  return (
    <View style={styles.body} testID="organization-browser-page">
      <OrgViews
        workspaceId={context.id}
        slug={context.slug}
        role={context.role}
        compact={compact}
        {...(host === undefined ? {} : { host })} {...(listings === undefined ? {} : { listings })}
        {...(onSelect === undefined ? {} : { onSelect })}
        view={view}
        onView={setView}
        extra={EXTRA}
        content={
          view === "positions" ? (
            <View style={[styles.page, compact && styles.compact]}>
              <OrganizationFolder context={context} />
            </View>
          ) : view === "files" ? (
            children
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0 },
  page: { gap: space.x3, width: "100%", maxWidth: 1280 },
  compact: { paddingHorizontal: layout.readingMargin },
});
