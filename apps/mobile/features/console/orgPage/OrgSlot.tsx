/** Where the org is opened: in the organization folder (`OrganizationBrowserPage`), or at `?org=1` here. */

import { useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { lazyView } from "../../app/lazyView";
import { useOrgRoute } from "./OrgRouteContext";

/**
 * The org's Office and Chart (`OrgViews.tsx`). Where the build splits, it loads with the note and folder views
 * (`../files/workspaceViews.ts`): the chart reads areas and metrics as the Areas page does, so loading it with the first
 * screen would bring that page's code there too.
 */
export const OrgViews: ComponentType<ComponentProps<typeof import("./OrgViews").OrgViews>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../files/workspaceViews").then((m) => m.OrgViews))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./OrgViews") as typeof import("./OrgViews")).OrgViews;

/** The Org page at `?org=1`, or null when it is closed, for `BrowseDocument`. */
export function useOrgSlot(compact: boolean, reads: Pick<ComponentProps<typeof OrgViews>, "host" | "listings" | "onSelect"> = {}): ReactNode | null {
  const route = useOrgRoute();
  const [view, setView] = useState("office");
  if (!route?.open) return null;
  const { onSelect } = reads;
  return (
    <OrgViews
      workspaceId={route.workspaceId}
      {...(route.slug === undefined ? {} : { slug: route.slug })}
      {...(route.role === undefined ? {} : { role: route.role })}
      compact={compact}
      {...reads}
      // An area already selected under the chart moves no selection, so nothing else would close it (`leaveFullPage.ts`).
      {...(onSelect === undefined ? {} : { onSelect: (path: string) => (onSelect(path), route.closeOrg()) })}
      onClose={route.closeOrg}
      view={view}
      onView={setView}
    />
  );
}
