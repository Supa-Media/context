/** The org as the organization folder opens it (`OrganizationBrowserPage`). The app is `screens/app/OrgAppSlot.tsx`. */

import type { ComponentProps, ComponentType } from "react";
import { lazyView, loadWorkspaceViews } from "@context/organization/host/start";

/** The console loads this screen with the other workspace views. */
declare module "@context/organization/host/start" {
  interface WorkspaceViews {
    OrgViews: typeof import("./OrgViews").OrgViews;
  }
}

/**
 * The org's Office and Chart (`OrgViews.tsx`). Where the build splits, it loads with the note and folder views
 * (`apps/mobile/features/console/files/workspaceViews.ts`): the chart reads areas and metrics as the Areas page does, so loading it with the first
 * screen would bring that page's code there too.
 */
export const OrgViews: ComponentType<ComponentProps<typeof import("./OrgViews").OrgViews>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => loadWorkspaceViews!().then((m) => m.OrgViews))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./OrgViews") as typeof import("./OrgViews")).OrgViews;
