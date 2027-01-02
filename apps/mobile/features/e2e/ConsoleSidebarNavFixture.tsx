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
import type { FolderListing } from "../console/files/types";
import type { ListingSort } from "@context/shared/src/listingSort.cjs";
import { file, folder, listing } from "../console/placeholderData/treeHelpers";
import { useCleanPathIndex } from "../urls/cleanUrls";

const NO_PARAMS = {
  openSettingsSection: null,
  checkoutReturn: null,
  connectAgent: null,
};

/** A folder of numbered notes, for sorting by name and dragging (`e2e/webkit/treeSort.spec.ts`). */
const CHAPTERS = "2 Kings";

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
export function ConsoleSidebarNavFixture({ organization = false }: { organization?: boolean } = {}) {
  const router = useRouter();
  const baseData = useE2EFixtureConsoleData();
  /** Each folder's rows as they were last dragged into order (`useFolderJobs.placeFolder`); kept only here. */
  const [orders, setOrders] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [sort, setSort] = useState<ListingSort | null>("name-asc");
  const [pathname, setPathname] = useState("/console/@ada");

  // Augment the fixture root listing with a top-level `bots` folder alongside
  // `0-inbox`, `1-projects`, and `2-areas` so the browser guard clicks all four.
  const data = useMemo(() => {
    const root = baseData.files.listings[""];
    // A shared workspace where the Organization page and rail button would normally be available.
    if (organization && root) {
      const path = "organization";
      return {
        ...baseData,
        demo: false,
        contexts: baseData.contexts.map((context) => context.id === baseData.selectedContextId ? { ...context, kind: "shared" as const } : context),
        files: {
          ...baseData.files,
          selectedPath: path,
          listings: {
            ...baseData.files.listings,
            "": { ...root, entries: [...root.entries, folder(path, "team")] },
            [path]: listing(path, "team", [folder("organization/positions", "team"), file("organization/charter.md")]),
            "organization/positions": listing("organization/positions", "team", []),
          },
        },
      };
    }
    const placeFolder = (_path: string, parent: string, paths: readonly string[]) => {
      if (parent === "") setWorkspaceSort("custom");
      else setSort("custom");
      setOrders((held) => ({ ...held, [parent]: paths }));
    };
    /** The Sort menu's choice, for the numbered folder, the only one that holds one here. */
    const setFolderSort = (path: string, next: ListingSort | null | undefined) => {
      if (path === CHAPTERS && next !== undefined) setSort(next);
    };
    if (!root || root.entries.some((entry) => entry.path === "bots")) {
      return baseData;
    }
    const top = { ...root, entries: [...root.entries, folder("bots", "private"), { ...folder(CHAPTERS, "private"), ...(sort === null ? {} : { sort }) }] };
    // By path, as they reach the app: 1, 10, 11, 12, 2. The Sort setting is what puts them in order.
    const chapters = {
      ...listing(CHAPTERS, "private", Array.from({ length: 12 }, (_, index) => `${CHAPTERS}/2 Kings ${index + 1}.md`).sort().map((path) => file(path))),
      sort: sort ?? undefined,
    };
    /** Drawn as `withRowOrder` leaves it while the folder is in custom order, and by its setting otherwise. */
    const ordered = (path: string, held: FolderListing) =>
      orders[path] === undefined || (path === CHAPTERS && sort !== "custom") ? held : withRowOrder(path, held, orders[path]);
    return {
      ...baseData,
      files: {
        ...baseData.files,
        placeFolder,
        setFolderSort,
        listings: {
          ...baseData.files.listings,
          "": ordered("", top),
          [CHAPTERS]: ordered(CHAPTERS, chapters),
          bots: listing("bots", "private", []),
        },
      },
    };
  }, [baseData, orders, sort, organization]);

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
