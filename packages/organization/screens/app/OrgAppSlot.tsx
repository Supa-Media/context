/** The Organization app in the document slot, open at `/org/<workspace>`, or null when it is closed, for `BrowseDocument`. */
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { lazyView, loadWorkspaceViews } from "@context/organization/host/start";
import { useOrgRoute } from "../page/OrgRouteContext";

/** The console loads this screen with the other workspace views. */
declare module "@context/organization/host/start" {
  interface WorkspaceViews {
    OrgApp: typeof import("./OrgApp").OrgApp;
  }
}

/** Loaded with the note and folder views where the build splits, as Agent Mail is (`apps/mobile/features/console/files/workspaceViews.ts`). */
const OrgApp: ComponentType<ComponentProps<typeof import("./OrgApp").OrgApp>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => loadWorkspaceViews!().then((m) => m.OrgApp))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./OrgApp") as typeof import("./OrgApp")).OrgApp;

export function useOrgAppSlot(compact: boolean, reads: Pick<ComponentProps<typeof OrgApp>, "host" | "listings"> & { onSelect: (path: string) => void }): ReactNode | null {
  const route = useOrgRoute();
  if (!route?.open) return null;
  const { onSelect, ...given } = reads;
  // Kept while its address moves, and made again for another workspace.
  return <OrgApp key={route.workspaceId} route={route} compact={compact} {...given} onOpen={(path) => (route.closeOrg(), onSelect(path))} />;
}
