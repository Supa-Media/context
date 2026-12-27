import type { RouteEntryPoint } from "./reachability";

/**
 * The pages that open in the console's document slot over Browse as a query
 * parameter on `/console/[slug]` — the live map (`?map=1`)
 * and Trash (`?trash=1`) — and what reaches each, split out of
 * `reachability.ts` to keep that file under the size limit. (The Organization app has an
 * address of its own, `orgReachability.ts`; `?org=1` is kept only for old links.) Spread back into
 * that route's `from` list, so the guard (`__tests__/routeReachability.test.ts`)
 * reads one list as before.
 *
 * The density lists are restated rather than imported, as in
 * `appPaneReachability.ts`: this module is imported by `reachability.ts`.
 */

const POINTER = ["medium", "wide"] as const;
const PHONE = ["compact"] as const;

export const DOCUMENT_SLOT_ENTRIES: readonly RouteEntryPoint[] = [
  /*
    The live map is not a route of its own: it is `?map=1` on this page, a
    page in the document slot over Browse. So its two ways in are claims
    about this route, and its
    navigation is `router.setParams` on the route it is already on.
  */
  {
    surface: "the live map, from the Map button in the sidebar's top row",
    control: {
      file: "features/console/files/explorer/ExplorerToolbar.tsx",
      contains: ['testID="explorer-map"', "onPress={mapRoute.toggle}"],
    },
    navigation: [
      {
        file: "features/console/map/live/route.ts",
        contains: [
          'router.setParams({ map: "1", settings: undefined, trash: undefined, vault: undefined, mail: undefined, org: undefined, meeting: undefined })',
        ],
      },
    ],
    region: "screen",
    densities: POINTER,
  },
  /*
    The Trash page is `?trash=1` on this page, in the document slot, as
    the map is (`trash/TrashRouteContext.tsx`): the file list's last row
    on a pointer layout (the approved mock, PR 677), and on a phone a row of the @name menu on Inbox,
    since Folders left its Trash line off for board 2 (2026-10-17).
  */
  {
    // The file list's last row on a pointer layout again (Steve, Dec 9; the approved mock, PR 677).
    surface: "the Trash page, from Trash, the file list's last row",
    control: {
      file: "features/console/files/explorer/ExplorerTree.tsx",
      contains: ['testID="explorer-trash"', "trash.openTrash"],
    },
    navigation: [
      {
        file: "features/console/trash/TrashRouteContext.tsx",
        contains: [
          'router.setParams({ trash: "1", map: undefined, settings: undefined, vault: undefined, mail: undefined, org: undefined, meeting: undefined })',
        ],
      },
    ],
    region: "switcher",
    densities: POINTER,
  },
  {
    surface: "the Trash page, from Trash in the @name menu on a phone's Inbox",
    control: {
      file: "features/console/SwitcherMenu.tsx",
      contains: [
        'trigger === "phone"',
        'testID: "switcher-trash"',
        'else if (id === "trash") trash?.openTrash();',
      ],
    },
    navigation: [
      {
        file: "features/console/trash/TrashRouteContext.tsx",
        contains: [
          'router.setParams({ trash: "1", map: undefined, settings: undefined, vault: undefined, mail: undefined, org: undefined, meeting: undefined })',
        ],
      },
    ],
    region: "account",
    densities: PHONE,
  },
];
