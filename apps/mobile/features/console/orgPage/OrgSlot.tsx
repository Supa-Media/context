/** The Org chart page in the document slot (`?org=1`), or null when it is closed, for `BrowseDocument`. */

import type { ReactNode } from "react";
import { OrgPage } from "./OrgPage";
import { useOrgRoute } from "./OrgRouteContext";

/** Drawn where a note would be, filling the slot as Agent Mail does: the tree stays beside it. */
export function useOrgSlot(compact: boolean): ReactNode | null {
  const route = useOrgRoute();
  if (!route?.open) return null;
  return (
    <OrgPage
      key={route.workspaceId}
      workspaceId={route.workspaceId}
      {...(route.slug === undefined ? {} : { slug: route.slug })}
      compact={compact}
      onClose={route.closeOrg}
    />
  );
}
