import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import type { ConsoleRouter } from "../layout/types";

/**
 * Whether the URL has the Org chart page open: `?org=1`, beside `?note=` the way Agent Mail rides as `?mail=1`, so
 * the tree stays mounted under it and Back and a shared link both find it. Anything but `1` is closed.
 *
 * Dev2, 2026-12-16 (Supa HQ, part 1): the org chart is a full-page app above the rail's rule, read-only for now,
 * drawn from the workspace's `organization/` positions.
 */
export function orgFromQuery(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "1";
}

/** The Org chart page's address, as the console's pieces use it. */
export interface OrgRoute {
  open: boolean;
  /** The workspace whose chart this is. */
  workspaceId: string;
  /** Its name, which the gateway's `/@<slug>/files/project-authority` is addressed by; absent until it is known. */
  slug?: string;
  /** The signed-in person's role there; an owner's seat changes also tidy the owner's grants (`SeatSettingsPanel`). */
  role?: string;
  openOrg(): void;
  closeOrg(): void;
  /** The rail's button: open when closed, closed when open. */
  toggle(): void;
}

/** One page in the document slot at a time: opening the chart closes the map, Agent Mail, the trash and Settings. */
export function routeOrg(
  router: Pick<ConsoleRouter, "setParams">,
  open: boolean,
  workspaceId: string,
  slug?: string,
  role?: string,
): OrgRoute {
  const openOrg = () =>
    router.setParams({ org: "1", map: undefined, mail: undefined, trash: undefined, settings: undefined, vault: undefined });
  const closeOrg = () => router.setParams({ org: undefined });
  return {
    open,
    workspaceId,
    ...(slug === undefined ? {} : { slug }),
    ...(role === undefined ? {} : { role }),
    openOrg,
    closeOrg,
    toggle: () => (open ? closeOrg() : openOrg()),
  };
}

/**
 * Handed down from the console layout, for the map's reason (`MapRouteContext`): the button is on the right rail,
 * the page in the document slot. Absent outside the console layout (the homepage, the demo, a visitor), and then no
 * button is drawn and no page can open.
 */
const OrgRouteContext = createContext<OrgRoute | undefined>(undefined);

export const OrgRouteProvider = OrgRouteContext.Provider;

export function useOrgRoute(): OrgRoute | undefined {
  return useContext(OrgRouteContext);
}

/** The route the layout provides; choosing another note or folder in the tree leaves it, as it leaves Agent Mail. */
export function useConsoleOrgRoute(
  router: ConsoleRouter,
  open: boolean,
  {
    available,
    workspaceId,
    selectedPath,
    slug,
    role,
  }: { available: boolean; workspaceId: string | null; selectedPath: string | null; slug?: string; role?: string },
): OrgRoute | undefined {
  const route = useMemo(
    () => (available && workspaceId !== null ? routeOrg(router, open, workspaceId, slug, role) : undefined),
    [available, router, open, workspaceId, slug, role],
  );
  const last = useRef(selectedPath);
  const close = route?.closeOrg;
  useEffect(() => {
    const changed = last.current !== selectedPath;
    last.current = selectedPath;
    if (changed && open && selectedPath !== null) close?.();
  }, [selectedPath, open, close]);
  return route;
}
