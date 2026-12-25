import { useEffect, useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { ConsoleFrame } from "../console/ConsoleFrame";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import type { ConsoleRouter } from "../console/layout/types";
import { noteHref, routeForPath } from "../console/nav";
import { BrowsePane } from "../console/panes/BrowsePane";
import { withRowOrder } from "../console/files/levelOrder";
import { setWorkspaceSort } from "../console/files/listingOrder";
import { folder, listing } from "../console/placeholderData/treeHelpers";
import { useCleanPathIndex } from "../urls/cleanUrls";

const NO_PARAMS = {
  openSettingsSection: null,
  checkoutReturn: null,
  connectAgent: null,
};

/**
 * Full console shell routed through Clean URLs (`/console/<workspace>/<path>`),
 * for `e2e/webkit/sidebarFolderNavigation.spec.ts`.
 *
 * Unlike `AppFrameVisualFixture`, which passes `explorer={...}` directly into
 * `AppFrame`, this fixture drives the real `ConsoleFrame` -> `consoleExplorer`
 * -> `AppFrame` path from a live pathname resolved by `routeForPath(pathname,
 * { cleanUrls: true })`. Clicking any folder in the tree computes its clean URL
 * with `noteHref(..., { cleanUrls: true, index })` (no `@` prefix) and routes
 * through `ConsoleFrame` — exercising the exact state transition that caused
 * the left file tree and top-bar toggle to disappear in SUPA-261.
 */
export function ConsoleSidebarNavFixture() {
  const router = useRouter();
  const baseData = useE2EFixtureConsoleData();
  /** The top level as it was last dragged into order (`useFolderJobs.placeFolder`); kept only here. */
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const [pathname, setPathname] = useState("/console/@ada");

  // Augment the fixture root listing with a top-level `bots` folder alongside
  // `0-inbox`, `1-projects`, and `2-areas` so the browser guard clicks all four.
  const data = useMemo(() => {
    const root = baseData.files.listings[""];
    const placeFolder = (_path: string, parent: string, paths: readonly string[]) => {
      if (parent !== "") return;
      setWorkspaceSort("custom");
      setOrder(paths);
    };
    if (!root || root.entries.some((entry) => entry.path === "bots")) {
      return baseData;
    }
    const top = { ...root, entries: [...root.entries, folder("bots", "private")] };
    return {
      ...baseData,
      files: {
        ...baseData.files,
        placeFolder,
        listings: {
          ...baseData.files.listings,
          "": order === null ? top : withRowOrder("", top, order),
          bots: listing("bots", "private", []),
        },
      },
    };
  }, [baseData, order]);

  const cleanIndex = useCleanPathIndex(data.files.contextId, data.files.listings, data.files.linkPaths);
  const selectedPath = data.files.selectedPath;

  useEffect(() => {
    if (selectedPath === null) return;
    const nextHref = noteHref("ada", selectedPath, undefined, {
      cleanUrls: true,
      index: cleanIndex,
    });
    setPathname(nextHref.split("?")[0] ?? nextHref);
  }, [cleanIndex, selectedPath]);

  const route = routeForPath(pathname, { cleanUrls: true });

  const fixtureRouter = useMemo<ConsoleRouter>(
    () => ({
      ...router,
      push: (href) => {
        const next = typeof href === "string" ? href : "/console/ada";
        setPathname(next.split("?")[0] ?? next);
      },
      replace: (href) => {
        const next = typeof href === "string" ? href : "/console/ada";
        setPathname(next.split("?")[0] ?? next);
      },
      setParams: () => {},
    }),
    [router],
  );

  return (
    <View style={{ flex: 1 }}>
      <ConsoleFrame data={data} route={route} router={fixtureRouter} params={NO_PARAMS}>
        <BrowsePane data={data} />
      </ConsoleFrame>
      <Text
        testID="fixture-console-pathname"
        style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
      >
        {pathname}
      </Text>
    </View>
  );
}
